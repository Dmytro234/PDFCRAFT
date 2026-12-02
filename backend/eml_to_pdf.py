"""
EML → PDF rendering — ported 1:1 from the reference EML_to_PDF.exe
(standalone eml_to_pdf tool — parser.py / utils.py / renderer.py), trimmed to the
single-file path used by the web converter (no CLI/GUI/batch/threading).

Produces a "Thunderbird-style" PDF: red dashed metadata block, quote bars,
inline images, attachment list — using ReportLab + Pillow, full Cyrillic
support via TTF font registration.
"""

import base64
import hashlib
import io
import logging
import os
import re
import xml.sax.saxutils as saxutils
from dataclasses import dataclass, field
from datetime import datetime
from email import policy
from email.header import decode_header as _decode_header
from email.message import Message
from email.utils import parsedate_to_datetime
from html import unescape as _html_unescape
from html.parser import HTMLParser
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from reportlab.lib import colors
from reportlab.lib.enums import TA_RIGHT
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    BaseDocTemplate, CondPageBreak, Flowable, Frame, HRFlowable, Image,
    PageTemplate, Paragraph, Spacer, Table, TableStyle,
)

logger = logging.getLogger("pdfcraft.eml_to_pdf")

# ===========================================================================
# ── parser.py ──────────────────────────────────────────────────────────────
# ===========================================================================

_IMAGE_EXTS = frozenset({
    ".jpg", ".jpeg", ".png", ".gif", ".webp",
    ".bmp", ".tiff", ".tif", ".heic", ".heif",
})


def _is_image_type(content_type: str, filename: str) -> bool:
    if content_type.startswith("image/"):
        return True
    if filename:
        return Path(filename).suffix.lower() in _IMAGE_EXTS
    return False


@dataclass
class ParsedEmail:
    source_file:   str = ""
    message_id:    str = ""
    from_addr:     str = ""
    to_addr:       str = ""
    cc_addr:       str = ""
    subject:       str = "(No Subject)"
    date:          Optional[datetime] = None
    date_raw:      str = ""
    date_received: Optional[datetime] = None
    body_html:     str = ""
    body_plain:    str = ""
    in_reply_to:   str = ""
    references:    List[str] = field(default_factory=list)

    inline_images: Dict[str, Tuple[bytes, str]] = field(default_factory=dict)
    image_attachments: List[Tuple[str, bytes, str]] = field(default_factory=list)
    attachments: List[Tuple[str, int]] = field(default_factory=list)


# ── Header decoding ────────────────────────────────────────────────────────

def decode_header_value(value: str) -> str:
    if not value:
        return ""
    try:
        parts = _decode_header(value)
        result = []
        for raw, charset in parts:
            if isinstance(raw, bytes):
                for enc in filter(None, [charset, "utf-8", "windows-1251", "cp1251", "latin-1"]):
                    try:
                        result.append(raw.decode(enc))
                        break
                    except (UnicodeDecodeError, LookupError):
                        continue
                else:
                    result.append(raw.decode("latin-1", errors="replace"))
            else:
                result.append(str(raw))
        return "".join(result).strip()
    except Exception as exc:
        logger.warning("Cannot decode header %r: %s", value, exc)
        return str(value)


# ── Date handling ──────────────────────────────────────────────────────────

def parse_date(date_str: str) -> Optional[datetime]:
    if not date_str:
        return None
    try:
        return parsedate_to_datetime(date_str.strip())
    except Exception:
        pass
    cleaned = re.sub(r"\s*\([^)]*\)\s*$", "", date_str.strip())
    for fmt in (
        "%a, %d %b %Y %H:%M:%S %z",
        "%d %b %Y %H:%M:%S %z",
        "%a, %d %b %Y %H:%M %z",
        "%a, %d %b %Y %H:%M:%S",
        "%d %b %Y %H:%M:%S",
    ):
        try:
            return datetime.strptime(cleaned, fmt)
        except ValueError:
            continue
    logger.warning("Cannot parse date: %r", date_str)
    return None


def format_date(dt: Optional[datetime]) -> str:
    if dt is None:
        return "Unknown"
    try:
        s = dt.strftime("%d %b %Y, %H:%M:%S %Z").strip()
        return s if s else str(dt)
    except Exception:
        return str(dt)


# ── HTML cleaning ──────────────────────────────────────────────────────────

def clean_html_for_pdf(content: str) -> str:
    content = re.sub(r"<!--\[if[^\]]*\]>.*?<!\[endif\]-->", "", content, flags=re.IGNORECASE | re.DOTALL)
    content = re.sub(r"<!--(?:StartFragment|EndFragment|.*?mso.*?)-->", "", content, flags=re.IGNORECASE | re.DOTALL)
    content = re.sub(r"<style[^>]*>.*?</style>", "", content, flags=re.IGNORECASE | re.DOTALL)
    content = re.sub(r"<script[^>]*>.*?</script>", "", content, flags=re.IGNORECASE | re.DOTALL)
    content = re.sub(r"<xml\b[^>]*>.*?</xml>", "", content, flags=re.IGNORECASE | re.DOTALL)
    content = re.sub(r"</?(?:o|v|w|m|st1):[^>]*>", "", content, flags=re.IGNORECASE)
    content = re.sub(r"<(?:o|v|w|m|st1):[^/]*/\s*>", "", content, flags=re.IGNORECASE)

    def _strip_mso_attrs(m: re.Match) -> str:
        tag = m.group(0)
        tag = re.sub(r'\s+style=["\'][^"\']*mso-[^"\']*["\']', "", tag, flags=re.IGNORECASE)
        tag = re.sub(r'\s+class=["\']Mso[^"\']*["\']', "", tag, flags=re.IGNORECASE)
        tag = re.sub(r'\s+lang=["\'][^"\']*["\']', "", tag, flags=re.IGNORECASE)
        return tag

    content = re.sub(r"<[a-zA-Z][^>]*>", _strip_mso_attrs, content)
    content = re.sub(r"<link[^>]+rel=[\"']stylesheet[\"'][^>]*/?>", "", content, flags=re.IGNORECASE)

    _BLANK_GIF = (
        "data:image/gif;base64,"
        "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"
    )

    def _neutralise_ext_src(m: re.Match) -> str:
        src = m.group(1)
        if re.match(r"https?://", src):
            return f'src="{_BLANK_GIF}"'
        return m.group(0)

    content = re.sub(r'src=["\']([^"\']*)["\']', _neutralise_ext_src, content)

    # Strip all on* event handler attributes (onerror, onload, onclick, etc.)
    content = re.sub(
        r'''\s+on[a-z]{1,20}\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)''',
        '', content, flags=re.IGNORECASE
    )
    # Strip javascript: URLs
    content = re.sub(
        r'''((?:href|src|action)\s*=\s*['"])\s*javascript:[^'"]*(['"])''',
        r'\1#\2', content, flags=re.IGNORECASE
    )
    # Strip <object> and <embed> tags entirely
    content = re.sub(r'</?(?:object|embed|applet)\b[^>]*>', '', content,
                     flags=re.IGNORECASE)
    return content


