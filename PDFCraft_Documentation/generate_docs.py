"""
PDFCraft — Documentation Generator v2
Full redesign: correct column widths, Cyrillic DejaVuSans, clean grid.

Page geometry (landscape A4):
  PAGE_W = 841.9 pt,  PAGE_H = 595.3 pt
  Margins H = 26 mm = 73.7 pt  → CW = 694.5 pt
  Two-column: CL = CR = 340.2 pt,  GAP = 14 pt

All nested table widths are passed explicitly — no CW leakage into sub-tables.
"""

# ── Imports ────────────────────────────────────────────────────────────────────
from reportlab.lib.pagesizes import landscape, A4
from reportlab.lib import colors
from reportlab.lib.units import mm
from reportlab.platypus import (
    SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, PageBreak,
)
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_RIGHT
from reportlab.platypus.flowables import Flowable
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
import os

# ── Fonts (Cyrillic support) ───────────────────────────────────────────────────
_FDIR = "C:/Windows/Fonts"
FR    = "DejaVu"       # regular
FB    = "DejaVuBold"   # bold

pdfmetrics.registerFont(TTFont(FR, os.path.join(_FDIR, "DejaVuSans.ttf")))
pdfmetrics.registerFont(TTFont(FB, os.path.join(_FDIR, "DejaVuSans-Bold.ttf")))
pdfmetrics.registerFontFamily("DejaVu", normal=FR, bold=FB, italic=FR, boldItalic=FB)

# ── Page geometry ──────────────────────────────────────────────────────────────
PAGE_W, PAGE_H = landscape(A4)   # 841.9 × 595.3 pt
MH   = 26 * mm                   # horizontal margin  = 73.7 pt
MV   = 18 * mm                   # vertical margin    = 51.0 pt
CW   = PAGE_W - 2 * MH           # content width      = 694.5 pt
GAP  = 14                         # column gap pt
CL   = (CW - GAP) / 2            # left column        = 340.2 pt
CR   = CL                         # right column       = 340.2 pt
FOOT_H = 20                       # footer bar height
TOP_H  = 14                       # top header bar height

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                   "PDFCraft_Documentation.pdf")

# ── Color palette ──────────────────────────────────────────────────────────────
CT   = colors.HexColor("#1e293b")   # title
CS   = colors.HexColor("#64748b")   # subtitle / muted
CB   = colors.HexColor("#334155")   # body text
CG   = colors.HexColor("#22c55e")   # accent green
CGD  = colors.HexColor("#15803d")   # dark green (header bar, section labels)
CGBG = colors.HexColor("#f0fdf4")   # light green background
CGBD = colors.HexColor("#bbf7d0")   # green border
CW_  = colors.white
CGR  = colors.HexColor("#f8fafc")   # light gray row alt
CBD  = colors.HexColor("#e2e8f0")   # border gray
CMT  = colors.HexColor("#94a3b8")   # muted gray text
CCV  = colors.HexColor("#d1fae5")   # cover subtitle
CCA  = colors.HexColor("#a7f3d0")   # cover meta
CCM  = colors.HexColor("#86efac")   # cover dim

# ── Custom flowables ───────────────────────────────────────────────────────────

class StepBadge(Flowable):
    """Green filled circle with white number, 24×24 pt."""
    D = 24   # diameter

    def __init__(self, n):
        Flowable.__init__(self)
        self.n      = str(n)
        self.width  = self.D
        self.height = self.D

    def draw(self):
        r = self.D / 2
        self.canv.setFillColor(CG)
        self.canv.circle(r, r, r, fill=1, stroke=0)
        self.canv.setFillColor(CW_)
        self.canv.setFont(FB, 11)
        # baseline = center_y - ~3.5 pt (half cap-height of 11pt)
        self.canv.drawCentredString(r, r - 3.8, self.n)


class HRule(Flowable):
    def __init__(self, w=None, color=CG, thick=2):
        Flowable.__init__(self)
        self.width  = w or CW
        self.height = thick
        self.color  = color
        self.thick  = thick

    def draw(self):
        self.canv.setStrokeColor(self.color)
        self.canv.setLineWidth(self.thick)
        self.canv.line(0, 0, self.width, 0)


def sp(n=8):
    return Spacer(1, n)


# ── Styles ─────────────────────────────────────────────────────────────────────

def _st(name, f=FR, sz=11, ld=16, col=CB, al=TA_LEFT,
        af=0, bf=0, li=0, fli=0):
    return ParagraphStyle(name, fontName=f, fontSize=sz, leading=ld,
                          textColor=col, alignment=al,
                          spaceAfter=af, spaceBefore=bf,
                          leftIndent=li, firstLineIndent=fli)

