const pptxgen = require("pptxgenjs");
const fs = require("fs");

const content = JSON.parse(fs.readFileSync(__dirname + "/content.json", "utf-8"));

// ── Palette (dark, matching the PDFCraft app's own brand) ──────────────────
const BG        = "0F1117";
const CARD_BG   = "181B22";
const CARD_BG2  = "1D2129";
const BORDER    = "2D313D";
const TEXT      = "F9FAFB";
const MUTED     = "9CA3AF";
const ACCENT    = "4ADE80";
const INK       = "0F1117"; // dark text on light/accent chips

const FONT_HEAD = "Calibri";
const FONT_BODY = "Calibri";

const CORE_TOOL_KEYS = [
  "merge","split","pages","compress","converter","eml2pdf","pagenums",
  "edit","search","renameid","attach","enhance","classify","protect",
];

function toolByKey(key) {
  return content.tools.find(t => t.key === key);
}

// ── Small reusable pieces ───────────────────────────────────────────────────

function addBadgeCircle(slide, x, y, d, colorHex, label, labelSize) {
  slide.addShape("ellipse", { x, y, w: d, h: d, fill: { color: colorHex }, line: { type: "none" } });
  slide.addText(label, {
    x, y, w: d, h: d, align: "center", valign: "middle",
    fontFace: FONT_HEAD, fontSize: labelSize, bold: true, color: INK, margin: 0,
  });
}

function addFooter(slide, pageLabel) {
  slide.addText("PDFCraft  /  Мануал користувача", {
    x: 0.5, y: 7.08, w: 8.0, h: 0.3, fontFace: FONT_BODY, fontSize: 9, color: MUTED, margin: 0,
  });
  slide.addText(pageLabel, {
    x: 11.3, y: 7.08, w: 1.5, h: 0.3, align: "right", fontFace: FONT_BODY, fontSize: 9, color: MUTED, margin: 0,
  });
}

// ── Slide builders ──────────────────────────────────────────────────────────

function buildTitleSlide(pres) {
  const slide = pres.addSlide();
  slide.background = { color: BG };

  addBadgeCircle(slide, 6.15, 0.75, 1.0, ACCENT, "P", 40);


  slide.addText(
    [
      { text: "PDF", options: { color: TEXT, bold: true } },
      { text: "Craft", options: { color: ACCENT, bold: true } },
    ],
    { x: 0, y: 2.4, w: 13.33, h: 1.1, align: "center", fontFace: FONT_HEAD, fontSize: 60, margin: 0 }
  );

  slide.addText("Мануал користувача", {
    x: 0, y: 3.55, w: 13.33, h: 0.6, align: "center",
    fontFace: FONT_BODY, fontSize: 26, color: TEXT, margin: 0,
  });

  slide.addText(
    "Веб-інструмент для роботи з PDF: об'єднання, розділення, стиснення, конвертація, нумерація, " +
    "редагування, пошук та ще 8 інструментів — усе в браузері, без встановлення програм.",
    {
      x: 2.4, y: 4.35, w: 8.53, h: 0.9, align: "center",
      fontFace: FONT_BODY, fontSize: 13, color: MUTED, margin: 0, lineSpacingMultiple: 1.3,
    }
  );
}

function buildOverviewSlide(pres) {
  const slide = pres.addSlide();
  slide.background = { color: BG };

  slide.addText("Що таке PDFCraft", {
    x: 0.7, y: 0.55, w: 11.9, h: 0.7, fontFace: FONT_HEAD, fontSize: 32, bold: true, color: TEXT, margin: 0,
  });

  slide.addText(
    "PDFCraft — онлайн-сервіс для роботи з PDF: об'єднання, розбиття, стиснення, конвертація, " +
    "редагування, нумерація, пошук тексту, класифікація, захист паролем і покращення якості — усе " +
    "через веб-інтерфейс, без встановлення програм. Усі 14 інструментів доступні з бічної панелі " +
    "зліва в застосунку; натискання на будь-яку назву в навігації цієї інструкції одразу відкриває " +
    "відповідний розділ.",
    {
      x: 0.7, y: 1.4, w: 11.9, h: 1.5, fontFace: FONT_BODY, fontSize: 14, color: MUTED,
      margin: 0, lineSpacingMultiple: 1.35,
    }
  );

  const stats = content.stats;
  const cardW = 2.75, gap = 0.35, startX = 0.7, cardY = 3.25, cardH = 1.7;
  stats.forEach((s, i) => {
    const x = startX + i * (cardW + gap);
    slide.addShape("roundRect", {
      x, y: cardY, w: cardW, h: cardH, rectRadius: 0.12,
      fill: { color: CARD_BG }, line: { color: BORDER, width: 1 },
    });
    slide.addText(s.num, {
      x: x + 0.2, y: cardY + 0.15, w: cardW - 0.4, h: 0.6,
      fontFace: FONT_HEAD, fontSize: 30, bold: true, color: ACCENT, margin: 0,
    });
    slide.addText(s.label, {
      x: x + 0.2, y: cardY + 0.78, w: cardW - 0.4, h: 0.3,
      fontFace: FONT_BODY, fontSize: 12, bold: true, color: TEXT, margin: 0,
    });
    slide.addText(s.desc, {
      x: x + 0.2, y: cardY + 1.08, w: cardW - 0.4, h: 0.55,
      fontFace: FONT_BODY, fontSize: 9.5, color: MUTED, margin: 0, lineSpacingMultiple: 1.2,
    });
  });

  addFooter(slide, "2 / 19");
}

