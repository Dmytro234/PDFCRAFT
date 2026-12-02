import re
import base64
import os

SCREENS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "_screens_out")

ALT_TO_KEY = {
    "Головна сторінка PDFCraft": "home",
    "Об'єднати PDF": "merge",
    "Розбити PDF": "split",
    "Вибрати сторінки": "pages",
    "Стиснути PDF": "compress",
    "Конвертер": "converter",
    "EML → PDF": "eml2pdf",
    "Нумерація сторінок": "pagenums",
    "Редактор PDF": "edit",
    "Пошук у PDF": "search",
    "Перейменувати / ID": "renameid",
    "Додати файл до кожного": "attach",
    "Покращення якості PDF": "enhance",
    "Класифікація PDF": "classify",
    "Захист паролем": "protect",
}

NEW_PROTECT_H1 = "Захист паролем"
NEW_PROTECT_SUB = ('Захищає паролем PDF (шифрування AES-256), а також документи Word (.docx) та '
                    'Excel (.xlsx) — надійний спосіб убезпечити конфіденційні файли перед пересиланням. '
                    'Той самий інструмент знімає пароль, якщо він відомий.')
NEW_PROTECT_STEPS = (
    '<ol class="steps"><li><span class="step-num" style="background:#FCD34D">1</span>\n'
    '                <div><div class="step-title">Оберіть тип файлу та дію</div><div class="step-desc">Вгорі перемкніть тип документа — PDF, Word (.docx) чи Excel (.xlsx), і дію — «Захистити» або «Зняти захист».</div></div></li>'
    '<li><span class="step-num" style="background:#FCD34D">2</span>\n'
    '                <div><div class="step-title">Завантажте файл</div><div class="step-desc">Оберіть документ відповідного формату, який потрібно захистити або розшифрувати.</div></div></li>'
    '<li><span class="step-num" style="background:#FCD34D">3</span>\n'
    '                <div><div class="step-title">Введіть пароль</div><div class="step-desc">При захисті індикатор надійності одразу покаже, наскільки складно буде підібрати введений пароль. При знятті захисту введіть пароль, яким документ вже зашифровано.</div></div></li>'
    '<li><span class="step-num" style="background:#FCD34D">4</span>\n'
    '                <div><div class="step-title">Налаштуйте дозволи (лише для PDF)</div><div class="step-desc">У «Розширених налаштуваннях» можна окремо дозволити або заборонити друк, копіювання тексту та редагування документа.</div></div></li>'
    '<li><span class="step-num" style="background:#FCD34D">5</span>\n'
    '                <div><div class="step-title">Натисніть кнопку дії</div><div class="step-desc">Файл буде зашифровано або розшифровано, після чого одразу можна завантажити результат.</div></div></li></ol>'
)

HOTKEYS_CARDS = [
    ("Навігація", [
        ("Alt+0–9", "Перейти до інструменту"),
        ("Alt+Shift+1…8", "До додаткових інструментів"),
        ("Alt+→ / Alt+←", "Наступний / попередній інструмент"),
        ("Ctrl/⌘+F", "Відкрити пошук у PDF"),
        ("Ctrl/⌘+B", "Згорнути / розгорнути сайдбар"),
    ]),
    ("Файли", [
        ("Ctrl/⌘+O", "Відкрити діалог завантаження"),
        ("Del", "Видалити виділений файл"),
        ("Ctrl/⌘+Shift+Del", "Очистити всі файли"),
        ("Ctrl/⌘+A", "Виділити всі файли"),
        ("F2", "Перейменувати виділений файл"),
    ]),
    ("Дії та обробка", [
        ("Ctrl/⌘+Enter", "Запустити обробку"),
        ("Esc", "Скасувати обробку"),
        ("Ctrl/⌘+S", "Завантажити результат"),
        ("Ctrl/⌘+Shift+S", "Завантажити все (ZIP)"),
        ("Ctrl/⌘+Z / Ctrl/⌘+Y", "Скасувати / повторити дію"),
    ]),
    ("Перегляд і редактор", [
        ("Space", "Відкрити прев'ю виділеного файлу"),
        ("Esc", "Закрити модал / прев'ю"),
        ("R / Shift+R", "Повернути сторінку за / проти год."),
        ("Del", "Видалити поточну сторінку"),
        ("Ctrl/⌘+↑ / ↓", "Перемістити сторінку"),
    ]),
    ("Інтерфейс", [
        ("Ctrl/⌘+Shift+T", "Перемкнути тему"),
        ("?", "Показати цей список"),
        ("Ctrl/⌘+K", "Пошук інструментів"),
    ]),
]

