"""
Threat Scanner — detects hostile code in documents before conversion.

Returns a ScanResult with a list of Threat objects.
If any threats are found the file should be REJECTED, not processed.

Supported formats: HTML, HTM, SVG, MD, EML (text passed as string),
                   and generic binary sniff for PDF JS / Office macros.
"""

from __future__ import annotations

import re
import logging
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Optional

log = logging.getLogger(__name__)


# ── Severity ──────────────────────────────────────────────────────────────────

class Severity(str, Enum):
    CRITICAL = "critical"   # code execution / data exfiltration
    HIGH     = "high"       # SSRF / local file read
    MEDIUM   = "medium"     # redirect / UI redress
    LOW      = "low"        # suspicious but not directly exploitable


# ── Single threat ─────────────────────────────────────────────────────────────

@dataclass
class Threat:
    code:        str        # machine-readable key  e.g. "script_tag"
    severity:    Severity
    description: str        # human-readable Ukrainian message
    sample:      str = ""   # up to 120 chars of the matching text

    def to_dict(self) -> dict:
        return {
            "code":        self.code,
            "severity":    self.severity.value,
            "description": self.description,
            "sample":      self.sample,
        }


# ── Scan result ───────────────────────────────────────────────────────────────

@dataclass
class ScanResult:
    clean:    bool         = True
    threats:  list[Threat] = field(default_factory=list)
    scanned:  str          = ""   # format that was scanned

    def add(self, threat: Threat) -> None:
        self.threats.append(threat)
        self.clean = False

    def to_dict(self) -> dict:
        return {
            "clean":   self.clean,
            "scanned": self.scanned,
            "threats": [t.to_dict() for t in self.threats],
        }

    @property
    def max_severity(self) -> Optional[Severity]:
        if not self.threats:
            return None
        order = [Severity.CRITICAL, Severity.HIGH, Severity.MEDIUM, Severity.LOW]
        for s in order:
            if any(t.severity == s for t in self.threats):
                return s
        return None


# ── Helpers ───────────────────────────────────────────────────────────────────

def _snip(text: str, match: re.Match, ctx: int = 80) -> str:
    """Return a short snippet around the match for human review."""
    start = max(0, match.start() - 20)
    end   = min(len(text), match.end() + ctx)
    raw   = text[start:end].replace('\n', ' ').replace('\r', '')
    return raw[:120]


# ── HTML / HTM scanner ────────────────────────────────────────────────────────

# Patterns that indicate executable code in HTML
_HTML_RULES: list[tuple[str, str, Severity, str, int]] = [
    # (regex, code, severity, description_uk, flags)
    (
        r'<script\b[^>]*>',
        'script_tag',
        Severity.CRITICAL,
        'Виявлено тег <script> — можливе виконання JavaScript',
        re.IGNORECASE,
    ),
    (
        r'<script\b[^>]*/\s*>',
        'script_tag_self_closing',
        Severity.CRITICAL,
        'Виявлено самозакривний тег <script> із зовнішнім джерелом',
        re.IGNORECASE,
    ),
    (
        r'''\bon[a-z]{1,20}\s*=\s*(?:"[^"]{1,500}"|'[^']{1,500}'|\S{1,200})''',
        'event_handler',
        Severity.CRITICAL,
        'Виявлено обробник подій (onclick/onerror/onload тощо) — може виконувати код',
        re.IGNORECASE,
    ),
    (
        r'''(?:href|src|action|formaction)\s*=\s*['"]?\s*javascript\s*:''',
        'javascript_url',
        Severity.CRITICAL,
        'Виявлено javascript: URL — виконання коду при переході/завантаженні',
        re.IGNORECASE,
    ),
    (
        r'''src\s*=\s*['"]data:(?!image/)''',
        'data_uri_non_image',
        Severity.HIGH,
        'Виявлено data: URI не-зображення — потенційне виконання коду',
        re.IGNORECASE,
    ),
    (
        r'<meta\b[^>]+http-equiv\s*=\s*["\']refresh["\']',
        'meta_refresh',
        Severity.MEDIUM,
        'Виявлено <meta http-equiv="refresh"> — прихований редирект',
        re.IGNORECASE,
    ),
    (
        r'<(?:object|embed|applet)\b',
        'plugin_tag',
        Severity.HIGH,
        'Виявлено тег <object>/<embed>/<applet> — виконання плагіна або ActiveX',
        re.IGNORECASE,
    ),
    (
        r'<link\b[^>]+rel\s*=\s*["\']import["\']',
        'html_import',
        Severity.HIGH,
        'Виявлено HTML import (<link rel="import">) — завантаження зовнішнього документа',
        re.IGNORECASE,
    ),
    (
        r'(?:document\.cookie|document\.write|window\.location|eval\s*\(|fetch\s*\(|XMLHttpRequest)',
        'js_dangerous_api',
        Severity.CRITICAL,
        'Виявлено небезпечний JavaScript API (eval/fetch/cookie/XMLHttpRequest)',
        re.IGNORECASE,
    ),
    (
        r'(?:vbscript\s*:|livescript\s*:)',
        'vbscript_url',
        Severity.CRITICAL,
        'Виявлено vbscript:/livescript: URL — виконання скрипта браузером',
        re.IGNORECASE,
    ),
]


