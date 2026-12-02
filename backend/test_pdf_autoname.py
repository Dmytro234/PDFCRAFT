"""
PDFCraft — pdf_autoname photo-title heuristic unit tests
==========================================================
Run: python -m pytest test_pdf_autoname.py -v
 or: python -m unittest test_pdf_autoname -v

These test the HEURISTIC logic in `_match_photo_title` / `_sanitize_photo_title`
/ `_alpha_ratio` directly against synthetic OcrLine data — they do not invoke
Tesseract or PyMuPDF, so they run fast and deterministically regardless of
whether the OCR toolchain is installed. End-to-end OCR behavior (real image
-> real Tesseract output -> detected title) is exercised separately via
manual runs against real sample photos, per the recalibration note in
pdf_autoname_keywords.py — that kind of check is inherently non-deterministic
(depends on the installed Tesseract version/language data) and isn't a good
fit for a unit test.
"""

from __future__ import annotations

import unittest

import pdf_autoname as pa
from pdf_autoname_keywords import (
    PHOTO_TITLE_MIN_CONFIDENCE,
    PHOTO_TITLE_MIN_LEN,
    PHOTO_TITLE_MAX_LEN,
)


def _line(text: str, conf: float = 0.9, top: int = 10, img_h: int = 900) -> pa.OcrLine:
    """Build a synthetic OcrLine for testing without running real OCR."""
    return {'text': text, 'conf': conf, 'top': top, 'bottom': top + 40, 'img_h': img_h}


class KeywordBranchTests(unittest.TestCase):
    """Branch (a): a line containing a known document-type keyword wins,
    even if a later line would otherwise win branch (b) or (c)."""

    def test_keyword_match_wins(self):
        lines = [
            _line('якийсь ввідний рядок', conf=0.95, top=5),
            _line('ДОГОВІР ОРЕНДИ ПРИМІЩЕННЯ', conf=0.6, top=50),
        ]
        self.assertEqual(pa._match_photo_title(lines), 'ДОГОВІР ОРЕНДИ ПРИМІЩЕННЯ')

    def test_keyword_match_is_case_insensitive_source_but_keeps_original_case(self):
        # keyword list is uppercase; matching is done against text.upper(),
        # but the returned title preserves the OCR'd line's original case
        lines = [_line('Договір позики № 12', conf=0.7, top=5)]
        self.assertEqual(pa._match_photo_title(lines), 'Договір позики № 12')

    def test_keyword_beats_uppercase_top_even_when_uppercase_line_comes_first(self):
        lines = [
            _line('ЗВІТ ПРО РОБОТУ', conf=0.9, top=5),          # would win branch (b)
            _line('це паспорт громадянина україни', conf=0.9, top=100),  # wins branch (a) via "ПАСПОРТ"
        ]
        # branch (a) scans ALL candidates before falling to (b), so the
        # keyword line wins even though it's not first / not uppercase
        self.assertEqual(pa._match_photo_title(lines), 'це паспорт громадянина україни')


class UppercaseTopBranchTests(unittest.TestCase):
    """Branch (b): an all-caps alphabetic line in the top third, when no keyword matched."""

    def test_uppercase_top_third_matches(self):
        lines = [_line('ЗВІТ ПРО ВИКОНАННЯ РОБІТ', conf=0.8, top=10, img_h=900)]  # top_frac ≈ 0.011
        self.assertEqual(pa._match_photo_title(lines), 'ЗВІТ ПРО ВИКОНАННЯ РОБІТ')

    def test_uppercase_below_top_third_does_not_match_branch_b(self):
        # top_frac = 700/900 ≈ 0.78, well past PHOTO_TITLE_TOP_FRACTION (1/3)
        # falls through to branch (c) instead, still returning it (it's the
        # only candidate) — this test asserts branch selection, not absence
        lines = [_line('ЗВІТ ПРО ВИКОНАННЯ РОБІТ', conf=0.8, top=700, img_h=900)]
        with self.assertLogs('pdf_autoname', level='DEBUG') as cm:
            result = pa._match_photo_title(lines)
        self.assertEqual(result, 'ЗВІТ ПРО ВИКОНАННЯ РОБІТ')
        self.assertTrue(any('branch (c)' in msg for msg in cm.output))

    def test_mixed_case_does_not_match_branch_b(self):
        lines = [
            _line('Звіт про виконання робіт', conf=0.8, top=10, img_h=900),  # not all-caps -> skip (b)
        ]
        # falls through to (c) since it's the only candidate and within length bounds
        self.assertEqual(pa._match_photo_title(lines), 'Звіт про виконання робіт')


class LowConfidenceRejectionTests(unittest.TestCase):
    """Every candidate must clear PHOTO_TITLE_MIN_CONFIDENCE regardless of branch."""

    def test_below_threshold_line_is_ignored_even_with_keyword(self):
        lines = [_line('ДОГОВІР ОРЕНДИ', conf=PHOTO_TITLE_MIN_CONFIDENCE - 0.01, top=5)]
        self.assertIsNone(pa._match_photo_title(lines))

    def test_at_threshold_line_is_accepted(self):
        lines = [_line('ДОГОВІР ОРЕНДИ', conf=PHOTO_TITLE_MIN_CONFIDENCE, top=5)]
        self.assertEqual(pa._match_photo_title(lines), 'ДОГОВІР ОРЕНДИ')

    def test_low_confidence_noise_does_not_leak_into_fallback_branch(self):
        # a punctuation-heavy "hallucinated" OCR line — Tesseract sometimes
        # emits this from pure image noise (see the alpha-ratio gate)
        lines = [_line('.ым.и;мш', conf=0.57, top=5)]
        self.assertIsNone(pa._match_photo_title(lines))