HOTKEYS_ICON_SVG = (
    '<svg class="tool-icon-big" style="color:#4ADE80" viewBox="0 0 24 24" fill="none" '
    'xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
    '<rect x="2" y="6" width="20" height="13" rx="2.4" stroke="currentColor" stroke-width="1.6"/>'
    '<path d="M5.5 10h.01M8.5 10h.01M11.5 10h.01M14.5 10h.01M17.5 10h.01M5.5 13h.01M8.5 13h.01M11.5 13h.01M14.5 13h.01M17.5 13h.01" '
    'stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
    '<path d="M7 16.3h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
)

HOTKEYS_CSS = """
  /* Hotkeys */
  .hotkeys-grid { position:relative; z-index:1; display:flex; gap: 14px; margin-top: 6px; }
  .hk-card { flex:1; background: HK_CARD_BG; border: 1px solid HK_BORDER; border-radius: 14px; padding: 14px 15px; }
  .hk-card h3 { font-size: 12px; margin: 0 0 8px; color: HK_ACCENT; }
  .hk-row { display:flex; flex-direction:column; gap: 3px; padding: 5px 0; border-bottom: 1px solid HK_BORDER; }
  .hk-row:last-child { border-bottom: none; }
  .hk-desc { font-size: 10.5px; color: HK_MUTED; }
  .hk-kbd { font-family: inherit; font-size: 9.5px; font-weight: 700; padding: 2px 5px; border-radius: 5px; border: 1px solid HK_BORDER; background: HK_KBD_BG; color: HK_TEXT; white-space: nowrap; }
"""


def build_navstrip(theme_colors, active_key):
    items = [
        ("home", "Головна"), ("merge", "Об'єднати"), ("split", "Розбити"), ("pages", "Сторінки"),
        ("compress", "Стиснути"), ("converter", "Конвертер"), ("eml2pdf", "EML"), ("pagenums", "Нумерація"),
        ("edit", "Редактор"), ("search", "Пошук"), ("renameid", "ID"), ("attach", "+Файл"),
        ("enhance", "Покращення"), ("classify", "Класифікація"), ("protect", "Захист"), ("hotkeys", "Клавіші"),
    ]
    colors = {
        "home": "#16A34A", "merge": "#34D399", "split": "#F87171", "pages": "#38BDF8", "compress": "#FB923C",
        "converter": "#2DD4BF", "eml2pdf": "#38BDF8", "pagenums": "#FBBF24", "edit": "#F472B6", "search": "#818CF8",
        "renameid": "#A78BFA", "attach": "#38BDF8", "enhance": "#C4B5FD", "classify": "#67E8F9",
        "protect": "#FCD34D", "hotkeys": "#4ADE80",
    }
    parts = []
    for key, label in items:
        if key == active_key:
            c = colors[key]
            parts.append(f'<a class="navpill navpill-active" href="#slide-{key}" style="background:{c}1E;border-color:{c};color:{theme_colors["active_text"]};">{label}</a>')
        else:
            parts.append(f'<a class="navpill" href="#slide-{key}" style="">{label}</a>')
    return '<nav class="navstrip">' + ''.join(parts) + '</nav>'


def build_hotkeys_section(theme, page_num, total):
    cards_html = []
    for title, rows in HOTKEYS_CARDS:
        rows_html = ''.join(
            f'<div class="hk-row"><span class="hk-kbd">{keys}</span><span class="hk-desc">{desc}</span></div>'
            for keys, desc in rows
        )
        cards_html.append(f'<div class="hk-card"><h3>{title}</h3>{rows_html}</div>')
    grid = f'<div class="hotkeys-grid">{"".join(cards_html)}</div>'

    footer_theme_label = "Інструкція користувача"
    section = f'''        <section class="slide" id="slide-hotkeys">
          {build_navstrip(theme, "hotkeys")}
          <div class="content">
            <div class="tool-header" style="border-bottom:none;margin-bottom:10px;padding-bottom:0;">
              {HOTKEYS_ICON_SVG}
              <div>
                <h1>Гарячі клавіші</h1>
                <p class="slide-sub">Керуйте PDFCraft без миші — швидка навігація між інструментами, робота з файлами та запуск обробки одним натисканням. Повний перелік завжди доступний і в застосунку — натисніть «?».</p>
              </div>
            </div>
            {grid}
          </div>
          <div class="footer">
      <span class="footer-brand">PDFCraft</span><span class="footer-sep">/</span><span>{footer_theme_label}</span>
      <span class="footer-page"><a class="footer-nav" href="#slide-protect">‹</a><span class="footer-page-num">{page_num} / {total}</span><a class="footer-nav" href="#slide-end">›</a></span>
    </div>
        </section>
'''
    return section


