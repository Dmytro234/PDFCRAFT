import React, {
  useState, useRef, useEffect, useCallback,
} from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext, closestCenter, PointerSensor, useSensor, useSensors,
} from '@dnd-kit/core'
import {
  SortableContext, verticalListSortingStrategy, useSortable, arrayMove,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { pdfjsLib } from '../pdfCache'
import { safeLoadPDF } from '../utils/pdfLoader'
import FileDropZone from './FileDropZone'
import PostActionBlock from './PostActionBlock'
import { validatePdf } from '../utils/validatePdf'
import { usePdfFiles } from '../context/PdfFilesContext'
import { historyService } from '../historyService'

// ─── Constants ────────────────────────────────────────────────────────────────

const DISPLAY_SCALE = 1.5
const THUMB_SCALE   = 0.18
const ZOOM_MIN      = 25
const ZOOM_MAX      = 400
const ZOOM_STEP     = 10
const ZOOM_PRESETS  = [50, 75, 100, 125, 150, 200, 300]

// ─── Tool SVG icons ──────────────────────────────────────────────────────────
const ToolIcons = {
  select: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 3l14 9-7 1-4 7L5 3z"/>
    </svg>
  ),
  hand: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M18 11V8a2 2 0 0 0-4 0v3"/>
      <path d="M14 10.5V6a2 2 0 0 0-4 0v5"/>
      <path d="M10 10.5V8a2 2 0 0 0-4 0v8a6 6 0 0 0 12 0v-5a2 2 0 0 0-4 0"/>
    </svg>
  ),
  draw: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9"/>
      <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
    </svg>
  ),
  rect: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="5" width="18" height="14" rx="2"/>
    </svg>
  ),
  ellipse: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <ellipse cx="12" cy="12" rx="10" ry="6.5"/>
    </svg>
  ),
  line: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      <line x1="4" y1="20" x2="20" y2="4"/>
    </svg>
  ),
  arrow: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <line x1="5" y1="19" x2="19" y2="5"/>
      <polyline points="9 5 19 5 19 15"/>
    </svg>
  ),
  image: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="2"/>
      <circle cx="8.5" cy="8.5" r="1.5"/>
      <polyline points="21 15 16 10 5 21"/>
    </svg>
  ),
  text: (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="4 7 4 4 20 4 20 7"/>
      <line x1="9" y1="20" x2="15" y2="20"/>
      <line x1="12" y1="4" x2="12" y2="20"/>
    </svg>
  ),
}

const TOOLS = [
  { id: 'select',  label: 'Вибір',       color: '#6366F1' },
  { id: 'hand',    label: 'Рука',        color: '#0EA5E9' },
  { id: 'draw',    label: 'Малювання',   color: '#10B981' },
  { id: 'rect',    label: 'Прямокутник', color: '#F97316' },
  { id: 'ellipse', label: 'Еліпс',       color: '#EC4899' },
  { id: 'line',    label: 'Лінія',       color: '#A78BFA' },
  { id: 'arrow',   label: 'Стрілка',     color: '#FBBF24' },
  { id: 'text',    label: 'Текст',       color: '#E879F9' },
  { id: 'image',   label: 'Зображення',  color: '#34D399' },
]

// Color palette sections
const COLOR_SECTIONS = [
  {
    label: 'Основні',
    colors: ['#000000','#ffffff','#e05252','#f5a623','#f5e623','#22c55e',
             '#3b82f6','#8b5cf6','#ec4899','#06b6d4','#14b8a6','#f97316'],
  },
  {
    label: 'Пастельні',
    colors: ['#fca5a5','#fcd34d','#bbf7d0','#93c5fd','#c4b5fd','#f9a8d4',
             '#fed7aa','#a7f3d0','#bfdbfe','#e9d5ff','#fbcfe8','#ddd6fe'],
  },
  {
    label: 'Темні',
    colors: ['#1a1a1a','#7f1d1d','#78350f','#14532d','#1e3a5f','#4c1d95',
             '#831843','#155e75','#134e4a','#6b21a8','#9d174d','#374151'],
  },
]

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeId() { return Math.random().toString(36).slice(2, 10) }

function clampZoom(z) { return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(z))) }

// pdf.js `rotation` replaces the page's own /Rotate, so add the user's turn to it
function pageViewport(pg, page, scale) {
  return pg.getViewport({ scale, rotation: (pg.rotate + page.rotation) % 360 })
}

function getCanvasPos(canvas, e) {
  const r       = canvas.getBoundingClientRect()
  const clientX = e.touches ? e.touches[0].clientX : e.clientX
  const clientY = e.touches ? e.touches[0].clientY : e.clientY
  return {
    x: (clientX - r.left) * (canvas.width  / r.width),
    y: (clientY - r.top)  * (canvas.height / r.height),
  }
}

function hexToRgb(hex) {
  const r = parseInt(hex.slice(1, 3), 16)
  const g = parseInt(hex.slice(3, 5), 16)
  const b = parseInt(hex.slice(5, 7), 16)
  return { r, g, b }
}

function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map(v => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('')
}

function drawArrowhead(ctx, x1, y1, x2, y2, size = 12) {
  const angle = Math.atan2(y2 - y1, x2 - x1)
  ctx.beginPath()
  ctx.moveTo(x2, y2)
  ctx.lineTo(x2 - size * Math.cos(angle - Math.PI / 6), y2 - size * Math.sin(angle - Math.PI / 6))
  ctx.lineTo(x2 - size * Math.cos(angle + Math.PI / 6), y2 - size * Math.sin(angle + Math.PI / 6))
  ctx.closePath()
  ctx.fill()
}

// ─── Inserted images: strip screenshot frame / drop-shadow edges ─────────────
// Screenshots often carry a 1-px window border or a soft shadow (grey or
// semi-transparent). On a white page that reads as a visible frame. For each
// side we walk inward past lines that are uniform *along* their length (a
// border/shadow line, not content) until we hit a stable, uniform background,
// and crop everything outside it.

function trimFrameEdges(img) {
  const W = img.naturalWidth, H = img.naturalHeight
  if (W < 24 || H < 24) return null
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const ctx = c.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(img, 0, 0)
  let data
  try { data = ctx.getImageData(0, 0, W, H).data } catch { return null }

  // Luma of a pixel composited over white (transparent shadow → grey, clear → white)
  const lum = (x, y) => {
    const i = (y * W + x) * 4, a = data[i + 3] / 255
    const r = data[i] * a + 255 * (1 - a)
    const g = data[i + 1] * a + 255 * (1 - a)
    const b = data[i + 2] * a + 255 * (1 - a)
    return 0.299 * r + 0.587 * g + 0.114 * b
  }
  // Stats of one line, sampled over its middle 80% (shadow corners fade)
  const lineStats = (side, k) => {
    const horiz = side === 'top' || side === 'bottom'
    const len = horiz ? W : H
    const from = Math.floor(len * 0.1), to = Math.ceil(len * 0.9)
    const step = Math.max(1, Math.floor((to - from) / 200))
    let sum = 0, sq = 0, n = 0
    for (let t = from; t < to; t += step) {
      const v = side === 'top'    ? lum(t, k)
              : side === 'bottom' ? lum(t, H - 1 - k)
              : side === 'left'   ? lum(k, t)
              :                     lum(W - 1 - k, t)
      sum += v; sq += v * v; n++
    }
    const mean = sum / n
    return { mean, std: Math.sqrt(Math.max(0, sq / n - mean * mean)) }
  }

  // The frame may sit right at the edge or behind a margin of white /
  // transparent pixels (window shadow area), so search the whole edge zone
  // for the innermost frame→background transition.
  const depthFor = (side) => {
    const dim = side === 'top' || side === 'bottom' ? H : W
    const max = Math.min(64, Math.floor(dim / 6))
    const stats = []
    for (let k = 0; k < max + 3; k++) stats.push(lineStats(side, k))
    // Edge zone = outer lines that are uniform along their length; the first
    // line with varying content (text, photo) ends it — never crop into content
    let limit = 0
    while (limit <= max && stats[limit].std < 14) limit++
    let depth = 0
    for (let k = 0; k < limit; k++) {
      const a = stats[k], b = stats[k + 1], c2 = stats[k + 2]
      const transition = Math.abs(a.mean - b.mean) > 4
      const bgAfter = b.std < 6 && Math.abs(c2.mean - b.mean) < 3
      if (transition && bgAfter) depth = k + 1
    }
    return depth
  }

  const t = depthFor('top'), b = depthFor('bottom')
  const l = depthFor('left'), r = depthFor('right')
  if (!t && !b && !l && !r) return null
  const nw = W - l - r, nh = H - t - b
  if (nw < 8 || nh < 8) return null
  const out = document.createElement('canvas')
  out.width = nw; out.height = nh
  out.getContext('2d').drawImage(c, l, t, nw, nh, 0, 0, nw, nh)
  return out.toDataURL('image/png')
}

// Load an image for insertion; resolves to { img, dataUrl } with frame edges trimmed
function loadCleanImage(src) {
  const load = (s) => new Promise((resolve, reject) => {
    const im = new Image()
    im.onload = () => resolve(im)
    im.onerror = reject
    im.src = s
  })
  return load(src).then(img => {
    const trimmed = trimFrameEdges(img)
    if (!trimmed) return { img, dataUrl: src }
    return load(trimmed).then(t => ({ img: t, dataUrl: trimmed }))
  })
}

// ─── Layers (z-order) ─────────────────────────────────────────────────────────
// Array order IS the z-order: index 0 = bottom layer, last = top layer.

function reorderAnn(list, id, action) {
  const i = list.findIndex(a => a.id === id)
  if (i < 0) return list
  const out = [...list]
  const [me] = out.splice(i, 1)
  const to = action === 'front'    ? out.length
           : action === 'back'     ? 0
           : action === 'forward'  ? Math.min(out.length, i + 1)
           : action === 'backward' ? Math.max(0, i - 1)
           : i
  out.splice(to, 0, me)
  return out
}

const LAYER_LABELS = {
  image: 'Зображення', rect: 'Прямокутник', ellipse: 'Еліпс', draw: 'Малюнок',
  line: 'Лінія', arrow: 'Стрілка', textBox: 'Текст', text: 'Текст',
}
const LAYER_ICONS = {
  image: '🖼', rect: '▭', ellipse: '◯', draw: '✎', line: '╱', arrow: '↗', textBox: 'T', text: 'T',
}

function layerName(ann) {
  if (ann.type === 'textBox' || ann.type === 'text') {
    const t = (ann.plainText || (ann.text || '').replace(/<[^>]*>/g, '')).trim()
    if (t) return t.length > 22 ? t.slice(0, 22) + '…' : t
  }
  return LAYER_LABELS[ann.type] || 'Елемент'
}

function renderAnnotations(ctx, annotations, scale = 1) {
  for (const ann of annotations) {
    ctx.save()
    const alpha = ann.opacity !== undefined ? ann.opacity / 100 : 1
    ctx.globalAlpha = alpha

    // Rotation transform — rotate around annotation bbox center
    if (ann.rotation) {
      const bbox = getAnnBBox(ann)
      if (bbox) {
        const cx = (bbox.x + bbox.w / 2) * scale
        const cy = (bbox.y + bbox.h / 2) * scale
        ctx.translate(cx, cy)
        ctx.rotate(ann.rotation * Math.PI / 180)
        ctx.translate(-cx, -cy)
      }
    }

    if (ann.type === 'draw') {
      if (!ann.points || ann.points.length < 2) { ctx.restore(); continue }
      ctx.strokeStyle = ann.color
      ctx.lineWidth   = ann.strokeWidth * scale
      ctx.lineCap     = 'round'
      ctx.lineJoin    = 'round'
      ctx.beginPath()
      ctx.moveTo(ann.points[0].x * scale, ann.points[0].y * scale)
      for (let i = 1; i < ann.points.length; i++) {
        ctx.lineTo(ann.points[i].x * scale, ann.points[i].y * scale)
      }
      ctx.stroke()
    } else if (ann.type === 'rect') {
      const x = ann.x * scale, y = ann.y * scale
      const w = ann.w * scale, h = ann.h * scale
      if (ann.fillColor !== 'transparent') {
        ctx.fillStyle = ann.fillColor
        ctx.fillRect(x, y, w, h)
      }
      ctx.strokeStyle = ann.strokeColor
      ctx.lineWidth   = ann.strokeWidth * scale
      ctx.strokeRect(x, y, w, h)
    } else if (ann.type === 'ellipse') {
      const cx = (ann.x + ann.w / 2) * scale
      const cy = (ann.y + ann.h / 2) * scale
      const rx = Math.abs(ann.w / 2) * scale
      const ry = Math.abs(ann.h / 2) * scale
      ctx.beginPath()
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2)
      if (ann.fillColor !== 'transparent') {
        ctx.fillStyle = ann.fillColor
        ctx.fill()
      }
      ctx.strokeStyle = ann.strokeColor
      ctx.lineWidth   = ann.strokeWidth * scale
      ctx.stroke()
    } else if (ann.type === 'line' || ann.type === 'arrow') {
      ctx.strokeStyle = ann.color
      ctx.lineWidth   = ann.strokeWidth * scale
      ctx.lineCap     = 'round'
      ctx.beginPath()
      ctx.moveTo(ann.x1 * scale, ann.y1 * scale)
      ctx.lineTo(ann.x2 * scale, ann.y2 * scale)
      ctx.stroke()
      if (ann.type === 'arrow') {
        ctx.fillStyle = ann.color
        drawArrowhead(ctx, ann.x1 * scale, ann.y1 * scale, ann.x2 * scale, ann.y2 * scale, 12 * scale)
      }
    } else if (ann.type === 'text') {
      ctx.fillStyle = ann.color
      ctx.font      = `${ann.bold ? 'bold ' : ''}${ann.fontSize * scale}px ${ann.fontFamily}`
      ctx.fillText(ann.text, ann.x * scale, ann.y * scale)
    } else if (ann.type === 'textBox') {
      const s  = ann.style || {}
      const mx = ann.x * scale, my = ann.y * scale
      const mw = (ann.w || 200) * scale, mh = (ann.h || 60) * scale
      if (s.bgEnabled) {
        ctx.fillStyle = s.bgColor || '#ffffff'
        ctx.fillRect(mx, my, mw, mh)
      }
      ctx.fillStyle    = s.color || '#000000'
      const fz         = (s.fontSize || 16) * scale
      ctx.font         = `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${fz}px ${s.fontFamily || 'Arial'}`
      ctx.textBaseline = 'top'
      ctx.textAlign    = s.align || 'left'
      const tx = s.align === 'center' ? mx + mw / 2
               : s.align === 'right'  ? mx + mw - 6 * scale
               :                        mx + 6 * scale
      const raw = ann.plainText || (ann.text || '').replace(/<[^>]*>/g, '')
      raw.split('\n').forEach((line, i) => {
        const ly = my + 4 * scale + i * fz * 1.4
        if (ly > my + mh) return
        ctx.fillText(line, tx, ly)
        if (s.underline || s.strikethrough) {
          const tw = ctx.measureText(line).width
          const lx = s.align === 'center' ? tx - tw / 2 : s.align === 'right' ? tx - tw : tx
          ctx.strokeStyle = s.color || '#000000'
          ctx.lineWidth   = Math.max(0.5, scale)
          if (s.underline) {
            ctx.beginPath(); ctx.moveTo(lx, ly + fz * 1.1); ctx.lineTo(lx + tw, ly + fz * 1.1); ctx.stroke()
          }
          if (s.strikethrough) {
            ctx.beginPath(); ctx.moveTo(lx, ly + fz * 0.6); ctx.lineTo(lx + tw, ly + fz * 0.6); ctx.stroke()
          }
        }
      })
    } else if (ann.type === 'image' && ann._img) {
      ctx.drawImage(ann._img, ann.x * scale, ann.y * scale, ann.w * scale, ann.h * scale)
    }
    ctx.restore()
  }
}

// ─── Selection helpers ────────────────────────────────────────────────────────

function getAnnBBox(ann) {
  switch (ann.type) {
    case 'text': {
      const fz   = ann.fontSize || 16
      const textW = Math.max((ann.text?.length || 1) * fz * 0.55, 20)
      return { x: ann.x, y: ann.y - fz, w: textW, h: fz * 1.4 }
    }
    case 'textBox':
    case 'image':
    case 'rect':
    case 'ellipse': {
      const w = ann.w || 0, h = ann.h || 0
      return { x: Math.min(ann.x, ann.x + w), y: Math.min(ann.y, ann.y + h),
               w: Math.abs(w), h: Math.abs(h) }
    }
    case 'line':
    case 'arrow':
      return { x: Math.min(ann.x1||0, ann.x2||0), y: Math.min(ann.y1||0, ann.y2||0),
               w: Math.abs((ann.x2||0)-(ann.x1||0)), h: Math.abs((ann.y2||0)-(ann.y1||0)) }
    case 'draw': {
      if (!ann.points?.length) return null
      const xs = ann.points.map(p => p.x), ys = ann.points.map(p => p.y)
      return { x: Math.min(...xs), y: Math.min(...ys),
               w: Math.max(...xs)-Math.min(...xs), h: Math.max(...ys)-Math.min(...ys) }
    }
    default: return null
  }
}

function hitTestAnn(ann, cx, cy) {
  const M    = 8
  const bbox = getAnnBBox(ann)
  if (!bbox) return false
  return cx >= bbox.x - M && cx <= bbox.x + bbox.w + M &&
         cy >= bbox.y - M && cy <= bbox.y + bbox.h + M
}

// ─── Color Picker Panel ───────────────────────────────────────────────────────

