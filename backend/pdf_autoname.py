"""
PDF Auto-rename — suggest a filename from the bold black title text on page 1,
falling back to OCR (for photos — identity documents first, then a general
title heuristic) or a known lender brand (for titleless bank-notification
letters).

Four triggers, checked in priority order:
  1. The first run of consecutive lines on page 1 whose text is both bold
     (PyMuPDF span flag bit 4) and black (RGB 0,0,0) — the typical "title"
     convention in official documents (bold black heading, followed by
     regular body text). Proper documents (contracts, applications,
     passports, ...) always keep their own title this way, even when a bank
     logo also appears in the letterhead.
  2. Only if no such title exists AND the page has no text layer at all
     (i.e. it's a photo — a scanned/photographed picture embedded on an
     otherwise-empty PDF page, not a real text document): OCR the page image
     and check for known identity-document landmarks (passport, driver's
     licence, ...) — see _ID_DOC_PATTERNS. Named after the document type:
     "Паспорт", "Посвідчення водія", etc. This is deliberately checked
     BEFORE the general photo-title heuristic below — a recognized ID type
     is a more specific, more useful name than a generic OCR'd title line.
  3. Only if the photo doesn't match a known ID type: a general title
     heuristic over the same OCR'd lines — see `_match_photo_title` for the
     three-branch priority (keyword / uppercase-top-third / highest
     confidence) and why it's ordered that way.
  4. Only if none of the above fires: a known lender identified via text
     landmarks in the page-1 letterhead (legal name, email domain, ...) —
     see _BANK_PATTERNS. Logos themselves are raster/vector graphics, not
     selectable text, so detection matches nearby plain text instead of the
     logo image. This covers plain notification letters that have no title
     of their own: "Повідомлення з банку {Name}".

If none of the triggers fire, no name is suggested and the caller should
keep the original filename. Duplicate names across a batch are
disambiguated by the caller (frontend appends " (2)", " (3)", ...).

Performance note: OCR (pytesseract, wrapping the local Tesseract binary) is
invoked as a per-call subprocess, not a loaded-once model — unlike
neural-net OCR engines (e.g. EasyOCR/PyTorch), there is no meaningful
cold-start cost to amortize with a singleton, so none is used here. If this
module is ever switched to a model-based OCR engine, that engine's reader/
model MUST be initialized once at process startup (e.g. in app.py's
top-level import), not per-request — re-loading a neural OCR model on every
call would make the endpoint unusably slow.
"""

from __future__ import annotations

import io
import re
import logging
from typing import TypedDict

from pdf_autoname_keywords import (
    PHOTO_TITLE_KEYWORDS,
    PHOTO_TITLE_MIN_CONFIDENCE,
    PHOTO_TITLE_MIN_ALPHA_RATIO,
    PHOTO_TITLE_TOP_FRACTION,
    PHOTO_TITLE_MIN_LEN,
    PHOTO_TITLE_MAX_LEN,
    PHOTO_TITLE_MAX_FILENAME_LEN,
)

log = logging.getLogger(__name__)

MAX_FILES   = 400
MAX_FILE_MB = 512

try:
    import fitz
    _FITZ_OK = True
except ImportError:
    _FITZ_OK = False

try:
    import pytesseract
    from PIL import Image
    _OCR_OK = True
except ImportError:
    _OCR_OK = False

_BOLD_FLAG        = 1 << 4  # PyMuPDF span flags: bit 4 = bold
_MIN_LINE_CHARS   = 3
_MAX_TITLE_LINES  = 2       # a heading rarely wraps past 2 lines — anything longer is body text
_MAX_TITLE_CHARS  = 60      # keeps the title short/legible; longer bold sentences get cut at a word boundary
_BOLD_BLACK_RATIO = 0.6     # share of a line's characters that must be bold+black
_MAX_TITLE_Y_FRAC = 0.35    # a title sits near the top of the page — bold+black text further
                            # down (e.g. a highlighted amount in a table) is body content, not a title

_FORBIDDEN_CHARS = re.compile(r'[\\/:*?"<>|]')
_WHITESPACE      = re.compile(r'\s+')

_OCR_LANGS = 'ukr+eng'
_OCR_ZOOM  = 2.0  # upscale the photo before OCR — small/low-res phone photos read better at 2x

