"""
PDFCraft — Converter unit tests
================================
Run: python -m pytest test_converter.py -v

Each test creates a minimal sample file, converts it, and checks:
  1. result.success is True
  2. Output file exists and is non-empty
  3. Output file starts with %PDF (valid PDF header)
"""

from __future__ import annotations

import csv
import os
import tempfile
import unittest
from pathlib import Path

from converter import ConversionEngine, ConversionOptions


# ─── Helpers ──────────────────────────────────────────────────────────────────

def _pdf_valid(path: str) -> bool:
    """Return True if file starts with the %PDF magic bytes."""
    if not os.path.exists(path):
        return False
    with open(path, "rb") as f:
        return f.read(4) == b"%PDF"


def _make_engine() -> ConversionEngine:
    return ConversionEngine()


def _opts(**kw) -> ConversionOptions:
    return ConversionOptions(**kw)


class ConverterTestBase(unittest.TestCase):
    """Creates a temp directory for each test and cleans it up afterwards."""

    def setUp(self) -> None:
        self.tmp = tempfile.mkdtemp(prefix="pdfcraft_test_")

    def tearDown(self) -> None:
        import shutil
        shutil.rmtree(self.tmp, ignore_errors=True)

    def out(self, name: str = "output.pdf") -> str:
        return os.path.join(self.tmp, name)

    def src(self, name: str) -> str:
        return os.path.join(self.tmp, name)


# ═══════════════════════════════════════════════════════════════════════════════
# TXT
# ═══════════════════════════════════════════════════════════════════════════════

class TestTxtConversion(ConverterTestBase):

    def _make_txt(self, name: str = "sample.txt") -> str:
        path = self.src(name)
        with open(path, "w", encoding="utf-8") as f:
            f.write("PDFCraft Converter Test\n")
            f.write("=" * 40 + "\n\n")
            f.write("Рядок з кирилицею\n")
            f.write("Line with ASCII text\n")
            f.writelines([f"Рядок {i}\n" for i in range(1, 30)])
        return path

    def test_basic(self) -> None:
        eng = _make_engine()
        src = self._make_txt()
        dst = self.out()
        r   = eng.convert(src, dst)
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(dst))

    def test_custom_page_size(self) -> None:
        eng  = _make_engine()
        src  = self._make_txt()
        dst  = self.out("letter.pdf")
        r    = eng.convert(src, dst, _opts(page_size="Letter"))
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(dst))

    def test_landscape(self) -> None:
        eng = _make_engine()
        src = self._make_txt()
        dst = self.out("landscape.pdf")
        r   = eng.convert(src, dst, _opts(orientation="landscape"))
        self.assertTrue(r.success, r.errors)

    def test_progress_callback(self) -> None:
        calls: list[tuple[int, str]] = []
        eng = _make_engine()
        src = self._make_txt()
        dst = self.out()
        eng.convert(src, dst, on_progress=lambda p, s: calls.append((p, s)))
        self.assertTrue(any(p == 100 for p, _ in calls), "progress never reached 100")

    def test_missing_file(self) -> None:
        eng = _make_engine()
        r   = eng.convert("/nonexistent/path.txt", self.out())
        self.assertFalse(r.success)
        self.assertTrue(r.errors)


# ═══════════════════════════════════════════════════════════════════════════════
# CSV
# ═══════════════════════════════════════════════════════════════════════════════

class TestCsvConversion(ConverterTestBase):

    def _make_csv(self, delimiter: str = ",") -> str:
        path = self.src("sample.csv")
        headers = ["ID", "Назва", "Кількість", "Ціна", "Сума"]
        with open(path, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f, delimiter=delimiter)
            w.writerow(headers)
            for i in range(1, 21):
                w.writerow([i, f"Товар {i}", i * 2, f"{i * 9.99:.2f}", f"{i * 2 * i * 9.99:.2f}"])
        return path

    def test_comma_delimited(self) -> None:
        eng = _make_engine()
        r   = eng.convert(self._make_csv(","), self.out())
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(self.out()))

    def test_semicolon_delimited(self) -> None:
        eng  = _make_engine()
        src  = self._make_csv(";")
        dst  = self.out("semi.pdf")
        r    = eng.convert(src, dst)
        self.assertTrue(r.success, r.errors)

    def test_landscape_wide_table(self) -> None:
        eng = _make_engine()
        r   = eng.convert(self._make_csv(), self.out(), _opts(orientation="landscape"))
        self.assertTrue(r.success, r.errors)


