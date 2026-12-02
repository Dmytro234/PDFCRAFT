import React, { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import fontRegularUrl    from 'pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url'
import fontBoldUrl       from 'pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf?url'
import fontItalicUrl     from 'pdfjs-dist/standard_fonts/LiberationSans-Italic.ttf?url'
import fontBoldItalicUrl from 'pdfjs-dist/standard_fonts/LiberationSans-BoldItalic.ttf?url'
import './WatermarkBuilder.css'

// ─── Watermark model ──────────────────────────────────────────────────────────
//
// A watermark is a "stamp" — text lines and/or an image laid out together —
// placed on every page (one of 9 anchors, or tiled). All sizes are in PDF
// points of the *visual* page (as shown, after /Rotate). Text is drawn with
// Liberation Sans (bundled via pdfjs-dist, SIL OFL, Cyrillic coverage): the
// same TTF is loaded as a FontFace for the canvas preview and embedded into
// the PDF on export, so both match and Cyrillic never depends on system fonts.

const STORAGE_KEY = 'pdfcraft-last-watermark'
const FONT_FAMILY = 'PDFCraft Watermark Sans'
const LINE_HEIGHT = 1.2

export const STAMP_BLUE = '#1f3fc4'
const COLOR_PRESETS = [STAMP_BLUE, '#5b2bb5', '#c62828', '#1b5e20', '#000000', '#808080']

function todayStr() {
  const d = new Date()
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`
}

export function defaultWatermark() {
  return {
    text:          `ЗГІДНО З ОРИГІНАЛОМ\n${todayStr()}`,
    uppercase:     true,
    color:         STAMP_BLUE,
    fontSize:      18,
    bold:          true,
    italic:        false,
    align:         'center',
    letterSpacing: 1,
    opacity:       85,
    rotation:      0,
    position:      'br',     // tl tc tr ml c mr bl bc br | tile
    margin:        36,
    tileGap:       60,
    image:         null,     // { dataUrl, w, h } — natural pixel size
    imageWidth:    110,
    imagePos:      'left',   // left right top bottom behind
  }
}

export function loadLastWatermark() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return raw ? { ...defaultWatermark(), ...JSON.parse(raw) } : null
  } catch { return null }
}

function saveLastWatermark(wm) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(wm))
  } catch {
    // Quota exceeded (large image) — keep at least the text settings
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...wm, image: null })) } catch {}
  }
}

const FONT_FILES = {
  regular:    { url: fontRegularUrl,    weight: 'normal', style: 'normal' },
  bold:       { url: fontBoldUrl,       weight: 'bold',   style: 'normal' },
  italic:     { url: fontItalicUrl,     weight: 'normal', style: 'italic' },
  boldItalic: { url: fontBoldItalicUrl, weight: 'bold',   style: 'italic' },
}
const fontVariant = wm => (wm.bold ? (wm.italic ? 'boldItalic' : 'bold') : (wm.italic ? 'italic' : 'regular'))

let fontsPromise = null
export function ensureWatermarkFonts() {
  if (!fontsPromise) {
    fontsPromise = Promise.all(Object.values(FONT_FILES).map(async f => {
      const face = new FontFace(FONT_FAMILY, `url(${f.url})`, { weight: f.weight, style: f.style })
      await face.load()
      document.fonts.add(face)
    })).catch(err => { fontsPromise = null; throw err })
  }
  return fontsPromise
}

function wmLines(wm) {
  const text = wm.uppercase ? (wm.text || '').toLocaleUpperCase('uk-UA') : (wm.text || '')
  const lines = text.replace(/\r/g, '').split('\n')
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  return lines
}

// Visual width of a line: glyph advances + spacing between characters
function lineWidth(measure, line, wm) {
  const n = [...line].length
  return measure(line) + (n > 1 ? wm.letterSpacing * (n - 1) : 0)
}

// Lay the stamp out in its own unrotated box (origin top-left, y down).
// `measure(line)` returns the advance width in points at wm.fontSize.
function layoutStamp(wm, measure) {
  const lines   = wmLines(wm)
  const hasText = lines.some(l => l.trim())
  const lh      = wm.fontSize * LINE_HEIGHT
  const widths  = hasText ? lines.map(l => lineWidth(measure, l, wm)) : []
  const tw      = hasText ? Math.max(...widths) : 0
  const th      = hasText ? lines.length * lh : 0

  const img = wm.image
  const iw  = img ? wm.imageWidth : 0
  const ih  = img ? wm.imageWidth * img.h / img.w : 0
  const gap = hasText && img ? wm.fontSize * 0.4 : 0

  let W, H, tx, ty, ix, iy
  const pos = img && hasText ? wm.imagePos : 'behind'
  if (pos === 'left' || pos === 'right') {
    W = iw + gap + tw; H = Math.max(ih, th)
    ix = pos === 'left' ? 0 : tw + gap
    tx = pos === 'left' ? iw + gap : 0
    iy = (H - ih) / 2; ty = (H - th) / 2
  } else if (pos === 'top' || pos === 'bottom') {
    W = Math.max(iw, tw); H = ih + gap + th
    ix = (W - iw) / 2; tx = (W - tw) / 2
    iy = pos === 'top' ? 0 : th + gap
    ty = pos === 'top' ? ih + gap : 0
  } else {
    W = Math.max(iw, tw); H = Math.max(ih, th)
    ix = (W - iw) / 2; iy = (H - ih) / 2
    tx = (W - tw) / 2; ty = (H - th) / 2
  }

  const textLines = hasText ? lines.map((text, i) => {
    const off = wm.align === 'left' ? 0 : wm.align === 'right' ? tw - widths[i] : (tw - widths[i]) / 2
    // baseline ≈ top of the line box + ascent (Liberation Sans ascent ≈ 0.905em)
    return { text, x: tx + off, baseline: ty + i * lh + (lh - wm.fontSize) / 2 + wm.fontSize * 0.905 }
  }) : []

  return {
    W, H, textLines,
    image: img ? { x: ix, y: iy, w: iw, h: ih } : null,
  }
}

// Stamp centres on a visual page (pt, origin top-left)
function placements(wm, W, H, pageW, pageH) {
  const a  = wm.rotation * Math.PI / 180
  const hw = (W * Math.abs(Math.cos(a)) + H * Math.abs(Math.sin(a))) / 2
  const hh = (W * Math.abs(Math.sin(a)) + H * Math.abs(Math.cos(a))) / 2

  if (wm.position === 'tile') {
    const sx = 2 * hw + wm.tileGap, sy = 2 * hh + wm.tileGap
    const out = []
    const rows = Math.ceil(pageH / 2 / sy) + 1
    const cols = Math.ceil(pageW / 2 / sx) + 1
    for (let r = -rows; r <= rows; r++) {
      const shift = (r & 1) ? sx / 2 : 0
      for (let c = -cols - 1; c <= cols; c++) {
        const cx = pageW / 2 + c * sx + shift, cy = pageH / 2 + r * sy
        if (cx + hw < 0 || cx - hw > pageW || cy + hh < 0 || cy - hh > pageH) continue
        out.push({ cx, cy })
      }
    }
    return out
  }

  const m = wm.margin
  const p = wm.position
  const col = p === 'c' ? 'c' : p[1]
  const row = p === 'c' ? 'm' : p[0]
  const cx = col === 'l' ? m + hw : col === 'r' ? pageW - m - hw : pageW / 2
  const cy = row === 't' ? m + hh : row === 'b' ? pageH - m - hh : pageH / 2
  return [{ cx, cy }]
}

const imageCache = new Map()
function loadImage(dataUrl) {
  if (!imageCache.has(dataUrl)) {
    imageCache.set(dataUrl, new Promise((res, rej) => {
      const img = new Image()
      img.onload = () => res(img)
      img.onerror = rej
      img.src = dataUrl
    }))
  }
  return imageCache.get(dataUrl)
}

function canvasFont(wm, sizePx) {
  return `${wm.italic ? 'italic ' : ''}${wm.bold ? 'bold ' : ''}${sizePx}px "${FONT_FAMILY}"`
}

// Draw the watermark onto a canvas showing a page of pageW×pageH points at
// `scale` px/pt. Fonts and image must be ready (see prepareWatermarkDraw).
export function drawWatermark(ctx, wm, pageW, pageH, scale, img) {
  if (!wm) return
  ctx.save()
  ctx.font = canvasFont(wm, wm.fontSize)
  if ('fontKerning' in ctx) ctx.fontKerning = 'none'
  const layout = layoutStamp(wm, s => ctx.measureText(s).width)
  ctx.restore()
  if (!layout.W || !layout.H) return

  // Render the stamp once, then stamp it at every placement
  const k = scale * 2
  const stamp = document.createElement('canvas')
  stamp.width  = Math.max(1, Math.ceil(layout.W * k))
  stamp.height = Math.max(1, Math.ceil(layout.H * k))
  const sc = stamp.getContext('2d')
  sc.scale(k, k)
  if (layout.image && img) sc.drawImage(img, layout.image.x, layout.image.y, layout.image.w, layout.image.h)
  sc.fillStyle = wm.color
  sc.font = canvasFont(wm, wm.fontSize)
  if ('fontKerning' in sc) sc.fontKerning = 'none'
  if ('letterSpacing' in sc) sc.letterSpacing = `${wm.letterSpacing}px`
  for (const l of layout.textLines) sc.fillText(l.text, l.x, l.baseline)

  ctx.save()
  ctx.globalAlpha = wm.opacity / 100
  for (const { cx, cy } of placements(wm, layout.W, layout.H, pageW, pageH)) {
    ctx.save()
    ctx.translate(cx * scale, cy * scale)
    ctx.rotate(-wm.rotation * Math.PI / 180)
    ctx.drawImage(stamp, -layout.W * scale / 2, -layout.H * scale / 2, layout.W * scale, layout.H * scale)
    ctx.restore()
  }
  ctx.restore()
}

// Resolves to the loaded image (or null) once fonts are available
export async function prepareWatermarkDraw(wm) {
  await ensureWatermarkFonts()
  return wm?.image ? loadImage(wm.image.dataUrl) : null
}

// ─── Export ───────────────────────────────────────────────────────────────────

function mul(m, n) {
  // PDF matrices [a b c d e f]; result applies n first, then m
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ]
}

// Visual (as displayed, origin bottom-left) → page user space. /Rotate turns
// the page clockwise for display, so the inverse turns counter-clockwise.
function visualToPage(rot, box) {
  const { x, y, width: w, height: h } = box
  switch (rot) {
    case 90:  return [0, 1, -1, 0, x + w, y]
    case 180: return [-1, 0, 0, -1, x + w, y + h]
    case 270: return [0, -1, 1, 0, x, y + h]
    default:  return [1, 0, 0, 1, x, y]
  }
}

async function embedWatermarkImage(doc, image) {
  const fmt = /^data:image\/(png|jpe?g)[;,]/i.exec(image.dataUrl)?.[1]?.toLowerCase()
  if (fmt) {
    const bytes = await fetch(image.dataUrl).then(r => r.arrayBuffer())
    return fmt === 'png' ? doc.embedPng(bytes) : doc.embedJpg(bytes)
  }
  const img = await loadImage(image.dataUrl)
  const c = document.createElement('canvas')
  c.width = img.naturalWidth; c.height = img.naturalHeight
  c.getContext('2d').drawImage(img, 0, 0)
  return doc.embedPng(await fetch(c.toDataURL('image/png')).then(r => r.arrayBuffer()))
}

// Draw the watermark on every page of a pdf-lib document
export async function applyWatermarkToPdf(doc, wm) {
  const {
    rgb, pushGraphicsState, popGraphicsState, concatTransformationMatrix, setCharacterSpacing,
  } = await import('pdf-lib')

  let font = null
  if (wmLines(wm).some(l => l.trim())) {
    const fontkitMod = await import('@pdf-lib/fontkit')
    doc.registerFontkit(fontkitMod.default || fontkitMod)
    const bytes = await fetch(FONT_FILES[fontVariant(wm)].url).then(r => r.arrayBuffer())
    font = await doc.embedFont(bytes, { subset: true })
  }
  const emb = wm.image ? await embedWatermarkImage(doc, wm.image) : null

  const layout = layoutStamp(wm, s => (font ? font.widthOfTextAtSize(s, wm.fontSize) : 0))
  if (!layout.W || !layout.H) return
  const n = parseInt(wm.color.slice(1), 16)
  const color = rgb((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255)
  const opacity = wm.opacity / 100
  const a = wm.rotation * Math.PI / 180
  const cos = Math.cos(a), sin = Math.sin(a)

  for (const page of doc.getPages()) {
    const rot  = (((page.getRotation().angle || 0) % 360) + 360) % 360
    const box  = page.getCropBox()
    const side = rot === 90 || rot === 270
    const pageW = side ? box.height : box.width
    const pageH = side ? box.width  : box.height
    const toPage = visualToPage(rot, box)

    for (const { cx, cy } of placements(wm, layout.W, layout.H, pageW, pageH)) {
      // Stamp-local space: origin at the stamp's top-left, y up
      const m = mul(toPage, mul([cos, sin, -sin, cos, cx, pageH - cy], [1, 0, 0, 1, -layout.W / 2, layout.H / 2]))
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m))
      if (layout.image && emb) {
        const im = layout.image
        page.drawImage(emb, { x: im.x, y: -(im.y + im.h), width: im.w, height: im.h, opacity })
      }
      if (font) {
        if (wm.letterSpacing) page.pushOperators(setCharacterSpacing(wm.letterSpacing))
        for (const l of layout.textLines) {
          if (!l.text) continue
          page.drawText(l.text, { x: l.x, y: -l.baseline, size: wm.fontSize, font, color, opacity })
        }
      }
      page.pushOperators(popGraphicsState())
    }
  }
}

// ─── Builder modal ────────────────────────────────────────────────────────────

const POSITIONS = [
  ['tl', 'Вгорі ліворуч'], ['tc', 'Вгорі по центру'], ['tr', 'Вгорі праворуч'],
  ['ml', 'Посередині ліворуч'], ['c', 'Центр'], ['mr', 'Посередині праворуч'],
  ['bl', 'Внизу ліворуч'], ['bc', 'Внизу по центру'], ['br', 'Внизу праворуч'],
]

const IMAGE_POSITIONS = [
  ['left', 'Ліворуч'], ['right', 'Праворуч'], ['top', 'Зверху'], ['bottom', 'Знизу'], ['behind', 'Під текстом'],
]

// Make near-white pixels transparent (scanned signatures / stamps)
async function removeWhiteBg(dataUrl) {
  const img = await loadImage(dataUrl)
  const c = document.createElement('canvas')
  c.width = img.naturalWidth; c.height = img.naturalHeight
  const ctx = c.getContext('2d')
  ctx.drawImage(img, 0, 0)
  const d = ctx.getImageData(0, 0, c.width, c.height)
  const px = d.data
  for (let i = 0; i < px.length; i += 4) {
    const v = Math.min(px[i], px[i + 1], px[i + 2])
    if (v > 235) px[i + 3] = 0
    else if (v > 200) px[i + 3] = Math.round(px[i + 3] * (235 - v) / 35)
  }
  ctx.putImageData(d, 0, 0)
  return c.toDataURL('image/png')
}

function Slider({ label, value, min, max, step = 1, unit = '', onChange }) {
  return (
    <label className="wm-field">
      <span className="wm-field-label">{label}<b>{value}{unit}</b></span>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={e => onChange(Number(e.target.value))} />
    </label>
  )
}

export default function WatermarkBuilder({ pdfjsDoc, pages, startPage, initial, isActive, onApply, onRemove, onClose }) {
  const [wm, setWm]         = useState(() => initial || loadLastWatermark() || defaultWatermark())
  const [pageIdx, setPageIdx] = useState(startPage || 0)
  const [cleanBg, setCleanBg] = useState(true)
  const [fontError, setFontError] = useState(false)
  const canvasRef  = useRef(null)
  const bgRef      = useRef(null)      // { key, canvas, w, h } — rendered page
  const textRef    = useRef(null)
  const fileRef    = useRef(null)
  const origImgRef = useRef(null)      // original upload, for toggling bg removal

  const upd = useCallback(patch => setWm(prev => ({ ...prev, ...patch })), [])

  useEffect(() => {
    const h = e => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  // Live preview: page render is cached, watermark redrawn on every change
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const page = pages[pageIdx]
      if (!page || !pdfjsDoc) return
      const key = `${page.origIndex}:${page.rotation}`
      if (bgRef.current?.key !== key) {
        const pg = await pdfjsDoc.getPage(page.origIndex + 1)
        // pdf.js `rotation` replaces the page's own /Rotate — add to it
        const rotation = (pg.rotate + page.rotation) % 360
        const vp1 = pg.getViewport({ scale: 1, rotation })
        const scale = Math.min(2, 760 / Math.max(vp1.width, vp1.height)) * (window.devicePixelRatio > 1 ? 1.5 : 1)
        const vp = pg.getViewport({ scale, rotation })
        const c = document.createElement('canvas')
        c.width = Math.round(vp.width); c.height = Math.round(vp.height)
        const cx = c.getContext('2d')
        cx.fillStyle = '#fff'
        cx.fillRect(0, 0, c.width, c.height)
        await pg.render({ canvasContext: cx, viewport: vp }).promise
        if (cancelled) return
        bgRef.current = { key, canvas: c, w: vp1.width, h: vp1.height, scale }
      }
      let img = null
      try { img = await prepareWatermarkDraw(wm) } catch { setFontError(true) }
      const out = canvasRef.current, bg = bgRef.current
      if (cancelled || !out || !bg) return
      out.width = bg.canvas.width; out.height = bg.canvas.height
      const ctx = out.getContext('2d')
      ctx.drawImage(bg.canvas, 0, 0)
      drawWatermark(ctx, wm, bg.w, bg.h, bg.scale, img)
    })().catch(() => {})
    return () => { cancelled = true }
  }, [wm, pageIdx, pages, pdfjsDoc])

  const insertDate = () => {
    const ta = textRef.current
    const date = todayStr()
    const text = wm.text || ''
    if (!ta) { upd({ text: text + date }); return }
    const s = ta.selectionStart ?? text.length, e = ta.selectionEnd ?? text.length
    upd({ text: text.slice(0, s) + date + text.slice(e) })
    requestAnimationFrame(() => { ta.focus(); ta.setSelectionRange(s + date.length, s + date.length) })
  }

  const setImageFrom = async (dataUrl, clean) => {
    const url = clean ? await removeWhiteBg(dataUrl) : dataUrl
    const img = await loadImage(url)
    upd({ image: { dataUrl: url, w: img.naturalWidth, h: img.naturalHeight } })
  }

  const onPickImage = e => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f || !f.type.startsWith('image/')) return
    const r = new FileReader()
    r.onload = () => { origImgRef.current = r.result; setImageFrom(r.result, cleanBg) }
    r.readAsDataURL(f)
  }

  const toggleCleanBg = v => {
    setCleanBg(v)
    if (origImgRef.current) setImageFrom(origImgRef.current, v)
  }

  const apply = () => {
    saveLastWatermark(wm)
    onApply(wm)
  }

  const hasContent = wmLines(wm).some(l => l.trim()) || !!wm.image
  const tile = wm.position === 'tile'

  return createPortal(
    <div className="wm-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="wm-card" role="dialog" aria-label="Конструктор водяного знака">
        <div className="wm-header">
          <span className="wm-title">💧 Водяний знак</span>
          <span className="wm-subtitle">Застосовується до всіх {pages.length} сторінок</span>
          <button className="wm-close" onClick={onClose} title="Закрити (Esc)">×</button>
        </div>

        <div className="wm-body">
          {/* ── Live preview ── */}
          <div className="wm-preview">
            <div className="wm-preview-stage">
              <canvas ref={canvasRef} className="wm-preview-canvas" />
            </div>
            <div className="wm-preview-nav">
              <button className="wm-btn" disabled={pageIdx === 0} onClick={() => setPageIdx(p => p - 1)}>‹</button>
              <span>Сторінка {pageIdx + 1} / {pages.length}</span>
              <button className="wm-btn" disabled={pageIdx >= pages.length - 1} onClick={() => setPageIdx(p => p + 1)}>›</button>
            </div>
            {fontError && <div className="wm-warn">Не вдалося завантажити шрифт для попереднього перегляду</div>}
          </div>

          {/* ── Controls ── */}
          <div className="wm-controls">
            <section className="wm-section">
              <div className="wm-section-title">Текст</div>
              <textarea
                ref={textRef}
                className="wm-textarea"
                rows={4}
                value={wm.text}
                placeholder={'ЗГІДНО З ОРИГІНАЛОМ\nАДВОКАТ\nПРІЗВИЩЕ І.Б.'}
                onChange={e => upd({ text: e.target.value })}
              />
              <div className="wm-row">
                <button className="wm-btn" onClick={insertDate} title="Вставити сьогоднішню дату в позицію курсора">
                  📅 Вставити дату
                </button>
                <label className="wm-check">
                  <input type="checkbox" checked={wm.uppercase} onChange={e => upd({ uppercase: e.target.checked })} />
                  ВЕЛИКІ ЛІТЕРИ
                </label>
              </div>
            </section>

            <section className="wm-section">
              <div className="wm-section-title">Шрифт і колір</div>
              <div className="wm-row">
                <div className="wm-seg">
                  <button className={wm.bold ? 'active' : ''} onClick={() => upd({ bold: !wm.bold })} title="Жирний"><b>Ж</b></button>
                  <button className={wm.italic ? 'active' : ''} onClick={() => upd({ italic: !wm.italic })} title="Курсив"><i>К</i></button>
                </div>
                <div className="wm-seg">
                  {[['left', '⯇', 'По лівому краю'], ['center', '≡', 'По центру'], ['right', '⯈', 'По правому краю']].map(([v, ic, t]) => (
                    <button key={v} className={wm.align === v ? 'active' : ''} onClick={() => upd({ align: v })} title={t}>{ic}</button>
                  ))}
                </div>
              </div>
              <div className="wm-row wm-colors">
                {COLOR_PRESETS.map(c => (
                  <button key={c} className={`wm-swatch${wm.color.toLowerCase() === c ? ' active' : ''}`}
                    style={{ background: c }} onClick={() => upd({ color: c })} title={c} />
                ))}
                <input type="color" className="wm-color-input" value={wm.color}
                  onChange={e => upd({ color: e.target.value })} title="Власний колір" />
              </div>
              <Slider label="Розмір" value={wm.fontSize} min={6} max={120} unit=" pt" onChange={v => upd({ fontSize: v })} />
              <Slider label="Інтервал між літерами" value={wm.letterSpacing} min={0} max={10} step={0.5} unit=" pt" onChange={v => upd({ letterSpacing: v })} />
              <Slider label="Прозорість" value={wm.opacity} min={5} max={100} unit="%" onChange={v => upd({ opacity: v })} />
              <Slider label="Кут повороту" value={wm.rotation} min={-180} max={180} unit="°" onChange={v => upd({ rotation: v })} />
              <div className="wm-row">
                {[0, 45, -45, 90].map(a => (
                  <button key={a} className={`wm-chip${wm.rotation === a ? ' active' : ''}`} onClick={() => upd({ rotation: a })}>{a}°</button>
                ))}
              </div>
            </section>

            <section className="wm-section">
              <div className="wm-section-title">Розташування</div>
              <div className="wm-row wm-row--top">
                <div className="wm-pos-grid">
                  {POSITIONS.map(([v, t]) => (
                    <button key={v} className={wm.position === v ? 'active' : ''} onClick={() => upd({ position: v })} title={t}>
                      <span />
                    </button>
                  ))}
                </div>
                <button className={`wm-tile-btn${tile ? ' active' : ''}`} onClick={() => upd({ position: tile ? 'c' : 'tile' })}
                  title="Повторювати по всій сторінці">
                  <span className="wm-tile-ic">▦</span>Плиткою
                </button>
              </div>
              {tile
                ? <Slider label="Відстань між копіями" value={wm.tileGap} min={0} max={300} unit=" pt" onChange={v => upd({ tileGap: v })} />
                : wm.position !== 'c' && <Slider label="Відступ від краю" value={wm.margin} min={0} max={200} unit=" pt" onChange={v => upd({ margin: v })} />}
            </section>

            <section className="wm-section">
              <div className="wm-section-title">Зображення (підпис, печатка)</div>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" hidden onChange={onPickImage} />
              {wm.image ? (
                <>
                  <div className="wm-row">
                    <div className="wm-img-thumb"><img src={wm.image.dataUrl} alt="" /></div>
                    <button className="wm-btn" onClick={() => fileRef.current?.click()}>Замінити</button>
                    <button className="wm-btn wm-btn--danger" onClick={() => { origImgRef.current = null; upd({ image: null }) }}>Прибрати</button>
                  </div>
                  <Slider label="Ширина" value={wm.imageWidth} min={10} max={500} unit=" pt" onChange={v => upd({ imageWidth: v })} />
                  <div className="wm-row wm-row--wrap">
                    {IMAGE_POSITIONS.map(([v, t]) => (
                      <button key={v} className={`wm-chip${wm.imagePos === v ? ' active' : ''}`} onClick={() => upd({ imagePos: v })}>{t}</button>
                    ))}
                  </div>
                </>
              ) : (
                <button className="wm-btn wm-btn--wide" onClick={() => fileRef.current?.click()}>＋ Додати PNG / JPG</button>
              )}
              <label className="wm-check">
                <input type="checkbox" checked={cleanBg} onChange={e => toggleCleanBg(e.target.checked)} />
                Прибирати білий фон зображення
              </label>
            </section>
          </div>
        </div>

        <div className="wm-footer">
          <button className="wm-btn" onClick={() => setWm(defaultWatermark())}>Скинути</button>
          {isActive && (
            <button className="wm-btn wm-btn--danger" onClick={onRemove}>Видалити водяний знак</button>
          )}
          <div style={{ flex: 1 }} />
          <button className="wm-btn" onClick={onClose}>Скасувати</button>
          <button className="wm-apply" onClick={apply} disabled={!hasContent}>
            Застосувати до всіх сторінок
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