# Identity-document types and the OCR landmarks that identify them. Checked
# in order — more specific document types (foreign passport, driver's
# licence, ...) must come before the generic "паспорт" pattern so a foreign
# passport isn't misclassified as a plain internal one.
_ID_DOC_PATTERNS = [
    (re.compile(r'закордонний\s*паспорт|p\s*<\s*ukr', re.IGNORECASE), 'Закордонний паспорт'),
    # "водія" alone is included as a fallback: OCR on a photographed ID often
    # misreads "ПОСВІДЧЕННЯ" (Cyrillic/Latin look-alike glyphs), but "водія"
    # is distinctive enough on its own in this photo-only detection path.
    (re.compile(r'посвідченн\w*\s*водія|водійськ\w*\s*посвідченн\w*|\bводія\b|driver.?s?\s*licen[cs]e', re.IGNORECASE), 'Посвідчення водія'),
    (re.compile(r'пенсійне\s*посвідчення', re.IGNORECASE), 'Пенсійне посвідчення'),
    (re.compile(r'студентськ\w*\s*квиток', re.IGNORECASE), 'Студентський квиток'),
    (re.compile(r'паспорт\s*громадянина|паспорт\s*україни', re.IGNORECASE), 'Паспорт'),
]

_BANK_Y_FRAC = 0.3  # only the letterhead/header area of page 1 counts as "the sender" —
                    # a bank named deep in the body (e.g. payment requisites) shouldn't match