# ═══════════════════════════════════════════════════════════════════════════════
# Images
# ═══════════════════════════════════════════════════════════════════════════════

class TestImageConversion(ConverterTestBase):

    def _make_png(self, w: int = 400, h: int = 300) -> str:
        try:
            from PIL import Image, ImageDraw
        except ImportError:
            self.skipTest("Pillow not installed")
        path   = self.src("sample.png")
        img    = Image.new("RGB", (w, h), color="#1d6340")
        draw   = ImageDraw.Draw(img)
        margin = max(4, min(20, w // 10, h // 10))   # safe margin for any size
        draw.rectangle([margin, margin, w - margin, h - margin], outline="white", width=2)
        img.save(path, "PNG")
        return path

    def _make_multipage_tiff(self) -> str:
        try:
            from PIL import Image
        except ImportError:
            self.skipTest("Pillow not installed")
        path   = self.src("multi.tiff")
        colors = ["#cc2222", "#226622", "#222288"]
        frames = [Image.new("RGB", (200, 150), c) for c in colors]
        frames[0].save(path, save_all=True, append_images=frames[1:])
        return path

    def test_png_fit(self) -> None:
        eng = _make_engine()
        src = self._make_png()
        dst = self.out("fit.pdf")
        r   = eng.convert(src, dst, _opts(fit_mode="fit"))
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(dst))

    def test_png_stretch(self) -> None:
        eng = _make_engine()
        r   = eng.convert(self._make_png(), self.out(), _opts(fit_mode="stretch"))
        self.assertTrue(r.success, r.errors)

    def test_png_original(self) -> None:
        eng = _make_engine()
        r   = eng.convert(self._make_png(100, 80), self.out(), _opts(fit_mode="original"))
        self.assertTrue(r.success, r.errors)

    def test_landscape_wide_image(self) -> None:
        eng = _make_engine()
        src = self._make_png(600, 200)      # wide → should auto-landscape
        dst = self.out("land.pdf")
        r   = eng.convert(src, dst, _opts(orientation="auto"))
        self.assertTrue(r.success, r.errors)

    def test_multipage_tiff(self) -> None:
        eng = _make_engine()
        src = self._make_multipage_tiff()
        dst = self.out("multi.pdf")
        r   = eng.convert(src, dst)
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(dst))


# ═══════════════════════════════════════════════════════════════════════════════
# HTML
# ═══════════════════════════════════════════════════════════════════════════════

class TestHtmlConversion(ConverterTestBase):

    def _make_html(self) -> str:
        path = self.src("sample.html")
        Path(path).write_text("""<!DOCTYPE html>
<html lang="uk">
<head><meta charset="UTF-8"><title>Test</title>
<style>
  body { font-family: Arial; color: #222; }
  h1   { color: #1d6340; }
  table{ border-collapse: collapse; width: 100%; }
  th,td{ border: 1px solid #ccc; padding: 6px; }
  th   { background: #1d6340; color: white; }
  @media print { body { font-size: 10pt; } }
</style>
</head>
<body>
  <h1>PDFCraft HTML Test</h1>
  <p>Абзац з <strong>жирним</strong> та <em>курсивним</em> текстом.</p>
  <table>
    <tr><th>Назва</th><th>Значення</th></tr>
    <tr><td>Рядок 1</td><td>100</td></tr>
    <tr><td>Рядок 2</td><td>200</td></tr>
  </table>
  <ul>
    <li>Пункт А</li>
    <li>Пункт Б</li>
    <li>Пункт В</li>
  </ul>
</body>
</html>""", encoding="utf-8")
        return path

    def test_html_to_pdf(self) -> None:
        try:
            import weasyprint  # noqa: F401
        except (ImportError, OSError):
            # OSError: WeasyPrint is installed but its native GTK/Pango libs
            # aren't on this machine (common on Windows without the GTK3
            # runtime). Either way this specific engine can't run here —
            # doesn't mean HTML conversion itself is broken, since
            # ConversionEngine falls back to Playwright/pdfkit/LibreOffice.
            self.skipTest("WeasyPrint not usable (not installed or native libs missing)")
        eng = _make_engine()
        dst = self.out()
        r   = eng.convert(self._make_html(), dst)
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(dst))

    def test_html_custom_margins(self) -> None:
        try:
            import weasyprint  # noqa: F401
        except (ImportError, OSError):
            self.skipTest("WeasyPrint not usable (not installed or native libs missing)")
        eng = _make_engine()
        r   = eng.convert(
            self._make_html(), self.out(),
            _opts(margins={"top": 10, "bottom": 10, "left": 15, "right": 15}),
        )
        self.assertTrue(r.success, r.errors)