S = {
    # ── Cover ──────────────────────────────────────────────────────────────────
    "COV_T":  _st("ct",  FB,  50, 56, CW_,  TA_LEFT, af=4),
    "COV_BY": _st("cby", FR,  16, 22, CCV,  TA_LEFT, af=6),
    "COV_M":  _st("cm",  FR,  12, 17, CCA,  TA_LEFT, af=4),
    "COV_V":  _st("cv",  FR,  10, 14, CCM,  TA_LEFT),

    # ── Slide headings ─────────────────────────────────────────────────────────
    "H1":     _st("h1",  FB,  26, 32, CT,   TA_LEFT, af=2),
    "H1S":    _st("h1s", FR,  11, 15, CS,   TA_LEFT, af=2),
    "SEC":    _st("sec", FB,  10, 14, CGD,  TA_LEFT, af=2, bf=4),

    # ── Body ───────────────────────────────────────────────────────────────────
    "BODY":   _st("bd",  FR,  11, 17, CB,   TA_LEFT, af=2),
    "BDSM":   _st("bs",  FR,  10, 15, CS,   TA_LEFT, af=2),
    "BUL":    _st("bl",  FR,  11, 18, CB,   TA_LEFT, af=2,  li=16, fli=-16),
    "BULSM":  _st("bls", FR,  10, 16, CB,   TA_LEFT, af=1,  li=14, fli=-14),
    "NOTE":   _st("nt",  FR,  10, 15, CGD,  TA_LEFT),

    # ── Cards ──────────────────────────────────────────────────────────────────
    "CI":     _st("ci",  FB,  18, 22, CGD,  TA_CENTER),
    "CH":     _st("ch",  FB,  11, 15, CT,   TA_LEFT, af=2),
    "CBB":    _st("cbb", FR,  10, 14, CS,   TA_LEFT),

    # ── Steps ──────────────────────────────────────────────────────────────────
    "ST":     _st("st",  FB,  11, 15, CB,   TA_LEFT),
    "SD":     _st("sd",  FR,  10, 14, CS,   TA_LEFT),

    # ── Badge ──────────────────────────────────────────────────────────────────
    "BDG":    _st("bdg", FB,  10, 13, CGD,  TA_CENTER),

    # ── KV table ───────────────────────────────────────────────────────────────
    "TK":     _st("tk",  FB,  10, 14, CB,   TA_LEFT),
    "TV":     _st("tv",  FR,  10, 14, CS,   TA_LEFT),

    # ── Levels (compress) ──────────────────────────────────────────────────────
    "LH":     _st("lh",  FB,  13, 17, CT,   TA_CENTER),
    "LI":     _st("li",  FB,  15, 19, CGD,  TA_CENTER),
    "LD":     _st("ld",  FR,  10, 14, CS,   TA_LEFT),

    # ── Pipeline ───────────────────────────────────────────────────────────────
    "FI":     _st("fi",  FB,  16, 20, CGD,  TA_CENTER),
    "FL":     _st("fl",  FB,  10, 13, CT,   TA_CENTER),
    "FSB":    _st("fsb", FR,   9, 12, CS,   TA_CENTER),
    "ARR":    _st("ar",  FB,  16, 20, CG,   TA_CENTER),

    # ── FAQ ────────────────────────────────────────────────────────────────────
    "FQ":     _st("fq",  FB,  11, 16, CT,   TA_LEFT, af=2),
    "FA":     _st("fa",  FR,  10, 15, CS,   TA_LEFT, af=9),

    # ── Misc ───────────────────────────────────────────────────────────────────
    "BIG":    _st("bg",  FB,  24, 28, CT,   TA_LEFT),
    "CPY":    _st("cp",  FR,  10, 14, CS,   TA_CENTER),
    "FOOT":   _st("ft",  FR,   8, 11, CS,   TA_RIGHT),
}

# ── Page backgrounds ───────────────────────────────────────────────────────────

def _cover_bg(canv, doc):
    canv.saveState()
    canv.setFillColor(colors.HexColor("#0f4c25"))
    canv.rect(0, 0, PAGE_W, PAGE_H, fill=1, stroke=0)
    # decorative circles
    for x, y, r, col in [
        (PAGE_W - 85,  PAGE_H - 65, 180, "#166534"),
        (PAGE_W + 5,   25,          125, "#15803d"),
        (PAGE_W * .62, PAGE_H * .1, 80,  "#14532d"),
    ]:
        canv.setFillColor(colors.HexColor(col))
        canv.circle(x, y, r, fill=1, stroke=0)
    # left bright stripe
    canv.setFillColor(CG)
    canv.rect(0, 0, 10, PAGE_H, fill=1, stroke=0)
    canv.restoreState()


def _normal_bg(canv, doc):
    canv.saveState()
    # white page
    canv.setFillColor(CW_)
    canv.rect(0, 0, PAGE_W, PAGE_H, fill=1, stroke=0)
    # top header bar
    canv.setFillColor(CGD)
    canv.rect(0, PAGE_H - TOP_H, PAGE_W, TOP_H, fill=1, stroke=0)
    # left thin accent stripe
    canv.setFillColor(CG)
    canv.rect(0, FOOT_H, 5, PAGE_H - TOP_H - FOOT_H, fill=1, stroke=0)
    # footer bar
    canv.setFillColor(colors.HexColor("#f1f5f9"))
    canv.rect(0, 0, PAGE_W, FOOT_H, fill=1, stroke=0)
    canv.setStrokeColor(CGBD)
    canv.setLineWidth(0.5)
    canv.line(0, FOOT_H, PAGE_W, FOOT_H)
    # footer text
    canv.setFont(FR, 8)
    canv.setFillColor(CS)
    canv.drawString(MH, 6, "PDFCraft")
    canv.drawRightString(PAGE_W - MH, 6, f"Стор. {doc.page}")
    canv.restoreState()


def _on_page(canv, doc):
    if doc.page == 1:
        _cover_bg(canv, doc)
    else:
        _normal_bg(canv, doc)

# ── Layout builders ────────────────────────────────────────────────────────────

def slide_hdr(title, sub=None):
    """Slide title block: H1 + optional subtitle + green rule."""
    out = [sp(4), Paragraph(title, S["H1"])]
    if sub:
        out.append(Paragraph(sub, S["H1S"]))
    out += [HRule(CW, CG, 2.5), sp(12)]
    return out


def bul(icon, text, k="BUL"):
    return Paragraph(f"{icon}  {text}", S[k])