# Known lender brands and the plain-text landmarks that identify them (legal
# name, email domain, ...). Logos are raster/vector graphics, not selectable
# text, so detection matches on nearby text instead of the logo image itself.
# Add more (pattern, display_name) pairs here as new lenders come up.
_BANK_PATTERNS = [
    # Online consumer-lending brands (МФО) seen in real documents
    (re.compile(r'стар\s*файненс', re.IGNORECASE), 'Starfin'),
    (re.compile(r'авентус|creditplus\.ua|credit\s*plus', re.IGNORECASE), 'Credit Plus'),

    # Licensed banks of Ukraine — NBU register (bank.gov.ua), active as of 2026-03,
    # matched on their distinctive brand fragment rather than the full legal name
    (re.compile(r'банк\s*альянс', re.IGNORECASE), 'Банк Альянс'),
    (re.compile(r'райффайзен', re.IGNORECASE), 'Райффайзен Банк'),
    (re.compile(r'сенс\s*банк', re.IGNORECASE), 'Сенс Банк'),
    (re.compile(r'ощадбанк', re.IGNORECASE), 'Ощадбанк'),
    (re.compile(r'перший\s*інвестиційний\s*банк', re.IGNORECASE), 'Перший інвестиційний банк'),
    (re.compile(r'отп\s*банк', re.IGNORECASE), 'ОТП Банк'),
    (re.compile(r'інг\s*банк', re.IGNORECASE), 'ІНГ Банк Україна'),
    (re.compile(r'сітібанк', re.IGNORECASE), 'Сітібанк'),
    (re.compile(r'креді\s*агріколь', re.IGNORECASE), 'Креді Агріколь Банк'),
    (re.compile(r'піреус', re.IGNORECASE), 'Піреус Банк МКБ'),
    (re.compile(r'приватбанк', re.IGNORECASE), 'ПриватБанк'),
    (re.compile(r'кредит\s*дніпро', re.IGNORECASE), 'Банк Кредит Дніпро'),
    (re.compile(r'радабанк', re.IGNORECASE), 'Радабанк'),
    (re.compile(r'вст\s*банк', re.IGNORECASE), 'ВСТ Банк'),
    (re.compile(r'\bа[\s-]*банк\b', re.IGNORECASE), 'А-Банк'),
    (re.compile(r'метабанк', re.IGNORECASE), 'МетаБанк'),
    (re.compile(r'індустріалбанк', re.IGNORECASE), 'Індустріалбанк'),
    (re.compile(r'український\s*капітал', re.IGNORECASE), 'Банк Український капітал'),
    (re.compile(r'укргазбанк', re.IGNORECASE), 'Укргазбанк'),
    (re.compile(r'альтбанк', re.IGNORECASE), 'Альтбанк'),
    (re.compile(r'прокредит\s*банк', re.IGNORECASE), 'ПроКредит Банк'),
    (re.compile(r'бта\s*банк', re.IGNORECASE), 'БТА Банк'),
    (re.compile(r'універсал\s*банк', re.IGNORECASE), 'Універсал Банк'),
    (re.compile(r'юнекс\s*банк', re.IGNORECASE), 'Юнекс Банк'),
    (re.compile(r'комінбанк', re.IGNORECASE), 'Комінбанк'),
    (re.compile(r'кредобанк', re.IGNORECASE), 'Кредобанк'),
    (re.compile(r'оксі\s*банк', re.IGNORECASE), 'Оксі Банк'),
    (re.compile(r'мтб\s*банк', re.IGNORECASE), 'МТБ Банк'),
    (re.compile(r'банк\s*[«"]?південний', re.IGNORECASE), 'Банк Південний'),
    (re.compile(r'ідея\s*банк', re.IGNORECASE), 'Ідея Банк'),
    (re.compile(r'кристалбанк', re.IGNORECASE), 'Кристалбанк'),
    (re.compile(r'таскомбанк', re.IGNORECASE), 'Таскомбанк'),
    (re.compile(r'укрсиббанк', re.IGNORECASE), 'Укрсиббанк'),
    (re.compile(r'скай\s*банк', re.IGNORECASE), 'Скай Банк'),
    (re.compile(r'банк\s*[«"]?грант', re.IGNORECASE), 'Банк Грант'),
    (re.compile(r'полікомбанк', re.IGNORECASE), 'Полікомбанк'),
    (re.compile(r'асвіо\s*банк', re.IGNORECASE), 'Асвіо Банк'),
    (re.compile(r'юте\s*банк', re.IGNORECASE), 'Юте Банк'),
    (re.compile(r'європейськ\w*\s*промислов\w*\s*банк', re.IGNORECASE), 'Європейський промисловий банк'),
    (re.compile(r'траст[\s-]*капітал', re.IGNORECASE), 'Банк Траст-Капітал'),
    (re.compile(r'бізбанк', re.IGNORECASE), 'Бізбанк'),
    (re.compile(r'нексент', re.IGNORECASE), 'Нексент Банк'),
    (re.compile(r'банк\s*[«"]?глобус', re.IGNORECASE), 'КБ Глобус'),
    (re.compile(r'агропросперіс', re.IGNORECASE), 'Агропросперіс Банк'),
    (re.compile(r'міжнародний\s*інвестиційний\s*банк', re.IGNORECASE), 'Міжнародний інвестиційний банк'),
    (re.compile(r'акордбанк', re.IGNORECASE), 'Акордбанк'),
    (re.compile(r'банк\s*3\s*/\s*4', re.IGNORECASE), 'Банк 3/4'),
    (re.compile(r'дойче\s*банк', re.IGNORECASE), 'Дойче Банк ДБУ'),
    (re.compile(r'себ\s*корпоративний\s*банк', re.IGNORECASE), 'СЕБ Корпоративний Банк'),
    (re.compile(r'правекс', re.IGNORECASE), 'Правекс Банк'),
    (re.compile(r'банк\s*реконструкції\s*та\s*розвитку', re.IGNORECASE), 'Укр. банк реконструкції та розвитку'),
    (re.compile(r'банк\s*[«"]?авангард', re.IGNORECASE), 'Банк Авангард'),
    (re.compile(r'укрексімбанк', re.IGNORECASE), 'Укрексімбанк'),
    (re.compile(r'банк\s*[«"]?фамільний', re.IGNORECASE), 'Банк Фамільний'),
    (re.compile(r'\bпумб\b', re.IGNORECASE), 'ПУМБ'),
]


def _is_black(color: int) -> bool:
    r = (color >> 16) & 0xFF
    g = (color >> 8) & 0xFF
    b = color & 0xFF
    return (r, g, b) == (0, 0, 0)