# ═══════════════════════════════════════════════════════════════════════════════
# Markdown
# ═══════════════════════════════════════════════════════════════════════════════

class TestMarkdownConversion(ConverterTestBase):

    def _make_md(self) -> str:
        path = self.src("readme.md")
        Path(path).write_text("""# PDFCraft Markdown Test

## Розділ 1: Текст

Звичайний абзац з **жирним** та *курсивним* текстом та `кодом`.

## Розділ 2: Таблиця

| Назва  | Тип    | Розмір |
|--------|--------|--------|
| Файл А | PDF    | 1.2 МБ |
| Файл Б | DOCX   | 0.5 МБ |
| Файл В | XLSX   | 2.1 МБ |

## Розділ 3: Список

1. Перший пункт
2. Другий пункт
   - Підпункт 1
   - Підпункт 2
3. Третій пункт

## Розділ 4: Код

```python
def hello(name: str) -> str:
    return f"Hello, {name}!"
```

> Цитата: PDFCraft — найкращий інструмент для роботи з PDF!
""", encoding="utf-8")
        return path

    def test_markdown_to_pdf(self) -> None:
        try:
            import markdown    # noqa: F401
            import weasyprint  # noqa: F401
        except (ImportError, OSError):
            self.skipTest("markdown/WeasyPrint not usable (not installed or native libs missing)")
        eng = _make_engine()
        dst = self.out()
        r   = eng.convert(self._make_md(), dst)
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(dst))


# ═══════════════════════════════════════════════════════════════════════════════
# DOCX  (python-docx fallback — skipped if LibreOffice present)
# ═══════════════════════════════════════════════════════════════════════════════

class TestDocxConversion(ConverterTestBase):

    def _make_docx(self) -> str:
        try:
            from docx import Document
            from docx.shared import Pt, RGBColor
        except ImportError:
            self.skipTest("python-docx not installed")
        path = self.src("sample.docx")
        doc  = Document()
        doc.add_heading("PDFCraft DOCX Test", level=1)
        doc.add_paragraph("Звичайний абзац із текстом.")
        p = doc.add_paragraph()
        run = p.add_run("Жирний текст. ")
        run.bold = True
        run = p.add_run("Курсив. ")
        run.italic = True
        doc.add_heading("Підрозділ", level=2)
        tbl = doc.add_table(rows=3, cols=3)
        tbl.style = "Table Grid"
        for i, row in enumerate(tbl.rows):
            for j, cell in enumerate(row.cells):
                cell.text = f"{'Заголовок' if i == 0 else 'Дані'} {i},{j}"
        doc.save(path)
        return path

    def test_docx_fallback(self) -> None:
        try:
            from docx import Document    # noqa: F401
            from reportlab.platypus import Paragraph  # noqa: F401
        except ImportError:
            self.skipTest("python-docx or reportlab not installed")
        eng = _make_engine()
        eng._soffice = None              # force Python fallback
        src = self._make_docx()
        dst = self.out()
        r   = eng.convert(src, dst)
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(dst))
        self.assertTrue(r.warnings)     # fallback always warns about limitations


# ═══════════════════════════════════════════════════════════════════════════════
# XLSX  (openpyxl fallback)
# ═══════════════════════════════════════════════════════════════════════════════