def two_col(L, R, lw=None, rw=None):
    """Two equal columns separated by GAP. L and R are lists of flowables."""
    lw = lw if lw is not None else CL
    rw = rw if rw is not None else CR
    t = Table([[L, R]], colWidths=[lw, rw])
    t.setStyle(TableStyle([
        ("VALIGN",       (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING",  (0, 0), (-1, -1), 0),
        ("RIGHTPADDING", (0, 0), (-1, -1), 0),
        ("TOPPADDING",   (0, 0), (-1, -1), 0),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 0),
    ]))
    return t


def cards_row(cards, w=None):
    """
    Horizontal card row.
    cards: list of (icon_str, title, body)
    All equal-width, green-light bg, border.
    """
    tw  = w or CW
    n   = len(cards)
    cw_ = tw / n
    row = []
    for icon, title, body in cards:
        row.append([
            Paragraph(icon,  S["CI"]),
            Paragraph(title, S["CH"]),
            Paragraph(body,  S["CBB"]),
        ])
    t = Table([row], colWidths=[cw_] * n)
    t.setStyle(TableStyle([
        ("VALIGN",       (0, 0), (-1, -1), "TOP"),
        ("ALIGN",        (0, 0), (-1, -1), "CENTER"),
        ("BACKGROUND",   (0, 0), (-1, -1), CGBG),
        ("BOX",          (0, 0), (-1, -1), 0.75, CGBD),
        ("INNERGRID",    (0, 0), (-1, -1), 0.75, CGBD),
        ("TOPPADDING",   (0, 0), (-1, -1), 10),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 10),
        ("LEFTPADDING",  (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
    ]))
    return t


def cards_2x2(cards, w=None):
    """2×2 card grid. Exactly 4 cards."""
    tw  = w or CW
    cw_ = tw / 2
    rows = []
    for i in range(0, 4, 2):
        row = []
        for icon, title, body in cards[i:i+2]:
            row.append([
                Paragraph(icon,  S["CI"]),
                Paragraph(title, S["CH"]),
                Paragraph(body,  S["CBB"]),
            ])
        rows.append(row)
    t = Table(rows, colWidths=[cw_, cw_])
    t.setStyle(TableStyle([
        ("VALIGN",       (0, 0), (-1, -1), "TOP"),
        ("ALIGN",        (0, 0), (-1, -1), "CENTER"),
        ("BACKGROUND",   (0, 0), (-1, -1), CGBG),
        ("BOX",          (0, 0), (-1, -1), 0.75, CGBD),
        ("INNERGRID",    (0, 0), (-1, -1), 0.75, CGBD),
        ("TOPPADDING",   (0, 0), (-1, -1), 10),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 10),
        ("LEFTPADDING",  (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
    ]))
    return t


def steps(data, w=None):
    """
    Numbered step list with green circle badges.
    data: list of (title, desc) — desc may be empty string.
    w: total table width (defaults to CW).
    """
    tw    = w if w is not None else CW
    n_col = 32   # badge column
    t_col = tw - n_col - 8
    rows  = []
    for i, (title, desc) in enumerate(data, 1):
        badge_cell = StepBadge(i)
        text_cell  = [Paragraph(title, S["ST"])]
        if desc:
            text_cell.append(Paragraph(desc, S["SD"]))
        rows.append([badge_cell, text_cell])
    t = Table(rows, colWidths=[n_col, t_col])
    t.setStyle(TableStyle([
        ("VALIGN",       (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN",        (0, 0), ( 0, -1), "CENTER"),
        ("LEFTPADDING",  (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("TOPPADDING",   (0, 0), (-1, -1), 7),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 7),
        ("LINEBELOW",    (0, 0), (-1, -2), 0.5, CBD),
    ]))
    return t


def badges(items, w=None, cols=3):
    """
    Badge grid.
    items: list of (icon, label).
    w: total width. cols: number of columns.
    Badge cell width = w/cols.
    """
    tw   = w if w is not None else CW
    cw_  = tw / cols
    # inner width for the nested badge table (with small inset)
    icw  = cw_ - 8
    rows = []
    row_ = []
    for i, (icon, label) in enumerate(items):
        cell = Table(
            [[Paragraph(f"{icon} {label}", S["BDG"])]],
            colWidths=[icw],
        )
        cell.setStyle(TableStyle([
            ("BACKGROUND",   (0, 0), (-1, -1), CGBG),
            ("BOX",          (0, 0), (-1, -1), 0.75, CG),
            ("TOPPADDING",   (0, 0), (-1, -1), 5),
            ("BOTTOMPADDING",(0, 0), (-1, -1), 5),
            ("LEFTPADDING",  (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ]))
        row_.append(cell)
        if len(row_) == cols:
            rows.append(row_); row_ = []
    if row_:
        while len(row_) < cols:
            row_.append(Spacer(icw, 1))
        rows.append(row_)
    t = Table(rows, colWidths=[cw_] * cols)
    t.setStyle(TableStyle([
        ("TOPPADDING",   (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 3),
        ("LEFTPADDING",  (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
    ]))
    return t


def kv(data, w=None, kr=0.42):
    """Two-column key-value table with alternating row bg."""
    tw  = w if w is not None else CW
    kw_ = tw * kr
    vw_ = tw - kw_
    rows = [[Paragraph(k, S["TK"]), Paragraph(v, S["TV"])] for k, v in data]
    t = Table(rows, colWidths=[kw_, vw_])
    t.setStyle(TableStyle([
        ("VALIGN",       (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING",  (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING",   (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 5),
        ("ROWBACKGROUNDS",(0,0), (-1, -1), [CW_, CGBG]),
        ("LINEBELOW",    (0, 0), (-1, -1), 0.5, CBD),
    ]))
    return t


def note_box(text, w=None):
    """Green-tinted highlighted note box."""
    tw = (w if w is not None else CW) - 0
    t = Table([[Paragraph(text, S["NOTE"])]], colWidths=[tw])
    t.setStyle(TableStyle([
        ("BACKGROUND",   (0, 0), (-1, -1), CGBG),
        ("BOX",          (0, 0), (-1, -1), 0.75, CGBD),
        ("LEFTPADDING",  (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("TOPPADDING",   (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 8),
    ]))
    return t

# ── Slide builders ─────────────────────────────────────────────────────────────

# ─ 1. Cover ───────────────────────────────────────────────────────────────────
def s_cover():
    return [
        sp(PAGE_H * 0.14),
        Paragraph("PDFCraft", S["COV_T"]),
        sp(12),
        HRule(CW * 0.40, colors.HexColor("#4ade80"), 2),
        sp(14),
        Paragraph(
            "Офіційна документація  \u00b7  Онлайн-інструмент для роботи з PDF",
            S["COV_M"]),
        sp(6),
        Paragraph("Версія 1.0  \u00b7  2026", S["COV_V"]),
    ]


# ─ 2. Overview ────────────────────────────────────────────────────────────────
def s_overview():
    out = slide_hdr("Огляд продукту",
                    "Що таке PDFCraft і для кого він призначений")

    left = [
        Paragraph(
            "PDFCraft \u2014 безкоштовний онлайн-інструмент "
            "для роботи з PDF прямо у браузері. "
            "Без реєстрації, без встановлення програм.",
            S["BODY"]),
        sp(10),
        Paragraph("Для кого:", S["SEC"]),
        bul("\u2714", "Офісні працівники \u2014 об'єднання та стиснення PDF"),
        bul("\u2714", "Студенти \u2014 збірка документів, витяг сторінок"),
        bul("\u2714", "Малий бізнес \u2014 підготовка звітів і рахунків"),
        bul("\u2714", "Будь-хто \u2014 безкоштовно, без реєстрації"),
        sp(10),
        Paragraph("8 вбудованих інструментів:", S["SEC"]),
        bul("\u25b8", "Об'єднання  \u00b7  Розділення  \u00b7  Стиснення", "BULSM"),
        bul("\u25b8", "Сторінки  \u00b7  Конвертація  \u00b7  PDF\u2192DOCX", "BULSM"),
        bul("\u25b8", "Нумерація  \u00b7  Редагування", "BULSM"),
    ]

    right = [
        Paragraph("Ключові переваги:", S["SEC"]),
        sp(8),
        cards_2x2([
            ("\U0001f512", "Конфіденційність",
             "Більшість операцій у браузері \u2014 файл не покидає пристрій"),
            ("\u26a1",     "Без встановлення",
             "Відкрийте браузер і відразу починайте роботу"),
            ("\U0001f517", "Конвеєр",
             "Результат автоматично передається до наступного інструменту"),
            ("\U0001f319", "Темна тема",
             "Перемикач світлої / темної теми зберігається між сесіями"),
        ], w=CR),
    ]

    out.append(two_col(left, right))
    return out


# ─ 3. Merge ───────────────────────────────────────────────────────────────────
def s_merge():
    out = slide_hdr("\U0001f4ce  Об'єднання PDF",
                    "Зібрати кілька PDF в один документ із вибором сторінок")

    left = [
        Paragraph("Можливості:", S["SEC"]),
        bul("\u2705", "До 20 PDF-файлів за раз (кожен до 50 МБ)"),
        bul("\u2705", "Вибір конкретних сторінок із кожного файлу"),
        bul("\u2705", "Перетягування для зміни порядку файлів"),
        bul("\u2705", "Перетягування для зміни порядку сторінок"),
        bul("\u2705", "Перегляд кожного файлу перед об'єднанням"),
        bul("\u2705", "Задати власну назву вихідного файлу"),
        sp(10),
        note_box(
            "\U0001f4c4  Вихідний файл: назва_задана_користувачем.pdf",
            w=CL,
        ),
    ]

    right = [
        Paragraph("Кроки:", S["SEC"]),
        sp(6),
        steps([
            ("Відкрийте вкладку «Об'єднати»", ""),
            ("Завантажте файли",
             "Drag-and-drop або кнопка вибору файлів"),
            ("Виберіть сторінки",
             "Зніміть позначку з непотрібних сторінок"),
            ("Задайте порядок",
             "Перетягніть рядки у розділі «Фінальний порядок»"),
            ("Вкажіть назву файлу",
             "Введіть у відповідному полі"),
            ("Натисніть «Об'єднати PDF»", ""),
            ("Завантажте результат", ""),
        ], w=CR),
    ]

    out.append(two_col(left, right))
    return out


# ─ 4. Split ───────────────────────────────────────────────────────────────────
def s_split():
    out = slide_hdr("\u2702\ufe0f  Розділення PDF",
                    "Розбити один PDF на кілька файлів за діапазонами сторінок")

    left = [
        Paragraph("Можливості:", S["SEC"]),
        bul("\u2705", "Довільна кількість діапазонів"),
        bul("\u2705", "Кожен діапазон \u2014 свій колір на мініатюрах"),
        bul("\u2705", "Конфлікти діапазонів позначаються червоним"),
        bul("\u2705", "Завантаження кожного файлу окремо"),
        sp(10),
        Paragraph("Обмеження:", S["SEC"]),
        kv([
            ("Кількість файлів", "1 файл на операцію"),
            ("Мін. розмір",      "4 МБ"),
            ("Формат входу",     "PDF"),
        ], w=CL),
        sp(10),
        note_box(
            "\U0001f4c4  Вихідні файли: назва_частина1.pdf, назва_частина2.pdf \u2026",
            w=CL,
        ),
    ]

    right = [
        Paragraph("Кроки:", S["SEC"]),
        sp(6),
        steps([
            ("Відкрийте вкладку «Розділити»", ""),
            ("Завантажте PDF-файл",
             "Відобразяться мініатюри всіх сторінок"),
            ("Додайте діапазони",
             "Кнопка «+ Додати діапазон» \u2014 від X до Y"),
            ("Перевірте підсвічування",
             "Кожен діапазон свого кольору на мініатюрах"),
            ("Натисніть «Розділити PDF»", ""),
            ("Завантажте файли",
             "Кожен частковий PDF окремо"),
        ], w=CR),
    ]

    out.append(two_col(left, right))
    return out


# ─ 5. Compress ────────────────────────────────────────────────────────────────
def s_compress():
    out = slide_hdr("\U0001f5dc\ufe0f  Стиснення PDF",
                    "Зменшити розмір файлу \u2014 три рівні стиснення")

    # Level table — widths: icon=40, label=120, desc=CL-160
    desc_w = CL - 40 - 120 - 24
    lvl_rows = [
        [
            Paragraph(icon, S["LI"]),
            Paragraph(lbl,  S["LH"]),
            Paragraph(desc, S["LD"]),
        ]
        for icon, lbl, desc in [
            ("\u25aa",           "Низьке",
             "Висока якість, менше стиснення. Для документів з дрібним текстом."),
            ("\u25aa\u25aa",     "Середнє",
             "Баланс якості та розміру. Рекомендовано для більшості файлів."),
            ("\u25aa\u25aa\u25aa","Максимальне",
             "Мінімальний розмір, нижча якість. Коли важливий лише розмір."),
        ]
    ]
    lvl_tbl = Table(lvl_rows, colWidths=[40, 120, desc_w])
    lvl_tbl.setStyle(TableStyle([
        ("VALIGN",       (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN",        (0, 0), (1,  -1), "CENTER"),
        ("TOPPADDING",   (0, 0), (-1, -1), 10),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 10),
        ("LEFTPADDING",  (0, 0), (-1, -1), 10),
        ("RIGHTPADDING", (0, 0), (-1, -1), 10),
        ("ROWBACKGROUNDS",(0,0), (-1, -1), [CGBG, CW_, CGBG]),
        ("BOX",          (0, 0), (-1, -1), 0.75, CGBD),
        ("INNERGRID",    (0, 0), (-1, -1), 0.5,  CGBD),
    ]))

    left = [
        Paragraph("Рівні стиснення:", S["SEC"]),
        sp(6),
        lvl_tbl,
        sp(8),
        note_box(
            "\U0001f512  Обробка у браузері \u2014 файл не передається на сервер\n"
            "\U0001f4c4  Вихідний файл: назва_compressed.pdf",
            w=CL,
        ),
    ]

    right = [
        Paragraph("Кроки:", S["SEC"]),
        sp(6),
        steps([
            ("Відкрийте вкладку «Стиснути»", ""),
            ("Завантажте PDF-файл", ""),
            ("Оберіть рівень стиснення",
             "Низьке / Середнє / Максимальне"),
            ("Натисніть «Стиснути PDF»",
             "Прогрес відображається у браузері"),
            ("Перевірте результат",
             "Відображається % зменшення розміру"),
            ("Порівняйте",
             "Кнопка «До / Після» \u2014 перегляд поруч"),
            ("Завантажте файл", ""),
        ], w=CR),
    ]

    out.append(two_col(left, right))
    return out


# ─ 6. Pages ───────────────────────────────────────────────────────────────────
def s_pages():
    out = slide_hdr("\U0001f4c4  Сторінки PDF",
                    "Витягти окремі сторінки або повернути їх")

    left = [
        Paragraph("Можливості:", S["SEC"]),
        bul("\u2705", "Мініатюри всіх сторінок із номерами"),
        bul("\u2705", "Клік \u2014 виділення; повторний клік \u2014 зняти"),
        bul("\u2705", "Збільшений перегляд при наведенні курсора"),
        bul("\u2705", "Поворот на 90° за / проти годинникової стрілки"),
        bul("\u2705", "Обробка повністю у браузері"),
        sp(10),
        Paragraph("Обмеження:", S["SEC"]),
        kv([
            ("Кількість файлів", "1 файл на операцію"),
            ("Обробка",          "Браузер (без сервера)"),
            ("Формат входу",     "PDF"),
        ], w=CL),
        sp(10),
        note_box(
            "\U0001f512  Файл не залишає пристрій\n"
            "\U0001f4c4  Вихідний файл: назва_pages.pdf",
            w=CL,
        ),
    ]

    right = [
        Paragraph("Кроки:", S["SEC"]),
        sp(6),
        steps([
            ("Відкрийте вкладку «Сторінки»", ""),
            ("Завантажте PDF-файл",
             "З'являться мініатюри всіх сторінок"),
            ("Виберіть сторінки",
             "Клацніть на потрібні мініатюри"),
            ("Поверніть за потреби",
             "Кнопки повороту 90° за / проти стрілки"),
            ("Натисніть «Витягти сторінки»", ""),
            ("Завантажте результат", ""),
        ], w=CR),
    ]

    out.append(two_col(left, right))
    return out


# ─ 7. Convert TO pdf ──────────────────────────────────────────────────────────
def s_convert_to():
    out = slide_hdr("\U0001f4e5  Конвертація в PDF",
                    "Перетворити документи та зображення у PDF-файл")

    # ── Row 1: formats (left) + limits (right) ─────────────────────────────────
    fmt_items = [
        ("", "DOCX / DOC"),
        ("", "XLS / XLSX"),
        ("", "JPG / JPEG"),
        ("", "PNG / WEBP"),
        ("", "SVG / BMP"),
        ("", "TIFF / GIF"),
    ]

    left_top = [
        Paragraph("Підтримувані формати:", S["SEC"]),
        sp(6),
        badges(fmt_items, w=CL, cols=3),
    ]

    right_top = [
        Paragraph("Параметри:", S["SEC"]),
        sp(4),
        kv([
            ("Файлів за раз",  "до 20"),
            ("Розмір файлу",   "до 50 МБ"),
            ("Office \u2192 PDF", "сервер (LibreOffice)"),
            ("Зображення \u2192 PDF", "браузер (без сервера)"),
            ("Вихідний файл",  "назва.pdf"),
        ], w=CR),
    ]

    out.append(two_col(left_top, right_top))
    out.append(sp(14))

    # ── Row 2: steps (full width) ─────────────────────────────────────────────
    out.append(Paragraph("Кроки:", S["SEC"]))
    out.append(sp(6))
    out.append(steps([
        ("Відкрийте вкладку «В PDF»",
         "Перейдіть до інструменту конвертації"),
        ("Додайте файли",
         "Drag-and-drop або вибір через провідник. Підтримуються різні формати одночасно."),
        ("Натисніть «Конвертувати у PDF»",
         "Прогрес конвертації відображається для кожного файлу окремо"),
        ("Завантажте результат",
         "Кожен файл конвертується незалежно \u2014 своя кнопка завантаження"),
    ], w=CW))

    return out


# ─ 8. Convert FROM pdf ────────────────────────────────────────────────────────
def s_convert_from():
    out = slide_hdr("\U0001f4e4  PDF \u2192 DOCX",
                    "Перетворити PDF у документ Microsoft Word")

    left = [
        Paragraph("Можливості:", S["SEC"]),
        bul("\u2705", "До 10 PDF-файлів за раз (кожен до 50 МБ)"),
        bul("\u2705", "Конвертація на сервері за допомогою pdf2docx"),
        bul("\u2705", "Індикатор прогресу для кожного файлу"),
        bul("\u2705", "Завантаження кожного DOCX окремо"),
        bul("\u2705", "Значок валідації для кожного PDF"),
        sp(10),
        Paragraph("Точність конвертації:", S["SEC"]),
        kv([
            ("Простий текст",  "Висока точність"),
            ("Таблиці",        "Середня точність"),
            ("Складне верстання", "Часткова точність"),
            ("Захищений PDF",  "Не підтримується"),
        ], w=CL),
    ]

    right = [
        Paragraph("Кроки:", S["SEC"]),
        sp(6),
        steps([
            ("Відкрийте вкладку «PDF \u2192»", ""),
            ("Завантажте PDF-файли",
             "До 10 файлів, кожен до 50 МБ"),
            ("Натисніть «Конвертувати у DOCX»", ""),
            ("Дочекайтесь завершення",
             "Сервер обробляє файли послідовно"),
            ("Завантажте DOCX-файли",
             "Кожен файл \u2014 окрема кнопка завантаження"),
        ], w=CR),
        sp(10),
        note_box(
            "\U0001f5a5\ufe0f  Файл тимчасово передається на сервер "
            "і видаляється після конвертації.\n"
            "\U0001f4c4  Вихідний файл: назва_converted.docx",
            w=CR,
        ),
    ]

    out.append(two_col(left, right))
    return out


# ─ 9. Page numbers ────────────────────────────────────────────────────────────
def s_pagenums():
    out = slide_hdr("\U0001f522  Нумерація сторінок",
                    "Додати номери сторінок із гнучким налаштуванням вигляду")

    left = [
        Paragraph("Параметри:", S["SEC"]),
        sp(4),
        kv([
            ("Розташування",    "6 позицій: зверху / знизу \u00b7 зліва / центр / справа"),
            ("Шрифт",           "Helvetica, Times New Roman, Courier"),
            ("Накреслення",     "Звичайний та жирний"),
            ("Формат",          "1  \u00b7  1/N  \u00b7  Стор. 1  \u00b7  - 1 -"),
            ("Колір тексту",    "HEX-код або вибір із палітри"),
            ("Розмір шрифту",   "Задається у пікселях"),
            ("Початковий номер","Довільний старт (наприклад, 5)"),
            ("Пропустити 1-шу", "Для документів з титульним аркушем"),
            ("Діапазон",        "Всі сторінки або від X до Y"),
        ], w=CL, kr=0.38),
        sp(8),
        note_box(
            "\U0001f512  Обробка у браузері \u2014 файл не передається на сервер\n"
            "\U0001f4c4  Вихідний файл: назва_numbered.pdf",
            w=CL,
        ),
    ]

    right = [
        Paragraph("Попередній перегляд:", S["SEC"]),
        sp(4),
        Paragraph(
            "Будь-яка зміна параметрів відразу відображається "
            "на мініатюрі сторінки праворуч від налаштувань.",
            S["BDSM"]),
        sp(12),
        Paragraph("Кроки:", S["SEC"]),
        sp(6),
        steps([
            ("Відкрийте вкладку «Нумерація»", ""),
            ("Завантажте PDF-файл", ""),
            ("Налаштуйте розташування",
             "Клацніть одну з 6 позицій на мініатюрі сторінки"),
            ("Оберіть шрифт та формат", ""),
            ("Задайте колір і розмір", ""),
            ("Натисніть «Додати нумерацію»", ""),
            ("Завантажте файл", ""),
        ], w=CR),
    ]

    out.append(two_col(left, right))
    return out


# ─ 10. Editor ─────────────────────────────────────────────────────────────────
def s_editor():
    out = slide_hdr("\u270f\ufe0f  Редагування PDF",
                    "Анотації, текст, фігури та зображення \u2014 прямо у браузері")

    # Tools table — icon=28, name=110, desc=CL-138-pads
    # Descriptions kept to ≤22 chars → guaranteed 1 line in (CL-138-12)=190pt
    ICON_W = 28
    NAME_W = 110
    DESC_W = CL - ICON_W - NAME_W - 28   # 28 = left+right padding × 2 cols
    tools_data = [
        ("\u2196",        "Вибір",        "Переміщення елементів"),
        ("\u270b",        "Рука",         "Прокрутка без редагування"),
        ("T",             "Текст",        "Введення тексту на сторінці"),
        ("\u270f",        "Малювання",    "Вільна лінія мишкою"),
        ("\u25ad",        "Прямокутник",  "Рамка довільного розміру"),
        ("\u25cb",        "Еліпс",        "Коло або еліпс"),
        ("/",             "Лінія",        "Пряма лінія"),
        ("\u2192",        "Стрілка",      "Лінія зі стрілкою"),
        ("\U0001f5bc",    "Зображення",   "Вставка з пристрою"),
    ]
    tool_rows = [
        [
            Paragraph(ic,   _st(f"ti{i}", FB, 13, 16, CGD, TA_CENTER)),
            Paragraph(nm,   S["TK"]),
            Paragraph(desc, S["TV"]),
        ]
        for i, (ic, nm, desc) in enumerate(tools_data)
    ]
    tools_tbl = Table(tool_rows, colWidths=[ICON_W, NAME_W, DESC_W])
    tools_tbl.setStyle(TableStyle([
        ("VALIGN",       (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN",        (0, 0), (0,  -1), "CENTER"),
        ("TOPPADDING",   (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 3),
        ("LEFTPADDING",  (0, 0), (-1, -1), 6),
        ("RIGHTPADDING", (0, 0), (-1, -1), 6),
        ("ROWBACKGROUNDS",(0, 0),(-1, -1), [CW_, CGBG]),
        ("LINEBELOW",    (0, 0), (-1, -2), 0.5, CBD),
    ]))

    left = [
        Paragraph("Інструменти редагування:", S["SEC"]),
        sp(4),
        tools_tbl,
    ]

    right = [
        Paragraph("Додаткові можливості:", S["SEC"]),
        sp(4),
        bul("\U0001f3a8", "Палітра: основні, пастельні, темні кольори"),
        bul("\U0001f50d", "Масштаб від 25% до 400% (7 рівнів)"),
        bul("\u2195\ufe0f","Порядок сторінок: drag-and-drop"),
        bul("\U0001f512", "Обробка у браузері"),
        sp(8),
        Paragraph("Кроки:", S["SEC"]),
        sp(4),
        steps([
            ("Відкрийте «Редагувати»", ""),
            ("Завантажте PDF-файл", ""),
            ("Оберіть інструмент", ""),
            ("Налаштуйте колір", ""),
            ("Редагуйте сторінки", ""),
            ("Натисніть «Зберегти PDF»", ""),
        ], w=CR),
        sp(6),
        note_box(
            "\U0001f4c4  Вихідний файл: назва_edited.pdf",
            w=CR,
        ),
    ]

    out.append(two_col(left, right))
    return out


# ─ 11. Pipeline ───────────────────────────────────────────────────────────────
def s_pipeline():
    out = slide_hdr("\U0001f517  Конвеєр між інструментами",
                    "Результат одного інструменту \u2014 автоматичний вхід для наступного")

    # Flow diagram ─────────────────────────────────────────────────────────────
    flow = [
        ("\U0001f4e5", "В PDF",       "DOCX \u2192 PDF"),
        ("\U0001f5dc\ufe0f","Стиснення","Зменшити\nрозмір"),
        ("\U0001f522", "Нумерація",   "Додати\nномери"),
        ("\u270f\ufe0f","Редагування","Анотувати"),
        ("\U0001f4be", "Готово",      "Завантажити"),
    ]

    # 5 steps + 4 arrows must sum to CW exactly
    ARROW_W = CW * 0.04
    STEP_W  = (CW - 4 * ARROW_W) / 5
    col_ws  = []
    cells   = []

    for i, (icon, lbl, sub) in enumerate(flow):
        cells.append([
            Paragraph(icon, S["FI"]),
            Paragraph(lbl,  S["FL"]),
            Paragraph(sub.replace("\n", "<br/>"), S["FSB"]),
        ])
        col_ws.append(STEP_W)
        if i < len(flow) - 1:
            cells.append([Paragraph("\u2192", S["ARR"]),
                          Paragraph("", S["FSB"]),
                          Paragraph("", S["FSB"])])
            col_ws.append(ARROW_W)

    # Verify widths
    assert abs(sum(col_ws) - CW) < 2, f"flow width mismatch: {sum(col_ws):.1f} vs {CW:.1f}"

    flow_tbl = Table([cells], colWidths=col_ws)
    step_indices = [i * 2 for i in range(len(flow))]
    style_cmds   = [
        ("VALIGN",       (0, 0), (-1, -1), "MIDDLE"),
        ("ALIGN",        (0, 0), (-1, -1), "CENTER"),
        ("TOPPADDING",   (0, 0), (-1, -1), 14),
        ("BOTTOMPADDING",(0, 0), (-1, -1), 14),
    ]
    for c in step_indices:
        style_cmds += [
            ("BACKGROUND", (c, 0), (c, 0), CGBG),
            ("BOX",        (c, 0), (c, 0), 1,   CG),
        ]
    flow_tbl.setStyle(TableStyle(style_cmds))

    out.append(flow_tbl)
    out.append(sp(14))
    out.append(note_box(
        "\U0001f4a1  Панель «Що далі?» з'являється внизу картки після завершення операції. "
        "Результат передається до наступного інструменту автоматично \u2014 "
        "без ручного збереження та повторного завантаження файлу.",
        w=CW,
    ))

    return out


# ─ 12. How to start ───────────────────────────────────────────────────────────
def s_howto():
    out = slide_hdr("\U0001f680  Як почати роботу",
                    "Покрокова інструкція для нового користувача")
    out.append(steps([
        ("Відкрийте застосунок у браузері",
         "Chrome, Firefox, Edge або Safari \u2014 реєстрація не потрібна"),
        ("Оберіть інструмент у навігаційному меню",
         "Вісім вкладок угорі: Об'єднати, Розділити, Стиснути\u2026"),
        ("Завантажте файл",
         "Перетягніть у зону drag-and-drop або клацніть, щоб вибрати через провідник"),
        ("Дочекайтесь валідації",
         "Зелена галочка \u2014 файл коректний. Червоний хрест \u2014 пошкоджений або захищений паролем."),
        ("Налаштуйте параметри",
         "Рівень стиснення, шрифт, діапазон сторінок, формат номерів тощо"),
        ("Запустіть операцію",
         "Натисніть головну кнопку (наприклад, «Стиснути PDF»)"),
        ("Перегляньте результат",
         "Кнопка «Переглянути» відкриває PDF прямо у браузері"),
        ("Завантажте або перейдіть далі",
         "Кнопка «Завантажити» або панель «Що далі?» для передачі в наступний інструмент"),
    ], w=CW))
    return out


# ─ 13. FAQ ────────────────────────────────────────────────────────────────────
def s_faq():
    out = slide_hdr("\u2753  Часті питання")

    faq = [
        ("Чи безпечно завантажувати конфіденційні документи?",
         "Стиснення, нумерація, редагування та сторінки виконуються повністю у вашому "
         "браузері \u2014 файл не покидає пристрій. Конвертація Office-файлів та PDF\u2192DOCX "
         "передає файл на сервер і видаляє його відразу після завершення."),
        ("Чому після стиснення файл став більшим?",
         "Якщо PDF майже не містить зображень (лише текст), растеризація сторінок може "
         "дати більший файл. Спробуйте рівень «Низьке» або залиште файл без стиснення."),
        ("Чому форматування DOCX відрізняється від оригінального PDF?",
         "PDF \u2014 формат для відображення, не для редагування. Конвертація неможе завжди "
         "точно відновити оригінальний макет. Найкраща якість \u2014 для простих текстових документів."),
        ("Можна об'єднати більше 20 файлів?",
         "Ні, ліміт \u2014 20 файлів за операцію. Зробіть у два етапи: спочатку об'єднайте "
         "першу групу, а потім результат разом із рештою файлів."),
        ("Застосунок завис під час стиснення великого файлу?",
         "Стиснення 100+ сторінок у браузері потребує значних ресурсів. Зачекайте кілька "
         "хвилин. Якщо не допомагає \u2014 розбийте файл на частини інструментом «Розділити»."),
        ("Чи зберігаються налаштування між сесіями?",
         "Зберігається лише вибір теми (світла / темна). Завантажені файли та всі "
         "налаштування скидаються після закриття або оновлення сторінки."),
    ]

    def faq_col(pairs):
        items = []
        for q, a in pairs:
            items.append(Paragraph(f"\u25b8 {q}", S["FQ"]))
            items.append(Paragraph(a, S["FA"]))
        return items

    out.append(two_col(faq_col(faq[:3]), faq_col(faq[3:])))
    return out


# ─ 14. Technical ──────────────────────────────────────────────────────────────
def s_technical():
    out = slide_hdr("\u2699\ufe0f  Технічні вимоги")

    left = [
        Paragraph("Підтримувані браузери:", S["SEC"]),
        sp(4),
        kv([
            ("Google Chrome",  "версія 90 і вище"),
            ("Mozilla Firefox","версія 88 і вище"),
            ("Microsoft Edge", "версія 90 і вище"),
            ("Safari",         "версія 15+ (macOS та iOS)"),
            ("Opera",          "версія 76 і вище"),
            ("Internet Explorer","не підтримується"),
        ], w=CL, kr=0.44),
        sp(10),
        Paragraph("Рекомендації:", S["SEC"]),
        sp(4),
        bul("\U0001f4a1", "RAM: 4 ГБ мінімум, 8+ ГБ для великих файлів", "BULSM"),
        bul("\U0001f4a1", "Закрийте зайві вкладки перед обробкою великих PDF", "BULSM"),
    ]

    right = [
        Paragraph("Обмеження за розміром:", S["SEC"]),
        sp(4),
        kv([
            ("Об'єднання",        "20 файлів \u00b7 50 МБ/файл"),
            ("Розділення",        "1 файл \u00b7 мін. 4 МБ"),
            ("Стиснення",         "1 файл \u00b7 пам'ять браузера"),
            ("Сторінки",          "1 файл \u00b7 пам'ять браузера"),
            ("В PDF (Office)",    "20 файлів \u00b7 50 МБ/файл"),
            ("В PDF (зображення)","20 файлів \u00b7 50 МБ/файл"),
            ("PDF \u2192 DOCX",   "10 файлів \u00b7 50 МБ/файл"),
            ("Нумерація",         "1 файл \u00b7 пам'ять браузера"),
            ("Редагування",       "1 файл \u00b7 пам'ять браузера"),
        ], w=CR, kr=0.44),
        sp(8),
        note_box(
            "\U0001f512 Браузер: стиснення, сторінки, нумерація, редагування, зображення\u2192PDF\n"
            "\U0001f5a5\ufe0f Сервер: Office-файли\u2192PDF, PDF\u2192DOCX",
            w=CR,
        ),
    ]

    out.append(two_col(left, right))
    return out


# ─ 15. Contacts ───────────────────────────────────────────────────────────────
def s_contacts():
    out = slide_hdr("\U0001f4ec  Контакти та підтримка")

    left = [
        Paragraph("PDFCraft", S["BIG"]),
        sp(12),
        bul("\U0001f310", "github.com/Dmytro234/PDFCRAFT"),
        sp(16),
        Paragraph(
            "Якщо виникла проблема або питання \u2014\n"
            "звертайтесь через будь-який зручний канал.",
            S["BDSM"]),
    ]

    right = [
        Paragraph("Корисні ресурси:", S["SEC"]),
        sp(8),
        bul("\U0001f4d6", "Документація: папка docs/ у репозиторії"),
        bul("\U0001f41e", "Повідомити про помилку: GitHub Issues"),
        sp(20),
        HRule(CR, CGBD, 1),
        sp(8),
        Paragraph("Версія застосунку: 1.0", S["BDSM"]),
        Paragraph("Дата документації: 2026", S["BDSM"]),
    ]

    out.append(two_col(left, right))
    out += [
        sp(20),
        HRule(CW, CGBD, 1),
        sp(8),
        Paragraph(
            "\u00a9 2026 PDFCraft",
            S["CPY"]),
    ]
    return out


# ── Assemble & build ───────────────────────────────────────────────────────────

SLIDES = [
    s_cover,
    s_overview,
    s_merge,
    s_split,
    s_compress,
    s_pages,
    s_convert_to,
    s_convert_from,
    s_pagenums,
    s_editor,
    s_pipeline,
    s_howto,
    s_faq,
    s_technical,
    s_contacts,
]


def build():
    story = []
    for i, fn in enumerate(SLIDES):
        story.extend(fn())
        if i < len(SLIDES) - 1:
            story.append(PageBreak())

    doc = SimpleDocTemplate(
        OUT,
        pagesize=landscape(A4),
        leftMargin=MH,
        rightMargin=MH,
        topMargin=MV,
        bottomMargin=MV + 8,
        title="PDFCraft — Документація",
        author="PDFCraft",
        subject="Офіційна документація PDFCraft",
    )
    doc.build(story, onFirstPage=_on_page, onLaterPages=_on_page)
    size = os.path.getsize(OUT) / 1024
    print(f"Done: {OUT}")
    print(f"Size: {size:.1f} KB  |  Pages: {len(SLIDES)}")


if __name__ == "__main__":
    build()
