"""
Configuration for OCR-based photo title detection (see pdf_autoname.py,
`_match_photo_title`). Kept separate from the detection logic so keywords
and thresholds can be recalibrated without touching the heuristic code.

Recalibrating against real sample files
----------------------------------------
If real-world photographed documents produce too many false positives
(wrong line picked as the title) or false negatives (nothing detected when
there should be a title), the values below are almost always what needs
adjusting first — not the branch logic in `_match_photo_title`:

- Too many misses on documents that DO have a clear heading → add the
  missing keyword(s) to PHOTO_TITLE_KEYWORDS (branch a).
- Branch (b) picking the wrong line as "the title" → tighten
  PHOTO_TITLE_TOP_FRACTION (smaller = stricter "must be near the very top").
- Branch (c) firing on noise (stray OCR garbage) → raise
  PHOTO_TITLE_MIN_CONFIDENCE, or narrow the PHOTO_TITLE_MIN_LEN /
  PHOTO_TITLE_MAX_LEN window.
- Branch (c) never firing on legitimate short/long titles → widen the
  length window instead of lowering the confidence floor (a low confidence
  floor is what causes noise being picked up as a "title" in the first
  place).

To recalibrate: collect a handful of real photographed documents (phone
photos, not clean scans — that's the realistic case), run
`_ocr_lines()` on each via a throwaway script, and check which branch
fires and at what confidence before changing these numbers. Enable
`logging.DEBUG` for the `pdf_autoname` logger to see the branch + line +
confidence for every attempt.
"""

# Document-type keywords that strongly indicate a title line when found via
# OCR on a photographed page (branch a — checked before any positional or
# confidence heuristic). Order doesn't matter; the first matching OCR line
# wins. Match is case-insensitive and substring-based.
PHOTO_TITLE_KEYWORDS: list[str] = [
    'ДОГОВІР',
    'ІНФОРМАЦІЙНЕ ПОВІДОМЛЕННЯ',
    'ПОВІДОМЛЕННЯ',
    'ЗАЯВКА-АНКЕТА',
    'ЗАЯВКА',
    'АНКЕТА',
    'ПАСПОРТ',
    'ТОВАРИСТВО',
    'ДОВІДКА',
    'АКТ',
    'ПРОТОКОЛ',
    'ГРАФІК',
]

# Minimum OCR confidence (0.0-1.0) for an OCR line to be considered a title
# candidate at all, regardless of which branch. Below this, the line is
# treated as noise and discarded outright.
PHOTO_TITLE_MIN_CONFIDENCE: float = 0.5

# Minimum share (0.0-1.0) of a candidate line's non-space characters that
# must be alphabetic. Tesseract occasionally hallucinates a short punctuation-
# heavy "word" out of pure image texture/noise (e.g. a photo with no text at
# all) and — because it's short — sometimes scores it at a misleadingly
# *moderate* confidence. A real title is never mostly punctuation, so this
# filter catches that case even when PHOTO_TITLE_MIN_CONFIDENCE alone
# wouldn't have.
PHOTO_TITLE_MIN_ALPHA_RATIO: float = 0.7

# Branch (b): a title line is expected to sit in the top third of the
# photographed page. Expressed as a fraction of image height (0.0-1.0).
PHOTO_TITLE_TOP_FRACTION: float = 1 / 3

# Branch (c): length bounds (characters, after whitespace collapse) for the
# "highest-confidence line" fallback — guards against picking a single
# stray word (too short) or a full paragraph (too long) as "the title".
PHOTO_TITLE_MIN_LEN: int = 5
PHOTO_TITLE_MAX_LEN: int = 80

# Hard ceiling on the final filename length (characters), enforced after
# sanitization regardless of which branch produced the candidate.
PHOTO_TITLE_MAX_FILENAME_LEN: int = 100
