import os
import io
import zipfile
import shutil
from PIL import Image
from docx import Document

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCREENS_DIR = os.path.join(BASE, "scripts", "_screens_out")
DOCX_PATH = os.path.join(BASE, "Для_користувачів", "Посібник_користувача_PDFCraft.docx")

IMAGE_ORDER = [
    "home", "merge", "split", "pages", "compress", "converter", "eml2pdf",
    "pagenums", "edit", "search", "renameid", "attach", "enhance", "classify", "protect",
]

# ---- Step 1: update text content ----
doc = Document(DOCX_PATH)
paras = doc.paragraphs

def find_index(text_prefix):
    for i, p in enumerate(paras):
        if p.text.strip() == text_prefix:
            return i
    raise ValueError("not found: " + text_prefix)

idx_protect_desc = find_index("Шифрує PDF-документ паролем за стандартом AES-256, щоб його не міг відкрити сторонній.")
paras[idx_protect_desc].runs[0].text = (
    "Захищає паролем PDF (шифрування AES-256), а також документи Word (.docx) та Excel (.xlsx) — "
    "надійний спосіб убезпечити конфіденційні файли перед пересиланням. Той самий інструмент знімає "
    "пароль, якщо він відомий."
)

step_texts = [
    ("1. ", "Оберіть тип файлу та дію — вгорі перемкніть тип документа: PDF, Word (.docx) чи Excel (.xlsx), і дію: «Захистити» або «Зняти захист»."),
    ("2. ", "Завантажте файл відповідного формату, який потрібно захистити або розшифрувати."),
    ("3. ", "Введіть пароль — індикатор надійності одразу покаже, наскільки складно буде його підібрати."),
    ("4. ", "За потреби розгорніть «Розширені налаштування» (лише для PDF) і оберіть дозволи: друк, копіювання тексту, редагування документа."),
]
step_indices = [
    find_index("1. Завантажте файл, який потрібно захистити."),
    find_index("2. Введіть пароль для відкриття — індикатор одразу покаже, наскільки він надійний."),
    find_index("3. За потреби розгорніть «Розширені налаштування» і оберіть дозволи: друк, копіювання тексту, редагування документа."),
    find_index("4. Натисніть «Захистити PDF» і завантажте зашифрований файл."),
]
for idx, (num, desc) in zip(step_indices, step_texts):
    p = paras[idx]
    p.runs[0].text = num
    p.runs[1].text = desc

# add a 5th step after the (now-modified) 4th step paragraph, before the blank spacer that follows it
p4 = paras[step_indices[3]]
blank_after_step4 = doc.paragraphs[step_indices[3] + 1]
new_step5 = blank_after_step4.insert_paragraph_before("", style=p4.style)
r1 = new_step5.add_run("5. ")
r1.bold = True
new_step5.add_run("Натисніть кнопку дії — файл буде зашифровано або розшифровано, після чого одразу можна завантажити результат.")

# ---- Insert Hotkeys section before "Питання та підтримка" ----
def find_heading(text):
    for p in doc.paragraphs:
        if p.text.strip() == text:
            return p
    raise ValueError("heading not found: " + text)

support_heading = find_heading("Питання та підтримка")

HOTKEYS = [
    ("Навігація", [
        ("Alt+0–9", "перейти до інструменту"),
        ("Alt+Shift+1…8", "перейти до додаткових інструментів"),
        ("Alt+← / Alt+→", "попередній / наступний інструмент"),
        ("Ctrl/⌘+F", "відкрити пошук у PDF"),
        ("Ctrl/⌘+B", "згорнути / розгорнути бічну панель"),
    ]),
    ("Файли", [
        ("Ctrl/⌘+O", "відкрити діалог завантаження"),
        ("Del", "видалити виділений файл"),
        ("Ctrl/⌘+Shift+Del", "очистити всі файли"),
        ("F2", "перейменувати виділений файл"),
    ]),
    ("Дії та обробка", [
        ("Ctrl/⌘+Enter", "запустити обробку"),
        ("Ctrl/⌘+S", "завантажити результат"),
        ("Ctrl/⌘+Shift+S", "завантажити все (ZIP)"),
        ("Ctrl/⌘+Z / Ctrl/⌘+Y", "скасувати / повторити дію"),
    ]),
    ("Інтерфейс", [
        ("Ctrl/⌘+Shift+T", "перемкнути тему"),
        ("?", "показати повний список гарячих клавіш"),
        ("Ctrl/⌘+K", "пошук інструментів"),
    ]),
]

# Insert in reverse so each insert_paragraph_before keeps pushing correctly above the heading
new_paras = []

heading2 = support_heading.insert_paragraph_before("15. Гарячі клавіші", style=None)
heading2.style = doc.styles["Heading 2"]

desc = support_heading.insert_paragraph_before(
    "Керуйте PDFCraft без миші — швидка навігація між інструментами, робота з файлами та запуск "
    "обробки одним натисканням. Повний перелік завжди доступний і в застосунку — натисніть «?».",
    style=doc.styles["Normal"],
)

for category, rows in HOTKEYS:
    cat_p = support_heading.insert_paragraph_before("", style=doc.styles["Normal"])
    r = cat_p.add_run(category + ":")
    r.bold = True
    for keys, action in rows:
        row_p = support_heading.insert_paragraph_before("", style=doc.styles["List Bullet"])
        rk = row_p.add_run(keys)
        rk.bold = True
        row_p.add_run(" — " + action)

spacer = support_heading.insert_paragraph_before("", style=doc.styles["Normal"])

# ---- Fix "Мануал" button reference ----
support_body = None
for p in doc.paragraphs:
    if "кнопку «Інструкція» вгорі праворуч" in p.text:
        support_body = p
        break
if support_body is not None:
    support_body.runs[0].text = support_body.runs[0].text.replace(
        "кнопку «Інструкція» вгорі праворуч", "кнопку «Мануал» вгорі праворуч"
    )

doc.save(DOCX_PATH)
print("text content updated")

# ---- Step 2: replace embedded images (word/media/imageN.png) via zip surgery ----
tmp_path = DOCX_PATH + ".tmp"
with zipfile.ZipFile(DOCX_PATH, "r") as zin:
    names = zin.namelist()
    with zipfile.ZipFile(tmp_path, "w", zipfile.ZIP_DEFLATED) as zout:
        for name in names:
            data = zin.read(name)
            m = None
            for i, key in enumerate(IMAGE_ORDER, start=1):
                if name == f"word/media/image{i}.png":
                    m = key
                    break
            if m is not None:
                jpg_path = os.path.join(SCREENS_DIR, f"light_{m}.jpg")
                im = Image.open(jpg_path).convert("RGB")
                buf = io.BytesIO()
                im.save(buf, "PNG", optimize=True)
                data = buf.getvalue()
                print("replaced", name, "with light_" + m + ".jpg")
            zout.writestr(name, data)

shutil.move(tmp_path, DOCX_PATH)
print("images replaced, docx saved:", DOCX_PATH)