def _line_bold_black(line: dict):
    """Return (is_bold_black, line_text) for a PyMuPDF text-dict line."""
    spans = [s for s in line.get('spans', []) if s.get('text', '').strip()]
    if not spans:
        return False, ''

    bold_black_chars = 0
    total_chars = 0
    parts = []
    for span in spans:
        text = span.get('text', '')
        parts.append(text)
        total_chars += len(text)
        if span.get('flags', 0) & _BOLD_FLAG and _is_black(span.get('color', 0)):
            bold_black_chars += len(text)

    line_text = ''.join(parts).strip()
    if total_chars == 0:
        return False, line_text
    return (bold_black_chars / total_chars) >= _BOLD_BLACK_RATIO, line_text


def _sanitize(text: str) -> str:
    text = _WHITESPACE.sub(' ', text).strip()
    text = _FORBIDDEN_CHARS.sub('_', text)
    return text


def _extract_title(doc) -> str | None:
    """
    Return the bold+black title text found on page 1, or None if no such
    text exists. A line only qualifies if it's bold+black AND within the
    top _MAX_TITLE_Y_FRAC of the page — a bold+black amount in a table
    further down (e.g. an overdue-balance letter) is body content, not a
    title. Collects consecutive qualifying lines starting from the first
    one found, stopping at the first non-qualifying line, at
    _MAX_TITLE_LINES, or once _MAX_TITLE_CHARS is reached — whichever comes
    first — so a long bold-highlighted sentence in body text doesn't turn
    into an overly long "title".
    """
    if doc.page_count == 0:
        return None

    page   = doc[0]
    page_h = page.rect.height or 1.0
    d = page.get_text('dict', flags=0)

    lines = []
    for block in d.get('blocks', []):
        if block.get('type') != 0:  # skip images
            continue
        for line in block.get('lines', []):
            is_bb, text = _line_bold_black(line)
            text = text.strip()
            if not text:
                continue
            near_top = (line.get('bbox', (0, 0, 0, 0))[1] / page_h) <= _MAX_TITLE_Y_FRAC
            lines.append((is_bb and near_top, text))

    title_parts = []
    total_chars = 0
    for is_bb, text in lines:
        if is_bb and len(text) >= _MIN_LINE_CHARS:
            title_parts.append(text)
            total_chars += len(text)
            if len(title_parts) >= _MAX_TITLE_LINES or total_chars >= _MAX_TITLE_CHARS:
                break
        elif title_parts:
            break

    if not title_parts:
        return None

    title = ' '.join(title_parts)
    if len(title) > _MAX_TITLE_CHARS:
        head = title[:_MAX_TITLE_CHARS]
        title = head.rsplit(' ', 1)[0].rstrip() if ' ' in head else head.rstrip()
    return _sanitize(title)


class OcrLine(TypedDict):
    text: str        # joined line text
    conf: float       # average word confidence, normalized 0.0-1.0
    top: int          # pixel y of the line's top edge
    bottom: int       # pixel y of the line's bottom edge
    img_h: int        # full image height in pixels — for computing top_fraction


def _is_photo_page(page) -> bool:
    """
    True when the page has no extractable text layer at all — i.e. it's a
    photo (an embedded picture on an otherwise-empty page), not a real
    text-based PDF. This is what "only apply OCR to photographs" comes down
    to server-side: a genuine document already has a text layer and is
    handled by `_extract_title` instead, so OCR never runs on it.
    """
    return not page.get_text('text').strip()


def _ocr_lines(page) -> list[OcrLine]:
    """
    Run OCR once on the page image and group recognized words into lines
    (Tesseract's block/paragraph/line numbering). Returns lines in reading
    order (top to bottom). Shared by both OCR-based detectors below so a
    photo is only ever OCR'd once per `suggest_filename` call.
    """
    pix = page.get_pixmap(matrix=fitz.Matrix(_OCR_ZOOM, _OCR_ZOOM))
    img = Image.open(io.BytesIO(pix.tobytes('png')))
    data = pytesseract.image_to_data(img, lang=_OCR_LANGS, output_type=pytesseract.Output.DICT)

    grouped: dict[tuple[int, int, int], dict] = {}
    for i, word in enumerate(data['text']):
        word = word.strip()
        if not word:
            continue
        try:
            conf = float(data['conf'][i])
        except (TypeError, ValueError):
            continue
        if conf < 0:  # tesseract uses -1 for non-text regions
            continue

        key = (data['block_num'][i], data['par_num'][i], data['line_num'][i])
        top    = data['top'][i]
        bottom = top + data['height'][i]
        entry  = grouped.setdefault(key, {'words': [], 'confs': [], 'top': top, 'bottom': bottom})
        entry['words'].append(word)
        entry['confs'].append(conf)
        entry['top']    = min(entry['top'], top)
        entry['bottom'] = max(entry['bottom'], bottom)

    lines: list[OcrLine] = [
        {
            'text':   ' '.join(e['words']),
            'conf':   (sum(e['confs']) / len(e['confs'])) / 100.0,
            'top':    e['top'],
            'bottom': e['bottom'],
            'img_h':  img.height,
        }
        for e in grouped.values()
    ]
    lines.sort(key=lambda l: l['top'])
    return lines


