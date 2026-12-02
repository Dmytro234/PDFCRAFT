"""
PDFCraft — PDF → HTML Converter
================================
Three conversion modes via PyMuPDF (fitz):
  precise  — pixel-perfect absolute positioning (best for print-preview)
  adaptive — reflowed paragraphs, responsive layout (best for web)
  semantic — heading detection from font sizes, clean HTML5 article
"""
from __future__ import annotations

import base64
import logging
import re
from dataclasses import dataclass, field
from io import BytesIO
from pathlib import Path

logger = logging.getLogger("pdfcraft.pdf_to_html")


# ─── Options / Result ─────────────────────────────────────────────────────────

@dataclass
class HtmlConversionOptions:
    mode: str = "adaptive"        # "precise" | "adaptive" | "semantic"
    embed_images: bool = True     # base64-inline images → single-file output
    embed_fonts: bool = False     # @font-face with base64 (future)
    image_quality: int = 85       # JPEG quality for raster bg (precise) / inline imgs
    dpi: int = 144               # render DPI for precise mode (96 | 144 | 200 | 300)
    bg_format: str = "png"       # background format for precise mode: png | jpg
    ocr: bool = False             # run OCR via ocrmypdf before extraction
    ocr_langs: str = "ukr+eng"   # Tesseract language codes
    preserve_links: bool = True   # keep <a href> for PDF link annotations
    preserve_tables: bool = True  # detect tables via pdfplumber (adaptive/semantic)


@dataclass
class HtmlConversionResult:
    success: bool
    html: str = ""
    warnings: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    stats: dict = field(default_factory=dict)


# ─── Module helpers ───────────────────────────────────────────────────────────

def _esc(text: str) -> str:
    return (text
            .replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace('"', "&quot;"))


def _raw_to_data_uri(raw: bytes, ext: str, quality: int = 85) -> str:
    if ext in ("jpeg", "jpg"):
        return f"data:image/jpeg;base64,{base64.b64encode(raw).decode()}"
    if ext == "png":
        return f"data:image/png;base64,{base64.b64encode(raw).decode()}"
    try:
        from PIL import Image
        img = Image.open(BytesIO(raw)).convert("RGB")
        buf = BytesIO()
        img.save(buf, "JPEG", quality=quality)
        return f"data:image/jpeg;base64,{base64.b64encode(buf.getvalue()).decode()}"
    except Exception:
        return ""


def _css_font_family(font_name: str) -> str:
    """Map a PDF font name to a CSS font-family declaration."""
    if not font_name:
        return "inherit"
    # Strip subset prefix like "ABCDEF+FontName"
    name = font_name.split("+", 1)[-1] if "+" in font_name else font_name
    n = name.lower()
    # Remove style suffixes so we can match the base family
    base = re.sub(
        r"[-,](bold|italic|oblique|regular|medium|light|thin|black|"
        r"condensed|narrow|extended|mt|ps|lt|bt|bd|it).*",
        "", n,
    ).strip(" -,")

    if "courier" in base or "monospac" in base or "consolat" in base:
        return "'Courier New', Courier, monospace"
    if "times" in base or "timesnewroman" in base:
        return "'Times New Roman', Times, serif"
    if "arial" in base:
        return "Arial, Helvetica, sans-serif"
    if "helvetica" in base:
        return "Helvetica, Arial, sans-serif"
    if "georgia" in base:
        return "Georgia, serif"
    if "verdana" in base:
        return "Verdana, Geneva, sans-serif"
    if "trebuchet" in base:
        return "'Trebuchet MS', Helvetica, sans-serif"
    if "calibri" in base:
        return "Calibri, Candara, Segoe, sans-serif"
    if "cambria" in base:
        return "Cambria, Georgia, serif"
    if "garamond" in base:
        return "Garamond, Georgia, serif"
    if "palatino" in base:
        return "'Palatino Linotype', Palatino, serif"
    if "tahoma" in base:
        return "Tahoma, Geneva, sans-serif"
    if "impact" in base:
        return "Impact, Charcoal, sans-serif"
    # Unknown font — use the cleaned name with a generic fallback
    clean = re.sub(r"[-,](bold|italic|regular|mt|ps|lt|bd|it).*", "", name, flags=re.IGNORECASE).strip()
    return f"'{clean}', serif"


