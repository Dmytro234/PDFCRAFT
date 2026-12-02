"""
PDFCraft — ConversionEngine
===========================
Converts documents, spreadsheets, presentations, images, HTML and Markdown
to PDF with high fidelity.

Conversion chain (per format):
  Office (docx/xlsx/pptx/odt/ods/odp/doc/xls/ppt/rtf)
      → LibreOffice headless  [highest quality, preserves all formatting]
      → format-specific Python fallback

  Images (jpg/png/gif/bmp/tiff/webp/svg)
      → Pillow + ReportLab  [auto-orient, multi-page TIFF, EXIF, fit modes]

  HTML / HTM
      → WeasyPrint  [CSS @media print, external resources]
      → pdfkit / wkhtmltopdf fallback

  Markdown
      → python-markdown → HTML → WeasyPrint

  TXT / CSV
      → ReportLab  [monospace / tabular layout]
"""

from __future__ import annotations

import asyncio
import csv
import logging
import os
import re as _re
import shutil
import subprocess
import tempfile
import time
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import Path
from typing import Callable, Optional

# ─── Logging ──────────────────────────────────────────────────────────────────

logger = logging.getLogger("pdfcraft.converter")
logger.setLevel(logging.DEBUG)
if not logger.handlers:
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(asctime)s  %(levelname)-7s  %(name)s — %(message)s"))
    logger.addHandler(_h)

# ─── Document sanitizers ──────────────────────────────────────────────────────

def sanitize_html_content(html: str) -> str:
    """
    Strip all executable code from HTML before rendering to PDF.
    This runs regardless of rendering engine (Playwright, WeasyPrint, pdfkit).
    """
    # 1. Remove <script> blocks entirely (inline + external)
    html = _re.sub(r'<script\b[^>]*>.*?</script>', '', html,
                   flags=_re.IGNORECASE | _re.DOTALL)
    # 2. Remove <script .../> self-closing
    html = _re.sub(r'<script\b[^>]*/>', '', html, flags=_re.IGNORECASE)
    # 3. Strip all on* event handler attributes (onclick, onload, onerror, etc.)
    #    Handles both quoted forms and unquoted single tokens
    html = _re.sub(
        r'''\s+on[a-z]{1,20}\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)''',
        '', html, flags=_re.IGNORECASE
    )
    # 4. Strip javascript: URLs from href/src/action/formaction/xlink:href
    html = _re.sub(
        r'''((?:href|src|action|formaction|xlink:href)\s*=\s*['"])\s*javascript:[^'"]*(['"])''',
        r'\1#\2', html, flags=_re.IGNORECASE
    )
    # 5. Strip data: URIs in src/href (potential code execution vector)
    html = _re.sub(
        r'''((?:href|src)\s*=\s*['"])data:(?!image/)[^'"]*(['"])''',
        r'\1#\2', html, flags=_re.IGNORECASE
    )
    # 6. Strip <meta http-equiv="refresh"> and similar redirects
    html = _re.sub(
        r'<meta\b[^>]*http-equiv\s*=\s*["\']refresh["\'][^>]*>',
        '', html, flags=_re.IGNORECASE
    )
    # 7. Strip <link rel="import"> / <link rel="preload" as="script">
    html = _re.sub(
        r'<link\b[^>]*rel\s*=\s*["\'](?:import|preload)["\'][^>]*/?>',
        '', html, flags=_re.IGNORECASE
    )
    # 8. Strip <object>, <embed>, <applet> — plugin execution vectors
    html = _re.sub(r'</?(?:object|embed|applet)\b[^>]*>', '', html,
                   flags=_re.IGNORECASE)
    # 9. Strip <base> tag (could redirect relative resource loads)
    html = _re.sub(r'<base\b[^>]*/?>',  '', html, flags=_re.IGNORECASE)
    return html


def sanitize_svg_content(svg_path: str) -> str:
    """
    Read SVG file, strip XXE DOCTYPE/entities and script elements.
    Returns sanitized SVG text (caller must write to a temp file).
    """
    with open(svg_path, encoding='utf-8', errors='replace') as fh:
        svg = fh.read()

    # 1. Remove DOCTYPE declaration (XXE vector)
    svg = _re.sub(r'<!DOCTYPE\b[^>]*(?:>|\[.*?\]>)', '', svg,
                  flags=_re.IGNORECASE | _re.DOTALL)
    # 2. Remove XML processing instructions that load external resources
    svg = _re.sub(r'<\?(?!xml\s)[^?]*\?>', '', svg)
    # 3. Remove <script> elements
    svg = _re.sub(r'<script\b[^>]*>.*?</script>', '', svg,
                  flags=_re.IGNORECASE | _re.DOTALL)
    svg = _re.sub(r'<script\b[^>]*/>', '', svg, flags=_re.IGNORECASE)
    # 4. Strip on* event handlers
    svg = _re.sub(
        r'''\s+on[a-z]{1,20}\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)''',
        '', svg, flags=_re.IGNORECASE
    )
    # 5. Strip javascript: hrefs / xlink:href="javascript:..."
    svg = _re.sub(r'''((?:href|xlink:href)\s*=\s*['"])\s*javascript:[^'"]*(['"])''',
                  r'\1#\2', svg, flags=_re.IGNORECASE)
    # 6. Strip <image xlink:href="file://..."> (local file read via SVG)
    svg = _re.sub(
        r'''((?:href|xlink:href)\s*=\s*['"])file://[^'"]*(['"])''',
        r'\1#\2', svg, flags=_re.IGNORECASE
    )
    return svg


def _write_sanitized_html(src_path: str, dst_path: str) -> None:
    """Read src HTML, sanitize, write to dst."""
    with open(src_path, encoding='utf-8', errors='replace') as fh:
        html = fh.read()
    with open(dst_path, 'w', encoding='utf-8') as fh:
        fh.write(sanitize_html_content(html))


# ─── Types ────────────────────────────────────────────────────────────────────

ProgressCallback = Callable[[int, str], None]  # (percent, stage)


@dataclass
class ConversionOptions:
    page_size: str = "A4"                          # "A4" | "Letter" | "Legal"
    orientation: str = "auto"                      # "portrait" | "landscape" | "auto"
    margins: dict = field(default_factory=lambda: {
        "top": 20, "bottom": 20, "left": 25, "right": 25,
    })
    image_quality: int = 150                       # dpi: 72 | 150 | 300
    embed_fonts: bool = True
    preserve_hyperlinks: bool = True
    compress_output: bool = True
    fit_mode: str = "fit"                          # images: "fit" | "stretch" | "original"
    timeout: int = 3600                            # seconds per file — real documents with heavy formatting can be
                                                    # much slower per page than plain text, so this stays generous
    # HTML-specific options
    page_numbers: bool = False                     # inject @page counter CSS
    header_text: str = ""                          # text in @top-center margin box
    footer_text: str = ""                          # text in @bottom-left margin box


@dataclass
class ConversionResult:
    success: bool
    output_path: str = ""
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    conversion_time: float = 0.0
    method_used: str = ""


# ─── Page size map (reportlab points) ─────────────────────────────────────────

_RL_PAGESIZES = {
    "A4":     (595.28, 841.89),
    "Letter": (612.0,  792.0),
    "Legal":  (612.0,  1008.0),
}

# ─── Office formats handled by LibreOffice ────────────────────────────────────

_LO_FILTER = {
    "docx": "writer_pdf_Export",
    "doc":  "writer_pdf_Export",
    "docm": "writer_pdf_Export",  # macro-enabled Word
    "odt":  "writer_pdf_Export",
    "rtf":  "writer_pdf_Export",
    "xlsx": "calc_pdf_Export",
    "xls":  "calc_pdf_Export",
    "xlsm": "calc_pdf_Export",    # macro-enabled Excel
    "ods":  "calc_pdf_Export",
    "pptx": "impress_pdf_Export",
    "ppt":  "impress_pdf_Export",
    "pptm": "impress_pdf_Export", # macro-enabled PowerPoint
    "odp":  "impress_pdf_Export",
}

_OFFICE_EXTS = set(_LO_FILTER.keys())
_IMAGE_EXTS  = {"jpg", "jpeg", "png", "gif", "bmp", "tiff", "tif", "webp", "svg"}
_HTML_EXTS   = {"html", "htm"}


# ─── Utility helpers ──────────────────────────────────────────────────────────

def _ext(path: str) -> str:
    return Path(path).suffix.lstrip(".").lower()