class TestXlsxConversion(ConverterTestBase):

    def _make_xlsx(self) -> str:
        try:
            import openpyxl
            from openpyxl.styles import Font, PatternFill, Alignment
        except ImportError:
            self.skipTest("openpyxl not installed")
        path = self.src("sample.xlsx")
        wb   = openpyxl.Workbook()
        ws   = wb.active
        ws.title = "Звіт"

        headers = ["ID", "Назва", "Категорія", "Кількість", "Ціна", "Сума"]
        for col, h in enumerate(headers, 1):
            cell = ws.cell(row=1, column=col, value=h)
            cell.font      = Font(bold=True, color="FFFFFF")
            cell.fill      = PatternFill("solid", fgColor="1D6340")
            cell.alignment = Alignment(horizontal="center")

        for row in range(2, 22):
            ws.cell(row=row, column=1, value=row - 1)
            ws.cell(row=row, column=2, value=f"Товар {row - 1}")
            ws.cell(row=row, column=3, value="Категорія A")
            ws.cell(row=row, column=4, value=(row - 1) * 3)
            ws.cell(row=row, column=5, value=round((row - 1) * 12.5, 2))
            ws.cell(row=row, column=6, value=round((row - 1) * 3 * 12.5, 2))

        # Second sheet
        ws2 = wb.create_sheet("Підсумок")
        ws2["A1"] = "Загальна сума"
        ws2["B1"] = "=SUM(Звіт!F2:F21)"
        wb.save(path)
        return path

    def test_xlsx_fallback(self) -> None:
        try:
            import openpyxl              # noqa: F401
            from reportlab.platypus import Table  # noqa: F401
        except ImportError:
            self.skipTest("openpyxl or reportlab not installed")
        eng = _make_engine()
        eng._soffice = None              # force Python fallback
        src = self._make_xlsx()
        dst = self.out()
        r   = eng.convert(src, dst)
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(dst))

    def test_xlsx_landscape(self) -> None:
        try:
            import openpyxl              # noqa: F401
            from reportlab.platypus import Table  # noqa: F401
        except ImportError:
            self.skipTest("openpyxl or reportlab not installed")
        eng = _make_engine()
        eng._soffice = None
        r   = eng.convert(
            self._make_xlsx(), self.out(), _opts(orientation="landscape")
        )
        self.assertTrue(r.success, r.errors)


# ═══════════════════════════════════════════════════════════════════════════════
# Async
# ═══════════════════════════════════════════════════════════════════════════════

class TestAsyncConversion(ConverterTestBase):

    def test_async_txt(self) -> None:
        import asyncio
        path = self.src("async.txt")
        Path(path).write_text("Async test\nРядок 2\n", encoding="utf-8")
        eng = _make_engine()
        dst = self.out()
        r   = asyncio.run(eng.convert_async(path, dst))
        self.assertTrue(r.success, r.errors)
        self.assertTrue(_pdf_valid(dst))


# ═══════════════════════════════════════════════════════════════════════════════
# Batch
# ═══════════════════════════════════════════════════════════════════════════════

class TestBatchConversion(ConverterTestBase):

    def test_batch_txt_csv(self) -> None:
        # Create two source files
        txt = self.src("a.txt")
        csv_ = self.src("b.csv")
        Path(txt).write_text("Batch A\n" * 5, encoding="utf-8")
        with open(csv_, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["Col1", "Col2"])
            w.writerows([[f"R{i}", i * 10] for i in range(1, 6)])

        eng     = _make_engine()
        jobs    = [(txt, self.out("a.pdf")), (csv_, self.out("b.pdf"))]
        prog_log: list[tuple[int, str, str]] = []
        results = eng.convert_batch(
            jobs,
            on_progress=lambda p, s, f: prog_log.append((p, s, f)),
        )

        self.assertEqual(len(results), 2)
        for i, r in enumerate(results):
            self.assertTrue(r.success, f"Job {i} failed: {r.errors}")
        self.assertTrue(prog_log)  # progress was called


# ═══════════════════════════════════════════════════════════════════════════════
# Error handling
# ═══════════════════════════════════════════════════════════════════════════════

class TestErrorHandling(ConverterTestBase):

    def test_missing_input(self) -> None:
        eng = _make_engine()
        r   = eng.convert("/no/such/file.docx", self.out())
        self.assertFalse(r.success)
        self.assertTrue(any("not found" in e.lower() for e in r.errors))

    def test_unsupported_format(self) -> None:
        path = self.src("file.xyz")
        Path(path).write_text("data", encoding="utf-8")
        eng = _make_engine()
        r   = eng.convert(path, self.out())
        self.assertFalse(r.success)
        self.assertTrue(r.errors)

    def test_conversion_time_recorded(self) -> None:
        path = self.src("t.txt")
        Path(path).write_text("time test", encoding="utf-8")
        eng = _make_engine()
        r   = eng.convert(path, self.out())
        self.assertTrue(r.success)
        self.assertGreater(r.conversion_time, 0.0)

    def test_result_method_used(self) -> None:
        path = self.src("m.txt")
        Path(path).write_text("method test", encoding="utf-8")
        eng = _make_engine()
        r   = eng.convert(path, self.out())
        self.assertTrue(r.success)
        self.assertNotEqual(r.method_used, "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
