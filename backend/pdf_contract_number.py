"""
Credit-agreement number extraction — names split parts by their content.

Looks for the number of the credit agreement ("кредитний договір № …",
"договір про надання кредиту № …", "договір позики № …") in the first pages
of a PDF. Text-based pages are read via PyMuPDF; pages without a text layer
(scans) fall back to Tesseract OCR (shared helper from pdf_autoname).

A lawsuit usually mentions its agreement several times and may also cite
other numbers, so every match is collected and the most frequent number
wins (ties → the one that appears first).
"""

from __future__ import annotations

import logging
import re
from collections import Counter

log = logging.getLogger(__name__)

MAX_FILES   = 100
MAX_FILE_MB = 200

_SCAN_PAGES     = 5    # agreement number is cited on the first pages
_OCR_PAGES      = 2    # OCR is slow — only the first scanned pages

try:
    import fitz
    _FITZ_OK = True
except ImportError:
    _FITZ_OK = False

try:
    from pdf_autoname import _ocr_lines, _OCR_OK
except Exception:
    _OCR_OK = False

# "№" variants, incl. typical OCR misreads (No, Ne, N9, N°, Cyrillic "Мо") and "номер"
_NO = (r'(?:№|#|(?<![A-Za-zА-Яа-яІіЇїЄєҐґ])[NМ]\s?[oоeе9°º]\.?'
       r'|(?<![A-Za-zА-Яа-яІіЇїЄєҐґ])номер(?:ом|у)?)')
# The number itself: must contain a digit; starts/ends with a letter or digit,
# may contain - / . _
_ID = (r'(?=[^\s,;]*\d)'
       r'([0-9A-Za-zА-Яа-яІіЇїЄєҐґ][0-9A-Za-zА-Яа-яІіЇїЄєҐґ\-/._]*[0-9A-Za-zА-Яа-яІіЇїЄєҐґ]|[0-9])')
# Short gap between the phrase and "№" — no sentence break, no other "№"
_GAP = r'[^№.;!?]{0,80}?'

_PATTERNS = [
    # кредитний договір / кредитного договору / кредитним договором № …
    re.compile(r'кредитн\w*\s+догов[оі]р\w*' + _GAP + _NO + r'\s*:?\s*' + _ID, re.I),
    # договір про надання (фінансового) кредиту № … / договір кредиту № …
    re.compile(r'догов[оі]р\w*\s+(?:про\s+надання\s+)?(?:споживчого\s+|фінансового\s+)?кредит\w*'
               + _GAP + _NO + r'\s*:?\s*' + _ID, re.I),
    # договір № … про надання кредиту
    re.compile(r'догов[оі]р\w*\s*' + _NO + r'\s*:?\s*' + _ID
               + r'[^№.;]{0,60}?про\s+надання\s+(?:споживчого\s+|фінансового\s+)?кредит', re.I),
    # договір позики № … (мікрокредити)
    re.compile(r'догов[оі]р\w*\s+(?:про\s+надання\s+)?позик\w*' + _GAP + _NO + r'\s*:?\s*' + _ID, re.I),
    # "з яким укладено договір 00-10906481 від …" (довідка про ідентифікацію) — "№" optional
    re.compile(r'уклад\w*\s+догов[оі]р\w*\s*(?:' + _NO + r')?\s*:?\s*' + _ID + r'(?=\s+від\b)', re.I),
    # "за кредитним договором C03.221.71931 від …" (довідка-розрахунок) — "№" optional
    re.compile(r'кредитн\w*\s+догов[оі]р\w*\s*:?\s*' + _ID + r'(?=\s+від\b)', re.I),
    # "Кредитні кошти … згідно договору 79815833" (квитанція про переказ) — "№" optional
    re.compile(r'згідно\s+(?:з\s+)?догов[оі]р\w*\s*(?:' + _NO + r')?\s*:?\s*' + _ID, re.I),
    # table "ПІБ | ІПН | № договору | …" — the number follows the 10-digit ІПН
    # in the first row (підтвердження видачі кредиту, Бі Ел Джи Мікрофінанс)
    re.compile(r'№\s*договору[^\d]{0,300}?\b\d{10}\s+' + _ID, re.I),
]

_DASHES     = re.compile('[­‐‑‒–—−]')
_DATE_LIKE  = re.compile(r'^\d{1,2}[./]\d{1,2}[./]\d{2,4}$')
_FORBIDDEN  = re.compile(r'[\\/:*?"<>|]')
_WHITESPACE = re.compile(r'\s+')


def _clean(num: str) -> str | None:
    num = num.strip('.-_/')
    if not num or not any(ch.isdigit() for ch in num):
        return None
    if _DATE_LIKE.match(num):          # "№ від 12.03.2021" style mismatch
        return None
    return num


def find_contract_number(text: str) -> str | None:
    """Most frequently cited credit-agreement number in `text`, or None."""
    # PDFs often store "-" inside numbers as a soft hyphen or a typographic dash
    text = _DASHES.sub('-', text)
    text = _WHITESPACE.sub(' ', text)
    hits: list[tuple[int, str]] = []
    for pat in _PATTERNS:
        for m in pat.finditer(text):
            num = _clean(m.group(1))
            if num:
                hits.append((m.start(), num))
    if not hits:
        return None
    counts = Counter(n for _, n in hits)
    first  = {}
    for pos, n in sorted(hits):
        first.setdefault(n, pos)
    return max(counts, key=lambda n: (counts[n], -first[n]))


def safe_filename_part(num: str) -> str:
    """Agreement numbers often contain "/" — not allowed in file names."""
    return _FORBIDDEN.sub('-', num).strip()


def extract_contract_number(pdf_bytes: bytes) -> dict:
    """Returns {'number': str|None, 'source': 'text'|'ocr'|None}."""
    if not _FITZ_OK:
        return {'number': None, 'source': None}
    doc = fitz.open(stream=pdf_bytes, filetype='pdf')
    try:
        texts, scanned = [], []
        for i in range(min(_SCAN_PAGES, doc.page_count)):
            t = doc[i].get_text('text')
            # Only pages with no text layer at all are scans — a short text
            # page (signature, "Додатки:") must not trigger slow OCR
            if not t.strip():
                scanned.append(i)
            texts.append(t)

        num = find_contract_number('\n'.join(texts))
        if num:
            return {'number': safe_filename_part(num), 'source': 'text'}

        if _OCR_OK and scanned:
            ocr_text = []
            for i in scanned[:_OCR_PAGES]:
                try:
                    ocr_text.extend(l['text'] for l in _ocr_lines(doc[i]))
                except Exception as exc:  # tesseract missing / broken page
                    log.warning('OCR failed on page %d: %s', i + 1, exc)
                    break
            num = find_contract_number('\n'.join(ocr_text))
            if num:
                return {'number': safe_filename_part(num), 'source': 'ocr'}
        return {'number': None, 'source': None}
    finally:
        doc.close()