def _bbox_overlap(r1: tuple, r2: tuple, threshold: float = 0.4) -> bool:
    ix0 = max(r1[0], r2[0]); ix1 = min(r1[2], r2[2])
    iy0 = max(r1[1], r2[1]); iy1 = min(r1[3], r2[3])
    if ix1 <= ix0 or iy1 <= iy0:
        return False
    overlap = (ix1 - ix0) * (iy1 - iy0)
    r1_area = max((r1[2] - r1[0]) * (r1[3] - r1[1]), 1)
    return overlap / r1_area > threshold


# ═══════════════════════════════════════════════════════════════════════════════

class PdfToHtmlConverter:

    def convert(self, pdf_path: str, opts: HtmlConversionOptions) -> HtmlConversionResult:
        result = HtmlConversionResult(success=False)
        try:
            import fitz
        except ImportError:
            result.errors.append("PyMuPDF not installed: pip install pymupdf")
            return result

        ocr_tmp: str | None = None
        try:
            doc = fitz.open(pdf_path)
            is_scanned = self._detect_scanned(doc)

            if is_scanned:
                if opts.ocr:
                    result.warnings.append("PDF містить скановані сторінки. OCR застосовано.")
                else:
                    result.warnings.append(
                        "PDF містить скановані сторінки без текстового шару. "
                        "Увімкніть OCR для кращого результату."
                    )

            if is_scanned and opts.ocr:
                ocr_tmp = self._run_ocr(pdf_path, opts, result)
                if ocr_tmp:
                    doc.close()
                    doc = fitz.open(ocr_tmp)

            if opts.mode == "precise":
                body, extra_css = self._mode_precise(doc, opts)
            elif opts.mode == "semantic":
                body, extra_css = self._mode_semantic(doc, opts, pdf_path)
            else:
                body, extra_css = self._mode_adaptive(doc, opts, pdf_path)

            img_count = sum(
                1 for pg in doc
                for b in pg.get_text("dict").get("blocks", [])
                if b.get("type") == 1
            )

            result.html = self._wrap(body, opts, title=Path(pdf_path).stem, extra_css=extra_css)
            result.success = True
            result.stats = {
                "pages": len(doc),
                "images": img_count,
                "ocr_used": bool(is_scanned and opts.ocr and ocr_tmp),
            }
            doc.close()

        except Exception as exc:
            logger.exception("PDF→HTML conversion failed")
            result.errors.append(str(exc))
        finally:
            if ocr_tmp:
                try:
                    import os; os.unlink(ocr_tmp)
                except OSError:
                    pass

        return result

    # ── Scanned detection ───────────────────────────────────────────────────────

    def _detect_scanned(self, doc) -> bool:
        if not doc:
            return False
        text_pages = sum(1 for pg in doc if pg.get_text("text", flags=0).strip())
        return text_pages < len(doc) * 0.3

    # ── OCR via ocrmypdf ────────────────────────────────────────────────────────

    def _run_ocr(
        self,
        pdf_path: str,
        opts: HtmlConversionOptions,
        result: HtmlConversionResult,
    ) -> str | None:
        try:
            import ocrmypdf, tempfile
            tmp = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False)
            tmp.close()
            ocrmypdf.ocr(
                pdf_path, tmp.name,
                language=opts.ocr_langs,
                skip_text=True,
                optimize=0,
            )
            return tmp.name
        except ImportError:
            result.warnings.append("ocrmypdf не встановлено, OCR пропущено")
        except Exception as exc:
            result.warnings.append(f"OCR помилка: {exc}")
        return None

    # ── Precise mode ────────────────────────────────────────────────────────────

    def _mode_precise(self, doc, opts: HtmlConversionOptions) -> tuple[str, str]:
        """
        Pixel-perfect HTML: each PDF page is rendered as a full-resolution raster
        image (preserving ALL visual elements: gradients, backgrounds, vector
        graphics, fonts) with an invisible, selectable text layer on top.

        Strategy:
          1. page.get_pixmap() → rasterise the full page at opts.dpi
          2. Embed as base64 <img> background
          3. page.get_text("dict") → extract text with exact coordinates
          4. Overlay transparent <span>s at correct positions for copy/search
          5. page.get_links() → clickable <a> anchors on top
        """
        import fitz  # guaranteed available (pymupdf in requirements.txt)

        # 1 PDF point (1/72 in) → CSS pixels at 96 DPI screen
        PT_TO_CSS = 96.0 / 72.0
        # Render multiplier: target DPI relative to PDF 72 DPI base
        zoom = max(opts.dpi, 72) / 72.0
        mat  = fitz.Matrix(zoom, zoom)

        if opts.bg_format == "jpg":
            img_ext, img_mime = "jpeg", "image/jpeg"
        else:  # png (default — lossless, best for text/gradients)
            img_ext, img_mime = "png", "image/png"

        pages: list[str] = []
        for pg_idx, page in enumerate(doc):
            rect  = page.rect
            w_css = rect.width  * PT_TO_CSS
            h_css = rect.height * PT_TO_CSS

            # ── Step 1: rasterise entire page ─────────────────────────────────
            pix = page.get_pixmap(matrix=mat, alpha=False, colorspace=fitz.csRGB)
            if img_ext == "jpeg":
                img_bytes = pix.tobytes("jpeg", jpg_quality=opts.image_quality)
            else:
                img_bytes = pix.tobytes("png")
            bg_src = f"data:{img_mime};base64,{base64.b64encode(img_bytes).decode()}"

            # ── Step 2: transparent text overlay (for selection/copy) ─────────
            d = page.get_text("dict", flags=0)
            txt_spans: list[str] = []

            for block in d.get("blocks", []):
                if block.get("type") != 0:
                    continue
                for line in block.get("lines", []):
                    for span in line.get("spans", []):
                        text = span.get("text", "")
                        if not text.strip():
                            continue
                        bbox  = span["bbox"]           # PDF points, top-left origin
                        x     = bbox[0] * PT_TO_CSS
                        y     = bbox[1] * PT_TO_CSS
                        size  = span.get("size", 10) * PT_TO_CSS
                        font  = span.get("font", "")
                        flags = span.get("flags", 0)

                        style = (
                            f"left:{x:.2f}px;top:{y:.2f}px;"
                            f"font-size:{size:.2f}px;"
                            f"font-family:{_css_font_family(font)};"
                        )
                        if flags & 16:
                            style += "font-weight:bold;"
                        if flags & 2:
                            style += "font-style:italic;"

                        txt_spans.append(f'<span style="{style}">{_esc(text)}</span>')

            # ── Step 3: clickable link overlay ────────────────────────────────
            link_html = ""
            if opts.preserve_links:
                try:
                    for lk in page.get_links():
                        uri = lk.get("uri", "")
                        if not uri:
                            continue
                        fr = lk["from"].rect
                        lx = fr[0] * PT_TO_CSS;  ly = fr[1] * PT_TO_CSS
                        lw = (fr[2] - fr[0]) * PT_TO_CSS
                        lh = (fr[3] - fr[1]) * PT_TO_CSS
                        link_html += (
                            f'<a href="{_esc(uri)}" target="_blank" rel="noopener" '
                            f'style="position:absolute;left:{lx:.1f}px;top:{ly:.1f}px;'
                            f'width:{lw:.1f}px;height:{lh:.1f}px;display:block;'
                            f'z-index:3;"></a>'
                        )
                except Exception:
                    pass

            pages.append(
                f'<div class="page" id="page{pg_idx + 1}" '
                f'style="position:relative;width:{w_css:.1f}px;height:{h_css:.1f}px;">'

                # Full-page raster — captures every visual element of the PDF
                f'<img src="{bg_src}" alt="" draggable="false" '
                f'style="position:absolute;top:0;left:0;'
                f'width:{w_css:.1f}px;height:{h_css:.1f}px;display:block;">'

                # Invisible text (colour:transparent) — selectable, searchable
                f'<div class="tl" '
                f'style="position:absolute;top:0;left:0;'
                f'width:{w_css:.1f}px;height:{h_css:.1f}px;overflow:hidden;">'
                f'{"".join(txt_spans)}'
                f'</div>'

                # Clickable link areas on top of everything
                + (f'<div class="ll" style="position:absolute;top:0;left:0;'
                   f'width:{w_css:.1f}px;height:{h_css:.1f}px;pointer-events:none;">'
                   f'<div style="position:relative;width:100%;height:100%;">'
                   f'{link_html}'
                   f'</div></div>' if link_html else "")
                + '</div>'
            )

        return "\n".join(pages), ""

    # ── Adaptive mode ───────────────────────────────────────────────────────────

    def _mode_adaptive(self, doc, opts: HtmlConversionOptions, pdf_path: str) -> tuple[str, str]:
        """
        Reflowed paragraphs with full inline CSS (font-family, size, weight,
        style, color) extracted directly from the PDF span data.
        Returns (body_html, extra_css="").
        """
        parts = []
        for pg_idx, page in enumerate(doc):
            d = page.get_text("dict", flags=0)
            links = self._page_links(page, opts)
            table_bboxes = self._pdfplumber_table_bboxes(pdf_path, pg_idx) if opts.preserve_tables else []

            page_parts = [f'<div class="page page-{pg_idx + 1}">']

            for block in d.get("blocks", []):
                if block.get("type") == 1:
                    if opts.embed_images:
                        h = self._img_block_html(block, opts)
                        if h:
                            page_parts.append(h)
                    continue

                if table_bboxes and any(
                    _bbox_overlap(tuple(block["bbox"]), tb) for tb in table_bboxes
                ):
                    continue

                h = self._text_block_html(block, links)
                if h:
                    page_parts.append(h)

            if opts.preserve_tables:
                page_parts.extend(self._pdfplumber_tables_html(pdf_path, pg_idx))

            page_parts.append("</div>")
            parts.append("\n".join(page_parts))

        return "\n".join(parts), ""

    # ── Semantic mode ───────────────────────────────────────────────────────────

    def _mode_semantic(self, doc, opts: HtmlConversionOptions, pdf_path: str) -> tuple[str, str]:
        """
        Detect headings via font-size distribution, produce HTML5 article.
        Determines the document's dominant font family and injects it into
        the body CSS so text renders with the correct typeface.
        Returns (body_html, extra_css).
        """
        # First pass: collect sizes AND font names to determine document defaults
        sizes: list[float] = []
        font_counts: dict[str, int] = {}
        for page in doc:
            d = page.get_text("dict", flags=0)
            for block in d.get("blocks", []):
                for line in block.get("lines", []):
                    for span in line.get("spans", []):
                        s = span.get("size", 0)
                        if s > 0:
                            sizes.append(s)
                        fn = span.get("font", "")
                        if fn:
                            font_counts[fn] = font_counts.get(fn, 0) + 1

        body_size = sorted(sizes)[len(sizes) // 2] if sizes else 10.0
        h1_min = body_size * 1.55
        h2_min = body_size * 1.25
        h3_min = body_size * 1.08

        # Dominant font → CSS family for the <body>
        dominant_font = max(font_counts, key=font_counts.get) if font_counts else ""
        dom_family = _css_font_family(dominant_font)
        extra_css = (
            f"body{{font-family:{dom_family};}}\n"
            f"p{{font-family:{dom_family};}}"
        ) if dominant_font else ""

        parts = ["<article>"]
        for pg_idx, page in enumerate(doc):
            d = page.get_text("dict", flags=0)
            table_bboxes = self._pdfplumber_table_bboxes(pdf_path, pg_idx) if opts.preserve_tables else []

            for block in d.get("blocks", []):
                if block.get("type") == 1:
                    if opts.embed_images:
                        h = self._img_block_html(block, opts)
                        if h:
                            parts.append(f"<figure>{h}</figure>")
                    continue

                if table_bboxes and any(
                    _bbox_overlap(tuple(block["bbox"]), tb) for tb in table_bboxes
                ):
                    continue

                spans = [
                    s for line in block.get("lines", [])
                    for s in line.get("spans", [])
                    if s.get("text", "").strip()
                ]
                if not spans:
                    continue

                text = " ".join(_esc(s["text"].strip()) for s in spans)
                if not text:
                    continue

                dom_size = max(s.get("size", body_size) for s in spans)

                if dom_size >= h1_min:
                    parts.append(f"<h1>{text}</h1>")
                elif dom_size >= h2_min:
                    parts.append(f"<h2>{text}</h2>")
                elif dom_size >= h3_min:
                    parts.append(f"<h3>{text}</h3>")
                else:
                    parts.append(f"<p>{text}</p>")

            if opts.preserve_tables:
                parts.extend(self._pdfplumber_tables_html(pdf_path, pg_idx))

        parts.append("</article>")
        return "\n".join(parts), extra_css

    # ── Per-block helpers ────────────────────────────────────────────────────────

    def _img_block_html(self, block: dict, opts: HtmlConversionOptions) -> str:
        raw = block.get("image", b"")
        ext = block.get("ext", "png")
        if not raw:
            return ""
        uri = _raw_to_data_uri(raw, ext, opts.image_quality)
        return f'<img src="{uri}" alt="" style="max-width:100%;display:block;margin:8px auto;">' if uri else ""

    def _text_block_html(self, block: dict, links: dict) -> str:
        lines_html: list[str] = []
        for line in block.get("lines", []):
            span_parts: list[str] = []
            for span in line.get("spans", []):
                text = span.get("text", "")
                if not text.strip():
                    continue

                flags  = span.get("flags", 0)
                size   = span.get("size", 10)
                color  = span.get("color", 0)
                font   = span.get("font", "")

                # Build inline CSS from PDF span properties
                style = f"font-size:{size:.1f}pt;"
                if font:
                    style += f"font-family:{_css_font_family(font)};"
                if flags & 16:
                    style += "font-weight:bold;"
                if flags & 2:
                    style += "font-style:italic;"
                if flags & 8:
                    style += "text-decoration:underline;"
                if color:
                    r = (color >> 16) & 0xFF
                    g = (color >> 8) & 0xFF
                    b = color & 0xFF
                    if (r, g, b) != (0, 0, 0):
                        style += f"color:rgb({r},{g},{b});"

                escaped = _esc(text)
                span_parts.append(f'<span style="{style}">{escaped}</span>')

            if span_parts:
                lines_html.append(" ".join(span_parts))

        if not lines_html:
            return ""
        return "<p>" + "<br>".join(lines_html) + "</p>"

    def _page_links(self, page, opts: HtmlConversionOptions) -> dict:
        if not opts.preserve_links:
            return {}
        try:
            return {
                tuple(lk["from"].rect): lk["uri"]
                for lk in page.get_links()
                if lk.get("uri")
            }
        except Exception:
            return {}

    # ── pdfplumber table helpers ─────────────────────────────────────────────────

    def _pdfplumber_table_bboxes(self, pdf_path: str, pg_idx: int) -> list[tuple]:
        try:
            import pdfplumber
            with pdfplumber.open(pdf_path) as pdf:
                if pg_idx >= len(pdf.pages):
                    return []
                tables = pdf.pages[pg_idx].find_tables()
                return [t.bbox for t in (tables or [])]
        except Exception:
            return []

    def _pdfplumber_tables_html(self, pdf_path: str, pg_idx: int) -> list[str]:
        try:
            import pdfplumber
            with pdfplumber.open(pdf_path) as pdf:
                if pg_idx >= len(pdf.pages):
                    return []
                tables = pdf.pages[pg_idx].extract_tables() or []
                result = []
                for table in tables:
                    if not table:
                        continue
                    rows = []
                    for r_idx, row in enumerate(table):
                        tag = "th" if r_idx == 0 else "td"
                        cells = "".join(
                            f'<{tag}>{_esc(str(cell or ""))}</{tag}>'
                            for cell in (row or [])
                        )
                        rows.append(f"<tr>{cells}</tr>")
                    result.append(
                        f'<table class="pdf-table">{"".join(rows)}</table>'
                    )
                return result
        except ImportError:
            pass
        except Exception as exc:
            logger.debug("pdfplumber table extraction: %s", exc)
        return []

    # ── HTML wrapper ─────────────────────────────────────────────────────────────

    def _wrap(
        self,
        body: str,
        opts: HtmlConversionOptions,
        title: str = "Document",
        extra_css: str = "",
    ) -> str:
        base_css = {
            "precise":  _CSS_PRECISE,
            "adaptive": _CSS_ADAPTIVE,
            "semantic": _CSS_SEMANTIC,
        }.get(opts.mode, _CSS_ADAPTIVE)

        # extra_css overrides base — placed after so specificity wins
        full_css = base_css + ("\n" + extra_css if extra_css.strip() else "")

        return (
            '<!DOCTYPE html>\n<html lang="uk">\n<head>\n'
            '<meta charset="UTF-8">\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
            f'<title>{_esc(title)}</title>\n'
            f'<style>{full_css}</style>\n'
            '</head>\n<body>\n'
            f'{body}\n'
            '</body>\n</html>'
        )


# ─── CSS templates ────────────────────────────────────────────────────────────

_CSS_PRECISE = """
*{box-sizing:border-box;margin:0;padding:0}
html,body{min-height:100%}
body{background:#525659;padding:20px;display:flex;flex-direction:column;align-items:center;gap:16px}
.page{position:relative;overflow:hidden;flex-shrink:0;box-shadow:0 4px 20px rgba(0,0,0,.55)}
/* Transparent text layer — invisible but selectable/searchable */
.tl{overflow:hidden}
.tl span{position:absolute;color:transparent;white-space:pre;cursor:text;
  user-select:text;-webkit-user-select:text;line-height:1;transform-origin:0 0}
/* Link layer */
.ll a{pointer-events:auto;cursor:pointer}
.ll a:hover{background:rgba(40,120,255,.18);border-radius:2px}
@media print{
  body{background:#fff;padding:0;gap:0;display:block}
  .page{box-shadow:none;margin:0 !important;page-break-after:always}
}
"""

_CSS_ADAPTIVE = """
*{box-sizing:border-box}
body{font-family:Georgia,'Times New Roman',serif;font-size:12pt;line-height:1.65;color:#1a1a1a;max-width:860px;margin:0 auto;padding:20px 40px;background:#fff}
.page{margin-bottom:48px;padding-bottom:32px;border-bottom:1px solid #ddd}
p{margin:.4em 0}
img{max-width:100%;height:auto}
table.pdf-table{border-collapse:collapse;width:100%;margin:16px 0;font-size:10pt}
table.pdf-table th{background:#2d6a4f;color:#fff;padding:6px 10px;text-align:left}
table.pdf-table td{border:1px solid #ddd;padding:5px 8px;vertical-align:top}
table.pdf-table tr:nth-child(even) td{background:#f8f9fa}
a{color:#2d6a4f}
@media(max-width:600px){body{padding:12px 16px}}
@media print{.page{border-bottom:none;page-break-after:always}}
"""

_CSS_SEMANTIC = """
*{box-sizing:border-box}
body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:11pt;line-height:1.7;color:#1a1a1a;max-width:860px;margin:0 auto;padding:32px 48px;background:#fff}
article{max-width:100%}
h1{font-size:2em;margin:1em 0 .4em;border-bottom:2px solid #2d6a4f;padding-bottom:.2em}
h2{font-size:1.5em;margin:.9em 0 .35em;color:#1d4d37}
h3{font-size:1.2em;margin:.7em 0 .3em}
p{margin:.5em 0}
figure{margin:16px 0;text-align:center}
figure img{max-width:100%;height:auto;border-radius:4px}
table.pdf-table{border-collapse:collapse;width:100%;margin:16px 0;font-size:10pt}
table.pdf-table th{background:#2d6a4f;color:#fff;padding:7px 12px;text-align:left}
table.pdf-table td{border:1px solid #ddd;padding:6px 10px;vertical-align:top}
table.pdf-table tr:nth-child(even) td{background:#f6fbf8}
a{color:#2d6a4f}
@media(max-width:640px){body{padding:16px 20px}}
@media print{body{font-size:10pt}h1{font-size:1.6em}}
"""