function ColorPickerPanel({ value, onChange, label, recentColors, onColorUsed }) {
  const [hex, setHex]     = useState(value)
  const [rgb, setRgb]     = useState(() => hexToRgb(value))
  const [mode, setMode]   = useState('hex') // 'hex' | 'rgb'
  const [hasEyeDropper]   = useState(() => typeof EyeDropper !== 'undefined')

  useEffect(() => {
    setHex(value)
    if (/^#[0-9a-fA-F]{6}$/.test(value)) setRgb(hexToRgb(value))
  }, [value])

  const commit = useCallback((col) => {
    onChange(col)
    onColorUsed?.(col)
  }, [onChange, onColorUsed])

  const applyHex = useCallback(() => {
    if (/^#[0-9a-fA-F]{6}$/.test(hex)) commit(hex)
  }, [hex, commit])

  const applyRgb = useCallback(() => {
    const col = rgbToHex(rgb.r, rgb.g, rgb.b)
    setHex(col)
    commit(col)
  }, [rgb, commit])

  const eyeDrop = useCallback(async () => {
    if (!hasEyeDropper) return
    try {
      const dropper = new EyeDropper()
      const result  = await dropper.open()
      const col     = result.sRGBHex.toLowerCase()
      setHex(col)
      setRgb(hexToRgb(col))
      commit(col)
    } catch {}
  }, [hasEyeDropper, commit])

  return (
    <div className="ed-color-picker">
      {label && <div className="ed-label">{label}</div>}

      {/* Color sections */}
      {COLOR_SECTIONS.map(sec => (
        <div key={sec.label} className="ed-color-section">
          <div className="ed-color-section-label">{sec.label}</div>
          <div className="ed-color-grid">
            {sec.colors.map(c => (
              <button
                key={c}
                className={`ed-color-swatch${value === c ? ' active' : ''}`}
                style={{
                  background: c,
                  border: c === '#ffffff' ? '1px solid #dde2ea' : 'none',
                }}
                onClick={() => { setHex(c); setRgb(hexToRgb(c)); commit(c) }}
                title={c}
              />
            ))}
          </div>
        </div>
      ))}

      {/* Recent colors */}
      {recentColors && recentColors.length > 0 && (
        <div className="ed-color-section">
          <div className="ed-color-section-label">Нещодавні</div>
          <div className="ed-color-grid">
            {recentColors.map((c, i) => (
              <button
                key={i}
                className={`ed-color-swatch${value === c ? ' active' : ''}`}
                style={{
                  background: c,
                  border: c === '#ffffff' ? '1px solid #dde2ea' : 'none',
                }}
                onClick={() => { setHex(c); setRgb(hexToRgb(c)); commit(c) }}
                title={c}
              />
            ))}
          </div>
        </div>
      )}

      {/* Mode toggle + eyedropper */}
      <div className="ed-color-mode-row">
        <div className="ed-color-mode-tabs">
          <button
            className={`ed-mode-tab${mode === 'hex' ? ' active' : ''}`}
            onClick={() => setMode('hex')}
          >HEX</button>
          <button
            className={`ed-mode-tab${mode === 'rgb' ? ' active' : ''}`}
            onClick={() => setMode('rgb')}
          >RGB</button>
        </div>
        {hasEyeDropper && (
          <button className="ed-eyedrop-btn" onClick={eyeDrop} title="Піпетка — вибрати колір з екрана">
            🔬
          </button>
        )}
        {/* Native color picker */}
        <label className="ed-native-color-btn" title="Відкрити палітру кольорів">
          <input
            type="color"
            value={value}
            onChange={e => {
              const col = e.target.value
              setHex(col)
              setRgb(hexToRgb(col))
              commit(col)
            }}
          />
          🎨
        </label>
      </div>

      {mode === 'hex' ? (
        <div className="ed-color-hex-row">
          <div className="ed-color-preview" style={{ background: value }} />
          <input
            className="ed-hex-input"
            value={hex}
            onChange={e => setHex(e.target.value)}
            onBlur={applyHex}
            onKeyDown={e => e.key === 'Enter' && applyHex()}
            maxLength={7}
            placeholder="#000000"
            spellCheck={false}
          />
        </div>
      ) : (
        <div className="ed-rgb-row">
          {['r', 'g', 'b'].map(ch => (
            <div key={ch} className="ed-rgb-field">
              <span className="ed-rgb-label">{ch.toUpperCase()}</span>
              <input
                type="number" min={0} max={255}
                value={rgb[ch]}
                onChange={e => setRgb(prev => ({ ...prev, [ch]: Number(e.target.value) }))}
                onBlur={applyRgb}
                onKeyDown={e => e.key === 'Enter' && applyRgb()}
                className="ed-rgb-input"
              />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── Zoom Controls ────────────────────────────────────────────────────────────

function ZoomControls({ zoom, onZoom, onFitWidth, onFitScreen }) {
  const [inputVal, setInputVal] = useState(String(zoom))

  useEffect(() => setInputVal(String(zoom)), [zoom])

  const applyInput = () => {
    const n = parseInt(inputVal, 10)
    if (!isNaN(n)) onZoom(clampZoom(n))
    else setInputVal(String(zoom))
  }

  return (
    <div className="ed-zoom-controls">
      <button
        className="ed-zoom-btn"
        onClick={() => onZoom(clampZoom(zoom - ZOOM_STEP))}
        disabled={zoom <= ZOOM_MIN}
        title="Зменшити масштаб (−10%)"
      >−</button>

      <div className="ed-zoom-input-wrap">
        <input
          className="ed-zoom-input"
          value={inputVal}
          onChange={e => setInputVal(e.target.value)}
          onBlur={applyInput}
          onKeyDown={e => e.key === 'Enter' && applyInput()}
        />
        <span className="ed-zoom-pct">%</span>
      </div>

      <button
        className="ed-zoom-btn"
        onClick={() => onZoom(clampZoom(zoom + ZOOM_STEP))}
        disabled={zoom >= ZOOM_MAX}
        title="Збільшити масштаб (+10%)"
      >+</button>

      <select
        className="ed-zoom-preset"
        value={ZOOM_PRESETS.includes(zoom) ? zoom : ''}
        onChange={e => onZoom(Number(e.target.value))}
        title="Пресети масштабу"
      >
        <option value="" disabled>—</option>
        {ZOOM_PRESETS.map(z => (
          <option key={z} value={z}>{z}%</option>
        ))}
      </select>

      <button className="ed-zoom-text-btn" onClick={onFitWidth} title="Підігнати до ширини">
        ↔ Ширина
      </button>
      <button className="ed-zoom-text-btn" onClick={onFitScreen} title="Підігнати до екрана">
        ⊡ Екран
      </button>
    </div>
  )
}

// ─── Mini Map ─────────────────────────────────────────────────────────────────

function MiniMap({ pdfjsDoc, page, annotations, zoom, centerRef, canvasW, canvasH }) {
  const mapRef    = useRef(null)
  const MAP_W     = 120
  const MAP_H     = canvasH > 0 ? Math.round(MAP_W * canvasH / canvasW) : 170
  const mapScale  = canvasW > 0 ? MAP_W / canvasW : 1

  useEffect(() => {
    if (!pdfjsDoc || !mapRef.current || canvasW === 0) return
    let cancelled = false
    ;(async () => {
      try {
        const pg  = await pdfjsDoc.getPage(page.origIndex + 1)
        // canvasW is already the rotated (visual) width of the editor canvas
        const sc  = (MAP_W / canvasW) * DISPLAY_SCALE
        const vp  = pageViewport(pg, page, sc)
        const c   = mapRef.current
        if (!c || cancelled) return
        c.width  = Math.round(vp.width)
        c.height = Math.round(vp.height)
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, c.width, c.height)
        await pg.render({ canvasContext: ctx, viewport: vp }).promise
        renderAnnotations(ctx, annotations, mapScale * DISPLAY_SCALE)
      } catch {}
    })()
    return () => { cancelled = true }
  }, [pdfjsDoc, page, annotations, canvasW, canvasH, mapScale])

  // Compute viewport rect on mini-map
  const [vp, setVp] = useState({ x: 0, y: 0, w: MAP_W, h: MAP_H })
  useEffect(() => {
    const el = centerRef.current
    if (!el || canvasW === 0) return
    const update = () => {
      const factor = zoom / 100
      const visW   = el.clientWidth
      const visH   = el.clientHeight
      const scrollX = el.scrollLeft
      const scrollY = el.scrollTop
      // canvas CSS size = canvasW * factor (plus centering offset)
      const totalW  = canvasW * factor
      const totalH  = canvasH * factor
      const offX    = Math.max(0, (el.scrollWidth  - totalW) / 2)
      const offY    = Math.max(0, (el.scrollHeight - totalH) / 2)
      const relX    = (scrollX - offX) / factor
      const relY    = (scrollY - offY) / factor
      setVp({
        x: relX  * mapScale,
        y: relY  * mapScale,
        w: (visW / factor) * mapScale,
        h: (visH / factor) * mapScale,
      })
    }
    update()
    el.addEventListener('scroll', update)
    return () => el.removeEventListener('scroll', update)
  }, [zoom, canvasW, canvasH, mapScale, centerRef])

  return (
    <div className="ed-minimap" style={{ width: MAP_W, height: MAP_H }}>
      <canvas ref={mapRef} style={{ width: '100%', height: '100%', display: 'block' }} />
      <div
        className="ed-minimap-vp"
        style={{
          left:   Math.max(0, vp.x),
          top:    Math.max(0, vp.y),
          width:  Math.min(MAP_W, vp.w),
          height: Math.min(MAP_H, vp.h),
        }}
      />
    </div>
  )
}

// ─── Page Thumbnail ───────────────────────────────────────────────────────────

function PageThumb({ pdfjsDoc, page, index, isActive, onClick }) {
  const canvasRef = useRef(null)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: page.id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }

  useEffect(() => {
    if (!pdfjsDoc || !canvasRef.current) return
    let cancelled = false
    ;(async () => {
      try {
        const pg  = await pdfjsDoc.getPage(page.origIndex + 1)
        const vp  = pageViewport(pg, page, THUMB_SCALE)
        const c   = canvasRef.current
        if (!c || cancelled) return
        c.width  = Math.round(vp.width)
        c.height = Math.round(vp.height)
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, c.width, c.height)
        await pg.render({ canvasContext: ctx, viewport: vp }).promise
      } catch {}
    })()
    return () => { cancelled = true }
  }, [pdfjsDoc, page.origIndex, page.rotation])

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      className={`ed-thumb${isActive ? ' active' : ''}`}
      onClick={onClick}
    >
      <div className="ed-thumb-drag" {...listeners} title="Перетягнути">⠿</div>
      <div className="ed-thumb-canvas-wrap">
        <canvas ref={canvasRef} className="ed-thumb-canvas" />
      </div>
      <div className="ed-thumb-num">{index + 1}</div>
    </div>
  )
}

// ─── Screenshot Modal ─────────────────────────────────────────────────────────

function ScreenshotModal({ sourceImg, onInsert, onRecapture, onClose }) {
  const [crop, setCrop]   = useState(null)
  const cropDrag          = useRef(null)
  const previewRef        = useRef(null)
  const hasCrop           = crop && crop.w > 5 && crop.h > 5

  const onMouseDown = (e) => {
    e.preventDefault()
    const r = previewRef.current.getBoundingClientRect()
    cropDrag.current = { startX: e.clientX - r.left, startY: e.clientY - r.top }
    setCrop({ x: cropDrag.current.startX, y: cropDrag.current.startY, w: 0, h: 0 })
  }

  const onMouseMove = (e) => {
    if (!cropDrag.current) return
    const r  = previewRef.current.getBoundingClientRect()
    const cx = e.clientX - r.left
    const cy = e.clientY - r.top
    const sx = cropDrag.current.startX, sy = cropDrag.current.startY
    setCrop({
      x: Math.max(0, Math.min(sx, cx)),
      y: Math.max(0, Math.min(sy, cy)),
      w: Math.min(Math.abs(cx - sx), r.width  - Math.min(sx, cx)),
      h: Math.min(Math.abs(cy - sy), r.height - Math.min(sy, cy)),
    })
  }

  const onMouseUp = () => { cropDrag.current = null }

  const handleInsert = () => {
    const previewEl = previewRef.current
    if (!previewEl) return
    const r = previewEl.getBoundingClientRect()
    const img = new Image()
    img.onload = () => {
      const scaleX = img.naturalWidth  / r.width
      const scaleY = img.naturalHeight / r.height
      let dataUrl
      if (hasCrop) {
        const sx = Math.max(0, Math.round(crop.x * scaleX))
        const sy = Math.max(0, Math.round(crop.y * scaleY))
        const sw = Math.min(Math.round(crop.w * scaleX), img.naturalWidth  - sx)
        const sh = Math.min(Math.round(crop.h * scaleY), img.naturalHeight - sy)
        const off = document.createElement('canvas')
        off.width = sw; off.height = sh
        off.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh)
        dataUrl = off.toDataURL('image/png')
      } else {
        dataUrl = sourceImg.dataUrl
      }
      onInsert(dataUrl)
    }
    img.src = sourceImg.dataUrl
  }

  return createPortal(
    <div className="ed-preview-overlay" style={{ background: 'rgba(0,0,0,0.88)' }}>
      <div className="ed-preview-card" style={{ maxWidth: '92vw', maxHeight: '92vh', display: 'flex', flexDirection: 'column' }}>
        <div className="ed-preview-header">
          <span className="ed-preview-title">📷 Скріншот — виберіть область для вставки</span>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
            {hasCrop && (
              <span style={{ fontSize: 12, color: '#94a3b8' }}>
                {Math.round(crop.w)} × {Math.round(crop.h)} px
              </span>
            )}
            <button className="btn-merge" style={{ padding: '7px 16px' }} onClick={handleInsert}>
              {hasCrop ? '✂️ Вставити обрізане' : '⬇ Вставити повністю'}
            </button>
            <button className="ed-action-btn" onClick={onRecapture} title="Захопити знову">🔄</button>
            <button className="conv-rm-btn" style={{ fontSize: 20 }} onClick={onClose}>×</button>
          </div>
        </div>
        <div style={{ flex: 1, overflow: 'auto', display: 'flex', justifyContent: 'center', padding: 16 }}>
          <div style={{ position: 'relative', display: 'inline-block', cursor: 'crosshair', userSelect: 'none' }}>
            <img
              ref={previewRef}
              src={sourceImg.dataUrl}
              alt="screenshot"
              style={{ maxWidth: '85vw', maxHeight: 'calc(85vh - 100px)', display: 'block', borderRadius: 4 }}
              draggable={false}
              onMouseDown={onMouseDown}
              onMouseMove={onMouseMove}
              onMouseUp={onMouseUp}
              onMouseLeave={onMouseUp}
            />
            {hasCrop && (
              <>
                {/* Darkened overlay outside crop */}
                <div style={{ position: 'absolute', inset: 0, background: 'rgba(0,0,0,0.45)', pointerEvents: 'none' }} />
                <div style={{
                  position: 'absolute',
                  left: crop.x, top: crop.y, width: crop.w, height: crop.h,
                  border: '2px solid #3b82f6',
                  boxShadow: '0 0 0 9999px rgba(0,0,0,0.45)',
                  pointerEvents: 'none',
                }} />
              </>
            )}
          </div>
        </div>
        <div style={{ padding: '8px 16px', fontSize: 12, color: '#64748b', borderTop: '1px solid #e2e8f0' }}>
          Намалюйте прямокутник мишею, щоб обрати область — або вставте повністю
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ─── Selection overlay (move + resize) ───────────────────────────────────────

const RESIZE_HANDLES = [
  { id: 'nw', cx: 0,   cy: 0,   cursor: 'nw-resize' },
  { id: 'n',  cx: 0.5, cy: 0,   cursor: 'n-resize'  },
  { id: 'ne', cx: 1,   cy: 0,   cursor: 'ne-resize' },
  { id: 'e',  cx: 1,   cy: 0.5, cursor: 'e-resize'  },
  { id: 'se', cx: 1,   cy: 1,   cursor: 'se-resize' },
  { id: 's',  cx: 0.5, cy: 1,   cursor: 's-resize'  },
  { id: 'sw', cx: 0,   cy: 1,   cursor: 'sw-resize' },
  { id: 'w',  cx: 0,   cy: 0.5, cursor: 'w-resize'  },
]

function SelectionOverlay({ ann, zoom, annotations, onAnnotationsChange, onDeselect, canvasW, canvasH }) {
  const factor    = zoom / 100
  const bbox      = getAnnBBox(ann)
  const [sizeLabel, setSizeLabel] = useState(null)
  const canResize = ['rect', 'ellipse', 'image', 'text', 'line', 'arrow'].includes(ann.type)
  const isLineOrArrow = ann.type === 'line' || ann.type === 'arrow'
  const divRef    = useRef(null)

  if (!bbox) return null

  const SZ   = 8
  const EP   = 10  // endpoint handle size
  const cssX = bbox.x * factor
  const cssY = bbox.y * factor
  const cssW = Math.max(bbox.w * factor, 4)
  const cssH = Math.max(bbox.h * factor, 4)

  // ── Apply move with page bounds clamping ──
  const applyMove = (dx, dy, orig) => {
    const dcx = dx / factor, dcy = dy / factor
    if (orig.type === 'rect' || orig.type === 'ellipse' || orig.type === 'image') {
      const b  = getAnnBBox(orig)
      const nx = canvasW ? Math.max(0, Math.min(canvasW - b.w, orig.x + dcx)) : orig.x + dcx
      const ny = canvasH ? Math.max(0, Math.min(canvasH - b.h, orig.y + dcy)) : orig.y + dcy
      return { ...orig, x: nx, y: ny }
    }
    if (orig.type === 'text')
      return { ...orig, x: orig.x + dcx, y: orig.y + dcy }
    if (orig.type === 'line' || orig.type === 'arrow')
      return { ...orig, x1: orig.x1+dcx, y1: orig.y1+dcy, x2: orig.x2+dcx, y2: orig.y2+dcy }
    if (orig.type === 'draw')
      return { ...orig, points: orig.points.map(p => ({ x: p.x+dcx, y: p.y+dcy })) }
    return orig
  }

  // ── Apply resize (Shift = keep proportions) ──
  const applyResize = (handle, dx, dy, orig, shift) => {
    const dcx = dx / factor, dcy = dy / factor
    const MIN = 20

    // Text: resize changes fontSize (N/S drag) or nothing visible (E/W kept for symmetry)
    if (orig.type === 'text') {
      const fz = orig.fontSize || 16
      let delta = 0
      if (handle.includes('s')) delta =  dcy / 1.4
      if (handle.includes('n')) delta = -dcy / 1.4
      if (!handle.includes('n') && !handle.includes('s')) {
        delta = handle.includes('e') ? dcx / 4 : -dcx / 4
      }
      return { ...orig, fontSize: Math.max(8, Math.min(200, Math.round(fz + delta))) }
    }

    let { x, y, w, h } = { x: orig.x, y: orig.y, w: orig.w||0, h: orig.h||0 }
    if (handle.includes('e')) w = Math.max(MIN, w + dcx)
    if (handle.includes('s')) h = Math.max(MIN, h + dcy)
    if (handle.includes('w')) { const nw = Math.max(MIN, w - dcx); x += w - nw; w = nw }
    if (handle.includes('n')) { const nh = Math.max(MIN, h - dcy); y += h - nh; h = nh }
    if (shift && orig.w && orig.h) {
      const ratio = Math.abs(orig.w) / Math.abs(orig.h)
      h = w / ratio
    }
    return { ...orig, x, y, w, h }
  }

  // ── Apply endpoint drag for line / arrow ──
  const applyEndpoint = (which, dx, dy, orig) => {
    const dcx = dx / factor, dcy = dy / factor
    if (which === 'start') return { ...orig, x1: orig.x1 + dcx, y1: orig.y1 + dcy }
    return { ...orig, x2: orig.x2 + dcx, y2: orig.y2 + dcy }
  }

  const commit = (updated) => {
    onAnnotationsChange(annotations.map(a => a.id === ann.id ? { ...updated, _img: a._img } : a))
  }

  // ── Unified drag starter — uses window listeners (no pointer-capture issues) ──
  const startDrag = (e, mode, handle = null) => {
    if (ann.locked) return
    e.stopPropagation()
    e.preventDefault()

    const startX  = e.clientX
    const startY  = e.clientY
    const origAnn = mode === 'move'
      ? { ...ann, points: ann.points ? ann.points.map(p => ({...p})) : undefined }
      : { ...ann }

    const onMove = (me) => {
      const dx = me.clientX - startX
      const dy = me.clientY - startY
      let updated
      if (mode === 'move')          updated = applyMove(dx, dy, origAnn)
      else if (mode === 'endpoint') updated = applyEndpoint(handle, dx, dy, origAnn)
      else                          updated = applyResize(handle, dx, dy, origAnn, me.shiftKey)
      if (mode === 'resize') {
        const b = getAnnBBox(updated)
        setSizeLabel(b ? { w: Math.round(b.w), h: Math.round(b.h) } : null)
      }
      if (mode === 'endpoint') {
        const len = Math.round(Math.hypot(updated.x2 - updated.x1, updated.y2 - updated.y1))
        setSizeLabel({ len })
      }
      commit(updated)
    }

    const onUp = () => {
      setSizeLabel(null)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup',   onUp)
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup',   onUp)
  }

  // ── Z-order & lock helpers (image only) ──
  const handleBringToFront = (e) => {
    e.stopPropagation()
    onAnnotationsChange(reorderAnn(annotations, ann.id, 'front'))
  }

  const handleSendToBack = (e) => {
    e.stopPropagation()
    onAnnotationsChange(reorderAnn(annotations, ann.id, 'back'))
  }

  const handleToggleLock = (e) => {
    e.stopPropagation()
    commit({ ...ann, locked: !ann.locked })
  }

  const startRotate = (e) => {
    if (ann.locked) return
    e.stopPropagation(); e.preventDefault()
    const el = divRef.current
    if (!el) return
    const rect    = el.getBoundingClientRect()
    const cx      = rect.left + rect.width  / 2
    const cy      = rect.top  + rect.height / 2
    const startA  = Math.atan2(e.clientY - cy, e.clientX - cx)
    const startR  = ann.rotation || 0
    const onMove = (me) => {
      const angle  = Math.atan2(me.clientY - cy, me.clientX - cx)
      const delta  = (angle - startA) * 180 / Math.PI
      const newRot = ((startR + delta) % 360 + 360) % 360
      commit({ ...ann, rotation: newRot })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup',   onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup',   onUp)
  }

  const PBTN = {
    background: 'none', border: 'none', color: '#fff', cursor: 'pointer',
    fontSize: 14, padding: '2px 7px', borderRadius: 4, lineHeight: 1.5,
  }

  return (
    <div
      ref={divRef}
      style={{
        position: 'absolute', left: cssX, top: cssY, width: cssW, height: cssH,
        pointerEvents: 'none', zIndex: 10,
        transform: ann.rotation ? `rotate(${ann.rotation}deg)` : undefined,
        transformOrigin: 'center center',
      }}
    >
      {/* Rotation handle — circle above top-center */}
      {!ann.locked && (
        <>
          <div style={{
            position: 'absolute', left: '50%', top: -28,
            transform: 'translateX(-50%)',
            width: 1, height: 22, background: '#3b82f6',
            pointerEvents: 'none',
          }} />
          <div
            className="ed-rotate-handle"
            onPointerDown={startRotate}
            title={`Обертати (${Math.round(ann.rotation || 0)}°)`}
          >↻</div>
        </>
      )}

      {/* Border */}
      <div style={{
        position: 'absolute', inset: 0,
        border: `1.5px dashed ${ann.locked ? '#f59e0b' : '#3b82f6'}`,
        borderRadius: 2, pointerEvents: 'none',
      }} />

      {/* Body — captures move drag */}
      <div
        style={{
          position: 'absolute', inset: SZ / 2,
          cursor: ann.locked ? 'not-allowed' : 'move',
          pointerEvents: 'all',
        }}
        onPointerDown={e => startDrag(e, 'move')}
      />

      {/* ── Image control panel ── */}
      {ann.type === 'image' && (
        <div
          style={{
            position: 'absolute', top: -36, left: 0,
            display: 'flex', gap: 2, alignItems: 'center',
            background: '#1e293b', borderRadius: 6, padding: '3px 6px',
            pointerEvents: 'all', whiteSpace: 'nowrap',
            boxShadow: '0 2px 10px rgba(0,0,0,0.35)',
          }}
          onPointerDown={e => e.stopPropagation()}
        >
          <button
            style={PBTN}
            onPointerDown={e => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              onAnnotationsChange(annotations.filter(a => a.id !== ann.id))
              onDeselect()
            }}
            title="Видалити"
          >🗑</button>
          <div style={{ width: 1, height: 16, background: '#475569', margin: '0 1px' }} />
          <button style={PBTN} onClick={handleBringToFront} title="На передній план">⬆</button>
          <button style={PBTN} onClick={handleSendToBack}   title="На задній план">⬇</button>
          <div style={{ width: 1, height: 16, background: '#475569', margin: '0 1px' }} />
          <button
            style={{ ...PBTN, color: ann.locked ? '#f59e0b' : '#94a3b8' }}
            onClick={handleToggleLock}
            title={ann.locked ? 'Розблокувати рух' : 'Зафіксувати положення'}
          >{ann.locked ? '🔓' : '🔒'}</button>
        </div>
      )}

      {/* Delete button for non-image annotations.
          Line/arrow endpoints always sit at a bbox corner (start & end are
          the bbox's min/max points), so pinning this to the NE corner like
          other shapes made it overlap the "end" handle whenever a line was
          drawn towards the top-right — clicks landed on delete instead of
          the resize handle. Anchor it at the right-edge vertical-center for
          line/arrow instead, which a diagonal endpoint can never reach. */}
      {ann.type !== 'image' && (
        <button
          style={isLineOrArrow ? {
            position: 'absolute', top: '50%', left: '100%',
            transform: 'translate(10px, -50%)', width: 20, height: 20,
            background: '#ef4444', color: '#fff', border: 'none', borderRadius: '50%',
            fontSize: 13, lineHeight: 1, cursor: 'pointer', display: 'flex',
            alignItems: 'center', justifyContent: 'center', pointerEvents: 'all',
            zIndex: 11,
          } : {
            position: 'absolute', top: -12, right: -12, width: 20, height: 20,
            background: '#ef4444', color: '#fff', border: 'none', borderRadius: '50%',
            fontSize: 13, lineHeight: 1, cursor: 'pointer', display: 'flex',
            alignItems: 'center', justifyContent: 'center', pointerEvents: 'all',
            zIndex: 11,
          }}
          onPointerDown={e => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            onAnnotationsChange(annotations.filter(a => a.id !== ann.id))
            onDeselect()
          }}
          title="Видалити (Delete)"
        >×</button>
      )}

      {/* Size label during resize / endpoint drag */}
      {sizeLabel && (
        <div style={{
          position: 'absolute', bottom: -22, left: '50%', transform: 'translateX(-50%)',
          background: '#1e293b', color: '#e2e8f0', fontSize: 11, padding: '2px 7px',
          borderRadius: 4, pointerEvents: 'none', whiteSpace: 'nowrap',
        }}>
          {sizeLabel.len !== undefined
            ? `↔ ${sizeLabel.len}px`
            : `${sizeLabel.w} × ${sizeLabel.h}`}
        </div>
      )}

      {/* Endpoint handles for line / arrow */}
      {canResize && !ann.locked && isLineOrArrow && [
        { id: 'start', cx: (ann.x1 - bbox.x) * factor, cy: (ann.y1 - bbox.y) * factor, color: '#22c55e', title: 'Початок' },
        { id: 'end',   cx: (ann.x2 - bbox.x) * factor, cy: (ann.y2 - bbox.y) * factor, color: '#ef4444', title: 'Кінець'  },
      ].map(h => (
        <div
          key={h.id}
          style={{
            position: 'absolute',
            left: h.cx - EP / 2,
            top:  h.cy - EP / 2,
            width: EP, height: EP,
            background: h.color,
            border: '2px solid #fff',
            borderRadius: '50%',
            cursor: 'crosshair',
            pointerEvents: 'all',
            zIndex: 12,
            boxShadow: '0 0 0 1px rgba(0,0,0,0.4)',
          }}
          onPointerDown={e => startDrag(e, 'endpoint', h.id)}
          title={h.title}
        />
      ))}

      {/* Resize handles for rect / ellipse / image / text */}
      {canResize && !ann.locked && !isLineOrArrow && RESIZE_HANDLES.map(h => (
        <div
          key={h.id}
          style={{
            position: 'absolute',
            left: h.cx * cssW - SZ / 2,
            top:  h.cy * cssH - SZ / 2,
            width: SZ, height: SZ,
            background: '#fff', border: '2px solid #3b82f6', borderRadius: 2,
            cursor: h.cursor, pointerEvents: 'all', zIndex: 12,
          }}
          onPointerDown={e => startDrag(e, 'resize', h.id)}
        />
      ))}
    </div>
  )
}

// ─── Text Block constants ─────────────────────────────────────────────────────

const TB_HANDLES = [
  { id: 'nw', xf: 0,   yf: 0,   cursor: 'nw-resize' },
  { id: 'n',  xf: 0.5, yf: 0,   cursor: 'n-resize'  },
  { id: 'ne', xf: 1,   yf: 0,   cursor: 'ne-resize' },
  { id: 'e',  xf: 1,   yf: 0.5, cursor: 'e-resize'  },
  { id: 'se', xf: 1,   yf: 1,   cursor: 'se-resize' },
  { id: 's',  xf: 0.5, yf: 1,   cursor: 's-resize'  },
  { id: 'sw', xf: 0,   yf: 1,   cursor: 'sw-resize' },
  { id: 'w',  xf: 0,   yf: 0.5, cursor: 'w-resize'  },
]

const TB_FONTS = [
  'Arial', 'Helvetica', 'Times New Roman', 'Georgia',
  'Courier New', 'Verdana', 'Calibri', 'Cambria', 'Tahoma',
]

// ─── Floating toolbar for text blocks ────────────────────────────────────────

function TextFloatingToolbar({ ann, wrapRef, factor, onUpdate }) {
  const s = ann.style || {}
  const upd = useCallback((patch) => onUpdate({ style: { ...s, ...patch } }), [s, onUpdate])

  const wRect  = wrapRef.current?.getBoundingClientRect() || { left: 0, top: 0 }
  const left   = Math.max(4, wRect.left + ann.x * factor)
  const top    = Math.max(4, wRect.top  + ann.y * factor - 52)

  return createPortal(
    <div
      className="tb-toolbar"
      style={{ position: 'fixed', left, top, zIndex: 9000 }}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
    >
      {/* Font family */}
      <select className="tb-select" value={s.fontFamily || 'Arial'}
        onChange={e => upd({ fontFamily: e.target.value })}>
        {TB_FONTS.map(f => <option key={f} value={f}>{f}</option>)}
      </select>

      {/* Font size */}
      <input className="tb-size-input" type="number" min={6} max={200}
        value={s.fontSize || 16}
        onChange={e => upd({ fontSize: Math.max(6, Number(e.target.value)) })} />

      <div className="tb-sep" />

      <button className={`tb-btn${s.bold          ? ' active' : ''}`} onClick={() => upd({ bold:          !s.bold          })} title="Жирний"><b>B</b></button>
      <button className={`tb-btn${s.italic        ? ' active' : ''}`} onClick={() => upd({ italic:        !s.italic        })} title="Курсив"><i style={{ fontFamily: 'serif' }}>I</i></button>
      <button className={`tb-btn${s.underline     ? ' active' : ''}`} onClick={() => upd({ underline:     !s.underline     })} title="Підкреслення"><span style={{ textDecoration: 'underline' }}>U</span></button>
      <button className={`tb-btn${s.strikethrough ? ' active' : ''}`} onClick={() => upd({ strikethrough: !s.strikethrough })} title="Закреслення"><span style={{ textDecoration: 'line-through' }}>S</span></button>

      <div className="tb-sep" />

      {['left','center','right'].map(a => (
        <button key={a}
          className={`tb-btn${(s.align || 'left') === a ? ' active' : ''}`}
          onClick={() => upd({ align: a })}
          title={a === 'left' ? 'Ліво' : a === 'center' ? 'Центр' : 'Право'}
          style={{ fontSize: 15 }}>
          {a === 'left' ? '⬅' : a === 'center' ? '↔' : '➡'}
        </button>
      ))}

      <div className="tb-sep" />

      {/* Text color */}
      <label className="tb-color-btn" title="Колір тексту">
        <span style={{ fontSize: 13, fontWeight: 700, color: '#e2e8f0', lineHeight: 1 }}>A</span>
        <div style={{ width: 16, height: 3, background: s.color || '#000', borderRadius: 1, marginTop: 2 }} />
        <input type="color" value={s.color || '#000000'}
          onChange={e => upd({ color: e.target.value })}
          style={{ position: 'absolute', opacity: 0, inset: 0, cursor: 'pointer' }} />
      </label>

      <div className="tb-sep" />

      {/* Background */}
      <label className="tb-checkbox-label" title="Фон">
        <input type="checkbox" checked={!!s.bgEnabled} onChange={e => upd({ bgEnabled: e.target.checked })} />
        <span>Фон</span>
      </label>
      {s.bgEnabled && (
        <input type="color" value={s.bgColor || '#ffffff'}
          onChange={e => upd({ bgColor: e.target.value })}
          style={{ width: 26, height: 26, border: '1px solid #475569', borderRadius: 4, cursor: 'pointer', padding: 1 }} />
      )}
    </div>,
    document.body,
  )
}

// ─── Text block annotation component ─────────────────────────────────────────

function TextBlock({ ann, isActive, factor, wrapRef, zIndex, onUpdate, onActivate, onDelete, onHitAbove }) {
  const editRef  = useRef(null)
  const blockRef = useRef(null)
  const [isEditing, setIsEditing] = useState(false)
  const s = ann.style || {}

  // Set innerHTML + focus when entering edit mode
  useEffect(() => {
    if (!isEditing || !editRef.current) return
    editRef.current.innerHTML = ann.text || ''
    editRef.current.focus()
    try {
      const range = document.createRange()
      const sel   = window.getSelection()
      range.selectNodeContents(editRef.current)
      range.collapse(false)
      sel.removeAllRanges()
      sel.addRange(range)
    } catch {}
  }, [isEditing]) // eslint-disable-line

  const commitEdit = useCallback(() => {
    if (!editRef.current) return
    const html  = editRef.current.innerHTML
    const plain = editRef.current.innerText || ''
    setIsEditing(false)
    onUpdate({ text: html, plainText: plain })
  }, [onUpdate])

  // Window-based resize drag
  const startResize = (e, handle) => {
    e.stopPropagation(); e.preventDefault()
    if (ann.locked) return
    const sx = e.clientX, sy = e.clientY
    const ox = ann.x, oy = ann.y, ow = ann.w, oh = ann.h
    const onMove = (me) => {
      const dx = (me.clientX - sx) / factor, dy = (me.clientY - sy) / factor
      let nx = ox, ny = oy, nw = ow, nh = oh
      if (handle.includes('e')) nw = Math.max(80,  ow + dx)
      if (handle.includes('s')) nh = Math.max(36,  oh + dy)
      if (handle.includes('w')) { nw = Math.max(80,  ow - dx); nx = ox + dx }
      if (handle.includes('n')) { nh = Math.max(36,  oh - dy); ny = oy + dy }
      onUpdate({ x: nx, y: ny, w: nw, h: nh })
    }
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp) }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // Window-based move drag
  const startMove = (e) => {
    e.stopPropagation(); e.preventDefault()
    if (ann.locked) return
    const sx = e.clientX, sy = e.clientY, ox = ann.x, oy = ann.y
    const onMove = (me) => onUpdate({ x: ox + (me.clientX - sx) / factor, y: oy + (me.clientY - sy) / factor })
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp) }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // Rotation drag — angle from bbox center in screen coords
  const startRotate = (e) => {
    e.stopPropagation(); e.preventDefault()
    if (ann.locked) return
    const el = blockRef.current
    if (!el) return
    const rect   = el.getBoundingClientRect()
    const cx     = rect.left + rect.width  / 2
    const cy     = rect.top  + rect.height / 2
    const startA = Math.atan2(e.clientY - cy, e.clientX - cx)
    const startR = ann.rotation || 0
    const onMove = (me) => {
      const angle  = Math.atan2(me.clientY - cy, me.clientX - cx)
      const newRot = ((startR + (angle - startA) * 180 / Math.PI) % 360 + 360) % 360
      onUpdate({ rotation: newRot })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup',   onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup',   onUp)
  }

  const contentStyle = {
    fontFamily:     s.fontFamily || 'Arial',
    fontSize:       s.fontSize   || 16,
    fontWeight:     s.bold       ? 'bold'   : 'normal',
    fontStyle:      s.italic     ? 'italic' : 'normal',
    textDecoration: [s.underline ? 'underline' : '', s.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || 'none',
    textAlign:      s.align      || 'left',
    color:          s.color      || '#000000',
  }

  return (
    <>
      <div
        ref={blockRef}
        className={`tb-block${isActive ? ' selected' : ''}${isEditing ? ' editing' : ''}`}
        style={{
          position: 'absolute', left: ann.x, top: ann.y,
          width: ann.w, height: ann.h, pointerEvents: 'all',
          background: s.bgEnabled ? (s.bgColor || '#ffffff') : 'transparent',
          opacity: (ann.opacity ?? 100) / 100,
          transform: ann.rotation ? `rotate(${ann.rotation}deg)` : undefined,
          transformOrigin: 'center center',
          // While typing, lift the block above everything so it stays editable
          zIndex: isEditing ? 1000 : zIndex,
        }}
        onPointerDown={e => {
          if (isEditing) return
          // A shape drawn on a higher layer covers this text — select it instead
          if (onHitAbove?.(e)) { e.stopPropagation(); return }
          if (!isActive) { onActivate(); e.stopPropagation() }
        }}
        onDoubleClick={e => { if (!isEditing) { setIsEditing(true); e.stopPropagation() } }}
      >
        {/* Text area — two modes: display vs editable */}
        {isEditing ? (
          <div ref={editRef} className="tb-content" contentEditable suppressContentEditableWarning
            style={contentStyle}
            onBlur={commitEdit}
            onKeyDown={e => { if (e.key === 'Escape') commitEdit() }} />
        ) : (
          <div className="tb-content" style={contentStyle}
            dangerouslySetInnerHTML={{
              __html: ann.text || '<span class="tb-placeholder">Двічі клікніть для редагування</span>'
            }} />
        )}

        {/* Handles & controls — only when selected */}
        {isActive && (<>
          {/* Rotation handle — above top-center */}
          <div style={{
            position: 'absolute', left: '50%', top: -28,
            transform: 'translateX(-50%)',
            width: 1, height: 22, background: '#e879f9',
            pointerEvents: 'none',
          }} />
          <div
            className="ed-rotate-handle"
            style={{ borderColor: '#e879f9', color: '#e879f9' }}
            onPointerDown={startRotate}
            title={`Обертати (${Math.round(ann.rotation || 0)}°)`}
          >↻</div>

          <div className="tb-move-handle" onPointerDown={startMove} title="Перемістити">⊕</div>
          {TB_HANDLES.map(h => (
            <div key={h.id} className="tb-handle"
              style={{ left: `${h.xf * 100}%`, top: `${h.yf * 100}%`, cursor: h.cursor }}
              onPointerDown={e => startResize(e, h.id)} />
          ))}
          <button className="tb-delete-btn"
            onPointerDown={e => e.stopPropagation()}
            onClick={() => onDelete()}
            title="Видалити">×</button>
        </>)}
      </div>

      {/* Floating toolbar removed — all text settings are in the right panel */}
    </>
  )
}

// ─── Layer canvas: draws one contiguous run of non-text annotations ──────────

function LayerCanvas({ anns, width, height, zIndex }) {
  const ref = useRef(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const ctx = c.getContext('2d')
    ctx.clearRect(0, 0, c.width, c.height)
    renderAnnotations(ctx, anns)
  }, [anns, width, height])
  return (
    <canvas
      ref={ref}
      width={width}
      height={height}
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex }}
    />
  )
}

// ─── Canvas Editor ────────────────────────────────────────────────────────────

function CanvasEditor({
  pdfjsDoc, page, annotations, onAnnotationsChange,
  activeTool, color, fillColor, strokeWidth, opacity,
  zoom, onCanvasSizeChange, onAnnotationSelect, onTextSelect, onAutoSwitchTool,
  imagePresetW, imagePresetH, selectedAnnId, selectedTextIdProp,
}) {
  const bgRef            = useRef(null)
  const overlayRef       = useRef(null)
  const previewRef       = useRef(null)
  const wrapRef          = useRef(null)
  const drawing          = useRef(null)
  const annotationsRef   = useRef(annotations)
  const [selectedId,     setSelectedId]  = useState(null)
  const [activeTextId,   setActiveTextId] = useState(null)
  const [layerSize,      setLayerSize]   = useState({ w: 0, h: 0 })

  // Keep ref in sync so async callbacks always see latest annotations
  useEffect(() => { annotationsRef.current = annotations }, [annotations])

  // Selection driven from outside (layers panel, delete button, …)
  useEffect(() => { setSelectedId(selectedAnnId ?? null) }, [selectedAnnId])
  useEffect(() => { setActiveTextId(selectedTextIdProp ?? null) }, [selectedTextIdProp])

  // Split annotations into z-ordered layers: runs of canvas-drawn shapes,
  // with each textBox (a DOM overlay) as its own layer between them.
  const layers = React.useMemo(() => {
    const out = []
    for (const a of annotations) {
      if (a.type === 'textBox') { out.push({ kind: 'text', ann: a }); continue }
      const last = out[out.length - 1]
      if (last && last.kind === 'shapes') last.anns.push(a)
      else out.push({ kind: 'shapes', anns: [a], key: a.id })
    }
    return out
  }, [annotations])

  // Text block click: if a shape on a higher layer covers that point, select the shape
  const hitAboveText = useCallback((e, tbId) => {
    if (activeTool !== 'select' || !overlayRef.current) return false
    const pos = getCanvasPos(overlayRef.current, e)
    const idx = annotations.findIndex(a => a.id === tbId)
    for (let i = annotations.length - 1; i > idx; i--) {
      const a = annotations[i]
      if (a.type !== 'textBox' && hitTestAnn(a, pos.x, pos.y)) {
        setSelectedId(a.id)
        setActiveTextId(null)
        onAnnotationSelect?.(a.id)
        onTextSelect?.(null)
        return true
      }
    }
    return false
  }, [activeTool, annotations, onAnnotationSelect, onTextSelect])

  // Delete key removes selected annotation
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') &&
          selectedId &&
          e.target.tagName !== 'INPUT' &&
          e.target.tagName !== 'TEXTAREA' &&
          !e.target.isContentEditable) {
        onAnnotationsChange(annotations.filter(a => a.id !== selectedId))
        setSelectedId(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedId, annotations, onAnnotationsChange])

  const cssW = useRef(0)
  const cssH = useRef(0)

  // ── Render PDF page ────────────────────────────────────────────────────────
  useEffect(() => {
    if (!pdfjsDoc || !bgRef.current) return
    let cancelled = false
    ;(async () => {
      try {
        const pg = await pdfjsDoc.getPage(page.origIndex + 1)
        const vp = pageViewport(pg, page, DISPLAY_SCALE)
        const c  = bgRef.current
        if (!c || cancelled) return
        c.width  = Math.round(vp.width)
        c.height = Math.round(vp.height)
        cssW.current = c.width
        cssH.current = c.height
        for (const r of [overlayRef, previewRef]) {
          if (r.current) { r.current.width = c.width; r.current.height = c.height }
        }
        // Layer canvases are sized via state — they redraw themselves on resize
        setLayerSize({ w: c.width, h: c.height })
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, c.width, c.height)
        await pg.render({ canvasContext: ctx, viewport: vp }).promise
        onCanvasSizeChange?.(c.width, c.height)
      } catch {}
    })()
    return () => { cancelled = true }
  }, [pdfjsDoc, page.origIndex, page.rotation])

  // ── Pointer events ─────────────────────────────────────────────────────────
  const handlePointerDown = useCallback((e) => {
    if (activeTool === 'select') {
      const pos = getCanvasPos(overlayRef.current, e)
      let hit = null
      for (let i = annotations.length - 1; i >= 0; i--) {
        if (hitTestAnn(annotations[i], pos.x, pos.y)) { hit = annotations[i].id; break }
      }
      setSelectedId(hit)
      setActiveTextId(null)
      onAnnotationSelect?.(hit)
      onTextSelect?.(null)
      return
    }
    if (activeTool === 'hand' || activeTool === 'image' || activeTool === 'text') return
    e.preventDefault()
    const pos = getCanvasPos(overlayRef.current, e)

    if (activeTool === 'draw') {
      drawing.current = { type: 'draw', id: makeId(), points: [pos], color, strokeWidth, opacity }
    } else if (activeTool === 'rect') {
      drawing.current = { type: 'rect', id: makeId(), x: pos.x, y: pos.y, w: 0, h: 0,
        fillColor: fillColor || 'transparent', strokeColor: color, strokeWidth, opacity }
    } else if (activeTool === 'ellipse') {
      drawing.current = { type: 'ellipse', id: makeId(), x: pos.x, y: pos.y, w: 0, h: 0,
        fillColor: fillColor || 'transparent', strokeColor: color, strokeWidth, opacity }
    } else if (activeTool === 'line' || activeTool === 'arrow') {
      drawing.current = { type: activeTool, id: makeId(),
        x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y, color, strokeWidth, opacity }
    }
  }, [activeTool, color, fillColor, strokeWidth, opacity, annotations, onAnnotationsChange])

  const handlePointerMove = useCallback((e) => {
    if (!drawing.current) return
    e.preventDefault()
    const pos = getCanvasPos(overlayRef.current, e)
    const d   = drawing.current
    if (d.type === 'draw') {
      d.points.push(pos)
    } else if (d.type === 'rect' || d.type === 'ellipse') {
      d.w = pos.x - d.x
      d.h = pos.y - d.y
    } else if (d.type === 'line' || d.type === 'arrow') {
      d.x2 = pos.x; d.y2 = pos.y
    }
    // In-progress shape goes on the top preview canvas (new shapes land on top)
    const c   = previewRef.current
    const ctx = c.getContext('2d')
    ctx.clearRect(0, 0, c.width, c.height)
    renderAnnotations(ctx, [d])
  }, [annotations])

  const handlePointerUp = useCallback(() => {
    if (!drawing.current) return
    const d = drawing.current
    drawing.current = null
    const pc = previewRef.current
    if (pc) pc.getContext('2d').clearRect(0, 0, pc.width, pc.height)
    const isTiny = (d.type === 'draw' && d.points.length < 2) ||
      ((d.type === 'rect' || d.type === 'ellipse') && Math.abs(d.w) < 3 && Math.abs(d.h) < 3) ||
      ((d.type === 'line' || d.type === 'arrow') &&
        Math.abs(d.x2 - d.x1) < 3 && Math.abs(d.y2 - d.y1) < 3)
    if (!isTiny) onAnnotationsChange([...annotations, d])
  }, [annotations, onAnnotationsChange])

  // Double-click on canvas creates a text block (text tool)
  const handleDoubleClick = useCallback((e) => {
    if (activeTool !== 'text') return
    e.preventDefault()
    const pos = getCanvasPos(overlayRef.current, e)
    const newTB = {
      type: 'textBox', id: makeId(),
      x: pos.x, y: pos.y, w: 240, h: 68,
      text: '', plainText: '',
      opacity: 100,
      rotation: 0,
      style: { fontSize: 16, fontFamily: 'Arial', color: '#000000', align: 'left', bgEnabled: false },
    }
    onAnnotationsChange([...annotations, newTB])
    setActiveTextId(newTB.id)
    setSelectedId(null)
    onAnnotationSelect?.(null)
    onTextSelect?.(newTB.id)
    onAutoSwitchTool?.()   // switch back to select so next click doesn't add another
  }, [activeTool, annotations, onAnnotationsChange, onAnnotationSelect, onTextSelect, onAutoSwitchTool])

  const handleImageTool = useCallback(() => {
    if (activeTool !== 'image') return
    const input = document.createElement('input')
    input.type     = 'file'
    input.accept   = 'image/jpeg,image/png,image/webp,image/gif,image/svg+xml'
    input.multiple = true
    input.onchange = (e) => {
      const files = Array.from(e.target.files)
      if (!files.length) return
      const c = overlayRef.current
      if (!c) return
      Promise.all(files.map(file => new Promise(resolve => {
        const reader = new FileReader()
        reader.onload = (ev) => {
          loadCleanImage(ev.target.result).then(({ img, dataUrl }) => {
            let w, h
            if (imagePresetW && imagePresetH) {
              w = imagePresetW; h = imagePresetH
            } else {
              w = Math.min(img.naturalWidth, c.width * 0.5)
              h = img.naturalHeight * (w / img.naturalWidth)
            }
            resolve({
              type: 'image', id: makeId(),
              x: (c.width  - w) / 2,
              y: (c.height - h) / 2,
              w, h, dataUrl, _img: img, opacity,
            })
          })
        }
        reader.readAsDataURL(file)
      }))).then(newAnns => {
        onAnnotationsChange([...annotations, ...newAnns])
        if (newAnns.length > 0) {
          const last = newAnns[newAnns.length - 1]
          setSelectedId(last.id)
          onAnnotationSelect?.(last.id)
          onAutoSwitchTool?.()
        }
      })
    }
    input.click()
  }, [activeTool, annotations, onAnnotationsChange, opacity, imagePresetW, imagePresetH, onAnnotationSelect, onAutoSwitchTool])

  // Drag-drop image(s) onto canvas
  const handleDragOver = useCallback((e) => { e.preventDefault() }, [])

  const handleDrop = useCallback((e) => {
    e.preventDefault()
    const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('image/'))
    if (!files.length) return
    const c = overlayRef.current
    if (!c) return
    Promise.all(files.map(file => new Promise(resolve => {
      const reader = new FileReader()
      reader.onload = (ev) => {
        loadCleanImage(ev.target.result).then(({ img, dataUrl }) => {
          let w, h
          if (imagePresetW && imagePresetH) {
            w = imagePresetW; h = imagePresetH
          } else {
            w = Math.min(img.naturalWidth, c.width * 0.5)
            h = img.naturalHeight * (w / img.naturalWidth)
          }
          resolve({
            type: 'image', id: makeId(),
            x: (c.width - w) / 2, y: (c.height - h) / 2,
            w, h, dataUrl, _img: img, opacity,
          })
        })
      }
      reader.readAsDataURL(file)
    }))).then(newAnns => {
      onAnnotationsChange([...annotations, ...newAnns])
      if (newAnns.length > 0) {
        const last = newAnns[newAnns.length - 1]
        setSelectedId(last.id)
        onAnnotationSelect?.(last.id)
        onAutoSwitchTool?.()
      }
    })
  }, [annotations, onAnnotationsChange, opacity, imagePresetW, imagePresetH, onAnnotationSelect, onAutoSwitchTool])

  const cursorMap = {
    select: 'default', hand: 'grab', draw: 'crosshair',
    rect: 'crosshair', ellipse: 'crosshair', line: 'crosshair', arrow: 'crosshair',
    text: 'text', image: 'copy',
  }

  const factor = zoom / 100
  const displayW = cssW.current * factor
  const displayH = cssH.current * factor

  const selectedAnn = selectedId ? annotations.find(a => a.id === selectedId) : null

  return (
    <div
      className="ed-canvas-outer"
      style={{
        width:    displayW || undefined,
        height:   displayH || undefined,
        position: 'relative',
        overflow: 'visible',
      }}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      <div
        ref={wrapRef}
        className="ed-canvas-wrap"
        style={{
          transform: `scale(${factor})`,
          transformOrigin: '0 0',
        }}
      >
        <canvas ref={bgRef} className="ed-bg-canvas" />
        {/* Interactive canvas — transparent, only catches pointer events.
            Annotation layers (pointer-events: none) are stacked above it. */}
        <canvas
          ref={overlayRef}
          className="ed-overlay-canvas"
          style={{ cursor: cursorMap[activeTool] || 'default', zIndex: 0 }}
          onMouseDown={activeTool === 'image' ? handleImageTool : handlePointerDown}
          onDoubleClick={handleDoubleClick}
          onMouseMove={handlePointerMove}
          onMouseUp={handlePointerUp}
          onMouseLeave={handlePointerUp}
          onTouchStart={handlePointerDown}
          onTouchMove={handlePointerMove}
          onTouchEnd={handlePointerUp}
        />

        {/* Layers in z-order: shape runs on canvases, text blocks as DOM
            overlays (inside scaled wrap — position/size in canvas units) */}
        {layers.map((layer, li) => layer.kind === 'shapes' ? (
          <LayerCanvas
            key={`shapes-${layer.key}`}
            anns={layer.anns}
            width={layerSize.w}
            height={layerSize.h}
            zIndex={li + 1}
          />
        ) : (() => { const tb = layer.ann; return (
          <TextBlock
            key={tb.id}
            ann={tb}
            isActive={activeTextId === tb.id}
            factor={factor}
            wrapRef={wrapRef}
            zIndex={li + 1}
            onHitAbove={e => hitAboveText(e, tb.id)}
            onUpdate={(patch) => {
              onAnnotationsChange(annotations.map(a => a.id === tb.id ? { ...a, ...patch } : a))
            }}
            onActivate={() => {
              setActiveTextId(tb.id)
              setSelectedId(null)
              onAnnotationSelect?.(null)
              onTextSelect?.(tb.id)
            }}
            onDelete={() => {
              onAnnotationsChange(annotations.filter(a => a.id !== tb.id))
              setActiveTextId(null)
              onAnnotationSelect?.(null)
              onTextSelect?.(null)
            }}
          />
        ) })())}

        {/* In-progress drawing preview — always on top */}
        <canvas
          ref={previewRef}
          className="ed-overlay-canvas"
          style={{ pointerEvents: 'none', zIndex: layers.length + 2 }}
        />
      </div>
      {/* Selection overlay — skip textBox (they use TextBlock handles) */}
      {selectedAnn && selectedAnn.type !== 'textBox' && (
        <SelectionOverlay
          ann={selectedAnn}
          zoom={zoom}
          annotations={annotations}
          onAnnotationsChange={onAnnotationsChange}
          onDeselect={() => setSelectedId(null)}
          canvasW={cssW.current}
          canvasH={cssH.current}
        />
      )}
    </div>
  )
}