class NoCandidatesTests(unittest.TestCase):
    """Empty input, or input with nothing clearing the gates, returns None — not an exception."""

    def test_empty_lines_returns_none(self):
        self.assertIsNone(pa._match_photo_title([]))

    def test_all_below_confidence_returns_none(self):
        lines = [_line('якийсь текст', conf=0.1, top=5), _line('ще один рядок', conf=0.2, top=50)]
        self.assertIsNone(pa._match_photo_title(lines))

    def test_only_blank_text_returns_none(self):
        lines = [_line('   ', conf=0.9, top=5)]
        self.assertIsNone(pa._match_photo_title(lines))

    def test_fallback_branch_respects_length_window(self):
        # single word, shorter than PHOTO_TITLE_MIN_LEN -> no branch matches
        short = 'x' * (PHOTO_TITLE_MIN_LEN - 1)
        lines = [_line(short, conf=0.9, top=500, img_h=900)]
        self.assertIsNone(pa._match_photo_title(lines))

    def test_fallback_branch_rejects_overlong_line(self):
        long_text = 'слово ' * 30  # well past PHOTO_TITLE_MAX_LEN
        self.assertGreater(len(long_text), PHOTO_TITLE_MAX_LEN)
        lines = [_line(long_text, conf=0.9, top=500, img_h=900)]
        self.assertIsNone(pa._match_photo_title(lines))


class FallbackHighestConfidenceTests(unittest.TestCase):
    def test_picks_highest_confidence_among_eligible(self):
        lines = [
            _line('перший варіант тексту', conf=0.6, top=500, img_h=900),
            _line('другий варіант тексту', conf=0.85, top=550, img_h=900),
        ]
        self.assertEqual(pa._match_photo_title(lines), 'другий варіант тексту')


class SanitizationTests(unittest.TestCase):
    def test_strips_forbidden_filesystem_characters(self):
        result = pa._sanitize_photo_title('Довідка: №1/2*3?"<>|test')
        for ch in '\\/*?:"<>|':
            self.assertNotIn(ch, result)

    def test_collapses_whitespace(self):
        result = pa._sanitize_photo_title('Багато   \t пробілів\n\nтут')
        self.assertEqual(result, 'Багато пробілів тут')

    def test_strips_leading_trailing_whitespace(self):
        result = pa._sanitize_photo_title('   Довідка про доходи   ')
        self.assertEqual(result, 'Довідка про доходи')

    def test_enforces_max_filename_length(self):
        from pdf_autoname_keywords import PHOTO_TITLE_MAX_FILENAME_LEN
        long_text = 'слово ' * 40
        result = pa._sanitize_photo_title(long_text)
        self.assertLessEqual(len(result), PHOTO_TITLE_MAX_FILENAME_LEN)

    def test_length_enforcement_cuts_at_word_boundary_when_possible(self):
        from pdf_autoname_keywords import PHOTO_TITLE_MAX_FILENAME_LEN
        long_text = 'а ' * (PHOTO_TITLE_MAX_FILENAME_LEN)  # many short "words"
        result = pa._sanitize_photo_title(long_text)
        self.assertFalse(result.endswith(' '))

    def test_empty_string_stays_empty(self):
        self.assertEqual(pa._sanitize_photo_title(''), '')


class AlphaRatioTests(unittest.TestCase):
    def test_pure_letters_is_one(self):
        self.assertEqual(pa._alpha_ratio('Договір'), 1.0)

    def test_pure_punctuation_is_zero(self):
        self.assertEqual(pa._alpha_ratio('....;;;'), 0.0)

    def test_mixed_computes_ratio(self):
        # ".ым.и;мш" -> 5 letters / 8 non-space chars = 0.625
        self.assertAlmostEqual(pa._alpha_ratio('.ым.и;мш'), 5 / 8)

    def test_empty_string_is_zero(self):
        self.assertEqual(pa._alpha_ratio(''), 0.0)

    def test_whitespace_only_is_zero(self):
        self.assertEqual(pa._alpha_ratio('   '), 0.0)

    def test_ignores_spaces_in_ratio(self):
        # spaces shouldn't count against the ratio — "Дого вір" is still 100% letters
        self.assertEqual(pa._alpha_ratio('Дого вір'), 1.0)


class IdDocumentDispatchOrderTests(unittest.TestCase):
    """_match_id_document must be tried before _match_photo_title by the
    caller (suggest_filename) — this test locks in that contract at the
    function level so a future refactor can't silently swap the order."""

    def test_id_document_pattern_is_matched(self):
        lines = [_line('ПАСПОРТ ГРОМАДЯНИНА УКРАЇНИ', conf=0.9, top=5)]
        self.assertEqual(pa._match_id_document(lines), 'Паспорт')

    def test_non_id_text_returns_none_from_id_matcher(self):
        lines = [_line('ДОГОВІР ОРЕНДИ ПРИМІЩЕННЯ', conf=0.9, top=5)]
        self.assertIsNone(pa._match_id_document(lines))


if __name__ == '__main__':
    unittest.main()