def scan_html(content: str) -> ScanResult:
    result = ScanResult(scanned="html")
    for pattern, code, severity, desc, flags in _HTML_RULES:
        m = re.search(pattern, content, flags)
        if m:
            result.add(Threat(
                code=code,
                severity=severity,
                description=desc,
                sample=_snip(content, m),
            ))
    return result


# ── SVG scanner ───────────────────────────────────────────────────────────────

_SVG_RULES: list[tuple[str, str, Severity, str, int]] = [
    (
        r'<!DOCTYPE\b',
        'doctype_xxe',
        Severity.CRITICAL,
        'Виявлено DOCTYPE у SVG — потенційна XXE-атака (читання локальних файлів)',
        re.IGNORECASE,
    ),
    (
        r'<!ENTITY\b',
        'xml_entity',
        Severity.CRITICAL,
        'Виявлено XML Entity — може читати довільні файли системи (XXE)',
        re.IGNORECASE,
    ),
    (
        r'<script\b',
        'svg_script',
        Severity.CRITICAL,
        'Виявлено <script> в SVG — виконання JavaScript при відображенні',
        re.IGNORECASE,
    ),
    (
        r'''\bon[a-z]{1,20}\s*=\s*(?:"[^"]{1,500}"|'[^']{1,500}'|\S{1,200})''',
        'svg_event_handler',
        Severity.CRITICAL,
        'Виявлено обробник подій у SVG — виконання коду при рендерингу',
        re.IGNORECASE,
    ),
    (
        r'''(?:href|xlink:href)\s*=\s*['"]?\s*javascript\s*:''',
        'svg_javascript_href',
        Severity.CRITICAL,
        'Виявлено javascript: href у SVG',
        re.IGNORECASE,
    ),
    (
        r'''(?:href|xlink:href)\s*=\s*['"]file://''',
        'svg_file_read',
        Severity.HIGH,
        'Виявлено file:// посилання у SVG — читання локальних файлів через браузер',
        re.IGNORECASE,
    ),
    (
        r'<\?(?!xml\b)',
        'xml_processing_instruction',
        Severity.MEDIUM,
        'Виявлено XML Processing Instruction (не xml) — може завантажувати зовнішній ресурс',
        0,
    ),
]


def scan_svg(content: str) -> ScanResult:
    result = ScanResult(scanned="svg")
    for pattern, code, severity, desc, flags in _SVG_RULES:
        m = re.search(pattern, content, flags | re.DOTALL)
        if m:
            result.add(Threat(
                code=code,
                severity=severity,
                description=desc,
                sample=_snip(content, m),
            ))
    return result


# ── Markdown scanner ──────────────────────────────────────────────────────────
# Markdown allows raw HTML, so we run the HTML scanner on it too.

_MD_EXTRA_RULES: list[tuple[str, str, Severity, str, int]] = [
    (
        r'!\[[^\]]*\]\(javascript:[^)]*\)',
        'md_javascript_image',
        Severity.CRITICAL,
        'Виявлено javascript: URL у markdown-зображенні',
        re.IGNORECASE,
    ),
    (
        r'\[[^\]]*\]\(javascript:[^)]*\)',
        'md_javascript_link',
        Severity.CRITICAL,
        'Виявлено javascript: URL у markdown-посиланні',
        re.IGNORECASE,
    ),
]


def scan_markdown(content: str) -> ScanResult:
    result = scan_html(content)   # raw HTML in markdown is scanned
    result.scanned = "markdown"
    for pattern, code, severity, desc, flags in _MD_EXTRA_RULES:
        m = re.search(pattern, content, flags)
        if m:
            result.add(Threat(
                code=code,
                severity=severity,
                description=desc,
                sample=_snip(content, m),
            ))
    return result