// ─── Preview Modal ────────────────────────────────────────────────────────────

function PreviewModal({ pages, pdfjsDoc, annotations, onClose, onSave }) {
  const [current, setCurrent] = useState(0)
  const canvasRef = useRef(null)

  useEffect(() => {
    const h = (e) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowRight') setCurrent(p => Math.min(p + 1, pages.length - 1))
      if (e.key === 'ArrowLeft')  setCurrent(p => Math.max(p - 1, 0))
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose, pages.length])

  useEffect(() => {
    if (!pdfjsDoc || !canvasRef.current) return
    let cancelled = false
    ;(async () => {
      try {
        const page = pages[current]
        const pg   = await pdfjsDoc.getPage(page.origIndex + 1)
        const vp   = pageViewport(pg, page, DISPLAY_SCALE)
        const c    = canvasRef.current
        if (!c || cancelled) return
        c.width  = Math.round(vp.width)
        c.height = Math.round(vp.height)
        const ctx = c.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, c.width, c.height)
        await pg.render({ canvasContext: ctx, viewport: vp }).promise
        renderAnnotations(ctx, annotations[current] || [])
      } catch {}
    })()
    return () => { cancelled = true }
  }, [pdfjsDoc, pages, current, annotations])

  return createPortal(
    <div className="ed-preview-overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="ed-preview-card">
        <div className="ed-preview-header">
          <span className="ed-preview-title">Попередній перегляд</span>
          <span className="ed-preview-pages">{current + 1} / {pages.length}</span>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
            <button className="btn-merge" style={{ padding: '8px 20px' }} onClick={onSave}>
              ↓ Зберегти PDF
            </button>
            <button className="conv-rm-btn" style={{ fontSize: 20 }} onClick={onClose}>×</button>
          </div>
        </div>
        <div className="ed-preview-body">
          <button
            className="ed-preview-nav"
            disabled={current === 0}
            onClick={() => setCurrent(p => p - 1)}
          >‹</button>
          <canvas ref={canvasRef} className="ed-preview-canvas" />
          <button
            className="ed-preview-nav"
            disabled={current === pages.length - 1}
            onClick={() => setCurrent(p => p + 1)}
          >›</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ─── Photo / screenshot presets ───────────────────────────────────────────────

const PHOTO_PRESETS = [
  { label: '📷 Квадрат',         w: 300,  h: 300  },
  { label: '📷 Фото 4:3',        w: 400,  h: 300  },
  { label: '📷 Фото 3:2',        w: 420,  h: 280  },
  { label: '🖼 Горизонт 16:9',   w: 480,  h: 270  },
  { label: '🖼 Вертикаль 9:16',  w: 270,  h: 480  },
  { label: '🖥 Скріншот HD',     w: 640,  h: 360  },
  { label: '🖥 Скріншот Full HD',w: 960,  h: 540  },
  { label: '📱 Смартфон',        w: 200,  h: 433  },
  { label: '🏷 Банер',           w: 600,  h: 200  },
  { label: '🔲 Мала іконка',     w: 96,   h: 96   },
]

// ─── Size Templates ───────────────────────────────────────────────────────────

const SIZE_TEMPLATES_KEY = 'pdfcraft-size-templates'
const MAX_TEMPLATES      = 10
const MAX_NAME_LEN       = 30

function loadTemplates() {
  try { return JSON.parse(localStorage.getItem(SIZE_TEMPLATES_KEY)) || [] }
  catch { return [] }
}
function saveTemplates(list) {
  localStorage.setItem(SIZE_TEMPLATES_KEY, JSON.stringify(list))
}

function SizeTemplatesBlock({ w, h, onApply }) {
  const [templates,    setTemplates]   = useState(() => loadTemplates())
  const [saving,       setSaving]      = useState(false)
  const [newName,      setNewName]     = useState('')
  const [renamingId,   setRenamingId]  = useState(null)
  const [renameVal,    setRenameVal]   = useState('')
  const [confirmId,    setConfirmId]   = useState(null)
  const [showPresets,  setShowPresets] = useState(false)
  const nameInputRef  = useRef(null)
  const renameRef     = useRef(null)

  useEffect(() => { if (saving)     nameInputRef.current?.focus() }, [saving])
  useEffect(() => { if (renamingId) renameRef.current?.focus()    }, [renamingId])

  const persist = (list) => { setTemplates(list); saveTemplates(list) }

  const handleSave = () => {
    const name = newName.trim()
    if (!name) return
    const list = loadTemplates()
    if (list.length >= MAX_TEMPLATES) return
    const next = [...list, { id: makeId(), name, w: Math.round(w), h: Math.round(h) }]
    persist(next)
    setNewName('')
    setSaving(false)
  }

  const handleDelete = (id) => {
    persist(loadTemplates().filter(t => t.id !== id))
    setConfirmId(null)
  }

  const handleRename = (id) => {
    const val = renameVal.trim()
    if (!val) { setRenamingId(null); return }
    persist(loadTemplates().map(t => t.id === id ? { ...t, name: val } : t))
    setRenamingId(null)
  }

  const atLimit = templates.length >= MAX_TEMPLATES

  return (
    <div className="ed-stpl-wrap">
      <div className="ed-stpl-header">
        <span className="ed-stpl-title">Шаблони розміру</span>
        {!saving && (
          <button
            className="ed-stpl-add-btn"
            onClick={() => { if (!atLimit) { setNewName(''); setSaving(true) } }}
            title={atLimit ? `Максимум ${MAX_TEMPLATES} шаблонів` : 'Зберегти поточний розмір'}
            disabled={atLimit || !w || !h}
          >+ Зберегти</button>
        )}
      </div>

      {atLimit && !saving && (
        <div className="ed-stpl-limit">Максимум {MAX_TEMPLATES} шаблонів</div>
      )}

      {saving && (
        <div className="ed-stpl-save-row">
          <input
            ref={nameInputRef}
            className="ed-stpl-name-input"
            placeholder="Назва шаблону…"
            maxLength={MAX_NAME_LEN}
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter') handleSave()
              if (e.key === 'Escape') { setSaving(false); setNewName('') }
            }}
          />
          <div className="ed-stpl-save-hint">{Math.round(w)}×{Math.round(h)} px</div>
          <div className="ed-stpl-save-actions">
            <button className="ed-stpl-confirm-btn" onClick={handleSave} title="Зберегти (Enter)">✓</button>
            <button className="ed-stpl-cancel-btn" onClick={() => { setSaving(false); setNewName('') }} title="Скасувати (Esc)">✕</button>
          </div>
        </div>
      )}

      {/* ── Photo / screenshot presets ── */}
      <div className="ed-stpl-presets-wrap">
        <button className="ed-stpl-presets-toggle" onClick={() => setShowPresets(s => !s)}>
          📸 Пресети фото / скріншотів
          <span style={{ marginLeft: 'auto', opacity: 0.5, fontSize: 10 }}>{showPresets ? '▲' : '▼'}</span>
        </button>
        {showPresets && (
          <div className="ed-stpl-presets-list">
            {PHOTO_PRESETS.map(p => (
              <button key={p.label} className="ed-stpl-apply ed-stpl-preset-item" onClick={() => onApply(p.w, p.h)} title={`${p.w}×${p.h} px`}>
                <span className="ed-stpl-name">{p.label}</span>
                <span className="ed-stpl-dims">{p.w}×{p.h}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {templates.length === 0 && !saving ? (
        <div className="ed-stpl-empty">Немає збережених шаблонів</div>
      ) : (
        <div className="ed-stpl-list">
          {templates.map(t => (
            <div key={t.id} className="ed-stpl-item">
              {renamingId === t.id ? (
                <div className="ed-stpl-rename-row">
                  <input
                    ref={renameRef}
                    className="ed-stpl-name-input"
                    maxLength={MAX_NAME_LEN}
                    value={renameVal}
                    onChange={e => setRenameVal(e.target.value)}
                    onKeyDown={e => {
                      if (e.key === 'Enter') handleRename(t.id)
                      if (e.key === 'Escape') setRenamingId(null)
                    }}
                  />
                  <button className="ed-stpl-confirm-btn" onClick={() => handleRename(t.id)}>✓</button>
                  <button className="ed-stpl-cancel-btn" onClick={() => setRenamingId(null)}>✕</button>
                </div>
              ) : confirmId === t.id ? (
                <div className="ed-stpl-confirm-row">
                  <span className="ed-stpl-confirm-msg">Видалити «{t.name}»?</span>
                  <button className="ed-stpl-del-confirm" onClick={() => handleDelete(t.id)}>Так</button>
                  <button className="ed-stpl-cancel-btn" onClick={() => setConfirmId(null)}>Ні</button>
                </div>
              ) : (
                <>
                  <button
                    className="ed-stpl-apply"
                    onClick={() => onApply(t.w, t.h)}
                    title={`Застосувати: ${t.w}×${t.h} px`}
                  >
                    <span className="ed-stpl-name">{t.name}</span>
                    <span className="ed-stpl-dims">{t.w}×{t.h}</span>
                  </button>
                  <button className="ed-stpl-icon-btn" title="Перейменувати"
                    onClick={() => { setRenamingId(t.id); setRenameVal(t.name) }}>✏</button>
                  <button className="ed-stpl-icon-btn ed-stpl-del" title="Видалити"
                    onClick={() => setConfirmId(t.id)}>🗑</button>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// ─── PositionTemplatesBlock ───────────────────────────────────────────────────
// 9-point anchor grid + optional margin. Places image at canonical positions
// relative to the current page (canvasW × canvasH).

const ANCHORS = [
  { id: 'tl', label: '↖', ax: 0,   ay: 0   },
  { id: 'tc', label: '↑', ax: 0.5, ay: 0   },
  { id: 'tr', label: '↗', ax: 1,   ay: 0   },
  { id: 'ml', label: '←', ax: 0,   ay: 0.5 },
  { id: 'cc', label: '⊕', ax: 0.5, ay: 0.5 },
  { id: 'mr', label: '→', ax: 1,   ay: 0.5 },
  { id: 'bl', label: '↙', ax: 0,   ay: 1   },
  { id: 'bc', label: '↓', ax: 0.5, ay: 1   },
  { id: 'br', label: '↘', ax: 1,   ay: 1   },
]

const ANCHOR_LABELS = {
  tl: 'Ліворуч вгорі', tc: 'По центру вгорі', tr: 'Праворуч вгорі',
  ml: 'Ліворуч по середині', cc: 'По центру', mr: 'Праворуч по середині',
  bl: 'Ліворуч внизу', bc: 'По центру внизу', br: 'Праворуч внизу',
}

function PositionTemplatesBlock({ annW, annH, pageW, pageH, onApply }) {
  const [margin, setMargin] = useState(10)

  const apply = (anchor) => {
    if (!pageW || !pageH || !annW || !annH) return
    const m = margin
    // Reference point on page
    const refX = anchor.ax * pageW
    const refY = anchor.ay * pageH
    // Image origin so its anchor-corner lands at refX/refY, with margin inset
    let x = refX - anchor.ax * annW
    let y = refY - anchor.ay * annH
    // Apply margin: push inward from nearest edges
    if (anchor.ax === 0)   x += m
    if (anchor.ax === 1)   x -= m
    if (anchor.ay === 0)   y += m
    if (anchor.ay === 1)   y -= m
    onApply(x, y)
  }

  const disabled = !pageW || !pageH || !annW || !annH

  return (
    <div className="ed-ptpl-wrap">
      <div className="ed-stpl-header">
        <span className="ed-stpl-title">Розташування на сторінці</span>
      </div>
      <div className="ed-ptpl-grid">
        {ANCHORS.map(a => (
          <button
            key={a.id}
            className="ed-ptpl-cell"
            onClick={() => apply(a)}
            disabled={disabled}
            title={ANCHOR_LABELS[a.id]}
          >
            {a.label}
          </button>
        ))}
      </div>
      <div className="ed-ptpl-margin-row">
        <span className="ed-label" style={{ minWidth: 60 }}>Відступ: {margin}px</span>
        <input
          type="range" min={0} max={80} step={2}
          className="ed-range"
          value={margin}
          onChange={e => setMargin(Number(e.target.value))}
        />
      </div>
    </div>
  )
}

// ─── Main PDFEditor ───────────────────────────────────────────────────────────

function PDFEditor({ onSwitchTool }) {
  const [file,           setFile]           = useState(null)
  const [fileValidation, setFileValidation] = useState(null)
  const { addFiles: ctxAddFiles, files: ctxFiles, reportToolState } = usePdfFiles() || {}
  const [pdfjsDoc,    setPdfjsDoc]    = useState(null)
  const [pages,       setPages]       = useState([])
  const [currentPage, setCurrentPage] = useState(0)

  const [annotations,  setAnnotations]  = useState([])
  const [history,      setHistory]      = useState([])
  const [future,       setFuture]       = useState([])

  const [activeTool,    setActiveTool]    = useState('select')
  const [selectedId,    setSelectedId]    = useState(null)
  const [selectedTextId, setSelectedTextId] = useState(null)
  const [color,        setColor]        = useState('#000000')
  const [fillColor,    setFillColor]    = useState('transparent')
  const [strokeWidth,  setStrokeWidth]  = useState(2)
  const [opacity,      setOpacity]      = useState(100)
  const [recentColors, setRecentColors] = useState([])

  const [imagePresetW,     setImagePresetW]     = useState(0)
  const [imagePresetH,     setImagePresetH]     = useState(0)

  const [zoom,             setZoomRaw]          = useState(100)
  const [canvasSize,       setCanvasSize]       = useState({ w: 0, h: 0 })
  const [pageZooms,        setPageZooms]        = useState({}) // saves zoom per page
  const [showPreview,      setShowPreview]      = useState(false)
  const [saving,           setSaving]           = useState(false)
  // Mobile off-canvas drawers for the pages sidebar / tools panel
  const [showPagesPanel,   setShowPagesPanel]   = useState(false)
  const [showToolsPanel,   setShowToolsPanel]   = useState(false)
  const [savedBytes,       setSavedBytes]       = useState(null)  // pipeline
  const [screenshotOpen,   setScreenshotOpen]   = useState(false)
  const [screenshotData,   setScreenshotData]   = useState(null)  // { dataUrl, w, h }
  const [editorToast,      setEditorToast]      = useState(null)
  const editorToastTimer = useRef(null)

  // Duplicate menu + page picker
  const [showDupMenu,    setShowDupMenu]    = useState(false)
  const [showPagePicker, setShowPagePicker] = useState(false)
  const [pickerPages,    setPickerPages]    = useState([])
  const dupMenuRef = useRef(null)

  // Pan (hand tool / space)
  const [spaceHeld,    setSpaceHeld]    = useState(false)
  const centerRef     = useRef(null)
  const panStart      = useRef(null)  // { x, y, scrollLeft, scrollTop }
  const inertia       = useRef(null)

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))

  useEffect(() => {
    reportToolState?.('edit', file ? 1 : 0, savedBytes !== null)
  }, [file, savedBytes, reportToolState])

  // ── Zoom helpers ───────────────────────────────────────────────────────────

  const setZoom = useCallback((z) => {
    const clamped = clampZoom(z)
    setZoomRaw(clamped)
    setPageZooms(prev => ({ ...prev, [currentPage]: clamped }))
  }, [currentPage])

  const fitToWidth = useCallback(() => {
    const el = centerRef.current
    if (!el || canvasSize.w === 0) return
    const availW = el.clientWidth - 48
    setZoom(Math.round((availW / canvasSize.w) * 100))
  }, [canvasSize.w, setZoom])

  const fitToScreen = useCallback(() => {
    const el = centerRef.current
    if (!el || canvasSize.w === 0 || canvasSize.h === 0) return
    const availW = el.clientWidth  - 48
    const availH = el.clientHeight - 48
    const zW     = availW / canvasSize.w
    const zH     = availH / canvasSize.h
    setZoom(Math.round(Math.min(zW, zH) * 100))
  }, [canvasSize.w, canvasSize.h, setZoom])

  // ── Space-bar pan activation ───────────────────────────────────────────────

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'TEXTAREA' && !e.target.isContentEditable) {
        e.preventDefault()
        setSpaceHeld(true)
      }
    }
    const onKeyUp = (e) => {
      if (e.code === 'Space') setSpaceHeld(false)
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup',   onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup',   onKeyUp)
    }
  }, [])

  // ── Ctrl key → temporary Select tool ─────────────────────────────────────

  const prevToolRef  = useRef(null)
  const [ctrlHeld,   setCtrlHeld] = useState(false)

  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.key === 'Control' || e.key === 'Meta') &&
          e.target.tagName !== 'INPUT' &&
          e.target.tagName !== 'TEXTAREA' &&
          !e.target.isContentEditable) {
        if (prevToolRef.current === null) {
          setCtrlHeld(true)
          setActiveTool(prev => {
            if (prev !== 'select') prevToolRef.current = prev
            return 'select'
          })
        }
      }
    }
    const onKeyUp = (e) => {
      if (e.key === 'Control' || e.key === 'Meta') {
        setCtrlHeld(false)
        if (prevToolRef.current !== null) {
          setActiveTool(prevToolRef.current)
          prevToolRef.current = null
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup',   onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup',   onKeyUp)
    }
  }, [])

  // ── Ctrl+scroll zoom ───────────────────────────────────────────────────────

  useEffect(() => {
    const el = centerRef.current
    if (!el) return
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      const delta = e.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP
      setZoom(prev => clampZoom(prev + delta))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [setZoom])

  // ── Pan via center container ───────────────────────────────────────────────

  const isPanning = activeTool === 'hand' || spaceHeld

  const handleCenterMouseDown = useCallback((e) => {
    if (!isPanning) return
    if (inertia.current) { cancelAnimationFrame(inertia.current.raf); inertia.current = null }
    const el = centerRef.current
    panStart.current = {
      x: e.clientX, y: e.clientY,
      sl: el.scrollLeft, st: el.scrollTop,
      lastX: e.clientX, lastY: e.clientY,
      vx: 0, vy: 0, t: Date.now(),
    }
    e.preventDefault()
  }, [isPanning])

  const handleCenterMouseMove = useCallback((e) => {
    if (!panStart.current) return
    const el  = centerRef.current
    const dx  = e.clientX - panStart.current.x
    const dy  = e.clientY - panStart.current.y
    el.scrollLeft = panStart.current.sl - dx
    el.scrollTop  = panStart.current.st - dy
    // velocity tracking
    const now = Date.now()
    const dt  = now - panStart.current.t
    if (dt > 0) {
      panStart.current.vx = (e.clientX - panStart.current.lastX) / dt * 16
      panStart.current.vy = (e.clientY - panStart.current.lastY) / dt * 16
    }
    panStart.current.lastX = e.clientX
    panStart.current.lastY = e.clientY
    panStart.current.t     = now
  }, [])

  const handleCenterMouseUp = useCallback(() => {
    if (!panStart.current) return
    const el = centerRef.current
    let vx   = -panStart.current.vx
    let vy   = -panStart.current.vy
    panStart.current = null

    const decay = () => {
      vx *= 0.92; vy *= 0.92
      if (Math.abs(vx) < 0.3 && Math.abs(vy) < 0.3) { inertia.current = null; return }
      el.scrollLeft += vx
      el.scrollTop  += vy
      inertia.current = { raf: requestAnimationFrame(decay) }
    }
    inertia.current = { raf: requestAnimationFrame(decay) }
  }, [])

  // Touch pan
  const handleCenterTouchStart = useCallback((e) => {
    if (!isPanning || e.touches.length !== 1) return
    const el = centerRef.current
    panStart.current = {
      x: e.touches[0].clientX, y: e.touches[0].clientY,
      sl: el.scrollLeft, st: el.scrollTop,
      lastX: e.touches[0].clientX, lastY: e.touches[0].clientY,
      vx: 0, vy: 0, t: Date.now(),
    }
  }, [isPanning])

  const handleCenterTouchMove = useCallback((e) => {
    if (!panStart.current) return
    const el = centerRef.current
    const dx = e.touches[0].clientX - panStart.current.x
    const dy = e.touches[0].clientY - panStart.current.y
    el.scrollLeft = panStart.current.sl - dx
    el.scrollTop  = panStart.current.st - dy
  }, [])

  // ── File loading ───────────────────────────────────────────────────────────

  // On mount: auto-load from context if available
  useEffect(() => {
    if (file || !ctxFiles || ctxFiles.length === 0) return
    const first = ctxFiles.find(cf => cf.validation?.status !== 'error')
    if (first) loadFile([first.file])
  }, []) // eslint-disable-line

  const loadFile = useCallback(async (files) => {
    const f = files.find(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))
    if (!f) return
    setFile(f)
    setFileValidation({ status: 'validating', message: null })
    // Register in shared context + validate
    if (ctxAddFiles) ctxAddFiles([f])
    validatePdf(f).then(result => setFileValidation(result))
    try {
      const buf = await f.arrayBuffer()
      const doc = await pdfjsLib.getDocument({ data: buf }).promise
      const n   = doc.numPages
      setPdfjsDoc(doc)
      setPages(Array.from({ length: n }, (_, i) => ({ id: makeId(), origIndex: i, rotation: 0 })))
      setAnnotations(Array.from({ length: n }, () => []))
      setCurrentPage(0)
      setHistory([])
      setFuture([])
      setZoomRaw(100)
      setPageZooms({})
    } catch (err) {
      console.error('[PDFEditor] load error', err)
    }
  }, [ctxAddFiles])

  // ── Restore zoom when switching pages ─────────────────────────────────────

  useEffect(() => {
    const saved = pageZooms[currentPage]
    if (saved !== undefined) setZoomRaw(saved)
  }, [currentPage])

  // ── Annotations ───────────────────────────────────────────────────────────

  const pushHistory = useCallback((snap) => {
    setHistory(h => [...h.slice(-30), snap])
    setFuture([])
  }, [])

  const updateAnnotations = useCallback((pageIdx, newAnns) => {
    setAnnotations(prev => {
      pushHistory(prev.map(a => [...a]))
      let updated = prev.map((a, i) => i === pageIdx ? newAnns : a)

      // Remove linked copies when their applyToAllPages source is deleted
      const prevPageAnns = prev[pageIdx] || []
      const newIds = new Set(newAnns.map(a => a.id))
      const removedSources = prevPageAnns.filter(
        a => a.type === 'image' && a.applyToAllPages && !a.isLinkedCopy && !newIds.has(a.id)
      )
      for (const src of removedSources) {
        for (let i = 0; i < updated.length; i++) {
          if (i === pageIdx) continue
          updated[i] = updated[i].filter(a => a.sourceId !== src.id)
        }
      }

      // Sync position / size / opacity of linked copies to their source.
      // Copies keep their place in the page's layer order (array order = z-order).
      const sources = newAnns.filter(a => a.type === 'image' && a.applyToAllPages && !a.isLinkedCopy)
      if (sources.length > 0) {
        for (let i = 0; i < updated.length; i++) {
          if (i === pageIdx) continue
          updated[i] = updated[i].map(a => {
            if (!a.isLinkedCopy || !a.sourceId) return a
            const src = sources.find(s => s.id === a.sourceId)
            return src ? { ...a, x: src.x, y: src.y, w: src.w, h: src.h, opacity: src.opacity } : a
          })
        }
      }

      return updated
    })
  }, [pushHistory])

  // ── Layers: change z-order of an annotation on the current page ──
  const moveLayer = useCallback((id, action) => {
    if (!id) return
    const list = annotations[currentPage] || []
    const next = reorderAnn(list, id, action)
    if (next.some((a, i) => a !== list[i])) updateAnnotations(currentPage, next)
  }, [annotations, currentPage, updateAnnotations])

  const selectLayer = useCallback((ann) => {
    if (ann.type === 'textBox') { setSelectedTextId(ann.id); setSelectedId(null) }
    else { setSelectedId(ann.id); setSelectedTextId(null) }
    setActiveTool('select')
  }, [])

  const toggleLayerLock = useCallback((id) => {
    const list = annotations[currentPage] || []
    updateAnnotations(currentPage, list.map(a => a.id === id ? { ...a, locked: !a.locked } : a))
  }, [annotations, currentPage, updateAnnotations])

  // Ctrl+] / Ctrl+[ — forward / backward; with Shift — to front / to back
  useEffect(() => {
    const onKeyDown = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return
      if (e.code !== 'BracketRight' && e.code !== 'BracketLeft') return
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) return
      const id = selectedId || selectedTextId
      if (!id) return
      e.preventDefault()
      const up = e.code === 'BracketRight'
      moveLayer(id, e.shiftKey ? (up ? 'front' : 'back') : (up ? 'forward' : 'backward'))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedId, selectedTextId, moveLayer])

  // [БУЛО на рядку 1158] Ctrl+V paste images from clipboard
  // [СТАЛО — після оголошення updateAnnotations на рядку 1315]
  useEffect(() => {
    if (!pdfjsDoc || !file) return
    const onPaste = (e) => {
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of Array.from(items)) {
        if (!item.type.startsWith('image/')) continue
        e.preventDefault()
        const blob = item.getAsFile()
        if (!blob) continue
        const reader = new FileReader()
        reader.onload = (ev) => {
          loadCleanImage(ev.target.result).then(({ img, dataUrl }) => {
            const cw = canvasSize.w || 600
            const ch = canvasSize.h || 800
            const w  = Math.min(img.naturalWidth, cw * 0.5)
            const h  = img.naturalHeight * (w / img.naturalWidth)
            const newId = makeId()
            updateAnnotations(currentPage, [...(annotations[currentPage] || []), {
              type: 'image', id: newId,
              x: (cw - w) / 2, y: (ch - h) / 2,
              w, h, dataUrl, _img: img, opacity: 100,
            }])
            setSelectedId(newId)
            setActiveTool('select')
          })
        }
        reader.readAsDataURL(blob)
        break
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [pdfjsDoc, file, currentPage, annotations, updateAnnotations, canvasSize])

  const undo = useCallback(() => {
    if (history.length === 0) return
    setFuture(f => [annotations.map(a => [...a]), ...f])
    setAnnotations(history[history.length - 1])
    setHistory(h => h.slice(0, -1))
  }, [history, annotations])

  const redo = useCallback(() => {
    if (future.length === 0) return
    setHistory(h => [...h, annotations.map(a => [...a])])
    setAnnotations(future[0])
    setFuture(f => f.slice(1))
  }, [future, annotations])

  // ── Screenshot capture & insert ───────────────────────────────────────────

  const handleScreenshotCapture = useCallback(async () => {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      alert('Ваш браузер не підтримує захоплення екрану (getDisplayMedia).')
      return
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { cursor: 'always' }, audio: false })
      const video  = document.createElement('video')
      video.srcObject = stream
      video.muted     = true
      await new Promise((res, rej) => { video.onloadedmetadata = res; video.onerror = rej })
      await video.play()
      await new Promise(r => requestAnimationFrame(r))
      const canvas  = document.createElement('canvas')
      canvas.width  = video.videoWidth
      canvas.height = video.videoHeight
      canvas.getContext('2d').drawImage(video, 0, 0)
      stream.getTracks().forEach(t => t.stop())
      video.srcObject = null
      setScreenshotData({ dataUrl: canvas.toDataURL('image/png'), w: canvas.width, h: canvas.height })
      setScreenshotOpen(true)
    } catch (err) {
      if (err.name !== 'NotAllowedError' && err.name !== 'AbortError') {
        alert('Не вдалося захопити екран. Перевірте дозволи браузера.')
      }
    }
  }, [])

  const handleInsertScreenshot = useCallback((src) => {
    loadCleanImage(src).then(({ img, dataUrl }) => {
      const cw = canvasSize.w || 600
      const w  = cw
      const h  = img.naturalHeight * (w / img.naturalWidth)
      updateAnnotations(currentPage, [...(annotations[currentPage] || []), {
        type: 'image', id: makeId(),
        x: 0, y: 0,
        w, h, dataUrl, _img: img, opacity: 100,
      }])
    })
    setScreenshotOpen(false)
    setScreenshotData(null)
  }, [canvasSize, annotations, currentPage, updateAnnotations])

  // ── Recent colors ──────────────────────────────────────────────────────────

  const handleColorUsed = useCallback((col) => {
    setRecentColors(prev => {
      const filtered = prev.filter(c => c !== col)
      return [col, ...filtered].slice(0, 8)
    })
  }, [])

  // ── Page operations ───────────────────────────────────────────────────────

  const rotatePage = useCallback((idx, delta) => {
    setPages(prev => prev.map((p, i) =>
      i === idx ? { ...p, rotation: ((p.rotation + delta) + 360) % 360 } : p,
    ))
  }, [])

  const handleDragEnd = useCallback(({ active, over }) => {
    if (!over || active.id === over.id) return
    const from = pages.findIndex(p => p.id === active.id)
    const to   = pages.findIndex(p => p.id === over.id)
    setPages(prev => arrayMove(prev, from, to))
    setAnnotations(prev => arrayMove(prev, from, to))
    setCurrentPage(prev => {
      if (prev === from) return to
      if (prev > Math.min(from, to) && prev <= Math.max(from, to))
        return from < to ? prev - 1 : prev + 1
      return prev
    })
  }, [pages])

  // ── Save PDF ───────────────────────────────────────────────────────────────

  const savePdf = useCallback(async () => {
    if (!file || !pdfjsDoc || saving) return
    setSaving(true)
    try {
      const { PDFDocument, degrees } = await import('pdf-lib')
      const originalBytes   = await file.arrayBuffer()
      const pdfDoc          = await safeLoadPDF(originalBytes)
      const outDoc          = await PDFDocument.create()

      // Embed each distinct image once (linked copies share the same dataUrl)
      const embedCache = new Map()
      const embedAnnImage = async (ann) => {
        if (embedCache.has(ann.dataUrl)) return embedCache.get(ann.dataUrl)
        const fmt = /^data:image\/(png|jpe?g)[;,]/i.exec(ann.dataUrl || '')?.[1]?.toLowerCase()
        let emb
        if (fmt) {
          const bytes = await fetch(ann.dataUrl).then(r => r.arrayBuffer())
          emb = fmt === 'png' ? await outDoc.embedPng(bytes) : await outDoc.embedJpg(bytes)
        } else {
          // webp / gif / svg → PNG at natural size
          const c = document.createElement('canvas')
          c.width  = ann._img.naturalWidth  || Math.round(ann.w)
          c.height = ann._img.naturalHeight || Math.round(ann.h)
          c.getContext('2d').drawImage(ann._img, 0, 0, c.width, c.height)
          emb = await outDoc.embedPng(await fetch(c.toDataURL('image/png')).then(r => r.arrayBuffer()))
        }
        embedCache.set(ann.dataUrl, emb)
        return emb
      }

      for (let pi = 0; pi < pages.length; pi++) {
        const page = pages[pi]
        const [copied] = await outDoc.copyPages(pdfDoc, [page.origIndex])
        outDoc.addPage(copied)
        if (page.rotation !== 0) {
          const pg = outDoc.getPage(pi)
          pg.setRotation({ type: 'degrees', angle: (pg.getRotation().angle + page.rotation) % 360 })
        }
        const anns = annotations[pi] || []
        if (anns.length === 0) continue

        const srcPg     = await pdfjsDoc.getPage(page.origIndex + 1)
        const vp        = pageViewport(srcPg, page, 1.0)
        const canvasW = Math.round(vp.width  * DISPLAY_SCALE)
        const canvasH = Math.round(vp.height * DISPLAY_SCALE)

        const annsWithImgs = await Promise.all(anns.map(async ann => {
          if (ann.type === 'image' && ann.dataUrl && !ann._img) {
            const img = new Image()
            await new Promise(res => { img.onload = res; img.src = ann.dataUrl })
            return { ...ann, _img: img }
          }
          return ann
        }))

        const outPg = outDoc.getPage(pi)
        // The canvas is the page as displayed (crop box, after /Rotate).
        // Its bottom-left corner in page user space anchors the overlay.
        const [ox, oy] = vp.convertToPdfPoint(0, vp.height)
        const { width, height } = vp
        // canvas units → PDF points (same mapping as the full-page overlay)
        const sx = width / canvasW, sy = height / canvasH
        // Native image placement needs an unrotated page; otherwise rasterize
        const nativeImages = vp.rotation === 0

        // Consecutive shapes/text are rasterized into one transparent
        // full-page PNG; images are embedded as their own PDF objects. A
        // rasterized image gets a grey halo in PDF viewers (its edge blends
        // with the transparent-black pixels around it) and loses resolution.
        let run = []
        const flushRun = async () => {
          if (!run.length) return
          const offscreen = document.createElement('canvas')
          offscreen.width  = canvasW
          offscreen.height = canvasH
          renderAnnotations(offscreen.getContext('2d'), run)
          const pngBytes = await fetch(offscreen.toDataURL('image/png')).then(r => r.arrayBuffer())
          const pngImage = await outDoc.embedPng(pngBytes)
          // /Rotate turns the page clockwise for display, so draw the overlay
          // turned counter-clockwise by the same angle to land upright
          outPg.drawImage(pngImage, { x: ox, y: oy, width, height, rotate: degrees(vp.rotation) })
          run = []
        }

        for (const ann of annsWithImgs) {
          if (!(nativeImages && ann.type === 'image' && ann._img && ann.w > 0 && ann.h > 0)) {
            run.push(ann)
            continue
          }
          await flushRun()
          const emb = await embedAnnImage(ann)
          const w = ann.w * sx, h = ann.h * sy
          const x0 = ox + ann.x * sx
          const y0 = oy + height - (ann.y + ann.h) * sy
          const opts = { width: w, height: h, opacity: (ann.opacity ?? 100) / 100 }
          const rot = ann.rotation || 0
          if (rot) {
            // Canvas rotates clockwise around the centre; pdf-lib rotates
            // counter-clockwise around (x, y) — move the anchor accordingly
            const a  = -rot * Math.PI / 180
            const cx = x0 + w / 2, cy = y0 + h / 2
            const dx = -w / 2,     dy = -h / 2
            opts.x = cx + dx * Math.cos(a) - dy * Math.sin(a)
            opts.y = cy + dx * Math.sin(a) + dy * Math.cos(a)
            opts.rotate = degrees(-rot)
          } else {
            opts.x = x0
            opts.y = y0
          }
          outPg.drawImage(emb, opts)
        }
        await flushRun()
      }

      const pdfBytes = await outDoc.save()
      setSavedBytes(pdfBytes)
      const blob     = new Blob([pdfBytes], { type: 'application/pdf' })
      const url      = URL.createObjectURL(blob)
      const a        = document.createElement('a')
      a.href         = url
      a.download     = file.name.replace(/\.pdf$/i, '_edited.pdf')
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
      historyService.addEntry({
        tool:  'edit',
        files: [{ name: file.name, size: file.size }],
        result: {
          status:     'success',
          outputName: file.name.replace(/\.pdf$/i, '_edited.pdf'),
          outputSize: pdfBytes.byteLength,
        },
      })
    } catch (err) {
      console.error('[PDFEditor] save error', err)
      historyService.addEntry({
        tool:  'edit',
        files: [{ name: file.name, size: file.size }],
        result: { status: 'error', errorMessage: err.message || 'Помилка збереження PDF' },
      })
    } finally {
      setSaving(false)
    }
  }, [file, pdfjsDoc, pages, annotations, saving])

  // ── Update a single property of the selected annotation (hook — must be before early return) ──

  const updateSelectedAnn = useCallback((patch) => {
    const id = selectedId || selectedTextId
    if (!id) return
    const pageAnns = annotations[currentPage] || []
    const target = pageAnns.find(a => a.id === id)
    if (!target) {
      console.warn('[PDFEditor] updateSelectedAnn: annotation not found', id, 'on page', currentPage)
      return
    }
    updateAnnotations(currentPage, pageAnns.map(a =>
      a.id === id ? { ...a, ...patch } : a
    ))
  }, [selectedId, selectedTextId, currentPage, annotations, updateAnnotations])

  const showToast = useCallback((msg) => {
    setEditorToast(msg)
    if (editorToastTimer.current) clearTimeout(editorToastTimer.current)
    editorToastTimer.current = setTimeout(() => setEditorToast(null), 2500)
  }, [])

  // Close duplicate dropdown when clicking outside
  useEffect(() => {
    if (!showDupMenu) return
    const handler = (e) => {
      if (dupMenuRef.current && !dupMenuRef.current.contains(e.target))
        setShowDupMenu(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showDupMenu])

  const handleApplyToAllPages = useCallback((enable) => {
    if (!selectedId) return
    setAnnotations(prev => {
      const ann = (prev[currentPage] || []).find(a => a.id === selectedId)
      if (!ann || ann.type !== 'image') return prev
      pushHistory(prev.map(a => [...a]))
      if (enable) {
        return prev.map((pageAnns, i) => {
          if (i === currentPage) {
            // Bring source to front on its own page
            const rest = pageAnns.filter(a => a.id !== selectedId)
            return [...rest, { ...ann, applyToAllPages: true }]
          }
          // Copy goes to end (front layer) on every other page
          const copy = {
            ...ann,
            id: makeId(),
            applyToAllPages: false,
            isLinkedCopy: true,
            sourceId: ann.id,
            sourcePageIndex: currentPage,
          }
          return [...pageAnns, copy]
        })
      } else {
        return prev.map((pageAnns, i) => {
          if (i === currentPage) {
            return pageAnns.map(a => a.id === selectedId ? { ...a, applyToAllPages: false } : a)
          }
          return pageAnns.filter(a => a.sourceId !== ann.id)
        })
      }
    })
    if (enable) {
      showToast(`🖼 Зображення застосовано до ${pages.length - 1} сторінок`)
    } else {
      showToast('Копії видалено зі всіх сторінок')
    }
  }, [selectedId, currentPage, pages.length, pushHistory, showToast])

  const handleUnlinkCopy = useCallback(() => {
    if (!selectedId) return
    updateAnnotations(currentPage, (annotations[currentPage] || []).map(a =>
      a.id === selectedId
        ? { ...a, isLinkedCopy: false, sourceId: undefined, sourcePageIndex: undefined }
        : a
    ))
    showToast("Анотацію від'язано від оригіналу")
  }, [selectedId, currentPage, annotations, updateAnnotations, showToast])

  // Duplicate selected annotation to specific page indices (independent copies)
  const handleDuplicateToSelectedPages = useCallback((pageIndices) => {
    if (!selectedId || pageIndices.length === 0) return
    setAnnotations(prev => {
      const source = (prev[currentPage] || []).find(a => a.id === selectedId)
      if (!source) return prev
      pushHistory(prev.map(a => [...a]))
      return prev.map((pageAnns, i) => {
        if (i === currentPage || !pageIndices.includes(i)) return pageAnns
        return [...pageAnns, {
          ...source,
          id: makeId(),
          applyToAllPages: false,
          isLinkedCopy: false,
          sourceId: undefined,
          sourcePageIndex: undefined,
        }]
      })
    })
    showToast(`⧉ Дубльовано на ${pageIndices.length} стор.`)
  }, [selectedId, currentPage, pushHistory, showToast])

  // ── No file phase ──────────────────────────────────────────────────────────

  if (!file || !pdfjsDoc) {
    return (
      <div className="card">
        <div className="card-header">
          <div className="card-header-text">
            <div className="card-h1">Редагування PDF</div>
            <div className="card-subtitle">Завантажте файл, оберіть інструмент та додайте анотації</div>
          </div>
        </div>
        <div className="card-section">
          <div className="section-heading"><span className="step-badge">1</span>Завантажте файл</div>
          <FileDropZone
            onFilesAdded={loadFile}
            accept=".pdf"
          />
        </div>
      </div>
    )
  }

  // ── Derived (non-hook — safe after early return) ────────────────────────────

  const toolsForShape = ['rect', 'ellipse'].includes(activeTool)
  const toolsForLine  = ['line', 'arrow'].includes(activeTool)
  const isHandActive  = activeTool === 'hand' || spaceHeld
  const centerCursor  = isHandActive
    ? (panStart.current ? 'grabbing' : 'grab')
    : 'default'

  const selectedAnn = selectedId
    ? (annotations[currentPage] || []).find(a => a.id === selectedId) || null
    : selectedTextId
      ? (annotations[currentPage] || []).find(a => a.id === selectedTextId) || null
      : null

  return (
    <div className="ed-root">

      {/* ── Toolbar ─────────────────────────────────────────────────────── */}
      <div className="ed-toolbar">
        <button
          className="ed-toolbar-btn ed-mobile-toggle"
          onClick={() => { setShowPagesPanel(v => !v); setShowToolsPanel(false) }}
          title="Сторінки"
        >
          📑
        </button>

        <button
          className="ed-toolbar-btn"
          onClick={() => { setFile(null); setPdfjsDoc(null); setPages([]) }}
          title="Назад"
        >
          ← Назад
        </button>

        <span className="ed-toolbar-filename" title={file.name}>{file.name}</span>

        <div className="ed-toolbar-sep" />

        <button
          className="ed-toolbar-btn"
          onClick={undo}
          disabled={history.length === 0}
          title="Відмінити (Ctrl+Z)"
        >↩ Відмінити</button>
        <button
          className="ed-toolbar-btn"
          onClick={redo}
          disabled={future.length === 0}
          title="Повторити (Ctrl+Y)"
        >↪ Повторити</button>

        <div className="ed-toolbar-sep" />

        {/* Zoom controls inline in toolbar */}
        <ZoomControls
          zoom={zoom}
          onZoom={setZoom}
          onFitWidth={fitToWidth}
          onFitScreen={fitToScreen}
        />

        <div className="ed-toolbar-sep" />

        <button
          className="ed-toolbar-btn"
          onClick={() => setShowPreview(true)}
          title="Попередній перегляд"
        >
          👁 Перегляд
        </button>

        {/* Save — prominent glowing button */}
        <button
          className={`ed-save-btn${saving ? ' saving' : ''}`}
          onClick={savePdf}
          disabled={saving}
          title="Завантажити готовий файл"
        >
          {saving ? (
            <span className="ed-save-spinner" />
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
          )}
          {saving ? 'Збереження…' : 'Зберегти PDF'}
        </button>

        <button
          className="ed-toolbar-btn ed-mobile-toggle"
          onClick={() => { setShowToolsPanel(v => !v); setShowPagesPanel(false) }}
          title="Інструменти"
        >
          🎛
        </button>
      </div>

      {/* ── Mobile drawer backdrop ─────────────────────────────────────── */}
      <div
        className={`ed-mobile-overlay${(showPagesPanel || showToolsPanel) ? ' ed-mobile-overlay--visible' : ''}`}
        onClick={() => { setShowPagesPanel(false); setShowToolsPanel(false) }}
      />

      <div className="ed-body">

        {/* ── Left sidebar: pages ─────────────────────────────────────── */}
        <div className={`ed-sidebar${showPagesPanel ? ' ed-sidebar--open' : ''}`}>
          <div className="ed-sidebar-title">Сторінки ({pages.length})</div>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={pages.map(p => p.id)} strategy={verticalListSortingStrategy}>
              <div className="ed-thumb-list">
                {pages.map((page, i) => (
                  <div key={page.id} className="ed-thumb-item">
                    <PageThumb
                      pdfjsDoc={pdfjsDoc}
                      page={page}
                      index={i}
                      isActive={i === currentPage}
                      onClick={() => { setCurrentPage(i); setShowPagesPanel(false) }}
                    />
                    <div className="ed-thumb-rotate-btns">
                      <button className="ed-rot-btn" onClick={() => rotatePage(i, -90)} title="Повернути ліворуч">↺</button>
                      <button className="ed-rot-btn" onClick={() => rotatePage(i,  90)} title="Повернути праворуч">↻</button>
                    </div>
                  </div>
                ))}
              </div>
            </SortableContext>
          </DndContext>
        </div>

        {/* ── Center: canvas ──────────────────────────────────────────── */}
        <div
          ref={centerRef}
          className="ed-center"
          style={{ cursor: centerCursor }}
          onMouseDown={handleCenterMouseDown}
          onMouseMove={handleCenterMouseMove}
          onMouseUp={handleCenterMouseUp}
          onMouseLeave={handleCenterMouseUp}
          onTouchStart={handleCenterTouchStart}
          onTouchMove={handleCenterTouchMove}
          onTouchEnd={() => { panStart.current = null }}
        >
          <div className="ed-center-inner">
            <CanvasEditor
              pdfjsDoc={pdfjsDoc}
              page={pages[currentPage]}
              annotations={annotations[currentPage] || []}
              onAnnotationsChange={anns => updateAnnotations(currentPage, anns)}
              activeTool={isHandActive ? 'hand' : activeTool}
              color={color}
              fillColor={fillColor}
              strokeWidth={strokeWidth}
              opacity={opacity}
              zoom={zoom}
              onCanvasSizeChange={(w, h) => setCanvasSize({ w, h })}
              onAnnotationSelect={id => { setSelectedId(id); setSelectedTextId(null); if (id) setActiveTool('select') }}
              onTextSelect={id => { setSelectedTextId(id); setSelectedId(null) }}
              onAutoSwitchTool={() => setActiveTool('select')}
              imagePresetW={imagePresetW}
              imagePresetH={imagePresetH}
              selectedAnnId={selectedId}
              selectedTextIdProp={selectedTextId}
            />
          </div>

          {/* Mini-map (shown when zoomed in > 100%) */}
          {zoom > 100 && canvasSize.w > 0 && (
            <MiniMap
              pdfjsDoc={pdfjsDoc}
              page={pages[currentPage]}
              annotations={annotations[currentPage] || []}
              zoom={zoom}
              centerRef={centerRef}
              canvasW={canvasSize.w}
              canvasH={canvasSize.h}
            />
          )}
        </div>

        {/* ── Right: tools panel ──────────────────────────────────────── */}
        <div className={`ed-tools${showToolsPanel ? ' ed-tools--open' : ''}`}>

          {/* ── Permanent size templates — always visible ─────────── */}
          <div className="ed-panel-block ed-sizetpl-always">
            <div className="ed-sizetpl-always-header">
              <span className="ed-panel-title" style={{ marginBottom: 0 }}>📐 Шаблони розміру</span>
              {(selectedId || selectedTextId)
                ? <span className="ed-sizetpl-target">
                    {selectedAnn?.w > 0 ? `→ ${Math.round(selectedAnn.w)}×${Math.round(selectedAnn.h)} px` : '→ обраний об\'єкт'}
                  </span>
                : <span className="ed-sizetpl-target ed-sizetpl-target--preset">→ наступне зображення</span>
              }
            </div>
            <SizeTemplatesBlock
              w={selectedAnn?.w || imagePresetW || 0}
              h={selectedAnn?.h || imagePresetH || 0}
              onApply={(tw, th) => {
                if (selectedId || selectedTextId) {
                  updateSelectedAnn({ w: tw, h: th })
                  showToast(`✓ Розмір застосовано: ${tw}×${th} px`)
                } else {
                  setImagePresetW(tw)
                  setImagePresetH(th)
                  showToast(`📐 Розмір встановлено для наступного зображення: ${tw}×${th} px`)
                }
              }}
            />
          </div>

          {/* ── Selected element properties ───────────────────────── */}
          {selectedAnn && (
            <div className="ed-panel-block ed-selected-panel">
              <div className="ed-panel-title" style={{ color: '#22c55e' }}>
                ✦ {selectedAnn.type === 'image'   ? 'Зображення' :
                   selectedAnn.type === 'rect'    ? 'Прямокутник' :
                   selectedAnn.type === 'ellipse' ? 'Еліпс' :
                   selectedAnn.type === 'draw'    ? 'Малюнок' :
                   selectedAnn.type === 'line'    ? 'Лінія' :
                   selectedAnn.type === 'arrow'   ? 'Стрілка' :
                   selectedAnn.type === 'textBox' ? 'Текстовий блок' : 'Елемент'}
              </div>


              {/* ── TextBox full properties ── */}
              {selectedAnn.type === 'textBox' && (() => {
                const s   = selectedAnn.style || {}
                const upd = (patch) => updateSelectedAnn({ style: { ...s, ...patch } })
                const inp = { fontSize: 12, padding: '4px 6px', borderRadius: 6,
                  background: 'var(--surface2)', color: 'var(--text)', border: '1px solid var(--border)' }
                return (<>
                  {/* Font family + size */}
                  <div className="ed-label" style={{ marginTop: 8 }}>Шрифт</div>
                  <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                    <select style={{ flex: 1, ...inp }} value={s.fontFamily || 'Arial'}
                      onChange={e => upd({ fontFamily: e.target.value })}>
                      {TB_FONTS.map(f => <option key={f} value={f}>{f}</option>)}
                    </select>
                    <input type="number" min={6} max={200} style={{ width: 50, ...inp }}
                      value={s.fontSize || 16}
                      onChange={e => upd({ fontSize: Math.max(6, Number(e.target.value)) })} />
                  </div>

                  {/* Style toggles */}
                  <div className="ed-label" style={{ marginTop: 6 }}>Стиль тексту</div>
                  <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                    {[
                      ['bold',          <b>B</b>,       'Жирний',        { fontWeight: 700 }],
                      ['italic',        <i>I</i>,       'Курсив',        { fontStyle: 'italic' }],
                      ['underline',     <u>U</u>,       'Підкреслення',  {}],
                      ['strikethrough', <s>S</s>,       'Закреслення',   {}],
                    ].map(([k, label, title, extra]) => (
                      <button key={k}
                        className={`ed-action-btn${s[k] ? ' active' : ''}`}
                        style={{ minWidth: 30, ...extra }}
                        onClick={() => upd({ [k]: !s[k] })} title={title}>{label}</button>
                    ))}
                  </div>

                  {/* Alignment */}
                  <div className="ed-label" style={{ marginTop: 6 }}>Вирівнювання</div>
                  <div style={{ display: 'flex', gap: 3 }}>
                    {[['left','⬅','Ліво'],['center','↔','Центр'],['right','➡','Право']].map(([a,icon,t]) => (
                      <button key={a}
                        className={`ed-action-btn${(s.align || 'left') === a ? ' active' : ''}`}
                        style={{ flex: 1, fontSize: 14 }}
                        onClick={() => upd({ align: a })} title={t}>{icon}</button>
                    ))}
                  </div>

                  {/* Colors */}
                  <div className="ed-label" style={{ marginTop: 6 }}>Колір тексту</div>
                  <input type="color" value={s.color || '#000000'}
                    onChange={e => upd({ color: e.target.value })}
                    style={{ width: '100%', height: 30, border: 'none', borderRadius: 6, cursor: 'pointer' }} />

                  <div className="ed-label" style={{ marginTop: 6 }}>Фон</div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--text-muted)', cursor: 'pointer' }}>
                      <input type="checkbox" checked={!!s.bgEnabled}
                        onChange={e => upd({ bgEnabled: e.target.checked })} />
                      Увімкнути фон
                    </label>
                    {s.bgEnabled && (
                      <input type="color" value={s.bgColor || '#ffffff'}
                        onChange={e => upd({ bgColor: e.target.value })}
                        style={{ height: 26, width: 50, border: '1px solid var(--border)', borderRadius: 4, cursor: 'pointer', padding: 1 }} />
                    )}
                  </div>

                  {/* Opacity */}
                  <div className="ed-label" style={{ marginTop: 6 }}>Прозорість: {selectedAnn.opacity ?? 100}%</div>
                  <input type="range" min={10} max={100} className="ed-range"
                    value={selectedAnn.opacity ?? 100}
                    onChange={e => updateSelectedAnn({ opacity: Number(e.target.value) })} />

                  {/* Rotation */}
                  <div className="ed-label" style={{ marginTop: 6 }}>
                    Поворот: {Math.round(selectedAnn.rotation || 0)}°
                  </div>
                  <input type="range" min={0} max={360} step={1} className="ed-range"
                    value={selectedAnn.rotation || 0}
                    onChange={e => updateSelectedAnn({ rotation: Number(e.target.value) })} />
                  <div className="ed-btn-row" style={{ marginTop: 4 }}>
                    <button className="ed-action-btn"
                      onClick={() => updateSelectedAnn({ rotation: ((selectedAnn.rotation || 0) - 90 + 360) % 360 })}>↺ -90°</button>
                    <button className="ed-action-btn"
                      onClick={() => updateSelectedAnn({ rotation: ((selectedAnn.rotation || 0) + 90) % 360 })}>↻ +90°</button>
                    <button className="ed-action-btn"
                      onClick={() => updateSelectedAnn({ rotation: 0 })}>× 0°</button>
                  </div>
                </>)
              })()}

              {/* ── Shape properties ── */}
              {(selectedAnn.type === 'rect' || selectedAnn.type === 'ellipse') && (<>
                <div className="ed-label" style={{ marginTop: 8 }}>Колір заливки</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <input type="color"
                    value={selectedAnn.fillColor === 'transparent' ? '#ffffff' : (selectedAnn.fillColor || '#ffffff')}
                    onChange={e => updateSelectedAnn({ fillColor: e.target.value })}
                    style={{ flex: 1, height: 28, border: 'none', borderRadius: 4, cursor: 'pointer' }} />
                  <label style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 3, color: 'var(--text-muted)' }}>
                    <input type="checkbox" checked={selectedAnn.fillColor === 'transparent'}
                      onChange={e => updateSelectedAnn({ fillColor: e.target.checked ? 'transparent' : '#ffffff' })} />
                    Прозора
                  </label>
                </div>
                <div className="ed-label" style={{ marginTop: 6 }}>Колір обводки</div>
                <input type="color" value={selectedAnn.strokeColor || '#000000'}
                  onChange={e => updateSelectedAnn({ strokeColor: e.target.value })}
                  style={{ width: '100%', height: 28, border: 'none', borderRadius: 4, cursor: 'pointer' }} />
                <div className="ed-label" style={{ marginTop: 6 }}>Товщина: {selectedAnn.strokeWidth || 2}px</div>
                <input type="range" min={1} max={20} className="ed-range"
                  value={selectedAnn.strokeWidth || 2}
                  onChange={e => updateSelectedAnn({ strokeWidth: Number(e.target.value) })} />
              </>)}

              {/* ── Draw / Line / Arrow properties ── */}
              {['draw', 'line', 'arrow'].includes(selectedAnn.type) && (<>
                <div className="ed-label" style={{ marginTop: 8 }}>Колір</div>
                <input type="color" value={selectedAnn.color || '#000000'}
                  onChange={e => updateSelectedAnn({ color: e.target.value })}
                  style={{ width: '100%', height: 28, border: 'none', borderRadius: 4, cursor: 'pointer' }} />
                <div className="ed-label" style={{ marginTop: 6 }}>Товщина: {selectedAnn.strokeWidth || 2}px</div>
                <input type="range" min={1} max={20} className="ed-range"
                  value={selectedAnn.strokeWidth || 2}
                  onChange={e => updateSelectedAnn({ strokeWidth: Number(e.target.value) })} />
              </>)}

              {/* ── Image properties ── */}
              {selectedAnn.type === 'image' && (<>
                <PositionTemplatesBlock
                  annW={selectedAnn.w || 0}
                  annH={selectedAnn.h || 0}
                  pageW={canvasSize.w || 0}
                  pageH={canvasSize.h || 0}
                  onApply={(nx, ny) => updateSelectedAnn({ x: nx, y: ny })}
                />

                {/* Apply to all pages — only source images on multi-page docs */}
                {pages.length > 1 && !selectedAnn.isLinkedCopy && (
                  <div className="ed-apply-all-block">
                    <label className="ed-apply-all-label">
                      <input
                        type="checkbox"
                        checked={!!selectedAnn.applyToAllPages}
                        onChange={e => handleApplyToAllPages(e.target.checked)}
                      />
                      <span className="ed-apply-all-text">
                        📋 Застосувати до всіх сторінок
                      </span>
                    </label>
                    {selectedAnn.applyToAllPages && (
                      <div className="ed-apply-all-hint">
                        Копії синхронізуються при зміні оригіналу
                      </div>
                    )}
                  </div>
                )}

                {/* Linked copy indicator with unlink button */}
                {selectedAnn.isLinkedCopy && (
                  <div className="ed-linked-copy-block">
                    <div className="ed-linked-copy-info">
                      🔗 Копія з сторінки {(selectedAnn.sourcePageIndex ?? 0) + 1}
                    </div>
                    <button
                      className="ed-action-btn full"
                      onClick={handleUnlinkCopy}
                      title="Перетворити цю копію на незалежну анотацію"
                    >
                      ⛓ Від'язати від оригіналу
                    </button>
                  </div>
                )}
              </>)}

              {/* ── Common: opacity + rotation — skip for textBox (shown in its own section) ── */}
              {selectedAnn.type !== 'textBox' && (<>
                <div className="ed-label" style={{ marginTop: 8 }}>Прозорість: {selectedAnn.opacity ?? 100}%</div>
                <input type="range" min={10} max={100} className="ed-range"
                  value={selectedAnn.opacity ?? 100}
                  onChange={e => updateSelectedAnn({ opacity: Number(e.target.value) })} />

                <div className="ed-label" style={{ marginTop: 8 }}>
                  Поворот: {Math.round(selectedAnn.rotation || 0)}°
                </div>
                <input type="range" min={0} max={360} step={1} className="ed-range"
                  value={selectedAnn.rotation || 0}
                  onChange={e => updateSelectedAnn({ rotation: Number(e.target.value) })} />
                <div className="ed-btn-row" style={{ marginTop: 4 }}>
                  <button className="ed-action-btn"
                    onClick={() => updateSelectedAnn({ rotation: ((selectedAnn.rotation || 0) - 90 + 360) % 360 })}
                    title="Повернути на -90°">↺ -90°</button>
                  <button className="ed-action-btn"
                    onClick={() => updateSelectedAnn({ rotation: ((selectedAnn.rotation || 0) + 90) % 360 })}
                    title="Повернути на +90°">↻ +90°</button>
                  <button className="ed-action-btn"
                    onClick={() => updateSelectedAnn({ rotation: 0 })}
                    title="Скинути поворот">× 0°</button>
                </div>
              </>)}

              {/* ── Common actions ── */}
              <div className="ed-btn-row" style={{ marginTop: 10 }}>

                {/* Split duplicate button — dropdown for images on multi-page docs */}
                <div className="ed-dup-split" ref={dupMenuRef}>
                  <button
                    className="ed-action-btn ed-dup-main"
                    title="Дублювати на цю сторінку"
                    onClick={() => {
                      const dup = { ...selectedAnn, id: makeId(), x: (selectedAnn.x || 0) + 16, y: (selectedAnn.y || 0) + 16 }
                      updateAnnotations(currentPage, [...(annotations[currentPage] || []), dup])
                      setShowDupMenu(false)
                    }}
                  >⧉ Дублювати</button>

                  {selectedAnn.type === 'image' && pages.length > 1 && (
                    <button
                      className="ed-action-btn ed-dup-arrow"
                      title="Варіанти дублювання"
                      onClick={(e) => { e.stopPropagation(); setShowDupMenu(s => !s) }}
                    >▾</button>
                  )}

                  {showDupMenu && (
                    <div className="ed-dup-menu">
                      <button className="ed-dup-option" onClick={() => {
                        const dup = { ...selectedAnn, id: makeId(), x: (selectedAnn.x || 0) + 16, y: (selectedAnn.y || 0) + 16 }
                        updateAnnotations(currentPage, [...(annotations[currentPage] || []), dup])
                        setShowDupMenu(false)
                      }}>⧉ На цю сторінку</button>

                      <button
                        className="ed-dup-option"
                        disabled={!!selectedAnn.applyToAllPages}
                        onClick={() => { handleApplyToAllPages(true); setShowDupMenu(false) }}
                      >
                        📋 На всі сторінки
                        {selectedAnn.applyToAllPages && (
                          <span className="ed-dup-option-badge">активно</span>
                        )}
                      </button>

                      <button
                        className="ed-dup-option"
                        onClick={() => { setPickerPages([]); setShowPagePicker(true); setShowDupMenu(false) }}
                      >📄 На вибрані сторінки…</button>
                    </div>
                  )}
                </div>

                <button className="ed-action-btn" style={{ color: '#ef4444' }} title="Видалити"
                  onClick={() => {
                    const id = selectedId || selectedTextId
                    updateAnnotations(currentPage, (annotations[currentPage] || []).filter(a => a.id !== id))
                    setSelectedId(null); setSelectedTextId(null)
                  }}>🗑 Видалити</button>
              </div>
              {(() => {
                const list = annotations[currentPage] || []
                const id   = selectedId || selectedTextId
                const idx  = list.findIndex(a => a.id === id)
                const isTop = idx === list.length - 1
                const isBottom = idx === 0
                return (
                  <div className="ed-zorder">
                    <div className="ed-zorder-label">
                      Шар {idx + 1} з {list.length}
                    </div>
                    <div className="ed-zorder-grid">
                      <button className="ed-action-btn" disabled={isTop}
                        title="На передній план (Ctrl+Shift+])"
                        onClick={() => moveLayer(id, 'front')}>⤒ На передній</button>
                      <button className="ed-action-btn" disabled={isTop}
                        title="На шар вище (Ctrl+])"
                        onClick={() => moveLayer(id, 'forward')}>↑ Вище</button>
                      <button className="ed-action-btn" disabled={isBottom}
                        title="На шар нижче (Ctrl+[)"
                        onClick={() => moveLayer(id, 'backward')}>↓ Нижче</button>
                      <button className="ed-action-btn" disabled={isBottom}
                        title="На задній план (Ctrl+Shift+[)"
                        onClick={() => moveLayer(id, 'back')}>⤓ На задній</button>
                    </div>
                  </div>
                )
              })()}
            </div>
          )}

          {/* ── Layers panel — all objects on the current page, top → bottom ── */}
          {(annotations[currentPage] || []).length > 0 && (
            <div className="ed-panel-block">
              <div className="ed-panel-title">
                Шари ({(annotations[currentPage] || []).length})
              </div>
              <div className="ed-layers-list">
                {(annotations[currentPage] || []).map((ann, i, arr) => ({ ann, i, last: arr.length - 1 }))
                  .reverse()
                  .map(({ ann, i, last }) => {
                    const active = ann.id === (selectedId || selectedTextId)
                    return (
                      <div
                        key={ann.id}
                        className={`ed-layer-row${active ? ' active' : ''}`}
                        onClick={() => selectLayer(ann)}
                        title="Клікніть, щоб вибрати"
                      >
                        <span className="ed-layer-icon">{LAYER_ICONS[ann.type] || '•'}</span>
                        <span className="ed-layer-name">
                          {layerName(ann)}
                          {ann.isLinkedCopy && <span className="ed-layer-tag">копія</span>}
                        </span>
                        <span className="ed-layer-actions" onClick={e => e.stopPropagation()}>
                          <button className="ed-layer-btn" disabled={i === last}
                            title="Вище" onClick={() => moveLayer(ann.id, 'forward')}>↑</button>
                          <button className="ed-layer-btn" disabled={i === 0}
                            title="Нижче" onClick={() => moveLayer(ann.id, 'backward')}>↓</button>
                          <button className={`ed-layer-btn${ann.locked ? ' locked' : ''}`}
                            title={ann.locked ? 'Розблокувати' : 'Зафіксувати положення'}
                            onClick={() => toggleLayerLock(ann.id)}>{ann.locked ? '🔒' : '🔓'}</button>
                        </span>
                      </div>
                    )
                  })}
              </div>
              <div className="ed-layers-hint">Верхній у списку — на передньому плані</div>
            </div>
          )}

          {/* Tools */}
          <div className="ed-panel-block">
            <div className="ed-panel-title">Інструменти</div>
            <div className="ed-tool-grid">
              {TOOLS.map(t => {
                const isActive = activeTool === t.id || (t.id === 'hand' && spaceHeld)
                return (
                  <button
                    key={t.id}
                    className={`ed-tool-btn${isActive ? ' active' : ''}`}
                    onClick={() => setActiveTool(t.id)}
                    title={t.id === 'hand' ? `${t.label} (або утримуй Пробіл)` : t.label}
                    style={{ '--tool-c': t.color }}
                  >
                    <span className="ed-tool-icon">{ToolIcons[t.id]}</span>
                    <span className="ed-tool-label">{t.label}</span>
                  </button>
                )
              })}
            </div>
            {spaceHeld && (
              <div className="ed-hint">Пробіл: режим переміщення</div>
            )}
          </div>

          {/* Color */}
          <div className="ed-panel-block">
            <ColorPickerPanel
              label={toolsForShape ? 'Колір обведення' : 'Колір'}
              value={color}
              onChange={setColor}
              recentColors={recentColors}
              onColorUsed={handleColorUsed}
            />
          </div>

          {/* Fill color */}
          {toolsForShape && (
            <div className="ed-panel-block">
              <ColorPickerPanel
                label="Колір заливки"
                value={fillColor === 'transparent' ? '#ffffff' : fillColor}
                onChange={setFillColor}
                recentColors={recentColors}
                onColorUsed={handleColorUsed}
              />
              <label className="ed-checkbox-row" style={{ marginTop: 6 }}>
                <input
                  type="checkbox"
                  checked={fillColor === 'transparent'}
                  onChange={e => setFillColor(e.target.checked ? 'transparent' : '#ffffff')}
                />
                <span>Прозора заливка</span>
              </label>
            </div>
          )}

          {/* Opacity */}
          <div className="ed-panel-block">
            <div className="ed-label">
              Прозорість: {opacity}%
              <div className="ed-opacity-preview"
                style={{ background: `linear-gradient(to right, transparent, ${color})` }} />
            </div>
            <input
              type="range" min={10} max={100} value={opacity}
              onChange={e => setOpacity(Number(e.target.value))}
              className="ed-range"
            />
          </div>

          {/* Stroke width */}
          {(activeTool === 'draw' || toolsForShape || toolsForLine) && (
            <div className="ed-panel-block">
              <div className="ed-label">Товщина: {strokeWidth}px</div>
              <input
                type="range" min={1} max={20} value={strokeWidth}
                onChange={e => setStrokeWidth(Number(e.target.value))}
                className="ed-range"
              />
            </div>
          )}

          {/* Image tool options */}
          {activeTool === 'image' && (
            <div className="ed-panel-block">
              <div className="ed-panel-title">Зображення</div>
              <button
                className="ed-action-btn full"
                onClick={handleScreenshotCapture}
                title="Захопити екран і вставити як зображення"
              >
                📷 Скріншот
              </button>
              <div style={{ marginTop: 6, marginBottom: 8, fontSize: 11, color: '#64748b', lineHeight: 1.4 }}>
                Клікніть на канвас для вибору файлів (можна обрати кілька).
                Також: перетягніть зображення або Ctrl+V з буфера.
              </div>

              {imagePresetW > 0 && (
                <div style={{ marginTop: 6, fontSize: 11, color: 'var(--green-mid)' }}>
                  Пресет розміру: <strong>{imagePresetW}×{imagePresetH} px</strong>
                  <button className="ed-action-btn" style={{ marginLeft: 8, padding: '1px 7px', fontSize: 11 }}
                    onClick={() => { setImagePresetW(0); setImagePresetH(0) }}>✕</button>
                </div>
              )}
            </div>
          )}

          {/* Page */}
          <div className="ed-panel-block">
            <div className="ed-panel-title">Сторінка</div>
            <div className="ed-btn-row">
              <button className="ed-action-btn" onClick={() => rotatePage(currentPage, -90)}>↺ Ліво</button>
              <button className="ed-action-btn" onClick={() => rotatePage(currentPage,  90)}>↻ Право</button>
            </div>
            <button
              className="ed-action-btn full"
              style={{ marginTop: 6 }}
              onClick={() => {
                if (window.confirm('Видалити всі анотації на цій сторінці?'))
                  updateAnnotations(currentPage, [])
              }}
            >
              🗑 Очистити анотації
            </button>
          </div>

        </div>
      </div>

      {/* ── Status bar ─────────────────────────────────────────────────── */}
      <div className="ed-statusbar">
        <span>Сторінка {currentPage + 1} з {pages.length}</span>
        <span className="ed-statusbar-sep" />
        <span>Масштаб: {zoom}%</span>
        {activeTool === 'hand' && <><span className="ed-statusbar-sep" /><span>🖐 Режим переміщення</span></>}
        {spaceHeld && <><span className="ed-statusbar-sep" /><span>Пробіл утримано</span></>}
        {ctrlHeld && <><span className="ed-statusbar-sep" /><span>Ctrl: режим вибору</span></>}
      </div>

      {showPreview && (
        <PreviewModal
          pages={pages}
          pdfjsDoc={pdfjsDoc}
          annotations={annotations}
          onClose={() => setShowPreview(false)}
          onSave={() => { setShowPreview(false); savePdf() }}
        />
      )}

      {screenshotOpen && screenshotData && (
        <ScreenshotModal
          sourceImg={screenshotData}
          onInsert={handleInsertScreenshot}
          onRecapture={handleScreenshotCapture}
          onClose={() => { setScreenshotOpen(false); setScreenshotData(null) }}
        />
      )}

      {editorToast && <div className="ed-toast">{editorToast}</div>}

      {/* ── Page picker modal for "duplicate to selected pages" ── */}
      {showPagePicker && (
        <div
          className="ed-page-picker-overlay"
          onClick={(e) => { if (e.target === e.currentTarget) setShowPagePicker(false) }}
        >
          <div className="ed-page-picker-modal">
            <div className="ed-page-picker-header">
              <span>Дублювати на сторінки</span>
              <button className="ed-page-picker-close" onClick={() => setShowPagePicker(false)}>×</button>
            </div>
            <div className="ed-page-picker-hint">
              Копії незалежні — не синхронізуються з оригіналом
            </div>
            <div className="ed-page-picker-controls">
              <button
                className="ed-page-picker-ctrl-btn"
                onClick={() => setPickerPages(pages.map((_, i) => i).filter(i => i !== currentPage))}
              >Всі</button>
              <button className="ed-page-picker-ctrl-btn" onClick={() => setPickerPages([])}>
                Жодної
              </button>
            </div>
            <div className="ed-page-picker-list">
              {pages.map((_, i) => {
                if (i === currentPage) return null
                const checked = pickerPages.includes(i)
                return (
                  <label key={i} className={`ed-page-picker-item${checked ? ' selected' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => setPickerPages(prev =>
                        e.target.checked ? [...prev, i] : prev.filter(p => p !== i)
                      )}
                    />
                    <span className="ed-page-picker-label">Сторінка {i + 1}</span>
                  </label>
                )
              })}
            </div>
            <div className="ed-page-picker-footer">
              <button className="ed-action-btn" style={{ flex: 'none', padding: '0 14px' }}
                onClick={() => setShowPagePicker(false)}>Скасувати</button>
              <button
                className="btn-merge"
                disabled={pickerPages.length === 0}
                style={{ flex: 1, padding: '6px 14px', fontSize: 13 }}
                onClick={() => {
                  handleDuplicateToSelectedPages(pickerPages)
                  setShowPagePicker(false)
                  setPickerPages([])
                }}
              >
                Дублювати ({pickerPages.length})
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Post-action */}
      {savedBytes && onSwitchTool && (
        <div className="card-section">
          <PostActionBlock
            onGoHome={() => onSwitchTool('home')}
            getResultFile={async () => {
              const name = file.name.replace(/\.pdf$/i, '_edited.pdf')
              return new File([savedBytes], name, { type: 'application/pdf' })
            }}
            resultInfo={{
              name: file.name.replace(/\.pdf$/i, '_edited.pdf'),
              size: savedBytes.byteLength,
              sourceLabel: 'Редагування',
            }}
          />
        </div>
      )}
    </div>
  )
}

export default PDFEditor