function buildToolSlide(pres, tool, pageLabel) {
  const slide = pres.addSlide();
  slide.background = { color: BG };
  const color = tool.color;

  addBadgeCircle(slide, 0.7, 0.55, 0.75, color, tool.num, 22);

  slide.addText(tool.title, {
    x: 1.65, y: 0.52, w: 10.5, h: 0.55, fontFace: FONT_HEAD, fontSize: 26, bold: true, color: TEXT, margin: 0,
  });
  slide.addText(tool.lead, {
    x: 1.65, y: 1.05, w: 10.9, h: 0.65, fontFace: FONT_BODY, fontSize: 12.5, color: MUTED,
    margin: 0, lineSpacingMultiple: 1.25,
  });

  slide.addShape("line", {
    x: 0.7, y: 1.82, w: 11.93, h: 0, line: { color: BORDER, width: 1 },
  });

  const steps = tool.steps;
  const top = 2.1, bottom = 6.95;
  const rowH = (bottom - top) / steps.length;
  steps.forEach((st, i) => {
    const y = top + i * rowH;
    const badgeD = 0.36;
    slide.addShape("ellipse", {
      x: 0.7, y: y + 0.03, w: badgeD, h: badgeD, fill: { color }, line: { type: "none" },
    });
    slide.addText(String(st.n), {
      x: 0.7, y: y + 0.03, w: badgeD, h: badgeD, align: "center", valign: "middle",
      fontFace: FONT_HEAD, fontSize: 13, bold: true, color: INK, margin: 0,
    });
    slide.addText(st.title, {
      x: 1.3, y: y - 0.03, w: 11.3, h: 0.32,
      fontFace: FONT_HEAD, fontSize: 14.5, bold: true, color: TEXT, margin: 0,
    });
    slide.addText(st.desc, {
      x: 1.3, y: y + 0.28, w: 11.3, h: rowH - 0.32,
      fontFace: FONT_BODY, fontSize: 11.5, color: MUTED, margin: 0, lineSpacingMultiple: 1.22,
    });
    if (i < steps.length - 1) {
      slide.addShape("line", {
        x: 0.7, y: y + rowH - 0.06, w: 11.93, h: 0, line: { color: BORDER, width: 0.75, dashType: "dash" },
      });
    }
  });

  addFooter(slide, pageLabel);
}

function buildUtilitySlide(pres, pageLabel) {
  const slide = pres.addSlide();
  slide.background = { color: BG };

  slide.addText("Службові розділи", {
    x: 0.7, y: 0.55, w: 11.9, h: 0.6, fontFace: FONT_HEAD, fontSize: 30, bold: true, color: TEXT, margin: 0,
  });

  const cols = [toolByKey("history"), toolByKey("shared")];
  const colW = 5.75, gap = 0.45, startX = 0.7, top = 1.55;

  cols.forEach((t, i) => {
    const x = startX + i * (colW + gap);
    addBadgeCircle(slide, x, top, 0.6, t.color, t.num, 18);
    slide.addText(t.title, {
      x: x + 0.75, y: top - 0.02, w: colW - 0.75, h: 0.35,
      fontFace: FONT_HEAD, fontSize: 17, bold: true, color: TEXT, margin: 0,
    });
    slide.addText(t.lead, {
      x, y: top + 0.75, w: colW, h: 0.95,
      fontFace: FONT_BODY, fontSize: 11.5, color: MUTED, margin: 0, lineSpacingMultiple: 1.25,
    });

    const cardH = 0.55 + t.groups.length * 0.62;
    slide.addShape("roundRect", {
      x, y: top + 1.85, w: colW, h: cardH, rectRadius: 0.1,
      fill: { color: CARD_BG }, line: { color: BORDER, width: 1 },
    });
    const items = t.groups.map((g, gi) => ({
      text: g,
      options: { bullet: { code: "25AA" }, color: TEXT, fontSize: 12.5, breakLine: gi < t.groups.length - 1, paraSpaceAfter: 18 },
    }));
    slide.addText(items, {
      x: x + 0.3, y: top + 2.1, w: colW - 0.6, h: cardH - 0.5,
      fontFace: FONT_BODY, valign: "top", margin: 0,
    });
  });

  addFooter(slide, pageLabel);
}

