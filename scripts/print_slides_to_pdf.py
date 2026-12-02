from playwright.sync_api import sync_playwright
import os

PAIRS = [
    ("Для_користувачів/PDFCraft_Інструкція_користувача_світла_тема.html",
     "Для_користувачів/PDFCraft_Інструкція_користувача_світла_тема.pdf"),
    ("Для_користувачів/PDFCraft_Інструкція_користувача_темна_тема.html",
     "Для_користувачів/PDFCraft_Інструкція_користувача_темна_тема.pdf"),
]

with sync_playwright() as p:
    browser = p.chromium.launch()
    for html_path, pdf_path in PAIRS:
        page = browser.new_page()
        abs_path = os.path.abspath(html_path).replace(os.sep, "/")
        page.goto("file:///" + abs_path)
        page.wait_for_timeout(300)
        page.pdf(
            path=pdf_path,
            width="1280px",
            height="720px",
            print_background=True,
            margin={"top": "0", "bottom": "0", "left": "0", "right": "0"},
            prefer_css_page_size=True,
        )
        page.close()
        print("wrote", pdf_path)
    browser.close()