def strip_mso_artifacts(text: str) -> str:
    if not text:
        return text
    text = re.sub(r"/\*\s*Style Definitions\s*\*/.*?\}\s*", "", text, flags=re.DOTALL | re.IGNORECASE)
    text = re.sub(r"/\*[^*]*\*+(?:[^/*][^*]*\*+)*/", "", text, flags=re.DOTALL)
    text = re.sub(r"[\w\s.#*:,>+~\[\]\"'=()\-]+\{[^}]*\}", "", text, flags=re.DOTALL)
    text = re.sub(
        r"\b(?:Normal|MsoNormal)\s+\d+\s+\d+\s+(?:false|true)\s+(?:false|true)\s+(?:false|true)\b[^\n]*",
        "", text, flags=re.IGNORECASE,
    )
    text = re.sub(r"(?:mso-[\w-]+:[^;\n]+;?\s*)+", "", text, flags=re.IGNORECASE)
    text = re.sub(r"@(?:page|font-face|list)\s+[^{]*\{[^}]*\}", "", text, flags=re.IGNORECASE | re.DOTALL)
    text = re.sub(r"(?:table|p|div|span)\.Mso\w+[^\n]*", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\n{3,}", "\n\n", text)
    lines = [ln for ln in text.splitlines() if ln.strip() not in ("", "{", "}", ";")]
    return "\n".join(lines).strip()


def html_to_text(html_content: str) -> str:
    text = re.sub(r"<br\s*/?>", "\n", html_content, flags=re.IGNORECASE)
    text = re.sub(r"</?(?:p|div|tr|li|h[1-6])[^>]*>", "\n", text, flags=re.IGNORECASE)
    text = re.sub(r"<[^>]+>", "", text)
    text = _html_unescape(text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


class _StructuredExtractor(HTMLParser):
    _BLOCK = frozenset({
        "p", "div", "article", "section", "blockquote",
        "h1", "h2", "h3", "h4", "h5", "h6",
        "li", "dt", "dd", "tr", "td", "th",
        "header", "footer", "main", "nav", "aside",
        "table",
    })
    _SKIP  = frozenset({"script", "style", "head", "meta", "link"})
    _BREAK = frozenset({"br"})
    _LIST_ITEM = frozenset({"li"})
    _HEADING   = frozenset({"h1", "h2", "h3", "h4", "h5", "h6"})

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self._paragraphs: list[str] = []
        self._buf: list[str] = []
        self._skip_depth = 0
        self._in_heading = False

    def handle_starttag(self, tag, attrs):
        t = tag.lower()
        if t in self._SKIP:
            self._skip_depth += 1
            return
        if self._skip_depth:
            return
        if t in self._BLOCK:
            self._flush()
            if t in self._LIST_ITEM:
                self._buf.append("• ")
            elif t in self._HEADING:
                self._in_heading = True
        elif t in self._BREAK:
            self._buf.append("\n")

    def handle_endtag(self, tag):
        t = tag.lower()
        if t in self._SKIP:
            self._skip_depth = max(0, self._skip_depth - 1)
            return
        if self._skip_depth:
            return
        if t in self._HEADING:
            self._in_heading = False
        if t in self._BLOCK:
            self._flush()

    def handle_data(self, data):
        if not self._skip_depth:
            self._buf.append(data)

    def _flush(self):
        text = "".join(self._buf)
        self._buf.clear()
        lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in text.split("\n")]
        cleaned = "\n".join(lines).strip()
        if cleaned:
            self._paragraphs.append(cleaned)

    def get_paragraphs(self) -> list[str]:
        self._flush()
        return self._paragraphs


def html_to_paragraphs(html_content: str) -> list[str]:
    parser = _StructuredExtractor()
    try:
        parser.feed(html_content)
    except Exception:
        pass
    paragraphs = parser.get_paragraphs()
    if not paragraphs:
        fallback = html_to_text(html_content)
        paragraphs = [p for p in fallback.split("\n\n") if p.strip()]
    return paragraphs


# ── Forwarded-header / quote stripping ─────────────────────────────────────

_FROM_KW = r"(?:From|Від|От|Von|De|Da|Van|Fra)"
_DATE_KW = r"(?:Sent|Date|Дата|Відправлено|Data|Envoyé|Gesendet|Verzonden|Sendt)"
_TO_KW   = r"(?:To|Кому|Кому|An|À|Para|Aan|Til)"
_CC_KW   = r"(?:Cc|Копія|Копия|Cc)"
_SUBJ_KW = r"(?:Subject|Тема|Betreff|Sujet|Asunto|Onderwerp|Emne)"

_PLAIN_FWD_RE = re.compile(
    r"(?m)"
    r"^[ \t>|]*" + _FROM_KW + r"\s*:[ \t]*[^\n]*\n"
    r"(?:[ \t>|]*(?:" + _DATE_KW + r"|" + _TO_KW + r"|"
                      + _CC_KW + r"|" + _SUBJ_KW + r")"
    r"\s*:[ \t]*[^\n]*\n)*",
    re.IGNORECASE,
)
_PLAIN_SEP_RE = re.compile(r"(?m)^[ \t>|]*[-=_]{5,}[ \t]*\n", re.IGNORECASE)


def strip_forwarded_header_blocks(text: str) -> str:
    if not text:
        return text
    text = _PLAIN_FWD_RE.sub("", text)
    text = _PLAIN_SEP_RE.sub("", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


_HTML_FWD_PATTERNS = [
    re.compile(r"<div[^>]*style=[^>]*border(?:-top)?[^>]*solid[^>]*>.*?</div>", re.IGNORECASE | re.DOTALL),
    re.compile(r"<(?:p|div)[^>]*>\s*<b>\s*" + _FROM_KW + r"\s*:\s*</b>.*?</(?:p|div)>", re.IGNORECASE | re.DOTALL),
    re.compile(
        r"<(?:p|div)[^>]*>(?:\s*<[^>]+>)*\s*" + _FROM_KW
        + r"\s*:.*?(?:\s*<br\s*/?>|\s*</p>|\s*</div>)",
        re.IGNORECASE | re.DOTALL,
    ),
]


def strip_html_forward_headers(html: str) -> str:
    if not html:
        return html
    for pattern in _HTML_FWD_PATTERNS:
        html = pattern.sub("", html)
    return html


class _QuoteStripper(HTMLParser):
    _VOID = frozenset({
        "area", "base", "br", "col", "embed", "hr", "img", "input",
        "link", "meta", "param", "source", "track", "wbr",
    })

    def __init__(self):
        super().__init__(convert_charrefs=False)
        self._out: list = []
        self._drop = 0

    def _is_quote_root(self, tag: str, attrs: dict) -> bool:
        if tag == "blockquote":
            return True
        if tag == "div":
            cls = attrs.get("class", "")
            eid = attrs.get("id", "")
            if "gmail_quote" in cls or "yahoo_quoted" in cls:
                return True
            if eid in ("divRplyFwdMsg", "x_divRplyFwdMsg"):
                return True
        return False

    def handle_starttag(self, tag, attrs):
        attr_dict = {k: (v or "") for k, v in attrs}
        if self._drop == 0 and self._is_quote_root(tag, attr_dict):
            self._drop = 1
            return
        if self._drop > 0:
            if tag not in self._VOID:
                self._drop += 1
            return
        parts = [f"<{tag}"]
        for k, v in attrs:
            parts.append(f' {k}="{v}"' if v is not None else f" {k}")
        parts.append(">")
        self._out.append("".join(parts))

    def handle_endtag(self, tag):
        if self._drop > 0:
            if tag not in self._VOID:
                self._drop = max(0, self._drop - 1)
            return
        self._out.append(f"</{tag}>")

    def handle_data(self, data):
        if self._drop == 0:
            self._out.append(data)

    def handle_entityref(self, name):
        if self._drop == 0:
            self._out.append(f"&{name};")

    def handle_charref(self, name):
        if self._drop == 0:
            self._out.append(f"&#{name};")

    def handle_comment(self, data):
        if self._drop == 0:
            self._out.append(f"<!--{data}-->")

    def get_result(self) -> str:
        return "".join(self._out)


def strip_quoted_html(html: str) -> str:
    if not html:
        return html
    stripper = _QuoteStripper()
    try:
        stripper.feed(html)
        return stripper.get_result()
    except Exception:
        return html


_PLAIN_QUOTE_SEP_RE = re.compile(r"^[ \t]*[-_=*]{5,}[ \t]*$", re.MULTILINE)


def strip_quoted_plain(text: str) -> str:
    if not text:
        return text
    lines = text.splitlines()
    result: list = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith(">"):
            break
        if _PLAIN_QUOTE_SEP_RE.match(line):
            break
        result.append(line)
    return "\n".join(result).strip()


_ATTR_DATE_ONLY_RE = re.compile(
    r"^(\d{1,2}[./]\d{1,2}[./]\d{2,4})"
    r"(?!\s+\d{1,2}:\d{2})"
    r"(\s*,)",
    re.MULTILINE,
)


def _normalize_quote_attribution(text: str, email_date: Optional[datetime] = None) -> str:
    if not text or email_date is None:
        return text
    if not _ATTR_DATE_ONLY_RE.search(text):
        return text

    def _sub(m: re.Match) -> str:
        raw_date = m.group(1).strip()
        comma    = m.group(2)
        parsed = None
        for sep in (".", "/"):
            parts = raw_date.split(sep)
            if len(parts) == 3:
                try:
                    d, mo, y = int(parts[0]), int(parts[1]), int(parts[2])
                    if y < 100:
                        y += 2000
                    parsed = datetime(y, mo, d)
                    break
                except (ValueError, TypeError):
                    continue
        if parsed is None:
            return m.group(0)
        try:
            ed: datetime = email_date
            if ed.tzinfo is not None:
                ed = ed.astimezone().replace(tzinfo=None)
        except Exception:
            return m.group(0)
        if parsed.year == ed.year and parsed.month == ed.month and parsed.day == ed.day:
            return f"{raw_date} {ed.strftime('%H:%M')}{comma}"
        return m.group(0)

    return _ATTR_DATE_ONLY_RE.sub(_sub, text)


# ── MIME walking ───────────────────────────────────────────────────────────

def _decode_payload(part: Message) -> bytes:
    try:
        data = part.get_payload(decode=True)
        return data if data is not None else b""
    except Exception as exc:
        logger.warning("Payload decode failed: %s", exc)
        return b""


def _decode_text(data: bytes, charset: Optional[str]) -> str:
    candidates = [charset, "utf-8", "windows-1251", "cp1251", "latin-1"]
    for enc in filter(None, candidates):
        try:
            return data.decode(enc)
        except (UnicodeDecodeError, LookupError):
            continue
    return data.decode("latin-1", errors="replace")


def _walk(part: Message, result: ParsedEmail) -> None:
    maintype     = part.get_content_maintype()
    content_type = part.get_content_type()
    disposition  = (part.get("Content-Disposition") or "").lower()
    raw_cid      = (part.get("Content-ID") or "").strip()
    cid          = raw_cid.strip("<>")
    filename     = decode_header_value(part.get_filename() or "")

    if maintype == "multipart":
        sub = part.get_payload()
        if isinstance(sub, list):
            for child in sub:
                try:
                    _walk(child, result)
                except Exception as exc:
                    logger.warning("[PARSE] Skipping malformed part: %s", exc)
        return

    if _is_image_type(content_type, filename):
        raw = _decode_payload(part)
        if not raw:
            return
        if cid:
            result.inline_images[cid] = (raw, content_type)
        else:
            fname = filename or f"image.{content_type.split('/')[-1]}"
            result.image_attachments.append((fname, raw, content_type))
        return

    has_disp = "attachment" in disposition or "inline" in disposition
    if filename and has_disp:
        raw = _decode_payload(part)
        size = len(raw) if raw else 0
        result.attachments.append((filename, size))
        return

    if content_type == "text/html" and not result.body_html:
        raw = _decode_payload(part)
        if raw:
            html = _decode_text(raw, part.get_content_charset())
            html = clean_html_for_pdf(html)
            html = strip_html_forward_headers(html)
            html = strip_quoted_html(html)
            result.body_html = html
        return

    if content_type == "text/plain" and not result.body_plain:
        raw = _decode_payload(part)
        if raw:
            text = _decode_text(raw, part.get_content_charset())
            text = strip_mso_artifacts(text)
            text = strip_forwarded_header_blocks(text)
            text = strip_quoted_plain(text)
            result.body_plain = text
        return

    if cid:
        raw = _decode_payload(part)
        if raw:
            result.inline_images[cid] = (raw, content_type)


def _move_unreferenced_cid_images(result: ParsedEmail) -> None:
    if not result.inline_images:
        return

    html = result.body_html or ""
    referenced: set = set()
    for m in re.finditer(r'src=["\']cid:([^"\'>\s]+)["\']', html, re.IGNORECASE):
        cid_ref = m.group(1).strip()
        referenced.add(cid_ref)
        referenced.add(cid_ref.strip("<>"))
        referenced.add(f"<{cid_ref}>")

    unreferenced = [
        cid for cid in list(result.inline_images)
        if cid not in referenced
        and f"<{cid}>" not in referenced
        and cid.strip("<>") not in referenced
    ]

    for cid in unreferenced:
        raw_bytes, mime = result.inline_images.pop(cid)
        ext = mime.split("/")[-1] if "/" in mime else "jpg"
        if ext == "jpeg":
            ext = "jpg"
        fname = f"image_{cid[:16].replace('@', '_').replace('.', '_')}.{ext}"
        result.image_attachments.append((fname, raw_bytes, mime))

    if not result.body_html and result.inline_images:
        for cid, (raw_bytes, mime) in list(result.inline_images.items()):
            ext = mime.split("/")[-1] if "/" in mime else "jpg"
            if ext == "jpeg":
                ext = "jpg"
            fname = f"image_{cid[:16].replace('@', '_').replace('.', '_')}.{ext}"
            result.image_attachments.append((fname, raw_bytes, mime))
        result.inline_images.clear()


def parse_eml_bytes(raw_bytes: bytes, source_name: str = "") -> Optional[ParsedEmail]:
    """Parse raw .eml bytes into a ParsedEmail (in-memory variant of parser.parse_eml)."""
    if not raw_bytes:
        return None
    try:
        import email as _email
        msg = _email.message_from_bytes(raw_bytes, policy=policy.compat32)
    except Exception as exc:
        logger.error("Malformed EML %s: %s", source_name, exc)
        return None

    result = ParsedEmail(source_file=source_name)
    result.message_id = msg.get("Message-ID", "").strip()
    result.from_addr  = decode_header_value(msg.get("From", ""))
    result.to_addr    = decode_header_value(msg.get("To", ""))
    result.cc_addr    = decode_header_value(msg.get("Cc", ""))
    result.subject    = decode_header_value(msg.get("Subject", "")) or "(No Subject)"
    result.date_raw    = msg.get("Date", "")
    result.date        = parse_date(result.date_raw)
    result.in_reply_to = msg.get("In-Reply-To", "").strip()
    refs_raw           = msg.get("References", "").strip()
    result.references  = refs_raw.split() if refs_raw else []

    received_hdrs = msg.get_all("Received") or []
    if received_hdrs:
        parts = received_hdrs[0].rsplit(";", 1)
        if len(parts) == 2:
            result.date_received = parse_date(parts[1].strip())

    try:
        _walk(msg, result)
    except Exception as exc:
        logger.error("Error walking MIME parts of %s: %s", source_name, exc)

    if not result.body_html and not result.body_plain and not msg.is_multipart():
        raw = _decode_payload(msg)
        if raw:
            result.body_plain = _decode_text(raw, msg.get_content_charset())

    _move_unreferenced_cid_images(result)
    return result


# ===========================================================================
# ── renderer.py ────────────────────────────────────────────────────────────
# ===========================================================================

_AUTO_NAME_RE = re.compile(r"^image_[a-z0-9_]{1,20}\.(png|jpg|jpeg|gif|webp)$", re.IGNORECASE)


def _is_auto_generated_name(filename: str) -> bool:
    return bool(filename and _AUTO_NAME_RE.match(filename))


_FONT_CANDIDATES = {
    "Regular": [
        "C:/Windows/Fonts/arial.ttf",
        "C:/Windows/Fonts/calibri.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ],
    "Bold": [
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/calibrib.ttf",
        "C:/Windows/Fonts/segoeuib.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    ],
    "Mono": [
        "C:/Windows/Fonts/consola.ttf",
        "C:/Windows/Fonts/cour.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationMono-Regular.ttf",
    ],
}

FONT_NORMAL = "EmlNormal"
FONT_BOLD   = "EmlBold"
FONT_MONO   = "EmlMono"

_fonts_registered = False


def _register_fonts() -> None:
    global _fonts_registered
    if _fonts_registered:
        return
    _fonts_registered = True
    for style, candidates in _FONT_CANDIDATES.items():
        rl_name = {"Regular": FONT_NORMAL, "Bold": FONT_BOLD, "Mono": FONT_MONO}[style]
        for path in candidates:
            if os.path.isfile(path):
                try:
                    pdfmetrics.registerFont(TTFont(rl_name, path))
                    break
                except Exception as exc:
                    logger.debug("Cannot register %s: %s", rl_name, exc)
        else:
            logger.warning("No TTF font for %s — Cyrillic may not render", style)


def _ps(name: str, **kw) -> ParagraphStyle:
    return ParagraphStyle(name, **kw)


def _build_styles() -> dict:
    return {
        "meta_label": _ps("meta_label", fontName=FONT_BOLD, fontSize=8.5,
            textColor=colors.HexColor("#3a5a7a"), leading=13, alignment=TA_RIGHT),
        "meta_value": _ps("meta_value", fontName=FONT_NORMAL, fontSize=8.5,
            textColor=colors.HexColor("#1a1a1a"), leading=13, wordWrap="CJK"),
        "body": _ps("body", fontName=FONT_NORMAL, fontSize=10,
            textColor=colors.HexColor("#1a1a1a"), leading=15, spaceAfter=3, wordWrap="CJK"),
        "no_body": _ps("no_body", fontName=FONT_NORMAL, fontSize=9,
            textColor=colors.HexColor("#888888"), leading=13),
        "att_header": _ps("att_header", fontName=FONT_BOLD, fontSize=8.5,
            textColor=colors.HexColor("#555555"), leading=12),
        "att_row": _ps("att_row", fontName=FONT_NORMAL, fontSize=8.5,
            textColor=colors.HexColor("#1a1a1a"), leading=12, wordWrap="CJK"),
        "att_size": _ps("att_size", fontName=FONT_NORMAL, fontSize=8,
            textColor=colors.HexColor("#888888"), leading=12),
    }


_META_BORDER  = colors.HexColor("#cc0000")
_QUOTE_COLORS = [
    colors.HexColor("#0066cc"),
    colors.HexColor("#9933cc"),
    colors.HexColor("#33aa33"),
    colors.HexColor("#cc6600"),
]
_QB_BAR_W   = 2.5
_QB_BAR_GAP = 1.5
_QB_LMARGIN = 4.0
_QB_RPAD    = 6.0

_PAGE_W, _PAGE_H = A4
_MARGIN          = 20 * mm
PAGE_W_USABLE    = _PAGE_W - 2 * _MARGIN
_PAGE_H_USABLE   = _PAGE_H - 2 * _MARGIN
IMG_MAX_W        = PAGE_W_USABLE
IMG_MAX_H        = _PAGE_H_USABLE * 0.65

_ImageLabelFrame_H = 16.0


# ── Custom flowables ───────────────────────────────────────────────────────

class DashedBorderTable(Flowable):
    def __init__(self, table: Table, color=None, line_width: float = 0.5, dash: tuple = (2, 2)):
        super().__init__()
        self._table = table
        self._color = color or _META_BORDER
        self._line_width = line_width
        self._dash = list(dash)
        self._w = self._h = 0.0

    def wrap(self, avail_w, avail_h):
        self._w, self._h = self._table.wrap(avail_w, avail_h)
        self.width, self.height = self._w, self._h
        return self._w, self._h

    def split(self, avail_w, avail_h):
        return self._table.split(avail_w, avail_h)

    def draw(self):
        self._table.drawOn(self.canv, 0, 0)
        c = self.canv
        c.saveState()
        c.setStrokeColor(self._color)
        c.setLineWidth(self._line_width)
        c.setDash(self._dash)
        c.rect(0, 0, self._w, self._h, fill=0, stroke=1)
        c.restoreState()


class QuoteBlock(Flowable):
    def __init__(self, flowables: list, level: int = 1):
        super().__init__()
        self.flowables = list(flowables)
        self.level = max(1, level)
        self._heights: list = []
        self._inner_w = 0.0
        self._h = 0.0

    def _content_offset(self) -> float:
        return (_QB_LMARGIN + self.level * _QB_BAR_W
                + max(0, self.level - 1) * _QB_BAR_GAP + _QB_RPAD)

    def wrap(self, avail_w, avail_h):
        self._inner_w = max(10.0, avail_w - self._content_offset())
        self._heights = []
        h_total = 0.0
        for f in self.flowables:
            _, h = f.wrap(self._inner_w, avail_h)
            self._heights.append(h)
            h_total += h
        self._h = h_total
        self.width, self.height = avail_w, h_total
        return avail_w, h_total

    def split(self, avail_w, avail_h):
        if avail_h <= 0 or not self.flowables:
            return []
        inner_w = max(10.0, avail_w - self._content_offset())
        first: list = []
        remaining = avail_h
        for i, f in enumerate(self.flowables):
            _, h = f.wrap(inner_w, avail_h)
            if remaining >= h:
                first.append(f)
                remaining -= h
            else:
                parts = f.split(inner_w, remaining)
                if len(parts) >= 2:
                    first.append(parts[0])
                    rest = list(parts[1:]) + list(self.flowables[i + 1:])
                else:
                    rest = list(self.flowables[i:])
                if not first:
                    return []
                result = [QuoteBlock(first, self.level)]
                if rest:
                    result.append(QuoteBlock(rest, self.level))
                return result
        return [self]

    def draw(self):
        c = self.canv
        c.saveState()
        for i in range(self.level):
            bar_x = _QB_LMARGIN + i * (_QB_BAR_W + _QB_BAR_GAP)
            c.setFillColor(_QUOTE_COLORS[i % len(_QUOTE_COLORS)])
            c.rect(bar_x, 0, _QB_BAR_W, self._h, fill=1, stroke=0)
        c.restoreState()
        offset = self._content_offset()
        curr_y = self._h
        for f, h in zip(self.flowables, self._heights):
            curr_y -= h
            f.drawOn(c, offset, curr_y)


class ImageLabelFrame(Flowable):
    _H = _ImageLabelFrame_H

    def __init__(self, text: str, img_width: float):
        super().__init__()
        self._text = text
        self._img_w = img_width
        self._actual_w = img_width

    def wrap(self, avail_w, avail_h):
        self._actual_w = min(self._img_w, avail_w)
        return self._actual_w, self._H

    def draw(self):
        c = self.canv
        c.saveState()
        c.setStrokeColor(colors.HexColor("#888888"))
        c.setLineWidth(0.5)
        c.setFillColor(colors.white)
        c.rect(0, 0, self._actual_w, self._H, fill=1, stroke=1)
        c.setFillColor(colors.black)
        c.setFont(FONT_NORMAL, 8)
        c.drawString(6, (self._H - 8) / 2.0, self._text)
        c.restoreState()


# ── Text helpers ───────────────────────────────────────────────────────────

def _esc(text: str) -> str:
    return saxutils.escape(str(text or ""))


def _safe_para(markup: str, style: ParagraphStyle) -> Paragraph:
    markup = re.sub(r"&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-fA-F]+);)", "&amp;", markup)
    try:
        return Paragraph(markup, style)
    except Exception:
        return Paragraph(_esc(re.sub(r"<[^>]+>", "", markup)), style)


# ── Image helpers ──────────────────────────────────────────────────────────

def _normalize_image(source, label: str = "") -> Optional[Tuple[io.BytesIO, int, int]]:
    try:
        from PIL import Image as PilImage, ImageOps
        PilImage.MAX_IMAGE_PIXELS = None  # large legitimate scans/photos shouldn't raise DecompressionBombError
    except ImportError:
        logger.warning("[IMG] Pillow not installed — images will be skipped")
        return None
    try:
        if isinstance(source, (bytes, bytearray)):
            pil_img = PilImage.open(io.BytesIO(source))
        elif isinstance(source, io.BytesIO):
            source.seek(0)
            pil_img = PilImage.open(source)
        else:
            pil_img = PilImage.open(str(source))

        if getattr(pil_img, "n_frames", 1) > 1:
            pil_img.seek(0)

        pil_img = ImageOps.exif_transpose(pil_img)
        orig_w, orig_h = pil_img.size

        if pil_img.mode in ("RGBA", "LA"):
            bg = PilImage.new("RGB", pil_img.size, (255, 255, 255))
            bg.paste(pil_img, mask=pil_img.split()[-1])
            pil_img = bg
        elif pil_img.mode == "PA":
            pil_img = pil_img.convert("RGBA")
            bg = PilImage.new("RGB", pil_img.size, (255, 255, 255))
            bg.paste(pil_img, mask=pil_img.split()[-1])
            pil_img = bg
        elif pil_img.mode not in ("RGB", "L"):
            pil_img = pil_img.convert("RGB")

        buf = io.BytesIO()
        pil_img.save(buf, format="JPEG", quality=88)
        buf.seek(0)
        return buf, orig_w, orig_h
    except Exception as exc:
        logger.warning("[IMG] Cannot normalize %s: %s", label or "image", exc)
        return None


def _fit_image_to_page(source, max_w: float, max_h: float, label: str = "") -> Optional[Image]:
    result = _normalize_image(source, label)
    if result is None:
        return None
    buf, orig_w, orig_h = result
    scale = min(max_w / orig_w, max_h / orig_h, 1.0)
    img = Image(buf, width=orig_w * scale, height=orig_h * scale)
    img.hAlign = "LEFT"
    return img


def _render_inline_image(fname: str, data: bytes, max_w: float = 0.0, show_label: bool = True, S: dict = None) -> list:
    mw = max_w or IMG_MAX_W
    img = _fit_image_to_page(data, mw, IMG_MAX_H, label=fname)
    if img is None:
        if show_label:
            return [_safe_para(_esc(f"[Не вдалося відобразити: {fname}]"), S["no_body"]), Spacer(1, 4)]
        return []
    label_h = _ImageLabelFrame_H if show_label else 0.0
    min_space = img.drawHeight + label_h + 6 + 8 + 20
    result = [CondPageBreak(min_space), Spacer(1, 6)]
    if show_label:
        result.append(ImageLabelFrame(fname, img.drawWidth))
    result += [img, Spacer(1, 8)]
    return result


def _embed_cid(html: str, inline_images: dict) -> str:
    def _replace(m: re.Match) -> str:
        cid = m.group(1).strip()
        for key, (data, mime) in inline_images.items():
            if key == cid or key.strip("<>") == cid or cid.strip("<>") == key:
                b64 = base64.b64encode(data).decode("ascii")
                return f'src="data:{mime};base64,{b64}"'
        return 'src=""'
    return re.sub(r'src=["\']cid:([^"\']+)["\']', _replace, html)


def _split_at_blockquotes(html: str) -> list:
    result, pos, depth, quote_start = [], 0, 0, -1
    for m in re.finditer(r"<(/?)blockquote(?:\s[^>]*)?>", html, re.IGNORECASE):
        is_close = bool(m.group(1))
        if not is_close:
            if depth == 0:
                before = html[pos:m.start()]
                if before.strip():
                    result.append(("text", before))
                quote_start = m.end()
            depth += 1
        else:
            if depth > 0:
                depth -= 1
            if depth == 0 and quote_start != -1:
                content = html[quote_start:m.start()]
                if content.strip():
                    result.append(("quote", content))
                pos, quote_start = m.end(), -1
    tail = html[pos:]
    if tail.strip():
        result.append(("text", tail))
    return result


def _html_text_chunk_to_paras(html: str, S: dict) -> list:
    result = []
    for para in html_to_paragraphs(html):
        if not para.strip():
            result.append(Spacer(1, 4))
            continue
        text = " ".join(ln for ln in para.splitlines() if ln)
        if text:
            result.append(_safe_para(_esc(text), S["body"]))
            result.append(Spacer(1, 3))
    return result


def _img_perceptual_hash(data: bytes) -> str | None:
    try:
        from PIL import Image as _PilImage
        img = _PilImage.open(io.BytesIO(data))
        img.load()
        small = img.convert("RGB").resize((16, 16), _PilImage.LANCZOS).convert("L")
        return hashlib.md5(small.tobytes()).hexdigest()
    except Exception:
        return None


def _maybe_add_image(flowables: list, data: bytes, filename: str, img_state: dict,
                      show_label: bool = True, max_w: float = 0.0, S: dict = None) -> None:
    h = _img_perceptual_hash(data)
    if h is not None and h == img_state.get("last_img_hash"):
        return
    rendered = _render_inline_image(filename, data, max_w=max_w, show_label=show_label, S=S)
    flowables.extend(rendered)
    if h is not None and rendered:
        img_state["last_img_hash"] = h


_STRIP_TAGS_RE = re.compile(r"<[^>]+")


def _has_significant_text(html_chunk: str, min_len: int = 20) -> bool:
    return len(_STRIP_TAGS_RE.sub("", html_chunk).strip()) >= min_len


def _html_chunk_with_images(html: str, state: dict, S: dict) -> list:
    flowables = []
    img_pat = re.compile(r'<img[^>]+src=["\']data:([^;]+);base64,([^"\']+)["\'][^>]*/?>', re.IGNORECASE)
    pos = 0
    for m in img_pat.finditer(html):
        before = html[pos:m.start()]
        if before.strip():
            flowables.extend(_html_text_chunk_to_paras(before, S))
            if _has_significant_text(before):
                state["last_img_hash"] = None
        mime = m.group(1)
        b64 = m.group(2).replace("\n", "").replace("\r", "").replace(" ", "")
        try:
            raw = base64.b64decode(b64)
            ext = mime.split("/")[-1]
            if ext == "jpeg":
                ext = "jpg"
            _maybe_add_image(flowables, raw, f"inline_image.{ext}", state, show_label=False, S=S)
        except Exception as exc:
            logger.debug("[IMG] Cannot decode inline image: %s", exc)
        pos = m.end()
    tail = html[pos:]
    if tail.strip():
        flowables.extend(_html_text_chunk_to_paras(tail, S))
        if _has_significant_text(tail):
            state["last_img_hash"] = None
    return flowables


def _html_recurse(html: str, level: int, state: dict, S: dict) -> list:
    flowables = []
    for kind, content in _split_at_blockquotes(html):
        if kind == "text":
            flowables.extend(_html_chunk_with_images(content, state, S))
        elif kind == "quote":
            inner = _html_recurse(content, level + 1, state, S)
            if inner:
                flowables.append(QuoteBlock(inner, level + 1))
    return flowables


def _html_to_flowables(html: str, inline_images: dict, image_attachments: list, img_state: dict, S: dict) -> list:
    if inline_images:
        html = _embed_cid(html, inline_images)
    result = _html_recurse(html, 0, img_state, S)
    for fname, data, _mime in image_attachments:
        _maybe_add_image(result, data, fname, img_state, show_label=not _is_auto_generated_name(fname), S=S)
    return result or [Paragraph("<i>(Тіло листа відсутнє)</i>", S["no_body"])]


def _plain_to_flowables(text: str, image_attachments: list, img_state: dict, S: dict) -> list:
    img_by_name = {fname: (data, mime) for fname, data, mime in image_attachments}
    rendered_images: set = set()
    flowables: list = []

    parsed: list = []
    for raw_line in text.splitlines():
        stripped = raw_line.strip()
        if not stripped:
            parsed.append((0, None))
            continue
        temp, level = stripped, 0
        while temp.startswith(">"):
            level += 1
            temp = temp[1:].lstrip()
        parsed.append((level, temp.strip()))

    current_level = None
    current_lines: list = []

    def _flush():
        nonlocal current_level, current_lines
        if not current_lines:
            return
        joined = " ".join(current_lines)
        para = _safe_para(_esc(joined), S["body"])
        lv = current_level or 0
        if lv > 0:
            flowables.append(QuoteBlock([para], lv))
        else:
            flowables.append(para)
        if len(joined.strip()) >= 20:
            img_state["last_img_hash"] = None
        current_lines = []
        current_level = None

    for level, content in parsed:
        if content is None:
            _flush()
            flowables.append(Spacer(1, 5))
            continue
        if content in img_by_name and content not in rendered_images:
            _flush()
            rendered_images.add(content)
            data, _mime = img_by_name[content]
            img_fl: list = []
            _maybe_add_image(img_fl, data, content, img_state, show_label=not _is_auto_generated_name(content), S=S)
            if img_fl:
                if level > 0:
                    flowables.append(QuoteBlock(img_fl, level))
                else:
                    flowables.extend(img_fl)
            continue
        if level != current_level:
            _flush()
            current_level = level
        current_lines.append(content)
    _flush()

    for fname, data, _mime in image_attachments:
        if fname not in rendered_images:
            _maybe_add_image(flowables, data, fname, img_state, show_label=not _is_auto_generated_name(fname), S=S)

    return flowables or [Paragraph("<i>(Тіло листа відсутнє)</i>", S["no_body"])]


def _meta_block_flowables(em: ParsedEmail, S: dict) -> list:
    date_str = format_date(em.date) if em.date else (em.date_raw or "Unknown")
    rows = [
        ("Тема:", em.subject),
        ("Дата:", date_str),
        ("Від:",  em.from_addr),
        ("Кому:", em.to_addr),
    ]
    if em.cc_addr:
        rows.append(("Копія:", em.cc_addr))

    meta_w  = PAGE_W_USABLE * 0.65
    label_w = 18 * mm
    value_w = meta_w - label_w

    table = Table(
        [[Paragraph(label, S["meta_label"]), Paragraph(_esc(value), S["meta_value"])] for label, value in rows],
        colWidths=[label_w, value_w],
        splitByRow=True,
        style=TableStyle([
            ("BACKGROUND",    (0, 0), (-1, -1), colors.white),
            ("TOPPADDING",    (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
            ("LEFTPADDING",   (0, 0), (-1, -1), 6),
            ("RIGHTPADDING",  (0, 0), (-1, -1), 6),
            ("ALIGN",         (0, 0), (0, -1),  "RIGHT"),
            ("VALIGN",        (0, 0), (-1, -1), "TOP"),
        ]),
    )
    return [
        CondPageBreak(100),
        DashedBorderTable(table, _META_BORDER, line_width=0.5, dash=(2, 2)),
        Spacer(1, 14),
    ]


def _fmt_size(n: int) -> str:
    if n >= 1_048_576:
        return f"{n / 1_048_576:.1f} MB"
    if n >= 1_024:
        return f"{n // 1_024} KB"
    return f"{n} B"


def _attachments_list_flowables(em: ParsedEmail, S: dict) -> list:
    entries: list[tuple[str, int]] = list(em.attachments)
    for fname, data, _mime in em.image_attachments:
        if not _is_auto_generated_name(fname):
            entries.append((fname, len(data)))
    if not entries:
        return []

    items: list = [
        Spacer(1, 10),
        HRFlowable(width="100%", thickness=0.5, color=colors.HexColor("#cccccc"), spaceAfter=4),
        Paragraph(f"Вкладення ({len(entries)}):", S["att_header"]),
        Spacer(1, 3),
    ]
    col_name = PAGE_W_USABLE * 0.75
    col_size = PAGE_W_USABLE - col_name
    rows = [[Paragraph(_esc(fname), S["att_row"]), Paragraph(_esc(_fmt_size(size)), S["att_size"])]
            for fname, size in entries]
    tbl = Table(
        rows, colWidths=[col_name, col_size], splitByRow=True,
        style=TableStyle([
            ("TOPPADDING",    (0, 0), (-1, -1), 2),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
            ("LEFTPADDING",   (0, 0), (-1, -1), 0),
            ("RIGHTPADDING",  (0, 0), (-1, -1), 4),
            ("VALIGN",        (0, 0), (-1, -1), "TOP"),
            ("ALIGN",         (1, 0), (1, -1),  "RIGHT"),
            ("ROWBACKGROUNDS", (0, 0), (-1, -1), [colors.white, colors.HexColor("#f5f5f5")]),
        ]),
    )
    items.append(tbl)
    items.append(Spacer(1, 6))
    return items


def _email_flowables(em: ParsedEmail, S: dict, img_state: dict) -> list:
    items: list = []
    items.extend(_meta_block_flowables(em, S))

    if em.body_html:
        items.extend(_html_to_flowables(em.body_html, em.inline_images, em.image_attachments, img_state, S))
    elif em.body_plain:
        plain = _normalize_quote_attribution(em.body_plain, em.date)
        items.extend(_plain_to_flowables(plain, em.image_attachments, img_state, S))
    else:
        items.append(Paragraph("<i>(Тіло листа відсутнє)</i>", S["no_body"]))

    items.extend(_attachments_list_flowables(em, S))
    items.append(Spacer(1, 6))
    return items


def _make_doc(output_path: str) -> BaseDocTemplate:
    PAGE_W, PAGE_H = A4
    ML = MR = MT = MB = 20 * mm
    frame = Frame(ML, MB, PAGE_W - ML - MR, PAGE_H - MT - MB, id="main")
    tmpl  = PageTemplate(id="main", frames=[frame])
    return BaseDocTemplate(
        output_path, pagesize=A4,
        leftMargin=ML, rightMargin=MR, topMargin=MT, bottomMargin=MB,
        pageTemplates=[tmpl],
    )


# ── Public API ─────────────────────────────────────────────────────────────

def render_emails_to_pdf(emails: List[ParsedEmail], output_path: str) -> bool:
    """Render one or more ParsedEmail into a single Thunderbird-style PDF."""
    if not emails:
        logger.error("No emails to render.")
        return False

    _register_fonts()
    S = _build_styles()

    try:
        doc = _make_doc(output_path)
        story: list = []
        img_state = {"last_img_hash": None}

        rendered = 0
        for i, em in enumerate(emails):
            try:
                flowables = _email_flowables(em, S, img_state)
            except Exception as exc:
                logger.warning("Skipping email %r — render error: %s", em.subject, exc, exc_info=True)
                continue
            if rendered > 0:
                story.append(Spacer(1, 20))
            story.extend(flowables)
            rendered += 1

        if not story:
            logger.error("No emails could be rendered into the PDF.")
            return False

        doc.build(story)
        return True
    except Exception as exc:
        logger.error("ReportLab rendering failed: %s", exc, exc_info=True)
        return False


# ===========================================================================
# ── main.py — merge logic (dedupe / thread / filter / sort) ───────────────
# ===========================================================================

def deduplicate_emails(emails: List[ParsedEmail]) -> List[ParsedEmail]:
    """Remove duplicate emails by Message-ID; fallback key: from+subject+date."""
    seen: set = set()
    result: List[ParsedEmail] = []
    for em in emails:
        key = em.message_id.strip("<>").strip() if em.message_id else ""
        if not key:
            key = f"{em.from_addr}|{em.subject}|{em.date_raw}"
        if key not in seen:
            seen.add(key)
            result.append(em)
        else:
            logger.info("Duplicate removed: %s", em.source_file)
    return result


_THREAD_PREFIX_RE = re.compile(
    r"^(?:Re|RE|Fwd|FWD|AW|Відп|Пн|Fw|SV|VS|ΑΠ|ENC|RES|R)\s*(?:\[\d+\])?\s*:\s*",
    re.IGNORECASE,
)


def _normalize_thread_subject(subject: str) -> str:
    s = subject.strip()
    while True:
        new_s = _THREAD_PREFIX_RE.sub("", s).strip()
        if new_s == s:
            break
        s = new_s
    return s.lower()


def keep_thread_latest(emails: List[ParsedEmail]) -> List[ParsedEmail]:
    """Group emails into conversation threads (subject + Message-ID/References/
    In-Reply-To via union-find) and keep only the most recent message per thread."""

    def _dt(d):
        if d is None:
            return datetime.min
        try:
            return d.astimezone().replace(tzinfo=None) if d.tzinfo else d
        except Exception:
            return datetime.min

    n = len(emails)
    parent = list(range(n))

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[rb] = ra

    subj_index: dict = {}
    for i, em in enumerate(emails):
        key = _normalize_thread_subject(em.subject)
        if key in subj_index:
            union(i, subj_index[key])
        else:
            subj_index[key] = i

    mid_index: dict = {}
    for i, em in enumerate(emails):
        if em.message_id:
            mid_clean = em.message_id.strip("<>").strip()
            if mid_clean:
                mid_index[mid_clean] = i

    for i, em in enumerate(emails):
        for ref_raw in ([em.in_reply_to] if em.in_reply_to else []) + em.references:
            ref = ref_raw.strip("<>").strip()
            if ref and ref in mid_index:
                union(i, mid_index[ref])

    groups: dict = {}
    for i, em in enumerate(emails):
        root = find(i)
        if root not in groups or _dt(em.date) > _dt(groups[root].date):
            groups[root] = em

    kept = list(groups.values())
    removed = n - len(kept)
    if removed:
        logger.info("Thread grouping: kept %d email(s), removed %d older message(s)", len(kept), removed)
    return kept


def _dt_norm(d):
    if d is None:
        return datetime.min
    try:
        from datetime import timezone as _tz
        return d.astimezone(_tz.utc).replace(tzinfo=None) if d.tzinfo else d
    except Exception:
        return datetime.min


def _date_sort_key(dt: datetime) -> tuple:
    if dt == datetime.min:
        return (-9999, 0)
    return (-(dt.year * 10000 + dt.month * 100 + dt.day),
            -(dt.hour * 3600 + dt.minute * 60 + dt.second))


_SORT_KEYS = {
    "subject": lambda e: e.subject.lower(),
    "sender":  lambda e: e.from_addr.lower(),
}


def sort_emails(emails: List[ParsedEmail], sort_by: str = "date") -> List[ParsedEmail]:
    if sort_by == "none":
        return emails
    if sort_by in ("date", "received"):
        def _key(e: ParsedEmail) -> tuple:
            raw = e.date if sort_by == "date" else (e.date_received or e.date)
            return _date_sort_key(_dt_norm(raw))
        return sorted(emails, key=_key)
    key = _SORT_KEYS.get(sort_by)
    return sorted(emails, key=key) if key else emails


def merge_eml_files_to_pdf(
    input_paths: List[str],
    output_path: str,
    sort_by: str = "date",
    dedupe: bool = True,
    thread_latest: bool = False,
    filter_subject: str = "",
    filter_sender: str = "",
) -> Tuple[bool, int]:
    """Parse multiple .eml files and combine them into a single PDF, mirroring
    the reference tool's CLI pipeline (parse → dedupe → [thread] → filter →
    sort → render). Returns (success, number_of_emails_rendered)."""
    emails: List[ParsedEmail] = []
    for path in input_paths:
        try:
            with open(path, "rb") as f:
                raw = f.read()
        except OSError as exc:
            logger.warning("Cannot read %s: %s", path, exc)
            continue
        if not raw:
            continue
        try:
            em = parse_eml_bytes(raw, source_name=os.path.basename(path))
        except Exception as exc:
            logger.warning("Failed to parse %s: %s", path, exc, exc_info=True)
            em = None
        if em is not None:
            emails.append(em)

    if not emails:
        return False, 0

    if dedupe:
        before = len(emails)
        emails = deduplicate_emails(emails)
        if len(emails) < before:
            logger.info("Removed %d duplicate(s)", before - len(emails))

    if thread_latest:
        emails = keep_thread_latest(emails)

    if filter_subject:
        kw = filter_subject.lower()
        emails = [e for e in emails if kw in e.subject.lower()]

    if filter_sender:
        kw = filter_sender.lower()
        emails = [e for e in emails if kw in e.from_addr.lower()]

    if not emails:
        return False, 0

    emails = sort_emails(emails, sort_by)
    ok = render_emails_to_pdf(emails, output_path)
    return ok, len(emails)


def merge_eml_files_to_pdf_verbose(input_paths, output_path, **kwargs):
    """Like merge_eml_files_to_pdf but also returns a diagnostic message,
    useful for surfacing render failures to API clients (returns (ok, count, msg))."""
    try:
        ok, count = merge_eml_files_to_pdf(input_paths, output_path, **kwargs)
        if not ok:
            return ok, count, (
                "Не вдалося обробити жоден лист (перевірте формат .eml файлів)"
                if count == 0 else
                "Помилка під час генерації PDF — спробуйте інший набір листів"
            )
        return ok, count, ""
    except Exception as exc:
        logger.error("merge_eml_files_to_pdf failed: %s", exc, exc_info=True)
        return False, 0, str(exc)