def process(path, theme_name):
    with open(path, encoding="utf-8") as f:
        html = f.read()

    orig_len = len(html)

    # 1. Renumber "/ 17" -> "/ 18"
    html = html.replace(" / 17</span>", " / 18</span>")

    # 2. Protect slide footer: point next-arrow to hotkeys instead of end
    old_marker = '<a class="footer-nav" href="#slide-end">›</a></span>\n    </div>\n        </section>\n    <section class="slide closing" id="slide-end">'
    assert old_marker in html, "protect footer marker not found"
    new_marker = '<a class="footer-nav" href="#slide-hotkeys">›</a></span>\n    </div>\n        </section>\n    <section class="slide closing" id="slide-end">'
    html = html.replace(old_marker, new_marker)

    # 3. Add navstrip "Клавіші" pill to every existing navstrip (all slides pre-hotkeys)
    def add_pill(m):
        nav = m.group(0)
        if 'slide-hotkeys' in nav:
            return nav
        return nav.replace('</nav>', '<a class="navpill" href="#slide-hotkeys" style="">Клавіші</a></nav>')

    html = re.sub(r'<nav class="navstrip">.*?</nav>', add_pill, html)

    # 4. Replace protect h1/sub/steps
    html = re.sub(
        r'(<h1>Захист паролем</h1>\s*<p class="slide-sub">).*?(</p>)',
        lambda m: m.group(1) + NEW_PROTECT_SUB + m.group(2),
        html, count=1, flags=re.S
    )
    html = re.sub(
        r'<ol class="steps"><li><span class="step-num" style="background:#FCD34D">1</span>.*?</ol>',
        NEW_PROTECT_STEPS,
        html, count=1, flags=re.S
    )

    # 5. Insert Hotkeys CSS before "/* Overview page */" marker isn't unique enough; insert before ".closing {"
    if theme_name == "light":
        css = (HOTKEYS_CSS
               .replace("HK_CARD_BG", "#FFFFFF").replace("HK_BORDER", "#E5E7EB")
               .replace("HK_ACCENT", "#16A34A").replace("HK_MUTED", "#4B5563")
               .replace("HK_KBD_BG", "#F5F7FA").replace("HK_TEXT", "#0F1117"))
        active_text = "#0F1117"
    else:
        css = (HOTKEYS_CSS
               .replace("HK_CARD_BG", "#1A1D24").replace("HK_BORDER", "#2D313D")
               .replace("HK_ACCENT", "#4ADE80").replace("HK_MUTED", "#9CA3AF")
               .replace("HK_KBD_BG", "#181B22").replace("HK_TEXT", "#F9FAFB"))
        active_text = "#F9FAFB"

    assert "  .closing { display:flex;" in html
    html = html.replace("  .closing { display:flex;", css + "\n  .closing { display:flex;", 1)

    # 6. Insert Hotkeys slide section before closing section
    hotkeys_html = build_hotkeys_section({"active_text": active_text}, 17, 18)
    closing_anchor = '    <section class="slide closing" id="slide-end">'
    assert closing_anchor in html
    assert 'id="slide-hotkeys"' not in html
    html = html.replace(closing_anchor, hotkeys_html + closing_anchor, 1)

    # 7. Fix closing paragraph reference + add Hotkeys endpill
    html = html.replace(
        'через кнопку «Інструкція» вгорі праворуч у застосунку',
        'через кнопку «Мануал» вгорі праворуч у застосунку'
    )
    html = html.replace(
        '<a class="endpill" href="#slide-protect" style="border-color:#FCD34D66">Захист паролем</a></div>',
        '<a class="endpill" href="#slide-protect" style="border-color:#FCD34D66">Захист паролем</a>'
        '<a class="endpill" href="#slide-hotkeys" style="border-color:#4ADE8066">Гарячі клавіші</a></div>'
    )

    # 8. Replace all screenshot base64 images
    def replace_img2(m):
        alt = m.group(1)
        key = ALT_TO_KEY.get(alt)
        if key is None:
            return m.group(0)
        theme_prefix = "dark" if theme_name == "dark" else "light"
        fname = os.path.join(SCREENS_DIR, f"{theme_prefix}_{key}.jpg")
        with open(fname, "rb") as imf:
            b64 = base64.b64encode(imf.read()).decode("ascii")
        return f'<img src="data:image/jpeg;base64,{b64}" alt="{alt}"/>'

    html = re.sub(
        r'<img src="data:image/jpeg;base64,[^"]+" alt="([^"]+)"/>',
        lambda m: replace_img2(m),
        html
    )

    with open(path, "w", encoding="utf-8") as f:
        f.write(html)

    print(theme_name, "done. length", orig_len, "->", len(html))


process("Для_користувачів/PDFCraft_Інструкція_користувача_світла_тема.html", "light")
process("Для_користувачів/PDFCraft_Інструкція_користувача_темна_тема.html", "dark")
