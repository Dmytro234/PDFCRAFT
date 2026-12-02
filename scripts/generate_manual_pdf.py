"""Regenerate the PDFCraft user manual PDFs (dark + light) from
frontend/public/instruction/index.html.

Page size and margins live in that file's own `@page` CSS rule, not here —
Chromium's page.pdf({margin}) paints margins as blank paper that ignores
the page background, which looks wrong on a dark theme. Keeping margin in
CSS means the background fills the page edge-to-edge in both themes.

Usage:
    python scripts/generate_manual_pdf.py
"""
import os
import time

from playwright.sync_api import sync_playwright

INSTRUCTION_DIR = os.path.join(os.path.dirname(__file__), "..", "frontend", "public", "instruction")
INDEX_HTML = os.path.abspath(os.path.join(INSTRUCTION_DIR, "index.html"))

TARGETS = [
    (None, os.path.join(INSTRUCTION_DIR, "PDFCraft-manual.pdf")),
    ("light", os.path.join(INSTRUCTION_DIR, "PDFCraft-manual-light.pdf")),
]


def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        for theme, out_path in TARGETS:
            page = browser.new_page()
            url = "file:///" + INDEX_HTML.replace(os.sep, "/") + "?v=" + str(time.time())
            if theme:
                url += "&theme=" + theme
            page.goto(url)
            page.wait_for_timeout(300)
            page.pdf(path=os.path.abspath(out_path), print_background=True, prefer_css_page_size=True)
            page.close()
            print("wrote", out_path)
        browser.close()


if __name__ == "__main__":
    main()