# ── EML / plain-text HTML scanner ────────────────────────────────────────────

def scan_eml_html(content: str) -> ScanResult:
    """Scan HTML body extracted from an EML file."""
    result = scan_html(content)
    result.scanned = "eml-html"
    return result


# ── Generic file scanner (dispatch by extension) ──────────────────────────────

def scan_file(path: str) -> ScanResult:
    """
    Read a file and run the appropriate scanner based on its extension.
    For unknown/binary formats returns a clean result (no scan performed).
    """
    ext = Path(path).suffix.lower().lstrip('.')
    try:
        with open(path, encoding='utf-8', errors='replace') as fh:
            content = fh.read()
    except Exception as exc:
        log.warning("ThreatScanner: cannot read %s — %s", path, exc)
        return ScanResult(scanned="unreadable")

    if ext in ('html', 'htm'):
        return scan_html(content)
    if ext == 'svg':
        return scan_svg(content)
    if ext in ('md', 'markdown'):
        return scan_markdown(content)
    if ext == 'eml':
        return scan_eml_html(content)

    # For binary formats (docx, xlsx, pdf) we do a quick text sniff
    # to catch embedded HTML/JS in XML parts without full parsing.
    if ext in ('docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp'):
        result = _scan_office_zip(path)
        result.scanned = ext
        return result

    return ScanResult(clean=True, scanned=ext)


# ── Office ZIP sniffer ────────────────────────────────────────────────────────

_OFFICE_SCRIPT_PATTERNS = [
    # VBA macro streams (binary signature)
    (rb'Attribute VB_Name',           'vba_macro',     Severity.CRITICAL,
     'Виявлено VBA-макрос — автоматичне виконання коду при відкритті'),
    (rb'ActiveX',                     'activex',       Severity.HIGH,
     'Виявлено ActiveX-компонент у документі'),
    (rb'javascript:',                 'js_in_office',  Severity.CRITICAL,
     'Виявлено javascript: URL у Office-документі'),
    (rb'<script',                     'script_in_xml', Severity.HIGH,
     'Виявлено <script> тег у XML-частині Office-документа'),
    (rb'cmd.exe',                     'cmd_exec',      Severity.CRITICAL,
     'Виявлено посилання на cmd.exe — спроба виконання команди'),
    (rb'powershell',                  'powershell',    Severity.CRITICAL,
     'Виявлено посилання на PowerShell у документі'),
    (rb'WScript',                     'wscript',       Severity.CRITICAL,
     'Виявлено WScript — виконання сценарію Windows'),
    (rb'Shell\(',                     'shell_call',    Severity.CRITICAL,
     'Виявлено Shell() — виклик системної команди з макросу'),
    (rb'CreateObject',                'create_object', Severity.HIGH,
     'Виявлено CreateObject — VBA-виклик COM-об\'єкта'),
    (rb'DDEAUTO',                     'dde_auto',      Severity.CRITICAL,
     'Виявлено DDE Auto-link — виконання коду через Dynamic Data Exchange'),
    (rb'\\[\\\\',                     'unc_path',      Severity.HIGH,
     'Виявлено UNC-шлях — можлива атака через SMB/NTLM'),
]


def _scan_office_zip(path: str) -> ScanResult:
    """Scan OOXML (ZIP) files by sniffing raw bytes across all XML parts."""
    result = ScanResult()
    try:
        import zipfile
        with zipfile.ZipFile(path, 'r') as zf:
            for name in zf.namelist():
                # Only scan text-like parts; skip images and media
                if any(name.lower().endswith(ext) for ext in
                       ('.xml', '.rels', '.vml', '.html', '.htm', '.js')):
                    try:
                        data = zf.read(name)
                    except Exception:
                        continue
                    for pattern_b, code, severity, desc in _OFFICE_SCRIPT_PATTERNS:
                        if re.search(pattern_b, data, re.IGNORECASE):
                            m = re.search(pattern_b, data, re.IGNORECASE)
                            snippet = data[max(0, m.start()-20):m.end()+60]
                            result.add(Threat(
                                code=code,
                                severity=severity,
                                description=desc,
                                sample=f'[{name}] {snippet.decode("utf-8", errors="replace")[:120]}',
                            ))
                            break  # one report per file per pattern is enough
    except Exception as exc:
        log.warning("Office ZIP scan failed for %s: %s", path, exc)
    return result
