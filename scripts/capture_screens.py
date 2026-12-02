"""
One-off script: capture fresh PDFCraft screenshots (light+dark, 15 screens)
from the running dev server for the user guide. Not part of the app build.
"""
import os
from playwright.sync_api import sync_playwright
from PIL import Image
import io

BASE_URL = "http://localhost:3000"
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "_screens_out")
os.makedirs(OUT_DIR, exist_ok=True)

TOOLS = [
    ("home", None, ".lp-root"),
    ("merge", "Об'єднати PDF", ".card"),
    ("split", "Розділити PDF", ".card"),
    ("pages", "Сторінки PDF", ".card"),
    ("compress", "Стиснути PDF", ".card"),
    ("converter", "Конвертер PDF", ".card"),
    ("eml2pdf", "EML → PDF", ".card"),
    ("pagenums", "Нумерація сторінок", ".card"),
    ("edit", "Редагувати PDF", ".card"),
    ("search", "Пошук тексту в PDF", ".card"),
    ("renameid", "Додати ID до назви файлу", ".card"),
    ("autorename", "Авто-перейменування за жирним чорним заголовком", ".card"),
    ("attach", "Додати файл до кожного PDF", ".card"),
    ("enhance", "Покращення якості PDF", ".card"),
    ("classify", "Класифікація документів PDF", ".card"),
    ("protect", "Захист паролем PDF", ".card"),
]

TARGET_WIDTH = 1000

def set_theme(page, theme):
    page.evaluate(f"""() => {{
        localStorage.setItem('pdfcraft-theme', '{theme}');
        document.documentElement.setAttribute('data-theme', '{theme}');
    }}""")

def capture(page, key, button_title, selector, theme):
    if button_title:
        page.click(f'.tool-nav-btn[title="{button_title}"]')
    else:
        page.click('.tool-nav-btn[title="Головна сторінка"]')
    page.wait_for_timeout(600)
    el = page.query_selector(selector)
    if el is None:
        raise RuntimeError(f"selector not found: {selector} for {key}")
    box = el.bounding_box()
    vp = page.viewport_size
    if box and box["height"] + box["y"] > vp["height"]:
        page.set_viewport_size({"width": vp["width"], "height": int(box["height"] + box["y"] + 40)})
        page.wait_for_timeout(150)
    png_bytes = el.screenshot(type="png", animations="disabled", timeout=15000)
    im = Image.open(io.BytesIO(png_bytes)).convert("RGB")
    if im.width != TARGET_WIDTH:
        ratio = TARGET_WIDTH / im.width
        im = im.resize((TARGET_WIDTH, round(im.height * ratio)), Image.LANCZOS)
    out_path = os.path.join(OUT_DIR, f"{theme}_{key}.jpg")
    im.save(out_path, "JPEG", quality=88, optimize=True)
    print("saved", out_path, im.size)

def main():
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1600, "height": 1000})
        page.goto(BASE_URL, wait_until="networkidle")
        page.wait_for_timeout(500)
        for theme in ("dark", "light"):
            set_theme(page, theme)
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(500)
            for key, title, selector in TOOLS:
                out_path = os.path.join(OUT_DIR, f"{theme}_{key}.jpg")
                if os.path.exists(out_path):
                    continue
                for attempt in range(3):
                    try:
                        capture(page, key, title, selector, theme)
                        break
                    except Exception as e:
                        print(f"retry {key} {theme} attempt {attempt}: {e}")
                        page.wait_for_timeout(800)
                else:
                    print(f"FAILED: {theme}_{key}")
        browser.close()

if __name__ == "__main__":
    main()