def _match_id_document(lines: list[OcrLine]) -> str | None:
    """Check OCR'd lines for identity-document landmarks (see _ID_DOC_PATTERNS)."""
    full_text = '\n'.join(l['text'] for l in lines)
    for pattern, name in _ID_DOC_PATTERNS:
        if pattern.search(full_text):
            log.debug('pdf_autoname: id-document match %r via pattern %r', name, pattern.pattern)
            return name
    return None


def _match_photo_title(lines: list[OcrLine]) -> str | None:
    """
    Pick a title line from OCR'd photo text using three branches, checked in
    order — the FIRST branch that produces a candidate wins; later branches
    are not consulted even if they would have scored higher, because they
    are progressively less specific signals:

      (a) Keyword match — a line containing a known document-type keyword
          (see PHOTO_TITLE_KEYWORDS) is the strongest possible signal: the
          document is *telling us* what it is. This must run before any
          positional/confidence heuristic, otherwise a clean but generic
          top-of-page line (e.g. a company name banner) could pre-empt an
          explicit "ДОГОВІР" heading found lower on the page.

      (b) Uppercase-in-top-third — official Ukrainian documents conventionally
          render their heading in full caps near the top. This is a weaker
          signal than an explicit keyword (many things can be uppercase —
          a company name, an address block) but stronger than "just OCR
          confidence", which has no relationship to *semantic* importance at
          all.

      (c) Highest confidence within a plausible length window — the
          fallback of last resort: if nothing structurally looks like a
          title, assume the OCR engine's most confidently-read line
          (bounded by PHOTO_TITLE_MIN_LEN/MAX_LEN so a single confidently-read
          word or a full confidently-read paragraph aren't picked) is the
          best available guess.

    Every candidate, in every branch, must clear PHOTO_TITLE_MIN_CONFIDENCE
    AND look like actual text (PHOTO_TITLE_MIN_ALPHA_RATIO — mostly letters,
    not punctuation) first. The alpha-ratio gate exists because Tesseract
    occasionally hallucinates a short punctuation-heavy "word" out of pure
    image noise on a photo with no real text at all, and — being short —
    that noise sometimes still clears the confidence floor. A confidently
    wrong OCR reading of real text is still more useful than a barely
    legible guess, but noise that isn't even text-shaped is discarded
    outright rather than being "the best we could find".

    Returns None (not an exception) when no branch yields a candidate.
    """
    candidates = [
        l for l in lines
        if l['conf'] >= PHOTO_TITLE_MIN_CONFIDENCE
        and l['text'].strip()
        and _alpha_ratio(l['text']) >= PHOTO_TITLE_MIN_ALPHA_RATIO
    ]
    if not candidates:
        log.debug('pdf_autoname: no OCR line cleared the confidence/alpha-ratio gate '
                  '(conf>=%.2f, alpha_ratio>=%.2f)', PHOTO_TITLE_MIN_CONFIDENCE, PHOTO_TITLE_MIN_ALPHA_RATIO)
        return None

    # (a) keyword match
    for line in candidates:
        upper = line['text'].upper()
        for kw in PHOTO_TITLE_KEYWORDS:
            if kw in upper:
                log.debug('pdf_autoname: photo title via keyword branch (a): keyword=%r conf=%.2f text=%r',
                          kw, line['conf'], line['text'])
                return _sanitize_photo_title(line['text'])

    # (b) uppercase, alphabetic, top third of the image
    for line in candidates:
        text = line['text'].strip()
        top_frac = line['top'] / line['img_h'] if line['img_h'] else 1.0
        letters = [c for c in text if c.isalpha()]
        if (
            letters
            and text == text.upper()
            and top_frac <= PHOTO_TITLE_TOP_FRACTION
        ):
            log.debug('pdf_autoname: photo title via uppercase-top branch (b): top_frac=%.2f conf=%.2f text=%r',
                      top_frac, line['conf'], text)
            return _sanitize_photo_title(text)

    # (c) highest-confidence line within the plausible length window
    length_ok = [l for l in candidates if PHOTO_TITLE_MIN_LEN <= len(l['text'].strip()) <= PHOTO_TITLE_MAX_LEN]
    if length_ok:
        best = max(length_ok, key=lambda l: l['conf'])
        log.debug('pdf_autoname: photo title via highest-confidence branch (c): conf=%.2f text=%r',
                  best['conf'], best['text'])
        return _sanitize_photo_title(best['text'])

    log.debug('pdf_autoname: photo title heuristic found candidates but none matched any branch')
    return None