function buildHotkeysSlide(pres, pageLabel) {
  const slide = pres.addSlide();
  slide.background = { color: BG };

  slide.addText("Гарячі клавіші", {
    x: 0.7, y: 0.5, w: 11.9, h: 0.6, fontFace: FONT_HEAD, fontSize: 30, bold: true, color: TEXT, margin: 0,
  });
  slide.addText(
    "Керуйте PDFCraft без миші. Повний перелік завжди доступний прямо в застосунку — натисніть «?».",
    { x: 0.7, y: 1.12, w: 11.9, h: 0.4, fontFace: FONT_BODY, fontSize: 12.5, color: MUTED, margin: 0 }
  );

  // Curate 2 cards x 7 rows = 14 of the most useful shortcuts across the 5 source groups
  const picks = [
    content.hotkeys[0].items[0],  // Alt 0-9
    content.hotkeys[0].items[8],  // Ctrl F search
    content.hotkeys[0].items[9],  // Ctrl B sidebar
    content.hotkeys[1].items[0],  // Ctrl O open
    content.hotkeys[1].items[1],  // Del remove file
    content.hotkeys[1].items[3],  // Ctrl A select all
    content.hotkeys[1].items[4],  // F2 rename
    content.hotkeys[2].items[0],  // Ctrl Enter process
    content.hotkeys[2].items[1],  // Esc cancel
    content.hotkeys[2].items[2],  // Ctrl S download
    content.hotkeys[2].items[4],  // Ctrl Z undo
    content.hotkeys[3].items[0],  // Space preview
    content.hotkeys[3].items[4],  // Del page
    content.hotkeys[4].items[0],  // Ctrl Shift T theme
  ];

  const colW = 5.75, gap = 0.45, startX = 0.7, top = 1.85, rowH = 0.68;
  picks.forEach((p, i) => {
    const col = Math.floor(i / 7);
    const row = i % 7;
    const x = startX + col * (colW + gap);
    const y = top + row * rowH;
    slide.addShape("roundRect", {
      x, y, w: 1.75, h: 0.36, rectRadius: 0.06,
      fill: { color: CARD_BG2 }, line: { color: BORDER, width: 1 },
    });
    slide.addText(p.keys, {
      x, y, w: 1.75, h: 0.36, align: "center", valign: "middle",
      fontFace: "Courier New", fontSize: 11, bold: true, color: ACCENT, margin: 0,
    });
    slide.addText(p.desc, {
      x: x + 1.95, y, w: colW - 1.95, h: 0.36, valign: "middle",
      fontFace: FONT_BODY, fontSize: 12.5, color: TEXT, margin: 0,
    });
  });

  addFooter(slide, pageLabel);
}

function buildClosingSlide(pres) {
  const slide = pres.addSlide();
  slide.background = { color: BG };

  addBadgeCircle(slide, 6.15, 0.65, 1.0, ACCENT, "P", 40);

  slide.addText("Дякуємо, що обрали PDFCraft", {
    x: 0, y: 1.85, w: 13.33, h: 0.6, align: "center",
    fontFace: FONT_HEAD, fontSize: 26, bold: true, color: TEXT, margin: 0,
  });
  slide.addText(
    "Якщо виникли питання під час роботи з будь-яким інструментом — відкрийте цей мануал повторно " +
    "через кнопку «Мануал» вгорі праворуч у застосунку, або зверніться до команди підтримки.",
    {
      x: 2.4, y: 2.5, w: 8.53, h: 0.65, align: "center",
      fontFace: FONT_BODY, fontSize: 12.5, color: MUTED, margin: 0, lineSpacingMultiple: 1.3,
    }
  );

  const names = CORE_TOOL_KEYS.map(k => toolByKey(k));
  const cols = 4, pillW = 2.85, pillH = 0.5, gapX = 0.2, gapY = 0.22;
  const startX = (13.33 - (cols * pillW + (cols - 1) * gapX)) / 2;
  const startY = 3.55;
  names.forEach((t, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = startX + col * (pillW + gapX);
    const y = startY + row * (pillH + gapY);
    slide.addShape("roundRect", {
      x, y, w: pillW, h: pillH, rectRadius: 0.25,
      fill: { color: CARD_BG }, line: { color: t.color, width: 1.25 },
    });
    slide.addText(t.title, {
      x, y, w: pillW, h: pillH, align: "center", valign: "middle",
      fontFace: FONT_BODY, fontSize: 11, color: TEXT, margin: 0,
    });
  });

  addFooter(slide, "19 / 19");
}

// ── Assemble ─────────────────────────────────────────────────────────────

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.33 x 7.5"
pres.author = "PDFCraft";
pres.title = "PDFCraft — Мануал користувача";

buildTitleSlide(pres);
buildOverviewSlide(pres);

CORE_TOOL_KEYS.forEach((key, i) => {
  const tool = toolByKey(key);
  buildToolSlide(pres, tool, `${i + 3} / 19`);
});

buildUtilitySlide(pres, "17 / 19");
buildHotkeysSlide(pres, "18 / 19");
buildClosingSlide(pres);

pres.writeFile({ fileName: __dirname + "/PDFCraft-manual.pptx" }).then(() => {
  console.log("wrote PDFCraft-manual.pptx");
});