def _find_soffice() -> Optional[str]:
    candidates = [
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
        "/usr/bin/soffice",
        "/usr/bin/libreoffice",
        "/usr/local/bin/soffice",
        "/snap/bin/libreoffice",
        "soffice",
        "libreoffice",
    ]
    for c in candidates:
        if os.path.isfile(c):
            return c
        found = shutil.which(c)
        if found:
            return found
    return None


def _rl_pagesize(options: ConversionOptions) -> tuple[float, float]:
    """Return (width, height) in points for the given options."""
    w, h = _RL_PAGESIZES.get(options.page_size, _RL_PAGESIZES["A4"])
    if options.orientation == "landscape":
        return h, w
    return w, h


def _mm_to_pt(mm: float) -> float:
    return mm * 2.8346


def _noop(_percent: int, _stage: str) -> None:
    pass


# ═══════════════════════════════════════════════════════════════════════════════
# ConversionEngine
# ═══════════════════════════════════════════════════════════════════════════════

class ConversionEngine:
    """
    Main conversion engine.

    Usage::

        engine = ConversionEngine()
        result = engine.convert("report.docx", "report.pdf")
        if result.success:
            print(result.output_path)

    Async usage::

        result = await engine.convert_async("report.docx", "report.pdf")

    Batch::

        results = engine.convert_batch([
            ("a.docx", "a.pdf"),
            ("b.xlsx", "b.pdf"),
        ])
    """

    def __init__(self) -> None:
        self._soffice: Optional[str] = _find_soffice()
        if self._soffice:
            logger.info("LibreOffice found: %s", self._soffice)
        else:
            logger.warning("LibreOffice not found — office fallbacks will be used")

    # ──────────────────────────────────────────────────────────────────────────
    # Public API
    # ──────────────────────────────────────────────────────────────────────────

    def convert(
        self,
        input_path: str,
        output_path: str,
        options: Optional[ConversionOptions] = None,
        on_progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        """
        Convert *input_path* to PDF at *output_path*.
        Returns a :class:`ConversionResult`.
        """
        opts = options or ConversionOptions()
        t0   = time.perf_counter()
        result = ConversionResult(success=False)

        if not os.path.exists(input_path):
            result.errors.append(f"Input file not found: {input_path}")
            return result

        fmt = self._detect_format(input_path)
        logger.info("Converting '%s' [%s] → '%s'", input_path, fmt, output_path)
        on_progress(5, f"Визначено формат: {fmt.upper()}")

        try:
            os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)

            if fmt in _OFFICE_EXTS:
                result = self._convert_office(input_path, output_path, opts, on_progress)
            elif fmt == "txt":
                result = self._convert_txt(input_path, output_path, opts, on_progress)
            elif fmt == "csv":
                result = self._convert_csv(input_path, output_path, opts, on_progress)
            elif fmt in _IMAGE_EXTS:
                result = self._convert_image(input_path, output_path, opts, on_progress)
            elif fmt in _HTML_EXTS:
                result = self._convert_html(input_path, output_path, opts, on_progress)
            elif fmt == "md":
                result = self._convert_markdown(input_path, output_path, opts, on_progress)
            elif fmt == "eml":
                result = self._convert_eml(input_path, output_path, opts, on_progress)
            else:
                result.errors.append(f"Unsupported format: .{fmt}")

        except Exception as exc:
            logger.exception("Unexpected error during conversion")
            result.errors.append(f"Unexpected error: {exc}")

        result.conversion_time = round(time.perf_counter() - t0, 3)
        if result.success:
            on_progress(100, "Готово")
            logger.info(
                "Conversion successful in %.2fs via '%s'",
                result.conversion_time, result.method_used,
            )
        else:
            logger.error("Conversion failed: %s", result.errors)

        return result

    async def convert_async(
        self,
        input_path: str,
        output_path: str,
        options: Optional[ConversionOptions] = None,
        on_progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        """Async wrapper — runs blocking conversion in a thread pool."""
        loop = asyncio.get_event_loop()
        return await loop.run_in_executor(
            None,
            lambda: self.convert(input_path, output_path, options, on_progress),
        )

    def convert_batch(
        self,
        jobs: list[tuple[str, str]],
        options: Optional[ConversionOptions] = None,
        on_progress: Optional[Callable[[int, str, str], None]] = None,
    ) -> list[ConversionResult]:
        """
        Convert a list of (input_path, output_path) tuples.
        *on_progress* receives (percent, stage, current_file).
        """
        results: list[ConversionResult] = []
        total = len(jobs)
        for idx, (src, dst) in enumerate(jobs, 1):
            logger.info("[%d/%d] %s", idx, total, src)

            def _prog(pct: int, stage: str, _src: str = src, _idx: int = idx) -> None:
                overall = int((_idx - 1) / total * 100 + pct / total)
                if on_progress:
                    on_progress(overall, stage, _src)

            results.append(self.convert(src, dst, options, _prog))
        return results

    # ──────────────────────────────────────────────────────────────────────────
    # Format detection
    # ──────────────────────────────────────────────────────────────────────────

    def _detect_format(self, file_path: str) -> str:
        ext = _ext(file_path)
        # Normalise ambiguous extensions
        return {"jpeg": "jpg", "tif": "tiff", "htm": "html"}.get(ext, ext)

    # ──────────────────────────────────────────────────────────────────────────
    # Office: LibreOffice → python-docx/openpyxl fallback
    # ──────────────────────────────────────────────────────────────────────────

    def _convert_office(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback,
    ) -> ConversionResult:
        result = ConversionResult(success=False)
        fmt = self._detect_format(input_path)

        # ── Primary: LibreOffice ──────────────────────────────────────────────
        if self._soffice:
            progress(15, "LibreOffice: конвертація…")
            lo_result = self._libreoffice_fallback(
                input_path, output_path, opts, progress
            )
            if lo_result.success:
                return lo_result
            result.warnings.append(
                f"LibreOffice failed ({lo_result.errors}), trying Python fallback"
            )
            logger.warning("LibreOffice failed, trying Python fallback")

        # ── Python fallbacks per format ───────────────────────────────────────
        if fmt in {"docx", "docm"}:
            return self._convert_docx(input_path, output_path, opts, progress)
        if fmt in {"xlsx", "xlsm", "xls", "ods"}:
            return self._convert_xlsx(input_path, output_path, opts, progress)
        if fmt in {"pptx", "pptm", "ppt", "odp"}:
            result.errors.append(
                "Presentation conversion requires LibreOffice. "
                "Install it from https://www.libreoffice.org/"
            )
            return result
        # doc / rtf / odt — no good pure-Python fallback
        result.errors.append(
            f"No fallback available for .{fmt}. LibreOffice is required."
        )
        return result

    # ──────────────────────────────────────────────────────────────────────────
    # LibreOffice headless
    # ──────────────────────────────────────────────────────────────────────────

    def _libreoffice_fallback(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        result = ConversionResult(success=False, method_used="libreoffice")

        if not self._soffice:
            result.errors.append("LibreOffice not found")
            return result

        fmt        = self._detect_format(input_path)
        pdf_filter = _LO_FILTER.get(fmt, "writer_pdf_Export")
        job_dir    = tempfile.mkdtemp(prefix="pdfcraft_lo_")
        lo_profile = os.path.join(job_dir, "lo_profile")
        os.makedirs(lo_profile, exist_ok=True)

        # Copy input to job dir to avoid path issues
        safe_name  = Path(input_path).name
        local_in   = os.path.join(job_dir, safe_name)
        shutil.copy2(input_path, local_in)

        try:
            cmd = [
                self._soffice,
                f"-env:UserInstallation=file:///{lo_profile.replace(os.sep, '/')}",
                "--headless",
                "--norestore",
                "--nofirststartwizard",
                "--nologo",
                "--convert-to", f"pdf:{pdf_filter}",
                "--outdir", job_dir,
                local_in,
            ]
            progress(30, "LibreOffice: обробка документа…")
            proc = subprocess.run(
                cmd,
                capture_output=True, text=True,
                timeout=opts.timeout,
                cwd=job_dir,
            )
            progress(80, "LibreOffice: фіналізація…")

            if proc.returncode != 0:
                msg = (proc.stderr or proc.stdout or "unknown error").strip()
                result.errors.append(f"LibreOffice exit {proc.returncode}: {msg}")
                return result

            stem    = Path(safe_name).stem
            lo_pdf  = os.path.join(job_dir, f"{stem}.pdf")
            if not os.path.exists(lo_pdf):
                pdfs = [f for f in os.listdir(job_dir) if f.lower().endswith(".pdf")]
                if not pdfs:
                    result.errors.append("LibreOffice produced no PDF output")
                    return result
                lo_pdf = os.path.join(job_dir, pdfs[0])

            shutil.move(lo_pdf, output_path)
            result.success     = True
            result.output_path = output_path

        except subprocess.TimeoutExpired:
            result.errors.append(f"LibreOffice timed out after {opts.timeout}s")
        except Exception as exc:
            result.errors.append(f"LibreOffice error: {exc}")
        finally:
            shutil.rmtree(job_dir, ignore_errors=True)

        return result

    # ──────────────────────────────────────────────────────────────────────────
    # DOCX → PDF  (python-docx + reportlab fallback)
    # ──────────────────────────────────────────────────────────────────────────

    def _convert_docx(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        """
        Python-only DOCX → PDF fallback (used when LibreOffice is unavailable).

        Correctly handles:
        - Numbered lists (decimal, lowerLetter, upperLetter, lowerRoman, upperRoman)
        - Bullet lists
        - Multi-level lists with proper indentation
        - Custom start values and lvlOverride
        - Heading styles
        - Tables
        - Paragraph alignment
        """
        result = ConversionResult(success=False, method_used="python-docx+reportlab")
        try:
            from docx import Document
            from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
            from reportlab.platypus import (
                Paragraph, Spacer, Table, TableStyle, SimpleDocTemplate,
            )
            from reportlab.lib import colors
            from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_RIGHT, TA_JUSTIFY
        except ImportError as exc:
            result.errors.append(f"Missing dependency: {exc}")
            return result

        progress(20, "python-docx: читання документа…")
        try:
            doc    = Document(input_path)
            pw, ph = _rl_pagesize(opts)
            m      = opts.margins
            story  = []
            styles = getSampleStyleSheet()

            # ── Parse numbering definitions ──────────────────────────────────
            abstract_nums, nums = _parse_docx_numbering(doc)

            # num_counters[(num_id, ilvl)] = current count value
            num_counters: dict = {}

            # ── Heading style helper ─────────────────────────────────────────
            _HEADING_SIZES = {1: 20, 2: 16, 3: 14, 4: 12, 5: 11, 6: 10}

            def _base_para_style(para) -> ParagraphStyle:
                sn = (para.style.name or "")
                if sn.startswith("Heading"):
                    lvl = int(sn.split()[-1]) if sn[-1].isdigit() else 1
                    sz  = _HEADING_SIZES.get(lvl, 12)
                    return ParagraphStyle(
                        name=f"H{lvl}", parent=styles["Normal"],
                        fontSize=sz, leading=sz * 1.3,
                        spaceBefore=sz * 0.5, spaceAfter=sz * 0.25,
                        fontName="Helvetica-Bold",
                    )
                _align_map = {
                    "CENTER":  TA_CENTER,
                    "RIGHT":   TA_RIGHT,
                    "JUSTIFY": TA_JUSTIFY,
                }
                align = _align_map.get(
                    para.alignment.name if para.alignment else "", TA_LEFT
                )
                return ParagraphStyle(
                    name="body", parent=styles["Normal"],
                    fontSize=11, leading=15,
                    alignment=align, spaceBefore=2, spaceAfter=2,
                )

            def _safe_text(text: str) -> str:
                return (
                    text.replace("&", "&amp;")
                        .replace("<", "&lt;")
                        .replace(">", "&gt;")
                )

            # ── Build story ──────────────────────────────────────────────────
            progress(40, "python-docx: побудова сторінок…")

            # Map element→object for quick lookup
            para_map  = {p._element: p for p in doc.paragraphs}
            table_map = {t._element: t for t in doc.tables}

            for elem in doc.element.body:
                tag = elem.tag.split("}")[-1]

                # ── Paragraph ────────────────────────────────────────────────
                if tag == "p":
                    para_obj = para_map.get(elem)
                    if para_obj is None:
                        continue
                    text = para_obj.text
                    if not text.strip():
                        story.append(Spacer(1, 4))
                        continue

                    safe = _safe_text(text)

                    # ── Check for list numbering ──────────────────────────────
                    num_id, ilvl = _para_num_info(para_obj, abstract_nums, nums)

                    if num_id is not None:
                        abs_id     = nums[num_id]["abstractNumId"]
                        abs_levels = abstract_nums.get(abs_id, {})
                        level_info = abs_levels.get(ilvl, {"numFmt": "decimal", "start": 1})

                        # Reset deeper levels when a parent level increments
                        for k in [k for k in num_counters if k[0] == num_id and k[1] > ilvl]:
                            del num_counters[k]

                        key = (num_id, ilvl)
                        if key not in num_counters:
                            # Use startOverride if defined, else abstractNum start
                            start = nums[num_id].get("overrides", {}).get(ilvl, level_info["start"])
                            num_counters[key] = start
                        else:
                            num_counters[key] += 1

                        count    = num_counters[key]  # noqa: F841 (kept for clarity)
                        label    = _build_list_label(num_id, ilvl, num_counters, abstract_nums, nums)

                        # Indent: 6 mm per level, hanging indent for the label
                        indent_pt  = _mm_to_pt(6 * (ilvl + 1))
                        hanging_pt = _mm_to_pt(6)

                        list_style = ParagraphStyle(
                            name=f"list_{num_id}_{ilvl}",
                            parent=styles["Normal"],
                            fontSize=11, leading=15,
                            leftIndent=indent_pt,
                            firstLineIndent=-hanging_pt,
                            spaceBefore=1, spaceAfter=1,
                        )
                        bullet_text = f"{label}&nbsp; {safe}" if label else f"• {safe}"
                        story.append(Paragraph(bullet_text, list_style))

                    else:
                        # Normal / heading paragraph
                        ps = _base_para_style(para_obj)
                        story.append(Paragraph(safe, ps))

                # ── Table ─────────────────────────────────────────────────────
                elif tag == "tbl":
                    tbl_obj = table_map.get(elem)
                    if tbl_obj is None:
                        continue
                    data = [[_safe_text(c.text) for c in row.cells] for row in tbl_obj.rows]
                    if not data:
                        continue
                    col_count = max(len(r) for r in data)
                    col_w     = (
                        pw - _mm_to_pt(m["left"]) - _mm_to_pt(m["right"])
                    ) / col_count
                    tbl_style = TableStyle([
                        ("BACKGROUND",   (0, 0), (-1, 0),  colors.HexColor("#1d6340")),
                        ("TEXTCOLOR",    (0, 0), (-1, 0),  colors.white),
                        ("FONTNAME",     (0, 0), (-1, 0),  "Helvetica-Bold"),
                        ("FONTSIZE",     (0, 0), (-1, -1), 9),
                        ("ROWBACKGROUNDS",(0,1), (-1, -1),
                         [colors.HexColor("#f8fafb"), colors.white]),
                        ("GRID",         (0, 0), (-1, -1), 0.4, colors.HexColor("#cccccc")),
                        ("LEFTPADDING",  (0, 0), (-1, -1), 6),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                        ("TOPPADDING",   (0, 0), (-1, -1), 4),
                        ("BOTTOMPADDING",(0, 0), (-1, -1), 4),
                        ("VALIGN",       (0, 0), (-1, -1), "MIDDLE"),
                    ])
                    story.append(Spacer(1, 8))
                    story.append(Table(data, colWidths=[col_w] * col_count, style=tbl_style))
                    story.append(Spacer(1, 8))

            progress(75, "python-docx: генерація PDF…")
            pdf = SimpleDocTemplate(
                output_path,
                pagesize=(pw, ph),
                topMargin=_mm_to_pt(m["top"]),
                bottomMargin=_mm_to_pt(m["bottom"]),
                leftMargin=_mm_to_pt(m["left"]),
                rightMargin=_mm_to_pt(m["right"]),
            )
            pdf.build(story)

            result.success     = True
            result.output_path = output_path
            result.warnings.append(
                "python-docx fallback: images, fonts, colors and complex styles may "
                "not be fully preserved. Install LibreOffice for best results."
            )

        except Exception as exc:
            logger.exception("_convert_docx failed")
            result.errors.append(str(exc))

        return result

    # ──────────────────────────────────────────────────────────────────────────
    # XLSX → PDF  (openpyxl + reportlab fallback)
    # ──────────────────────────────────────────────────────────────────────────

    def _convert_xlsx(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        result = ConversionResult(success=False, method_used="openpyxl+reportlab")
        try:
            import openpyxl
            from reportlab.lib import colors
            from reportlab.lib.units import mm
            from reportlab.platypus import (
                SimpleDocTemplate, Table, TableStyle, Spacer, Paragraph,
            )
            from reportlab.lib.styles import getSampleStyleSheet
        except ImportError as exc:
            result.errors.append(f"Missing dependency: {exc}")
            return result

        progress(20, "openpyxl: читання таблиці…")
        try:
            wb = openpyxl.load_workbook(input_path, data_only=True)
            pw, ph = _rl_pagesize(opts)
            m      = opts.margins
            styles_rl = getSampleStyleSheet()
            story  = []

            for sheet_name in wb.sheetnames:
                ws = wb[sheet_name]
                # Skip completely empty sheets
                if ws.max_row == 0:
                    continue

                progress(35, f"openpyxl: аркуш «{sheet_name}»…")

                # Collect data + cell styles
                data: list[list[str]] = []
                bg_colors: dict[tuple[int,int], str] = {}
                font_bolds: dict[tuple[int,int], bool] = {}

                for r_idx, row in enumerate(ws.iter_rows()):
                    row_data = []
                    for c_idx, cell in enumerate(row):
                        val = cell.value
                        row_data.append("" if val is None else str(val))
                        # Background
                        if cell.fill and cell.fill.fgColor:
                            raw = cell.fill.fgColor.rgb
                            if raw and raw != "00000000":
                                bg_colors[(r_idx, c_idx)] = f"#{raw[2:]}"  # strip alpha
                        # Bold
                        if cell.font and cell.font.bold:
                            font_bolds[(r_idx, c_idx)] = True
                    data.append(row_data)

                if not data:
                    continue

                col_count = max(len(r) for r in data)
                avail_w   = pw - _mm_to_pt(m["left"]) - _mm_to_pt(m["right"])
                col_w     = avail_w / col_count if col_count else avail_w

                # Build TableStyle commands
                ts_cmds = [
                    ("FONTSIZE",     (0, 0), (-1, -1), 8),
                    ("GRID",         (0, 0), (-1, -1), 0.3, colors.HexColor("#d0d0d0")),
                    ("LEFTPADDING",  (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                    ("TOPPADDING",   (0, 0), (-1, -1), 3),
                    ("BOTTOMPADDING",(0, 0), (-1, -1), 3),
                    ("VALIGN",       (0, 0), (-1, -1), "MIDDLE"),
                    # Frozen row as header
                    ("BACKGROUND",   (0, 0), (-1, 0), colors.HexColor("#1d6340")),
                    ("TEXTCOLOR",    (0, 0), (-1, 0), colors.white),
                    ("FONTNAME",     (0, 0), (-1, 0), "Helvetica-Bold"),
                ]
                for (r, c), bg in bg_colors.items():
                    try:
                        ts_cmds.append(("BACKGROUND", (c, r), (c, r), colors.HexColor(bg)))
                    except Exception:
                        pass
                for (r, c) in font_bolds:
                    ts_cmds.append(("FONTNAME", (c, r), (c, r), "Helvetica-Bold"))

                # Sheet label
                story.append(Paragraph(
                    f"<b>{sheet_name}</b>",
                    styles_rl["Heading2"],
                ))
                story.append(Spacer(1, 4))

                tbl = Table(
                    data,
                    colWidths=[col_w] * col_count,
                    repeatRows=1,               # repeat header row on each page
                    style=TableStyle(ts_cmds),
                )
                story.append(tbl)
                story.append(Spacer(1, 20))

            if not story:
                result.errors.append("Workbook contains no data")
                return result

            progress(75, "openpyxl: генерація PDF…")
            pdf = SimpleDocTemplate(
                output_path,
                pagesize=(pw, ph),
                topMargin=_mm_to_pt(m["top"]),
                bottomMargin=_mm_to_pt(m["bottom"]),
                leftMargin=_mm_to_pt(m["left"]),
                rightMargin=_mm_to_pt(m["right"]),
            )
            pdf.build(story)

            result.success     = True
            result.output_path = output_path
            result.warnings.append(
                "openpyxl fallback: charts, conditional formatting and complex "
                "formulas are not rendered. Use LibreOffice for full fidelity."
            )

        except Exception as exc:
            logger.exception("_convert_xlsx failed")
            result.errors.append(str(exc))

        return result

    # ──────────────────────────────────────────────────────────────────────────
    # Images → PDF  (Pillow + reportlab)
    # ──────────────────────────────────────────────────────────────────────────

    def _convert_image(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        result = ConversionResult(success=False, method_used="pillow+reportlab")
        fmt = self._detect_format(input_path)

        # ── SVG: special path ─────────────────────────────────────────────────
        if fmt == "svg":
            return self._convert_svg(input_path, output_path, opts, progress)

        try:
            from PIL import Image, ExifTags
            from reportlab.lib.utils import ImageReader
            from reportlab.pdfgen import canvas as rl_canvas
        except ImportError as exc:
            result.errors.append(f"Missing dependency: {exc}")
            return result

        progress(15, "Pillow: відкриття зображення…")
        try:
            img = Image.open(input_path)

            # ── Collect all frames (multi-page TIFF / GIF) ──────────────────
            frames: list[Image.Image] = []
            try:
                while True:
                    frame = img.copy()
                    frames.append(frame)
                    img.seek(img.tell() + 1)
            except (EOFError, AttributeError):
                pass
            if not frames:
                frames = [img]

            pw, ph = _rl_pagesize(opts)
            m = opts.margins
            avail_w = pw - _mm_to_pt(m["left"]) - _mm_to_pt(m["right"])
            avail_h = ph - _mm_to_pt(m["top"])  - _mm_to_pt(m["bottom"])

            c = rl_canvas.Canvas(output_path, pagesize=(pw, ph))

            for frame_idx, frame in enumerate(frames):
                progress(
                    15 + int(frame_idx / len(frames) * 70),
                    f"Зображення: сторінка {frame_idx + 1}/{len(frames)}…",
                )

                # ── EXIF auto-rotation ────────────────────────────────────────
                frame = _exif_rotate(frame)

                # ── Convert to RGB if needed ──────────────────────────────────
                if frame.mode not in ("RGB", "RGBA", "L"):
                    frame = frame.convert("RGB")

                iw, ih = frame.size

                # ── Auto orientation detection ────────────────────────────────
                if opts.orientation == "auto":
                    if iw > ih and pw < ph:
                        c.setPageSize((ph, pw))
                        avail_w = ph - _mm_to_pt(m["left"]) - _mm_to_pt(m["right"])
                        avail_h = pw - _mm_to_pt(m["top"])  - _mm_to_pt(m["bottom"])
                        cur_pw, cur_ph = ph, pw
                    else:
                        c.setPageSize((pw, ph))
                        avail_w = pw - _mm_to_pt(m["left"]) - _mm_to_pt(m["right"])
                        avail_h = ph - _mm_to_pt(m["top"])  - _mm_to_pt(m["bottom"])
                        cur_pw, cur_ph = pw, ph
                else:
                    cur_pw, cur_ph = pw, ph

                # ── Fit mode ─────────────────────────────────────────────────
                if opts.fit_mode == "original":
                    # 1 px = 1/dpi inch = 72/dpi pt
                    dpi = opts.image_quality
                    draw_w = iw * 72.0 / dpi
                    draw_h = ih * 72.0 / dpi
                elif opts.fit_mode == "stretch":
                    draw_w = avail_w
                    draw_h = avail_h
                else:  # "fit" (default)
                    scale  = min(avail_w / iw, avail_h / ih)
                    draw_w = iw * scale
                    draw_h = ih * scale

                x = _mm_to_pt(m["left"]) + (avail_w - draw_w) / 2
                y = _mm_to_pt(m["bottom"]) + (avail_h - draw_h) / 2

                buf = BytesIO()
                save_fmt = "PNG" if frame.mode == "RGBA" else "JPEG"
                frame.save(buf, format=save_fmt, quality=95)
                buf.seek(0)
                c.drawImage(ImageReader(buf), x, y, draw_w, draw_h, mask="auto")

                if frame_idx < len(frames) - 1:
                    c.showPage()

            c.save()
            result.success     = True
            result.output_path = output_path

        except Exception as exc:
            logger.exception("_convert_image failed")
            result.errors.append(str(exc))

        return result

    def _convert_svg(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        result = ConversionResult(success=False, method_used="cairosvg")

        # ── Sanitize SVG before any processing (XXE + script injection) ─────────
        sanitized_svg_path = input_path + '.sanitized.svg'
        try:
            clean_svg = sanitize_svg_content(input_path)
            with open(sanitized_svg_path, 'w', encoding='utf-8') as _sf:
                _sf.write(clean_svg)
            svg_source = sanitized_svg_path
        except Exception:
            svg_source = input_path  # Sanitization failed — use original, log it
            logger.warning("SVG sanitization failed for %s", input_path)

        # ── Try cairosvg ──────────────────────────────────────────────────────
        try:
            import cairosvg
            progress(40, "SVG: cairosvg конвертація…")
            pw, ph = _rl_pagesize(opts)
            cairosvg.svg2pdf(
                url=svg_source,
                write_to=output_path,
                output_width=int(pw),
                output_height=int(ph),
            )
            result.success     = True
            result.output_path = output_path
            return result
        except ImportError:
            result.warnings.append("cairosvg not installed, trying Pillow+reportlab")
        except Exception as exc:
            result.warnings.append(f"cairosvg failed: {exc}, trying Pillow fallback")
        finally:
            if os.path.exists(sanitized_svg_path):
                try:
                    os.unlink(sanitized_svg_path)
                except OSError:
                    pass

        # ── Pillow rasterise fallback ─────────────────────────────────────────
        try:
            from PIL import Image
            img = Image.open(input_path)
            png_tmp = input_path + "_tmp.png"
            img.save(png_tmp, "PNG", dpi=(opts.image_quality, opts.image_quality))
            r = self._convert_image(png_tmp, output_path, opts, progress)
            os.unlink(png_tmp)
            r.method_used = "pillow-svg-raster"
            return r
        except Exception as exc:
            result.errors.append(f"SVG Pillow fallback failed: {exc}")

        # ── LibreOffice ───────────────────────────────────────────────────────
        if self._soffice:
            return self._libreoffice_fallback(input_path, output_path, opts, progress)

        result.errors.append("SVG conversion failed. Install cairosvg: pip install cairosvg")
        return result

    # ──────────────────────────────────────────────────────────────────────────
    # HTML → PDF  (Playwright → WeasyPrint → pdfkit → LibreOffice)
    # ──────────────────────────────────────────────────────────────────────────

    def _convert_html(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        result = ConversionResult(success=False, method_used="playwright")

        # ── Sanitize HTML before ANY rendering engine sees it ─────────────────
        # Creates a sanitized copy so the original file is not modified.
        sanitized_path = input_path + '.sanitized.html'
        try:
            _write_sanitized_html(input_path, sanitized_path)
            safe_input = sanitized_path
            logger.debug("HTML sanitized: %s → %s", input_path, sanitized_path)
        except Exception as _san_err:
            logger.warning("HTML sanitization failed (%s), using original", _san_err)
            safe_input = input_path

        try:
            # ── 1. Playwright (headless Chromium) ─────────────────────────────
            try:
                from playwright.sync_api import sync_playwright
                progress(20, "Рендеринг HTML…")
                with sync_playwright() as pw:
                    browser = pw.chromium.launch()
                    page = browser.new_page()
                    # Ties Playwright's load + PDF-generation timeout to the same
                    # per-file budget as the rest of the engine, so a very large
                    # HTML source (thousands of pages) gets the same headroom.
                    page.set_default_timeout(opts.timeout * 1000)
                    uri = Path(safe_input).absolute().as_uri()
                    page.goto(uri, wait_until="networkidle", timeout=opts.timeout * 1000)
                    progress(60, "Генерація PDF…")
                    m = opts.margins
                    pdf_kwargs: dict = dict(
                        path=output_path,
                        format=opts.page_size,
                        landscape=(opts.orientation == "landscape"),
                        margin={
                            "top":    f"{m['top']}mm",
                            "bottom": f"{m['bottom']}mm",
                            "left":   f"{m['left']}mm",
                            "right":  f"{m['right']}mm",
                        },
                        print_background=True,
                    )
                    has_hf = opts.header_text or opts.footer_text or opts.page_numbers
                    if has_hf:
                        pdf_kwargs["display_header_footer"] = True
                        if opts.header_text:
                            h = opts.header_text.replace("<", "&lt;").replace(">", "&gt;")
                            pdf_kwargs["header_template"] = (
                                '<div style="width:100%;text-align:center;font-size:9px;'
                                'color:#666;font-family:Arial,sans-serif;padding:0 10mm;">'
                                f'{h}</div>'
                            )
                            pdf_kwargs["margin"]["top"] = f"{m['top'] + 8}mm"
                        else:
                            pdf_kwargs["header_template"] = "<div></div>"
                        if opts.page_numbers and opts.footer_text:
                            f = opts.footer_text.replace("<", "&lt;").replace(">", "&gt;")
                            pdf_kwargs["footer_template"] = (
                                '<div style="width:100%;display:flex;'
                                'justify-content:space-between;font-size:9px;'
                                'color:#666;font-family:Arial,sans-serif;padding:0 10mm;">'
                                f'<span>{f}</span>'
                                '<span><span class="pageNumber"></span>&nbsp;/'
                                '&nbsp;<span class="totalPages"></span></span></div>'
                            )
                        elif opts.page_numbers:
                            pdf_kwargs["footer_template"] = (
                                '<div style="width:100%;text-align:center;font-size:9px;'
                                'color:#666;font-family:Arial,sans-serif;">'
                                '<span class="pageNumber"></span>&nbsp;/&nbsp;'
                                '<span class="totalPages"></span></div>'
                            )
                        elif opts.footer_text:
                            f = opts.footer_text.replace("<", "&lt;").replace(">", "&gt;")
                            pdf_kwargs["footer_template"] = (
                                '<div style="width:100%;font-size:9px;color:#666;'
                                f'font-family:Arial,sans-serif;padding:0 10mm;">{f}</div>'
                            )
                        else:
                            pdf_kwargs["footer_template"] = "<div></div>"
                        if opts.page_numbers or opts.footer_text:
                            pdf_kwargs["margin"]["bottom"] = f"{m['bottom'] + 8}mm"
                    page.pdf(**pdf_kwargs)
                    browser.close()
                result.success     = True
                result.output_path = output_path
                result.method_used = "playwright"
                return result
            except ImportError:
                logger.info("playwright not installed, trying WeasyPrint")
            except Exception as exc:
                logger.warning("Playwright HTML→PDF failed: %s", exc)
                result.warnings.append("Chromium rendering failed, trying alternative engine")

            # ── 2. WeasyPrint ─────────────────────────────────────────────────
            result.method_used = "weasyprint"
            try:
                import weasyprint
                progress(30, "Рендеринг HTML…")
                css_extra = _build_weasyprint_css(opts)
                html_doc  = weasyprint.HTML(filename=safe_input)
                css       = weasyprint.CSS(string=css_extra)
                progress(60, "Генерація PDF…")
                html_doc.write_pdf(output_path, stylesheets=[css])
                result.success     = True
                result.output_path = output_path
                result.method_used = "weasyprint"
                return result
            except ImportError:
                logger.info("WeasyPrint not installed, trying pdfkit")
            except Exception as exc:
                logger.warning("WeasyPrint HTML→PDF failed: %s", exc)
                result.warnings.append("WeasyPrint rendering failed, trying pdfkit")

            # ── 3. pdfkit / wkhtmltopdf ───────────────────────────────────────
            result.method_used = "pdfkit"
            try:
                import pdfkit
                progress(30, "Конвертація HTML…")
                m = opts.margins
                pdfkit.from_file(safe_input, output_path, options={
                    "page-size":                opts.page_size,
                    "orientation":              "Landscape" if opts.orientation == "landscape" else "Portrait",
                    "margin-top":               f"{m['top']}mm",
                    "margin-bottom":            f"{m['bottom']}mm",
                    "margin-left":              f"{m['left']}mm",
                    "margin-right":             f"{m['right']}mm",
                    "encoding":                 "UTF-8",
                    "enable-local-file-access": "",
                    "disable-javascript":       "",
                })
                result.success     = True
                result.output_path = output_path
                result.method_used = "pdfkit"
                return result
            except ImportError:
                logger.info("pdfkit not installed")
            except Exception as exc:
                logger.warning("pdfkit HTML→PDF failed: %s", exc)

            # ── 4. LibreOffice (last resort) ───────────────────────────────────
            if self._soffice:
                logger.info("Trying LibreOffice Writer for HTML")
                lo = self._libreoffice_fallback(safe_input, output_path, opts, progress)
                if lo.success:
                    lo.method_used = "libreoffice-html"
                    return lo

            result.errors.append(
                "Конвертація HTML не вдалася. "
                "Встановіть Playwright: pip install playwright && playwright install chromium"
            )
            return result

        finally:
            if os.path.exists(sanitized_path):
                try:
                    os.unlink(sanitized_path)
                except OSError:
                    pass

    # ──────────────────────────────────────────────────────────────────────────
    # Markdown → PDF  (markdown → HTML → WeasyPrint)
    # ──────────────────────────────────────────────────────────────────────────

    def _convert_markdown(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        result = ConversionResult(success=False, method_used="markdown+weasyprint")
        try:
            import markdown as md_lib
        except ImportError:
            result.errors.append("markdown library not installed: pip install markdown")
            return result

        progress(15, "Markdown: читання…")
        try:
            with open(input_path, "r", encoding="utf-8") as f:
                md_text = f.read()

            progress(30, "Markdown: конвертація в HTML…")
            html_body = md_lib.markdown(
                md_text,
                extensions=["tables", "fenced_code", "toc", "nl2br", "sane_lists"],
            )

            # Wrap in a full HTML document with print-friendly CSS
            full_html = _md_html_template(html_body, opts)

            # Save to a temp file and convert via _convert_html
            tmp = tempfile.NamedTemporaryFile(
                suffix=".html", mode="w", encoding="utf-8",
                delete=False,
            )
            tmp.write(full_html)
            tmp.close()

            try:
                r = self._convert_html(tmp.name, output_path, opts, progress)
                r.method_used = "markdown+weasyprint"
                return r
            finally:
                os.unlink(tmp.name)

        except Exception as exc:
            logger.exception("_convert_markdown failed")
            result.errors.append(str(exc))

        return result

    # ──────────────────────────────────────────────────────────────────────────
    # EML → PDF  (email stdlib + HTML rendering)
    # ──────────────────────────────────────────────────────────────────────────

    def _convert_eml(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        # Faithful port of the reference EML_to_PDF tool's "Thunderbird-style"
        # renderer (reportlab + Pillow + stdlib email parser) — see eml_to_pdf.py.
        result = ConversionResult(success=False, method_used="eml+reportlab")
        try:
            from .eml_to_pdf import parse_eml_bytes, render_emails_to_pdf
        except ImportError:
            from eml_to_pdf import parse_eml_bytes, render_emails_to_pdf

        try:
            progress(15, "EML: читання та розбір листа…")
            with open(input_path, "rb") as f:
                raw = f.read()

            email = parse_eml_bytes(raw, source_name=os.path.basename(input_path))
            if email is None:
                result.errors.append("Не вдалося розібрати .eml файл")
                return result

            progress(50, "EML: формування PDF…")
            ok = render_emails_to_pdf([email], output_path)
            if not ok:
                result.errors.append("Помилка генерації PDF")
                return result

            progress(95, "EML: готово")
            result.success     = True
            result.output_path = output_path

        except Exception as exc:
            logger.exception("_convert_eml failed")
            result.errors.append(str(exc))

        return result

    # ──────────────────────────────────────────────────────────────────────────
    # TXT → PDF  (reportlab)
    # ──────────────────────────────────────────────────────────────────────────

    def _convert_txt(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        result = ConversionResult(success=False, method_used="reportlab-txt")
        try:
            from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
            from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer
            from reportlab.lib.enums import TA_LEFT
        except ImportError as exc:
            result.errors.append(f"Missing dependency: {exc}")
            return result

        progress(20, "TXT: читання файлу…")
        try:
            for enc in ("utf-8", "utf-8-sig", "cp1251", "latin-1"):
                try:
                    with open(input_path, "r", encoding=enc) as f:
                        text = f.read()
                    break
                except UnicodeDecodeError:
                    continue
            else:
                result.errors.append("Cannot decode text file — unknown encoding")
                return result

            pw, ph = _rl_pagesize(opts)
            m      = opts.margins
            mono   = ParagraphStyle(
                "mono",
                fontName="Courier",
                fontSize=9,
                leading=13,
                alignment=TA_LEFT,
                spaceAfter=0,
                spaceBefore=0,
            )
            story  = []
            for line in text.splitlines():
                safe = (
                    line.replace("&", "&amp;")
                        .replace("<", "&lt;")
                        .replace(">", "&gt;")
                    or "&nbsp;"
                )
                story.append(Paragraph(safe, mono))

            progress(65, "TXT: генерація PDF…")
            pdf = SimpleDocTemplate(
                output_path,
                pagesize=(pw, ph),
                topMargin=_mm_to_pt(m["top"]),
                bottomMargin=_mm_to_pt(m["bottom"]),
                leftMargin=_mm_to_pt(m["left"]),
                rightMargin=_mm_to_pt(m["right"]),
            )
            pdf.build(story)
            result.success     = True
            result.output_path = output_path

        except Exception as exc:
            logger.exception("_convert_txt failed")
            result.errors.append(str(exc))

        return result

    # ──────────────────────────────────────────────────────────────────────────
    # CSV → PDF  (openpyxl / csv + reportlab)
    # ──────────────────────────────────────────────────────────────────────────

    def _convert_csv(
        self,
        input_path: str,
        output_path: str,
        opts: ConversionOptions,
        progress: ProgressCallback = _noop,
    ) -> ConversionResult:
        result = ConversionResult(success=False, method_used="csv+reportlab")
        try:
            from reportlab.lib import colors
            from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Spacer
        except ImportError as exc:
            result.errors.append(f"Missing dependency: {exc}")
            return result

        progress(20, "CSV: читання…")
        try:
            rows: list[list[str]] = []
            for enc in ("utf-8", "utf-8-sig", "cp1251", "latin-1"):
                try:
                    with open(input_path, "r", encoding=enc, newline="") as f:
                        reader = csv.reader(f, delimiter=_detect_csv_delimiter(input_path, enc))
                        rows = [r for r in reader]
                    break
                except UnicodeDecodeError:
                    continue

            if not rows:
                result.errors.append("CSV file is empty")
                return result

            pw, ph = _rl_pagesize(opts)
            m      = opts.margins
            col_count = max(len(r) for r in rows)
            col_w     = (pw - _mm_to_pt(m["left"]) - _mm_to_pt(m["right"])) / col_count

            ts = TableStyle([
                ("BACKGROUND",   (0, 0), (-1, 0), colors.HexColor("#1d6340")),
                ("TEXTCOLOR",    (0, 0), (-1, 0), colors.white),
                ("FONTNAME",     (0, 0), (-1, 0), "Helvetica-Bold"),
                ("FONTSIZE",     (0, 0), (-1, -1), 8),
                ("ROWBACKGROUNDS",(0,1),(-1,-1),[colors.HexColor("#f4f9f6"), colors.white]),
                ("GRID",         (0, 0), (-1, -1), 0.3, colors.HexColor("#cccccc")),
                ("LEFTPADDING",  (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING",   (0, 0), (-1, -1), 3),
                ("BOTTOMPADDING",(0, 0), (-1, -1), 3),
            ])

            progress(65, "CSV: генерація PDF…")
            pdf = SimpleDocTemplate(
                output_path,
                pagesize=(pw, ph),
                topMargin=_mm_to_pt(m["top"]),
                bottomMargin=_mm_to_pt(m["bottom"]),
                leftMargin=_mm_to_pt(m["left"]),
                rightMargin=_mm_to_pt(m["right"]),
            )
            pdf.build([
                Table(rows, colWidths=[col_w] * col_count, repeatRows=1, style=ts),
                Spacer(1, 10),
            ])
            result.success     = True
            result.output_path = output_path

        except Exception as exc:
            logger.exception("_convert_csv failed")
            result.errors.append(str(exc))

        return result

    # ── PDF → DOCX helpers ────────────────────────────────────────────────────

    def _is_text_pdf(self, pdf_path: str, threshold: int = 5) -> bool:
        """Return True if PDF has selectable text (even just a few words per page)."""
        try:
            import fitz
            doc = fitz.open(pdf_path)
            pages_checked = min(len(doc), 5)
            # Count non-whitespace chars; even 5 chars/page means it has text layer
            total_chars = sum(
                len(doc[i].get_text().replace('\n', '').replace(' ', ''))
                for i in range(pages_checked)
            )
            doc.close()
            return (total_chars / max(pages_checked, 1)) >= threshold
        except Exception:
            return True  # Default to text-path — pdf2docx is safer than Ollama crash

    def _pdf_to_docx_text(self, input_path, output_path, progress=_noop):
        result = ConversionResult(success=False, method_used="pdf2docx")
        try:
            from pdf2docx import Converter
            progress(20, "pdf2docx: відкриття...")
            cv = Converter(input_path)
            progress(50, "pdf2docx: конвертація...")
            cv.convert(output_path, start=0, end=None)
            cv.close()
            result.success = True
            result.output_path = output_path
        except ImportError:
            result.errors.append("Run: pip install pdf2docx")
        except Exception as exc:
            result.errors.append(str(exc))
        return result

    def _pdf_to_docx_scanned(self, input_path, output_path, progress=_noop):
        result = ConversionResult(success=False, method_used="ollama-ocr")
        try:
            import fitz, base64, requests
            from docx import Document
            from docx.shared import Pt

            OLLAMA_HOST = os.getenv("OLLAMA_BASE_URL", "http://localhost:11435")
            OCR_PROMPT = (
                "You are a precise OCR engine. Extract ALL text exactly as it appears. "
                "Preserve ALL numbers, dates, prices with 100% accuracy — never guess or round. "
                "Never add commentary. Never omit any line. Output plain text only."
            )

            try:
                resp = requests.get(f"{OLLAMA_HOST}/api/tags", timeout=5)
                models = [m["name"] for m in resp.json().get("models", [])]
            except requests.exceptions.ConnectionError:
                result.errors.append("Ollama не запущений. Відкрийте Ollama з системного трею.")
                return result

            model = (
                next((m for m in models if "olmocr2" in m.lower()), None) or
                next((m for m in models if "llama3.2-vision" in m.lower()), None) or
                (models[0] if models else None)
            )
            if not model:
                result.errors.append("Немає vision-моделі. Виконайте: ollama pull richardyoung/olmocr2:7b-q8")
                return result

            # A4 page with 25mm margins at 11pt Calibri ≈ 3500 chars capacity.
            # We scale font size proportionally so each OCR page fits exactly
            # one Word page. Clamp to [6pt, 11pt] to stay readable.
            _BASE_PT   = 11.0
            _PAGE_CHARS = 3500
            _PT_MIN    = 6.0

            from docx.oxml.ns import qn
            from docx.oxml    import OxmlElement
            from lxml         import etree

            def _set_para_font(para, pt: float):
                """Apply a direct font-size run property to every run in para."""
                from docx.shared import Pt as _Pt
                for run in para.runs:
                    run.font.size = _Pt(pt)
                # Also set paragraph-level rPr default so empty runs inherit it
                pPr = para._p.get_or_add_pPr()
                rPr = pPr.get_or_add_rPr()
                sz_elem = OxmlElement("w:sz")
                sz_elem.set(qn("w:val"), str(int(pt * 2)))  # half-points
                sz_cs = OxmlElement("w:szCs")
                sz_cs.set(qn("w:val"), str(int(pt * 2)))
                # replace existing sz/szCs if present
                for tag in ("w:sz", "w:szCs"):
                    old = rPr.find(qn(tag))
                    if old is not None:
                        rPr.remove(old)
                rPr.append(sz_elem)
                rPr.append(sz_cs)

            def _font_pt_for(text: str) -> float:
                n = len(text)
                if n == 0:
                    return _BASE_PT
                pt = _BASE_PT * _PAGE_CHARS / n
                return max(_PT_MIN, min(_BASE_PT, round(pt, 1)))

            doc_pdf = fitz.open(input_path)
            n_pages = len(doc_pdf)
            doc_word = Document()
            doc_word.styles["Normal"].font.name = "Calibri"
            doc_word.styles["Normal"].font.size = Pt(_BASE_PT)

            # Tighten page margins to 15mm all around to gain extra capacity
            from docx.shared import Mm
            for section in doc_word.sections:
                section.top_margin    = Mm(15)
                section.bottom_margin = Mm(15)
                section.left_margin   = Mm(15)
                section.right_margin  = Mm(15)

            for i in range(n_pages):
                progress(10 + int(i / n_pages * 80), f"OCR: сторінка {i+1}/{n_pages}...")
                page = doc_pdf[i]
                pix = page.get_pixmap(matrix=fitz.Matrix(300/72, 300/72), colorspace=fitz.csRGB)
                img_b64 = base64.b64encode(pix.tobytes("png")).decode()
                try:
                    r = requests.post(f"{OLLAMA_HOST}/api/chat", json={
                        "model": model,
                        "messages": [{"role": "user", "content": OCR_PROMPT, "images": [img_b64]}],
                        "stream": False,
                        "options": {"temperature": 0, "num_ctx": 8192, "num_predict": 4096},
                    }, timeout=300)
                    text = r.json()["message"]["content"].strip()
                except Exception as exc:
                    text = f"[Сторінка {i+1}: помилка — {exc}]"

                from docx.oxml import OxmlElement as _OxmlEl
                if text:
                    pt = _font_pt_for(text)
                    para = doc_word.add_paragraph(text)
                    _set_para_font(para, pt)
                    # Remove space-after so lines pack tightly
                    para.paragraph_format.space_after  = Pt(0)
                    para.paragraph_format.space_before = Pt(0)
                    para.paragraph_format.line_spacing = Pt(pt * 1.1)
                else:
                    para = doc_word.add_paragraph("")

                # Append page break as a run inside the existing paragraph —
                # avoids a separate empty paragraph that renders as a blank page.
                if i < n_pages - 1:
                    run = para.add_run()
                    br = _OxmlEl("w:br")
                    br.set(qn("w:type"), "page")
                    run._r.append(br)

            doc_pdf.close()
            doc_word.save(output_path)
            result.success = True
            result.output_path = output_path

        except ImportError as exc:
            result.errors.append(f"Missing: {exc}. Run: pip install pymupdf python-docx requests")
        except Exception as exc:
            result.errors.append(str(exc))
        return result

    def convert_pdf_to_docx(self, input_path, output_path, on_progress=_noop):
        result = ConversionResult(success=False)
        t0 = time.perf_counter()
        if not os.path.exists(input_path):
            result.errors.append("Файл не знайдено")
            return result

        on_progress(5, "Аналіз PDF...")
        has_text = self._is_text_pdf(input_path)

        if has_text:
            on_progress(10, "Текстовий PDF → pdf2docx...")
            result = self._pdf_to_docx_text(input_path, output_path, on_progress)
            if not result.success:
                # pdf2docx failed (e.g. encrypted, corrupt, too sparse) → try OCR
                logger.warning(
                    "pdf2docx failed (%s), falling back to OCR", result.errors
                )
                on_progress(30, "Помилка pdf2docx — спроба через OCR...")
                result = self._pdf_to_docx_scanned(input_path, output_path, on_progress)
        else:
            on_progress(10, "Відсканований PDF → Ollama OCR...")
            result = self._pdf_to_docx_scanned(input_path, output_path, on_progress)
            if not result.success:
                # OCR unavailable → still try pdf2docx as last resort
                logger.warning(
                    "OCR failed (%s), falling back to pdf2docx", result.errors
                )
                on_progress(60, "OCR недоступний — спроба pdf2docx...")
                result = self._pdf_to_docx_text(input_path, output_path, on_progress)

        result.conversion_time = round(time.perf_counter() - t0, 3)
        if result.success:
            on_progress(100, "Готово")
        return result


# ─── Module-level helpers ─────────────────────────────────────────────────────

def _exif_rotate(img: "Image.Image") -> "Image.Image":
    """Apply EXIF orientation so photos aren't rotated sideways."""
    try:
        from PIL import ExifTags
        exif = img._getexif()  # type: ignore[attr-defined]
        if not exif:
            return img
        orient_tag = next(
            (k for k, v in ExifTags.TAGS.items() if v == "Orientation"), None
        )
        if not orient_tag:
            return img
        orientation = exif.get(orient_tag)
        rotations = {3: 180, 6: 270, 8: 90}
        if orientation in rotations:
            return img.rotate(rotations[orientation], expand=True)
    except Exception:
        pass
    return img


def _detect_csv_delimiter(path: str, enc: str) -> str:
    """Sniff CSV delimiter (comma, semicolon, or tab)."""
    try:
        with open(path, "r", encoding=enc) as f:
            sample = f.read(4096)
        sniffer = csv.Sniffer()
        dialect = sniffer.sniff(sample, delimiters=",;\t|")
        return dialect.delimiter
    except Exception:
        return ","


def _build_weasyprint_css(opts: ConversionOptions) -> str:
    """
    Build the extra CSS injected alongside the document's own styles.
    Only @page layout rules are injected so as not to override document styles.
    """
    m = opts.margins
    size_map = {"Letter": "letter", "Legal": "legal"}
    size_str = size_map.get(opts.page_size, "A4")
    orient   = "landscape" if opts.orientation == "landscape" else "portrait"

    # ── @page margin box rules ────────────────────────────────────────────────
    page_boxes = []

    if opts.page_numbers and not opts.footer_text:
        # Page number centred at the bottom
        page_boxes.append(
            "@bottom-center { "
            "content: counter(page) \" / \" counter(pages); "
            "font-size: 9pt; color: #666; font-family: Arial, sans-serif; "
            "}"
        )
    elif opts.page_numbers and opts.footer_text:
        # Page number on the right, footer text on the left
        page_boxes.append(
            "@bottom-right { "
            "content: counter(page) \" / \" counter(pages); "
            "font-size: 9pt; color: #666; font-family: Arial, sans-serif; "
            "}"
        )

    if opts.header_text:
        safe = opts.header_text.replace("\\", "\\\\").replace('"', '\\"')
        page_boxes.append(
            f'@top-center {{ content: "{safe}"; '
            "font-size: 9pt; color: #666; font-family: Arial, sans-serif; "
            "}"
        )

    if opts.footer_text:
        safe = opts.footer_text.replace("\\", "\\\\").replace('"', '\\"')
        page_boxes.append(
            f'@bottom-left {{ content: "{safe}"; '
            "font-size: 9pt; color: #666; font-family: Arial, sans-serif; "
            "}"
        )

    # Extra top/bottom margin if header/footer boxes are active
    top_mm    = m["top"]    + (8  if opts.header_text  else 0)
    bottom_mm = m["bottom"] + (8  if opts.page_numbers or opts.footer_text else 0)

    inner = "\n        ".join(page_boxes)
    return f"""
@page {{
    size: {size_str} {orient};
    margin: {top_mm}mm {m['right']}mm {bottom_mm}mm {m['left']}mm;
    {inner}
}}
/* Sensible fallbacks that don't override author styles */
img {{ max-width: 100% !important; height: auto !important; }}
a   {{ text-decoration: underline; }}
"""


# ─── DOCX numbering helpers ───────────────────────────────────────────────────

_W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def _w(tag: str) -> str:
    return f"{{{_W}}}{tag}"


def _parse_docx_numbering(doc) -> tuple[dict, dict]:
    """
    Parse numbering.xml from an open python-docx Document.

    Returns:
        abstract_nums: { abstractNumId -> { ilvl -> {numFmt, start, lvlText} } }
        nums:          { numId -> { abstractNumId, overrides:{ilvl->start} } }
    """
    try:
        num_part = doc.part.numbering_part
        if num_part is None:
            return {}, {}
        root = num_part._element
    except Exception:
        return {}, {}

    abstract_nums: dict = {}
    for abs_num in root.findall(_w("abstractNum")):
        abs_id = abs_num.get(_w("abstractNumId"))
        levels: dict = {}
        for lvl in abs_num.findall(_w("lvl")):
            ilvl = int(lvl.get(_w("ilvl"), "0"))
            nf   = lvl.find(_w("numFmt"))
            st   = lvl.find(_w("start"))
            lt   = lvl.find(_w("lvlText"))
            levels[ilvl] = {
                "numFmt":  nf.get(_w("val"), "decimal") if nf is not None else "decimal",
                "start":   int(st.get(_w("val"), "1"))  if st is not None else 1,
                "lvlText": lt.get(_w("val"), "%1.")      if lt is not None else "%1.",
            }
        abstract_nums[abs_id] = levels

    nums: dict = {}
    for num_el in root.findall(_w("num")):
        num_id   = num_el.get(_w("numId"))
        abs_ref  = num_el.find(_w("abstractNumId"))
        abs_id   = abs_ref.get(_w("val")) if abs_ref is not None else None
        overrides: dict = {}
        for ov in num_el.findall(_w("lvlOverride")):
            ov_ilvl = int(ov.get(_w("ilvl"), "0"))
            so = ov.find(_w("startOverride"))
            if so is not None:
                overrides[ov_ilvl] = int(so.get(_w("val"), "1"))
        nums[num_id] = {"abstractNumId": abs_id, "overrides": overrides}

    return abstract_nums, nums


def _to_roman(n: int) -> str:
    vals = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1]
    syms = ["M", "CM", "D", "CD", "C", "XC", "L", "XL", "X", "IX", "V", "IV", "I"]
    out = ""
    for v, s in zip(vals, syms):
        while n >= v:
            out += s
            n -= v
    return out or "0"


def _format_single_num(num_fmt: str, count: int) -> str:
    """Format a single counter value (no suffix) per OOXML numFmt."""
    if num_fmt in ("decimal", ""):
        return str(count)
    if num_fmt == "decimalZero":
        return f"{count:02d}"
    if num_fmt in ("lowerLetter", "lowerCaseLetter"):
        return chr(96 + (count - 1) % 26 + 1)
    if num_fmt in ("upperLetter", "upperCaseLetter"):
        return chr(64 + (count - 1) % 26 + 1)
    if num_fmt in ("lowerRoman", "lowerCaseRoman"):
        return _to_roman(count).lower()
    if num_fmt in ("upperRoman", "upperCaseRoman"):
        return _to_roman(count)
    return str(count)


def _build_list_label(
    num_id: str,
    ilvl: int,
    num_counters: dict,
    abstract_nums: dict,
    nums: dict,
) -> str:
    """
    Build the display label for a list paragraph using DOCX lvlText substitution.

    The DOCX lvlText pattern uses %N (1-indexed) to reference the counter at
    level N-1. For example:
      ilvl=0  lvlText="%1."        counters {(id,0):2}        → "2."
      ilvl=1  lvlText="%1.%2."     counters {(id,0):2,(id,1):3} → "2.3."
      ilvl=2  lvlText="%1.%2.%3."  counters {…,(id,2):1}       → "2.3.1."
      ilvl=1  lvlText="Article %2" counters {(id,0):1,(id,1):4} → "Article 4"
    """
    abs_id     = nums[num_id]["abstractNumId"]
    abs_levels = abstract_nums.get(abs_id, {})
    level_info = abs_levels.get(ilvl, {})

    num_fmt  = level_info.get("numFmt",  "decimal")
    lvl_text = level_info.get("lvlText", None)

    if num_fmt == "bullet":
        return lvl_text if lvl_text else "•"
    if num_fmt == "none":
        return ""

    # Fall back to simple counter if no lvlText stored
    if not lvl_text:
        c = num_counters.get((num_id, ilvl), 1)
        suffix = ")" if num_fmt in ("lowerLetter", "lowerCaseLetter") else "."
        return _format_single_num(num_fmt, c) + suffix

    # Substitute %N placeholders (high→low to avoid "%1" matching within "%10")
    label = lvl_text
    for lvl_idx in range(8, -1, -1):
        placeholder = f"%{lvl_idx + 1}"
        if placeholder in label:
            count = num_counters.get((num_id, lvl_idx), 1)
            fmt   = abs_levels.get(lvl_idx, {}).get("numFmt", "decimal")
            label = label.replace(placeholder, _format_single_num(fmt, count))

    return label


def _para_num_info(para, abstract_nums: dict, nums: dict) -> tuple[str | None, int]:
    """
    Return (label, ilvl) for a list paragraph, or (None, 0) for normal text.
    Also updates the shared num_counters dict (passed via closure in the caller).
    """
    num_pr = para._element.find(f".//{_w('numPr')}")
    if num_pr is None:
        return None, 0
    num_id_el = num_pr.find(_w("numId"))
    ilvl_el   = num_pr.find(_w("ilvl"))
    if num_id_el is None:
        return None, 0
    num_id = num_id_el.get(_w("val"), "0")
    ilvl   = int(ilvl_el.get(_w("val"), "0")) if ilvl_el is not None else 0
    if num_id == "0" or num_id not in nums:
        return None, 0
    return num_id, ilvl


def _md_html_template(body: str, opts: ConversionOptions) -> str:
    css = _build_weasyprint_css(opts)
    return f"""<!DOCTYPE html>
<html lang="uk">
<head>
<meta charset="UTF-8">
<style>
{css}
body {{
    font-family: Arial, Helvetica, sans-serif;
    font-size: 11pt;
    line-height: 1.6;
    color: #222;
}}
h1 {{ font-size: 22pt; border-bottom: 2px solid #1d6340; padding-bottom: 4px; }}
h2 {{ font-size: 17pt; border-bottom: 1px solid #ccc; padding-bottom: 3px; }}
h3 {{ font-size: 13pt; }}
code {{ background: #f4f4f4; padding: 2px 5px; border-radius: 3px;
        font-family: monospace; font-size: 9.5pt; }}
pre  {{ background: #f4f4f4; padding: 12px; border-radius: 6px; overflow-x: auto; }}
blockquote {{ border-left: 4px solid #1d6340; margin: 0 0 0 16px;
              padding: 6px 12px; color: #555; }}
table {{ border-collapse: collapse; width: 100%; margin: 12px 0; }}
th {{ background: #1d6340; color: white; padding: 6px 10px; text-align: left; }}
td {{ border: 1px solid #ddd; padding: 5px 10px; }}
tr:nth-child(even) td {{ background: #f8fbf9; }}
a {{ color: #1d6340; }}
</style>
</head>
<body>
{body}
</body>
</html>"""