def _alpha_ratio(text: str) -> float:
    """Share of non-space characters in `text` that are alphabetic (0.0-1.0)."""
    chars = [c for c in text if not c.isspace()]
    if not chars:
        return 0.0
    return sum(1 for c in chars if c.isalpha()) / len(chars)


def _sanitize_photo_title(text: str) -> str:
    """Filesystem-safe cleanup for an OCR-derived title, with a hard length ceiling."""
    text = _sanitize(text)
    if len(text) > PHOTO_TITLE_MAX_FILENAME_LEN:
        head = text[:PHOTO_TITLE_MAX_FILENAME_LEN]
        text = head.rsplit(' ', 1)[0].rstrip() if ' ' in head else head.rstrip()
    return text


def _detect_bank(doc) -> str | None:
    """
    Identify a known lender from text landmarks in the letterhead/header area
    of page 1 only (top _BANK_Y_FRAC of the page) — a bank name that only
    shows up deeper in the body (e.g. payment requisites, a clause quoting
    another institution) shouldn't be mistaken for the sender.
    """
    if doc.page_count == 0:
        return None

    page   = doc[0]
    page_h = page.rect.height or 1.0
    clip   = fitz.Rect(0, 0, page.rect.width, page_h * _BANK_Y_FRAC)
    text   = page.get_text('text', clip=clip)

    for pattern, name in _BANK_PATTERNS:
        if pattern.search(text):
            return name
    return None


def suggest_filename(pdf_bytes: bytes) -> str | None:
    """
    Return a suggested filename (without extension), or None if nothing was
    detected (caller should keep the original filename).

    Priority:
      1. The bold+black title found on page 1 — proper documents (contracts,
         applications, passports, ...) keep their own title even when a bank
         logo/brand also appears in the letterhead.
      2. An identity document recognized via OCR, but ONLY on a page with no
         text layer at all (a photo) — e.g. "Паспорт", "Посвідчення водія".
      3. A general OCR title heuristic over that same photo, when it isn't a
         recognized ID type — see `_match_photo_title`.
      4. A known lender logo/brand, but ONLY as a further fallback for
         documents that have no title and aren't a photo with any readable
         title — i.e. plain bank notification letters: "Повідомлення з
         банку {Name}".
    """
    if not _FITZ_OK:
        raise RuntimeError('PyMuPDF (fitz) is not installed')

    try:
        doc = fitz.open(stream=pdf_bytes, filetype='pdf')
    except Exception:
        log.exception('pdf_autoname: failed to open PDF')
        return None

    try:
        title = _extract_title(doc)
        if title:
            return title

        if _OCR_OK and doc.page_count > 0 and _is_photo_page(doc[0]):
            try:
                lines = _ocr_lines(doc[0])
            except Exception:
                log.exception('pdf_autoname: OCR failed')
                lines = []

            id_doc = _match_id_document(lines)
            if id_doc:
                return id_doc

            photo_title = _match_photo_title(lines)
            if photo_title:
                return photo_title

        bank = _detect_bank(doc)
        if bank:
            return _sanitize(f'Повідомлення з банку {bank}')
        return None
    except Exception:
        log.exception('pdf_autoname: failed to analyze PDF')
        return None
    finally:
        doc.close()
