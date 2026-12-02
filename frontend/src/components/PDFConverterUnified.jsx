import React, { useState, useCallback, useEffect, useRef } from 'react'
import { formatSize, triggerDownload } from '../utils'
import FileDropZone from './FileDropZone'
import PDFViewerModal from './PDFViewerModal'
import { ValidationBadge } from './ToolSwitcherPanel'
import PostActionBlock from './PostActionBlock'
import { usePdfFiles } from '../context/PdfFilesContext'
import { validatePdf } from '../utils/validatePdf'
import { pdfjsLib } from '../pdfCache'
import { historyService } from '../historyService'

// ─── Constants ────────────────────────────────────────────────────────────────

const MAX_FILES  = 40
const MAX_MB     = 50
const CONV_HISTORY_KEY = 'pdfcraft-conv-history'
const MAX_HISTORY      = 20
const OFFICE_EXTS = new Set(['doc', 'docx', 'xls', 'xlsx', 'html', 'htm'])
// Raster formats: converted client-side via pdf-lib + Canvas API
const IMAGE_EXTS  = new Set(['jpg', 'jpeg', 'png', 'gif', 'bmp', 'webp', 'tiff', 'tif'])
// SVG goes through the backend (cairosvg / LibreOffice Draw) for correct rendering
const SVG_EXT     = new Set(['svg'])
// EML (email) goes through the backend (email stdlib + WeasyPrint via convert-v2)
const EML_EXT     = new Set(['eml'])

const TO_PDF_BADGES = ['DOCX', 'DOC', 'XLS', 'XLSX', 'JPG', 'PNG', 'WEBP', 'BMP', 'SVG', 'HTML', 'EML']

const OUTPUT_FORMATS = [
  { key: 'docx',  label: 'Word (.docx)',         available: true  },
]

const OCR_LANGS = [
  { code: 'ukr', label: 'Українська' },
  { code: 'eng', label: 'Англійська' },
]

// ─── Utils ────────────────────────────────────────────────────────────────────

function makeId() { return Math.random().toString(36).slice(2, 10) }
function getExt(name) { return name.includes('.') ? name.split('.').pop().toLowerCase() : '' }

// ─── Threat detection ─────────────────────────────────────────────────────────

async function _checkThreat(res) {
  if (res.status !== 422) return null
  try {
    const d = await res.clone().json()
    if (d.malicious) return d
  } catch {}
  return null
}

// ─── Margin presets for HTML → PDF ───────────────────────────────────────────

const MARGIN_PRESETS = {
  normal: { top: 20, bottom: 20, left: 25, right: 25 },
  narrow: { top: 12, bottom: 12, left: 12, right: 12 },
  wide:   { top: 25, bottom: 25, left: 38, right: 38 },
  none:   { top: 0,  bottom: 0,  left: 0,  right: 0  },
}

// ─── В PDF: HTML via backend (WeasyPrint / convert-v2) ────────────────────────

async function convertHtmlToPdf(file, htmlOpts, onProg) {
  const fd = new FormData()
  fd.append('file', file)
  fd.append('page_size',    htmlOpts.pageSize    || 'A4')
  fd.append('orientation',  htmlOpts.orientation || 'portrait')
  const m = MARGIN_PRESETS[htmlOpts.marginPreset] || MARGIN_PRESETS.normal
  fd.append('margin_top',    m.top)
  fd.append('margin_bottom', m.bottom)
  fd.append('margin_left',   m.left)
  fd.append('margin_right',  m.right)
  if (htmlOpts.pageNumbers)  fd.append('page_numbers', 'true')
  if (htmlOpts.headerText)   fd.append('header_text',  htmlOpts.headerText)
  if (htmlOpts.footerText)   fd.append('footer_text',  htmlOpts.footerText)

  onProg(8)
  let prog = 8
  const ticker = setInterval(() => { prog = Math.min(prog + (88 - prog) * 0.06, 88); onProg(Math.round(prog)) }, 700)
  try {
    const res = await fetch('/api/convert-v2', { method: 'POST', body: fd })
    clearInterval(ticker); onProg(92)
    if (!res.ok) {
      const threat = await _checkThreat(res)
      if (threat) throw Object.assign(new Error('THREAT'), { malicious: true, threat })
      let msg = `Помилка сервера (${res.status})`
      try { const d = await res.json(); msg = d.error || msg } catch {}
      throw new Error(msg)
    }
    const buf = await res.arrayBuffer(); onProg(100)
    return new Uint8Array(buf)
  } catch (err) { clearInterval(ticker); throw err }
}

// ─── В PDF: office via backend ────────────────────────────────────────────────

async function convertOfficeToPdf(file, settings, onProg) {
  const fd = new FormData()
  fd.append('file', file)
  const { margins, lineSpacing } = settings || {}
  const hasMargins = margins && Object.values(margins).some(v => v !== '')
  if (hasMargins) fd.append('margins', JSON.stringify(margins))
  if (lineSpacing && lineSpacing !== 'auto') fd.append('line_spacing', lineSpacing)

  onProg(8)
  let prog = 8
  const ticker = setInterval(() => { prog = Math.min(prog + (88 - prog) * 0.06, 88); onProg(Math.round(prog)) }, 700)
  try {
    const res = await fetch('/api/convert', { method: 'POST', body: fd })
    clearInterval(ticker); onProg(92)
    if (!res.ok) {
      const threat = await _checkThreat(res)
      if (threat) throw Object.assign(new Error('THREAT'), { malicious: true, threat })
      let msg = `Помилка сервера (${res.status})`
      try { const d = await res.json(); msg = d.error || msg } catch {}
      throw new Error(msg)
    }
    const buf = await res.arrayBuffer(); onProg(100)
    return new Uint8Array(buf)
  } catch (err) { clearInterval(ticker); throw err }
}

// ─── В PDF: EML (лист) via backend ────────────────────────────────────────────

async function convertEmlToPdf(file, onProg) {
  const fd = new FormData()
  fd.append('file', file)

  onProg(8)
  let prog = 8
  const ticker = setInterval(() => { prog = Math.min(prog + (88 - prog) * 0.06, 88); onProg(Math.round(prog)) }, 700)
  try {
    const res = await fetch('/api/convert-v2', { method: 'POST', body: fd })
    clearInterval(ticker); onProg(92)
    if (!res.ok) {
      const threat = await _checkThreat(res)
      if (threat) throw Object.assign(new Error('THREAT'), { malicious: true, threat })
      let msg = `Помилка сервера (${res.status})`
      try { const d = await res.json(); msg = d.error || msg } catch {}
      throw new Error(msg)
    }
    const buf = await res.arrayBuffer(); onProg(100)
    return new Uint8Array(buf)
  } catch (err) { clearInterval(ticker); throw err }
}

// ─── В PDF: image client-side ─────────────────────────────────────────────────

const A4_W = 595.28, A4_H = 841.89, MARGIN = 28

async function convertImageToPdf(file, onProg) {
  onProg(15)
  const { PDFDocument } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  const ext = getExt(file.name)
  let pdfImage

  if (ext === 'jpg' || ext === 'jpeg') {
    pdfImage = await pdf.embedJpg(new Uint8Array(await file.arrayBuffer())); onProg(75)
  } else {
    const blobUrl = URL.createObjectURL(file)
    const img = await new Promise((res, rej) => {
      const el = new Image()
      el.onload  = () => res(el)
      el.onerror = () => { URL.revokeObjectURL(blobUrl); rej(new Error(`Не вдалося прочитати "${file.name}"`)) }
      el.src = blobUrl
    })
    URL.revokeObjectURL(blobUrl); onProg(45)
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth || 1200; canvas.height = img.naturalHeight || 900
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.drawImage(img, 0, 0)
    onProg(65)
    const pngBytes = await new Promise(r => canvas.toBlob(b => b.arrayBuffer().then(ab => r(new Uint8Array(ab))), 'image/png'))
    pdfImage = await pdf.embedPng(pngBytes); onProg(80)
  }

  const scale = Math.min((A4_W - 2 * MARGIN) / pdfImage.width, (A4_H - 2 * MARGIN) / pdfImage.height)
  const w = pdfImage.width * scale, h = pdfImage.height * scale
  const page = pdf.addPage([A4_W, A4_H])
  page.drawImage(pdfImage, { x: (A4_W - w) / 2, y: (A4_H - h) / 2, width: w, height: h })
  onProg(92)
  const result = await pdf.save(); onProg(100)
  return result
}

// ─── В PDF: render first page → thumbnail ────────────────────────────────────

async function renderFirstPage(pdfBytes, width = 120) {
  try {
    const doc      = await pdfjsLib.getDocument({ data: pdfBytes }).promise
    const page     = await doc.getPage(1)
    const viewport = page.getViewport({ scale: 1 })
    const vp       = page.getViewport({ scale: width / viewport.width })
    const canvas   = document.createElement('canvas')
    canvas.width   = vp.width; canvas.height = vp.height
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise
    return canvas.toDataURL('image/png')
  } catch { return null }
}

// ─── З PDF →: convert PDF to DOCX via backend ────────────────────────────────

async function convertPdfToDocx(file, { ocrMode, langs, engine }, onProg) {
  const fd = new FormData()
  fd.append('file', file)
  if (ocrMode) { fd.append('ocr', 'true'); fd.append('langs', langs.join('+')) }
  if (engine && engine !== 'auto') fd.append('engine', engine)

  onProg(8)
  let prog = 8
  const ticker = setInterval(() => { prog = Math.min(prog + (88 - prog) * 0.06, 88); onProg(Math.round(prog)) }, 700)
  try {
    const res = await fetch('/api/pdf-to-docx', { method: 'POST', body: fd })
    clearInterval(ticker); onProg(92)
    if (!res.ok) {
      let msg = `Помилка сервера (${res.status})`
      try { const d = await res.json(); msg = d.error || msg } catch {}
      throw new Error(msg)
    }
    const buf = await res.arrayBuffer(); onProg(100)
    return new Uint8Array(buf)
  } catch (err) { clearInterval(ticker); throw err }
}

// ─── З PDF →: convert PDF to HTML via backend ────────────────────────────────

async function convertPdfToHtml(file, opts, onProg) {
  const fd = new FormData()
  fd.append('file', file)
  fd.append('mode',            opts.mode            || 'precise')
  fd.append('embed_images',    opts.embedImages      ? 'true' : 'false')
  fd.append('embed_fonts',     opts.embedFonts       ? 'true' : 'false')
  fd.append('image_quality',   String(opts.imageQuality ?? 85))
  fd.append('dpi',             String(opts.dpi       ?? 144))
  fd.append('bg_format',       opts.bgFormat         || 'png')
  fd.append('ocr',             opts.ocr              ? 'true' : 'false')
  fd.append('ocr_langs',       (opts.ocrLangs || ['ukr', 'eng']).join('+'))
  fd.append('preserve_links',  opts.preserveLinks    ? 'true' : 'false')
  fd.append('preserve_tables', opts.preserveTables   ? 'true' : 'false')

  onProg(8)
  let prog = 8
  const ticker = setInterval(() => { prog = Math.min(prog + (88 - prog) * 0.06, 88); onProg(Math.round(prog)) }, 700)
  try {
    const res = await fetch('/api/pdf-to-html', { method: 'POST', body: fd })
    clearInterval(ticker); onProg(92)
    if (!res.ok) {
      let msg = `Помилка сервера (${res.status})`
      try { const d = await res.json(); msg = d.error || msg } catch {}
      throw new Error(msg)
    }
    // Read as bytes so we can validate the response before storing
    const buf = await res.arrayBuffer(); onProg(100)
    const bytes = new Uint8Array(buf)

    // Guard: ZIP/DOCX magic = PK\x03\x04 — means wrong endpoint was hit or
    // the server returned a binary file instead of HTML text
    if (bytes[0] === 0x50 && bytes[1] === 0x4B) {
      throw new Error(
        'Сервер повернув бінарний файл замість HTML. ' +
        'Переконайтесь що бекенд перезапущено після останніх змін.'
      )
    }
    // Guard: must start with HTML signature
    const head = new TextDecoder().decode(bytes.slice(0, 20)).trimStart()
    if (!head.startsWith('<!DOCTYPE') && !head.startsWith('<html')) {
      throw new Error('Невалідна відповідь від сервера (очікується HTML).')
    }
    return bytes
  } catch (err) { clearInterval(ticker); throw err }
}

// ─── AI analysis helpers ─────────────────────────────────────────────────────

async function analyzeDocumentAI(file) {
  const fd = new FormData()
  fd.append('file', file)
  const res = await fetch('/api/converter/analyze', { method: 'POST', body: fd })
  if (!res.ok) throw new Error(`Analysis failed (${res.status})`)
  return res.json()
}

async function aiCleanText(rawText) {
  const res = await fetch('/api/converter/ai-clean', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: rawText }),
  })
  if (!res.ok) throw new Error(`AI clean failed (${res.status})`)
  const data = await res.json()
  return data.cleaned || rawText
}

async function aiReconstructPages(file, onPageDone) {
  const fd = new FormData()
  fd.append('file', file)
  const res = await fetch('/api/converter/ai-pages', { method: 'POST', body: fd })
  if (!res.ok) throw new Error(`AI pages failed (${res.status})`)
  const data = await res.json()
  if (onPageDone) data.pages.forEach((p, i) => onPageDone(i + 1, data.total))
  return data.pages.join('\n\n---\n\n')
}

async function aiExtractTablesXlsx(file) {
  const fd = new FormData()
  fd.append('file', file)
  const res = await fetch('/api/converter/ai-tables', { method: 'POST', body: fd })
  if (!res.ok) throw new Error(`Table extraction failed (${res.status})`)
  const ct = res.headers.get('content-type') || ''
  if (ct.includes('spreadsheet') || ct.includes('octet')) {
    return { xlsx: new Uint8Array(await res.arrayBuffer()), warning: null }
  }
  const data = await res.json()
  return { xlsx: null, warning: data.warning || 'Не вдалося згенерувати XLSX' }
}

// ─── Conversion history helpers ───────────────────────────────────────────────

function loadConvHistory() {
  try { return JSON.parse(localStorage.getItem(CONV_HISTORY_KEY)) || [] } catch { return [] }
}
function saveConvHistory(list) {
  localStorage.setItem(CONV_HISTORY_KEY, JSON.stringify(list.slice(0, MAX_HISTORY)))
}
function addConvHistory(entry) {
  const list = loadConvHistory()
  const next = [{ ...entry, id: Math.random().toString(36).slice(2), date: new Date().toISOString() }, ...list]
  saveConvHistory(next)
  return next
}

// ─── AI document type labels ──────────────────────────────────────────────────

const DOC_TYPE_LABELS = {
  contract: 'Договір', form: 'Форма', report: 'Звіт', letter: 'Лист',
  table: 'Таблиця', invoice: 'Рахунок', mixed: 'Змішаний',
}
const MODE_LABELS = {
  standard: '⚙️ Стандарт', 'ai-assisted': '✨ AI-assisted', 'full-ai': '🤖 Full AI',
}
const LANG_LABELS = { uk: 'UA', en: 'EN', mixed: 'UA+EN' }

// ─── AI Analysis Badge ────────────────────────────────────────────────────────

function AiAnalysisBadge({ analysis, analyzing }) {
  if (analyzing) {
    return (
      <div className="conv-ai-badge-row">
        <span className="conv-ai-badge conv-ai-badge--loading">🔍 Аналізую документ…</span>
      </div>
    )
  }
  if (!analysis) return null
  const docLabel  = DOC_TYPE_LABELS[analysis.documentType] || analysis.documentType
  const modeLabel = MODE_LABELS[analysis.recommendedMode]  || analysis.recommendedMode
  const langLabel = LANG_LABELS[analysis.language]         || analysis.language
  const score     = analysis.complexityScore ?? '?'
  return (
    <div className="conv-ai-badge-row">
      <span className="conv-ai-badge">📄 {docLabel}</span>
      <span className="conv-ai-badge">🔧 {score}/10</span>
      <span className="conv-ai-badge">🌐 {langLabel}</span>
      <span className={`conv-ai-badge conv-ai-badge--mode${analysis.recommendedMode === 'full-ai' ? ' conv-ai-badge--full' : analysis.recommendedMode === 'ai-assisted' ? ' conv-ai-badge--mid' : ''}`}>
        {modeLabel}
      </span>
    </div>
  )
}

// ─── Animated conversion steps ────────────────────────────────────────────────

function ConvSteps({ steps, currentStep, estimatedSec }) {
  if (!steps || steps.length === 0) return null
  return (
    <div className="conv-steps">
      {steps.map((label, i) => {
        const done    = i < currentStep - 1
        const active  = i === currentStep - 1
        const pending = i > currentStep - 1
        return (
          <div
            key={i}
            className={`conv-step${active ? ' conv-step--active' : done ? ' conv-step--done' : ' conv-step--pending'}`}
          >
            <span className="conv-step-dot" />
            <span className="conv-step-label">{label}</span>
          </div>
        )
      })}
      {estimatedSec > 0 && (
        <div className="conv-step-eta">⏱ ~{estimatedSec} сек залишилось</div>
      )}
    </div>
  )
}

// ─── Conversion History Panel ─────────────────────────────────────────────────

function ConvHistoryPanel({ history, sessionFiles, onDownload, onDelete }) {
  const [open, setOpen] = React.useState(false)
  if (history.length === 0) return null
  return (
    <div className="conv-history-wrap">
      <button className="conv-history-toggle" onClick={() => setOpen(o => !o)}>
        🕐 Історія конвертацій
        <span className="conv-history-count">{history.length}</span>
        <span style={{ marginLeft: 'auto', opacity: 0.5, fontSize: 11 }}>{open ? '▲' : '▼'}</span>
      </button>
      {open && (
        <div className="conv-history-list">
          {history.map(entry => {
            const hasFile = sessionFiles && sessionFiles[entry.id]
            return (
              <div key={entry.id} className="conv-history-item">
                <div className="conv-history-info">
                  <div className="conv-history-name" title={entry.filename}>{entry.filename}</div>
                  <div className="conv-history-meta">
                    <span className="conv-history-fmt">PDF → {entry.format.toUpperCase()}</span>
                    {entry.aiMode && (
                      <span className={`conv-ai-badge conv-ai-badge--sm${entry.aiMode === 'full-ai' ? ' conv-ai-badge--full' : entry.aiMode === 'ai-assisted' ? ' conv-ai-badge--mid' : ''}`}>
                        {MODE_LABELS[entry.aiMode] || entry.aiMode}
                      </span>
                    )}
                    <span className="conv-history-date">{new Date(entry.date).toLocaleString('uk-UA', { day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit' })}</span>
                  </div>
                </div>
                <div className="conv-history-btns">
                  {hasFile && (
                    <button className="conv-dl-btn" onClick={() => onDownload(entry)} title="Завантажити знову">⬇️</button>
                  )}
                  <button className="conv-rm-btn" onClick={() => onDelete(entry.id)} title="Видалити з історії">🗑</button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

// ─── PillToggle ───────────────────────────────────────────────────────────────

function PillToggle({ mode, onChange }) {
  return (
    <div style={{ display: 'flex', background: 'var(--surface2)', borderRadius: 20, padding: 3, gap: 2, flexShrink: 0 }}>
      {[
        { key: 'to-pdf',   label: 'В PDF'    },
        { key: 'from-pdf', label: 'З PDF →'  },
      ].map(({ key, label }) => (
        <button
          key={key}
          onClick={() => onChange(key)}
          style={{
            padding: '6px 16px',
            borderRadius: 16,
            border: 'none',
            fontSize: 13,
            fontWeight: 600,
            fontFamily: 'inherit',
            cursor: 'pointer',
            transition: 'background 0.18s, color 0.18s',
            background: mode === key ? 'var(--green-dark)' : 'transparent',
            color: mode === key ? '#ffffff' : 'var(--text-muted)',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </button>
      ))}
    </div>
  )
}

// ─── FormatBadges ─────────────────────────────────────────────────────────────

function FormatBadges({ formats }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
      {formats.map(f => (
        <span key={f} style={{
          padding: '3px 10px',
          borderRadius: 12,
          fontSize: 11,
          fontWeight: 600,
          background: 'var(--green-glow2)',
          color: 'var(--green-mid)',
          letterSpacing: 0.3,
        }}>
          {f}
        </span>
      ))}
    </div>
  )
}

// ─── Component ────────────────────────────────────────────────────────────────

function PDFConverterUnified({ onSwitchTool }) {
  const [mode, setMode] = useState('to-pdf')
  const [threatAlert, setThreatAlert] = useState(null) // { filename, severity, threats[] }

  // ── В PDF state ───────────────────────────────────────────────────────────
  const [tItems,        setTItems]        = useState([])
  const [tConverting,   setTConverting]   = useState(false)
  const [tPreview,      setTPreview]      = useState(null)
  const [tUploadErr,    setTUploadErr]    = useState(null)
  const [tPreviews,     setTPreviews]     = useState({})
  const [tSelectedDoneIdx, setTSelectedDoneIdx] = useState(null) // which converted PDF to pipe forward (when >1)

  // ── HTML-specific options (used when HTML/HTM files are in the queue) ────────
  const [htmlOpts, setHtmlOpts] = useState({
    pageSize:     'A4',
    orientation:  'portrait',
    marginPreset: 'normal',
    pageNumbers:  false,
    headerText:   '',
    footerText:   '',
  })
  const [showHtmlOpts, setShowHtmlOpts] = useState(false)

  const tItemsRef = useRef(tItems)
  useEffect(() => { tItemsRef.current = tItems }, [tItems])
  useEffect(() => () => tItemsRef.current.forEach(i => i.thumbnailUrl && URL.revokeObjectURL(i.thumbnailUrl)), [])

  // ── З PDF → state ─────────────────────────────────────────────────────────
  const [fItems,        setFItems]        = useState([])
  const [fUploadErr,    setFUploadErr]    = useState(null)
  const [fConverting,   setFConverting]   = useState(false)
  const [fPreview,      setFPreview]      = useState(null)
  const [fPreviewLoad,  setFPreviewLoad]  = useState(false)
  const [fOutputFmt,    setFOutputFmt]    = useState('docx')
  const [fOcrMode,      setFOcrMode]      = useState(false)
  const [fOcrLangs,     setFOcrLangs]     = useState(['ukr', 'eng'])
  const [fEngine,       setFEngine]       = useState('auto')
  const [fShowSettings, setFShowSettings] = useState(false)
  const [fHtmlOpts, setFHtmlOpts] = useState({
    mode:           'precise',  // pixel-perfect by default
    embedImages:    true,
    embedFonts:     false,
    imageQuality:   85,
    dpi:            144,
    bgFormat:       'png',
    ocr:            false,
    preserveLinks:  true,
    preserveTables: true,
  })

  // ── AI analysis state (per-file) ──────────────────────────────────────────
  const [fAnalysis,    setFAnalysis]    = useState({}) // id → analysis object
  const [fAnalyzing,   setFAnalyzing]   = useState({}) // id → boolean
  const [fConvSteps,   setFConvSteps]   = useState([])
  const [fCurrentStep, setFCurrentStep] = useState(0)
  const [convHistory,  setConvHistory]  = useState(() => loadConvHistory())
  const [sessionResultFiles, setSessionResultFiles] = useState({}) // historyEntry.id → bytes

  const { addFiles: ctxAddFiles, files: ctxFiles, reportToolState } = usePdfFiles() || {}

  // When the output format changes, results from the previous format are invalid.
  // Reset done items to idle so the user must re-convert rather than
  // downloading e.g. DOCX bytes with an .html extension.
  useEffect(() => {
    setFItems(prev => prev.map(item =>
      item.status === 'done' || item.status === 'error'
        ? { ...item, status: 'idle', progress: 0, result: null, error: null }
        : item
    ))
  }, [fOutputFmt]) // eslint-disable-line react-hooks/exhaustive-deps

  const totalItems = tItems.length + fItems.length
  const allDone = totalItems > 0 &&
    tItems.every(i => i.status === 'done' || i.status === 'error') &&
    fItems.every(i => i.status === 'done' || i.status === 'error')

  useEffect(() => {
    reportToolState?.('converter', totalItems, allDone)
  }, [totalItems, allDone, reportToolState])

  // ── Context sync (initial load into З PDF → mode) ─────────────────────────
  useEffect(() => {
    if (!ctxFiles || ctxFiles.length === 0) return
    setFItems(prev => {
      if (prev.length > 0) return prev
      return ctxFiles
        .filter(cf => cf.size <= MAX_MB * 1024 * 1024)
        .slice(0, MAX_FILES)
        .map(cf => ({ id: cf.id, file: cf.file, name: cf.name, size: cf.size, status: 'idle', progress: 0, result: null, error: null, validation: cf.validation }))
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!ctxFiles) return
    setFItems(prev => prev.map(item => {
      const cf = ctxFiles.find(c => c.file === item.file)
      if (!cf || cf.validation?.status === item.validation?.status) return item
      return { ...item, validation: cf.validation }
    }))
  }, [ctxFiles])

  // ── В PDF: thumbnail fetch ─────────────────────────────────────────────────
  const fetchDocxPreview = useCallback(async (id, file) => {
    setTPreviews(prev => ({ ...prev, [id]: { loading: true, dataUrl: null } }))
    try {
      const fd = new FormData(); fd.append('file', file)
      const ctrl = new AbortController()
      const tid = setTimeout(() => ctrl.abort(), 20_000)
      const res = await fetch('/api/convert-preview', { method: 'POST', body: fd, signal: ctrl.signal })
      clearTimeout(tid)
      if (!res.ok) throw new Error('preview failed')
      const url = await renderFirstPage(new Uint8Array(await res.arrayBuffer()), 120)
      setTPreviews(prev => ({ ...prev, [id]: { loading: false, dataUrl: url } }))
    } catch {
      setTPreviews(prev => ({ ...prev, [id]: { loading: false, dataUrl: null } }))
    }
  }, [])

  // ── В PDF: file management ────────────────────────────────────────────────
  const tAddFiles = useCallback((rawFiles) => {
    const next = [], unsupported = []
    for (const f of rawFiles) {
      const ext = getExt(f.name)
      if (!OFFICE_EXTS.has(ext) && !IMAGE_EXTS.has(ext) && !SVG_EXT.has(ext) && !EML_EXT.has(ext)) {
        unsupported.push(f.name); continue
      }
      if (f.size > MAX_MB * 1024 * 1024) continue
      // isImage = true → client-side canvas conversion; false → backend (/api/convert)
      // SVG intentionally excluded from isImage so it goes via the backend
      const isImage = IMAGE_EXTS.has(ext)
      const id = makeId()
      next.push({ id, file: f, name: f.name, ext, size: f.size, isImage, thumbnailUrl: isImage ? URL.createObjectURL(f) : null, status: 'idle', progress: 0, result: null, error: null })
    }
    if (unsupported.length > 0) {
      const shown = unsupported.slice(0, 3).join(', ')
      setTUploadErr(`Непідтримуваний формат: ${shown}${unsupported.length > 3 ? ` і ще ${unsupported.length - 3}` : ''}`)
    } else { setTUploadErr(null) }
    if (next.length > 0) {
      setTItems(prev => [...prev, ...next].slice(0, MAX_FILES))
      next.forEach(item => { if (OFFICE_EXTS.has(item.ext)) fetchDocxPreview(item.id, item.file) })
    }
  }, [fetchDocxPreview])

  const tRemoveItem = useCallback((id) => {
    setTItems(prev => { const i = prev.find(x => x.id === id); if (i?.thumbnailUrl) URL.revokeObjectURL(i.thumbnailUrl); return prev.filter(x => x.id !== id) })
    setTPreviews(prev => { const n = { ...prev }; delete n[id]; return n })
  }, [])

  const tPatchItem = useCallback((id, patch) => setTItems(prev => prev.map(i => i.id === id ? { ...i, ...patch } : i)), [])

  // ── В PDF: conversion ─────────────────────────────────────────────────────
  const tConvertOne = useCallback(async (item) => {
    tPatchItem(item.id, { status: 'converting', progress: 0, error: null })
    const onProg = p => tPatchItem(item.id, { progress: p })
    try {
      let result
      if (item.isImage) {
        result = await convertImageToPdf(item.file, onProg)
      } else if (item.ext === 'html' || item.ext === 'htm') {
        result = await convertHtmlToPdf(item.file, htmlOpts, onProg)
      } else if (EML_EXT.has(item.ext)) {
        result = await convertEmlToPdf(item.file, onProg)
      } else {
        result = await convertOfficeToPdf(item.file, null, onProg)
      }
      tPatchItem(item.id, { status: 'done', progress: 100, result })
      historyService.addEntry({
        tool:  'converter',
        files: [{ name: item.name, size: item.size }],
        result: {
          status:     'success',
          outputName: item.name.replace(/\.[^.]+$/, '.pdf'),
          outputSize: result.byteLength,
        },
      })
    } catch (err) {
      if (err.malicious && err.threat) {
        setThreatAlert({ filename: item.file.name, ...err.threat })
        tPatchItem(item.id, { status: 'error', progress: 0, error: 'Шкідливий вміст' })
        historyService.addEntry({
          tool: 'converter', files: [{ name: item.name, size: item.size }],
          result: { status: 'error', errorMessage: 'Шкідливий вміст' },
        })
      } else {
        tPatchItem(item.id, { status: 'error', progress: 0, error: err.message || 'Помилка конвертації' })
        historyService.addEntry({
          tool: 'converter', files: [{ name: item.name, size: item.size }],
          result: { status: 'error', errorMessage: err.message || 'Помилка конвертації' },
        })
      }
    }
  }, [tPatchItem, htmlOpts])

  const tConvertAll = useCallback(async () => {
    const queue = tItems.filter(i => i.status === 'idle' || i.status === 'error')
    if (!queue.length) return
    setTConverting(true)
    for (const item of queue) await tConvertOne(item)
    setTConverting(false)
  }, [tItems, tConvertOne])

  const tDownloadOne = useCallback((item) => {
    if (!item.result) return
    triggerDownload(item.result, item.name.replace(/\.[^.]+$/, '.pdf'))
  }, [])

  const tDownloadZip = useCallback(async () => {
    const done = tItems.filter(i => i.status === 'done' && i.result)
    if (!done.length) return
    const { zip } = await import('fflate')
    const zipObj = {}
    done.forEach(item => { zipObj[item.name.replace(/\.[^.]+$/, '.pdf')] = [item.result, { level: 0 }] })
    const data = await new Promise((res, rej) => zip(zipObj, (err, d) => err ? rej(err) : res(d)))
    triggerDownload(data, 'converted_pdfs.zip', 'application/zip')
  }, [tItems])

  const tCombineImages = useCallback(async () => {
    const imgs = tItems.filter(i => i.isImage && i.status === 'done' && i.result)
    if (imgs.length < 2) return
    const { PDFDocument } = await import('pdf-lib')
    const combined = await PDFDocument.create()
    for (const item of imgs) {
      const src = await PDFDocument.load(item.result)
      const [p] = await combined.copyPages(src, [0])
      combined.addPage(p)
    }
    triggerDownload(await combined.save(), 'combined_images.pdf')
  }, [tItems])

  // ── З PDF →: file management ──────────────────────────────────────────────
  const fAddFiles = useCallback((rawFiles) => {
    const next = [], nonPdf = [], oversized = []
    for (const f of rawFiles) {
      const isPdf = f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
      if (!isPdf) { nonPdf.push(f.name); continue }
      if (f.size > MAX_MB * 1024 * 1024) { oversized.push(f.name); continue }
      next.push({ id: makeId(), file: f, name: f.name, size: f.size, status: 'idle', progress: 0, result: null, error: null, validation: { status: 'validating', message: null } })
    }

    // Files beyond MAX_FILES were previously dropped silently by slice() below —
    // now we surface exactly what got skipped and why, mirroring tAddFiles' tUploadErr.
    const room     = Math.max(0, MAX_FILES - fItems.length)
    const overflow = next.length - room
    const accepted = next.slice(0, room)

    const msgs = []
    if (nonPdf.length)    msgs.push(`Не PDF: ${nonPdf.slice(0, 3).join(', ')}${nonPdf.length > 3 ? ` і ще ${nonPdf.length - 3}` : ''}`)
    if (oversized.length) msgs.push(`Завеликі (>${MAX_MB} МБ): ${oversized.slice(0, 3).join(', ')}${oversized.length > 3 ? ` і ще ${oversized.length - 3}` : ''}`)
    if (overflow > 0)     msgs.push(`Досягнуто ліміту ${MAX_FILES} файлів — ${overflow} файл(ів) не додано`)
    setFUploadErr(msgs.length ? msgs.join(' • ') : null)

    if (!accepted.length) return
    setFItems(prev => [...prev, ...accepted])
    if (ctxAddFiles) ctxAddFiles(accepted.map(n => n.file))
    accepted.forEach(entry => validatePdf(entry.file).then(result => setFItems(prev => prev.map(i => i.id === entry.id ? { ...i, validation: result } : i))))
    // Trigger AI analysis for each uploaded file
    accepted.forEach(entry => {
      setFAnalyzing(prev => ({ ...prev, [entry.id]: true }))
      analyzeDocumentAI(entry.file)
        .then(result => setFAnalysis(prev => ({ ...prev, [entry.id]: result })))
        .catch(() => {})
        .finally(() => setFAnalyzing(prev => ({ ...prev, [entry.id]: false })))
    })
  }, [ctxAddFiles, fItems.length])

  const fRemoveItem = useCallback((id) => {
    setFItems(prev => prev.filter(i => i.id !== id))
    setFAnalysis(prev => { const n = { ...prev }; delete n[id]; return n })
    setFAnalyzing(prev => { const n = { ...prev }; delete n[id]; return n })
  }, [])
  const fRemoveErrors = useCallback(() => setFItems(prev => prev.filter(i => i.validation?.status !== 'error')), [])
  const fPatchItem = useCallback((id, patch) => setFItems(prev => prev.map(i => i.id === id ? { ...i, ...patch } : i)), [])

  const fOpenPreview = useCallback(async (item) => {
    setFPreviewLoad(true)
    try { setFPreview({ name: item.name, pdfBytes: new Uint8Array(await item.file.arrayBuffer()) }) }
    finally { setFPreviewLoad(false) }
  }, [])

  // ── З PDF →: conversion ───────────────────────────────────────────────────
  const fConvertOne = useCallback(async (item) => {
    fPatchItem(item.id, { status: 'converting', progress: 0, error: null })
    const onProg = p => fPatchItem(item.id, { progress: p })
    const analysis = fAnalysis[item.id]
    const score = analysis?.complexityScore ?? 3
    const convMode = fOutputFmt === 'xlsx' ? 'xlsx'
      : fOutputFmt === 'txt'  ? 'txt'
      : score >= 8            ? 'full-ai'
      : score >= 5            ? 'ai-assisted'
      : 'standard'

    try {
      let result, aiMode = null

      if (convMode === 'xlsx') {
        setFConvSteps(['📊 Вилучаю таблиці…', '🤖 AI-обробка…', '✅ Готово'])
        setFCurrentStep(1); onProg(20)
        const { xlsx, warning } = await aiExtractTablesXlsx(item.file)
        setFCurrentStep(2); onProg(80)
        if (!xlsx) throw new Error(warning || 'Не вдалося згенерувати XLSX')
        setFCurrentStep(3); onProg(100)
        result = xlsx; aiMode = 'full-ai'

      } else if (convMode === 'txt') {
        setFConvSteps(['📄 Читаю текст…', '✨ AI-очищення…', '✅ Готово'])
        setFCurrentStep(1); onProg(20)
        const doc = await pdfjsLib.getDocument({ data: new Uint8Array(await item.file.arrayBuffer()) }).promise
        let rawText = ''
        for (let p = 1; p <= doc.numPages; p++) {
          const page = await doc.getPage(p)
          const content = await page.getTextContent()
          rawText += content.items.map(i => i.str).join(' ') + '\n'
        }
        onProg(50); setFCurrentStep(2)
        const cleaned = await aiCleanText(rawText)
        setFCurrentStep(3); onProg(100)
        result = new TextEncoder().encode(cleaned); aiMode = 'ai-assisted'

      } else if (convMode === 'full-ai') {
        setFConvSteps(['🖼 Рендер сторінок…', '🤖 AI-реконструкція…', '✅ Готово'])
        setFCurrentStep(1); onProg(10)
        const text = await aiReconstructPages(item.file, (page, total) => {
          setFCurrentStep(2)
          onProg(10 + Math.round(page / total * 80))
        })
        setFCurrentStep(3); onProg(100)
        result = new TextEncoder().encode(text); aiMode = 'full-ai'

      } else if (convMode === 'ai-assisted') {
        setFConvSteps(['📄 Конвертую…', '✨ AI-очищення…', '✅ Готово'])
        setFCurrentStep(1)
        let rawResult
        if (fOutputFmt === 'html') {
          rawResult = await convertPdfToHtml(item.file, { ...fHtmlOpts, ocrLangs: fOcrLangs }, onProg)
          setFCurrentStep(2)
          const cleaned = await aiCleanText(new TextDecoder().decode(rawResult))
          result = new TextEncoder().encode(cleaned)
        } else {
          rawResult = await convertPdfToDocx(item.file, { ocrMode: fOcrMode, langs: fOcrLangs, engine: fEngine }, onProg)
          result = rawResult
        }
        setFCurrentStep(3); onProg(100); aiMode = 'ai-assisted'

      } else {
        setFConvSteps(['📄 Конвертую…', '✅ Готово'])
        setFCurrentStep(1)
        if (fOutputFmt === 'html') {
          result = await convertPdfToHtml(item.file, { ...fHtmlOpts, ocrLangs: fOcrLangs }, onProg)
        } else {
          result = await convertPdfToDocx(item.file, { ocrMode: fOcrMode, langs: fOcrLangs, engine: fEngine }, onProg)
        }
        setFCurrentStep(2); onProg(100)
      }

      fPatchItem(item.id, { status: 'done', progress: 100, result })
      setFConvSteps([]); setFCurrentStep(0)

      // Save to history
      const histEntry = { filename: item.name, format: fOutputFmt, aiMode }
      const newHistory = addConvHistory(histEntry)
      setConvHistory(newHistory)
      setSessionResultFiles(prev => ({ ...prev, [newHistory[0].id]: result }))
      historyService.addEntry({
        tool:  'converter',
        files: [{ name: item.name, size: item.size }],
        result: {
          status:     'success',
          outputName: item.name.replace(/\.pdf$/i, '.' + fOutputFmt),
          outputSize: result.byteLength,
        },
        settings: { format: fOutputFmt, aiMode },
      })

    } catch (err) {
      setFConvSteps([]); setFCurrentStep(0)
      if (err.malicious && err.threat) {
        setThreatAlert({ filename: item.file.name, ...err.threat })
        fPatchItem(item.id, { status: 'error', progress: 0, error: 'Шкідливий вміст' })
        historyService.addEntry({
          tool: 'converter', files: [{ name: item.name, size: item.size }],
          result: { status: 'error', errorMessage: 'Шкідливий вміст' },
        })
      } else {
        fPatchItem(item.id, { status: 'error', progress: 0, error: err.message || 'Помилка конвертації' })
        historyService.addEntry({
          tool: 'converter', files: [{ name: item.name, size: item.size }],
          result: { status: 'error', errorMessage: err.message || 'Помилка конвертації' },
        })
      }
    }
  }, [fPatchItem, fOcrMode, fOcrLangs, fEngine, fOutputFmt, fHtmlOpts, fAnalysis])

  const fConvertAll = useCallback(async () => {
    const queue = fItems.filter(i => (i.status === 'idle' || i.status === 'error') && i.validation?.status !== 'error')
    if (!queue.length) return
    setFConverting(true)
    for (const item of queue) await fConvertOne(item)
    setFConverting(false)
  }, [fItems, fConvertOne])

  const fExtMap = { html: '.html', xlsx: '.xlsx', txt: '.txt', docx: '.docx' }
  const fMimeMap = {
    html: 'text/html; charset=utf-8',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    txt:  'text/plain; charset=utf-8',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  }

  const fDownloadOne = useCallback((item) => {
    if (!item.result) return
    const ext  = fExtMap[fOutputFmt]  || '.docx'
    const mime = fMimeMap[fOutputFmt] || fMimeMap.docx
    triggerDownload(item.result, item.name.replace(/\.pdf$/i, ext), mime)
  }, [fOutputFmt]) // eslint-disable-line react-hooks/exhaustive-deps

  const fDownloadZip = useCallback(async () => {
    const done = fItems.filter(i => i.status === 'done' && i.result)
    if (!done.length) return
    const { zip } = await import('fflate')
    const ext = fExtMap[fOutputFmt] || '.docx'
    const zipObj = {}
    done.forEach(item => { zipObj[item.name.replace(/\.pdf$/i, ext)] = [item.result, { level: 0 }] })
    const data = await new Promise((res, rej) => zip(zipObj, (err, d) => err ? rej(err) : res(d)))
    triggerDownload(data, `converted_${fOutputFmt}.zip`, 'application/zip')
  }, [fItems, fOutputFmt]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Derived ───────────────────────────────────────────────────────────────

  const tDoneItems    = tItems.filter(i => i.status === 'done')
  const tIdleItems    = tItems.filter(i => i.status === 'idle' || i.status === 'error')
  const tDoneImgItems = tDoneItems.filter(i => i.isImage)
  const tCanConvert   = tIdleItems.length > 0 && !tConverting
  const tHasHtml      = tItems.some(i => i.ext === 'html' || i.ext === 'htm')
  const fDoneItems  = fItems.filter(i => i.status === 'done')
  const fIdleItems  = fItems.filter(i => (i.status === 'idle' || i.status === 'error') && i.validation?.status !== 'error')
  const fHasErrors  = fItems.some(i => i.validation?.status === 'error')
  const fErrCount   = fItems.filter(i => i.validation?.status === 'error').length
  const fCanConvert = fIdleItems.length > 0 && !fConverting

  const fFmtLabel = OUTPUT_FORMATS.find(f => f.key === fOutputFmt)?.label ?? 'DOCX'

  const subtitle = mode === 'to-pdf'
    ? 'Word, Excel, HTML та зображення → PDF'
    : 'PDF → Word (.docx)'

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="card">

      {/* ── Threat alert banner ── */}
      {threatAlert && (
        <div className="threat-banner" role="alert">
          <div className="threat-banner-icon">🛡</div>
          <div className="threat-banner-body">
            <div className="threat-banner-title">
              Шкідливий вміст у файлі «{threatAlert.filename}»
            </div>
            <ul className="threat-banner-list">
              {(threatAlert.threats || []).map((t, i) => (
                <li key={i}>{t.description}</li>
              ))}
            </ul>
          </div>
          <button className="threat-banner-close" onClick={() => setThreatAlert(null)} aria-label="Закрити">✕</button>
        </div>
      )}

      {/* ── Header ── */}
      <div className="card-header">
        <div className="card-header-text" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="card-h1">Конвертер PDF</div>
            <div className="card-subtitle">{subtitle}</div>
          </div>
          <PillToggle mode={mode} onChange={setMode} />
        </div>
      </div>

      {/* ══════════════════════ В PDF ══════════════════════════════════════ */}

      {mode === 'to-pdf' && (
        <>
          {/* Drop zone */}
          <div className="card-section">
            <FileDropZone
              onFilesAdded={tAddFiles}
              accept=".doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.bmp,.webp,.tiff,.tif,.svg,.html,.htm,.eml,image/*"
              disabled={tConverting}
              tags={[]}
            />
            <FormatBadges formats={TO_PDF_BADGES} />
            {tUploadErr && (
              <div className="conv-upload-err">
                <span>⚠ {tUploadErr}</span>
                <button onClick={() => setTUploadErr(null)}>×</button>
              </div>
            )}
          </div>

          {/* File list */}
          {tItems.length > 0 && (
            <div className="card-section">
              <div className="section-heading" style={{ marginBottom: 10 }}>
                Файли ({tItems.length}{tItems.length === MAX_FILES ? ` / макс. ${MAX_FILES}` : ''})
              </div>
              <div className="conv-list">
                {tItems.map(item => {
                  const preview  = tPreviews[item.id]
                  const showPrev = OFFICE_EXTS.has(item.ext)
                  return (
                    <div key={item.id}
                      className={`conv-row${item.status === 'error' ? ' conv-row-err' : item.status === 'done' ? ' conv-row-done' : ''}`}
                    >
                      {/* Office thumbnail */}
                      {showPrev && (
                        <div className="conv-thumb-wrap">
                          {preview?.loading && <div className="conv-thumb-spinner"><span className="conv-thumb-spin"/></div>}
                          {preview?.dataUrl && !preview.loading && <img src={preview.dataUrl} alt="preview" className="conv-thumb"/>}
                          {!preview?.loading && !preview?.dataUrl && <div className="conv-thumb-doc-icon">{item.ext === 'html' || item.ext === 'htm' ? '🌐' : item.ext === 'docx' || item.ext === 'doc' ? '📄' : '📊'}</div>}
                        </div>
                      )}
                      {/* Image thumbnail */}
                      {item.isImage && item.thumbnailUrl && (
                        <div className="conv-thumb-wrap"><img src={item.thumbnailUrl} alt={item.name} className="conv-thumb"/></div>
                      )}
                      {/* Green format badge */}
                      <span className="conv-badge" style={{ color: 'var(--green-mid)', background: 'var(--green-glow2)' }}>
                        {item.ext.toUpperCase()}
                      </span>
                      {/* Info */}
                      <div className="conv-info">
                        <div className="conv-name" title={item.name}>{item.name}</div>
                        <div className="conv-meta">
                          {formatSize(item.size)}
                          {item.status === 'done'       && <span className="conv-status-tag conv-tag-done">✓ PDF готовий</span>}
                          {item.status === 'idle'       && <span className="conv-status-tag conv-tag-idle">Очікує</span>}
                          {item.status === 'converting' && <span className="conv-status-tag conv-tag-conv">{item.progress}%</span>}
                          {item.status === 'error' && <span className="conv-status-tag conv-tag-err">Помилка</span>}
                        </div>
                        {item.status === 'converting' && <div className="conv-prog-track"><div className="conv-prog-fill" style={{ width: `${item.progress}%` }}/></div>}
                        {item.status === 'error' && item.error && (
                          <div className="conv-err-text">
                            {item.error}
                          </div>
                        )}
                      </div>
                      {/* Actions */}
                      <div className="conv-btns">
                        {item.status === 'done' && (
                          <>
                            <button className="conv-preview-btn" onClick={() => setTPreview(item)} title="Переглянути PDF" aria-label="Переглянути PDF">👁</button>
                            <button className="conv-dl-btn" onClick={() => tDownloadOne(item)} title="Завантажити PDF">↓ PDF</button>
                          </>
                        )}
                        <button className="conv-rm-btn" onClick={() => tRemoveItem(item.id)} disabled={item.status === 'converting'} title="Видалити" aria-label="Видалити">×</button>
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* HTML conversion options — shown when HTML/HTM files are present */}
              {tHasHtml && (
                <div style={{ marginTop: 12 }}>
                  <button
                    className="conv-settings-toggle"
                    onClick={() => setShowHtmlOpts(s => !s)}
                  >
                    <span className="conv-settings-icon">⚙</span>
                    Налаштування HTML → PDF
                    {(htmlOpts.pageNumbers || htmlOpts.headerText || htmlOpts.footerText || htmlOpts.marginPreset !== 'normal' || htmlOpts.pageSize !== 'A4' || htmlOpts.orientation !== 'portrait') && (
                      <span className="conv-settings-badge">●</span>
                    )}
                    <span style={{ marginLeft: 'auto', opacity: 0.5, fontSize: 11 }}>{showHtmlOpts ? '▲' : '▼'}</span>
                  </button>

                  {showHtmlOpts && (
                    <div className="conv-settings-panel">

                      {/* Page size + orientation */}
                      <div className="conv-settings-row" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                        <div>
                          <div className="conv-settings-label">Формат сторінки</div>
                          <select className="conv-settings-select" value={htmlOpts.pageSize} onChange={e => setHtmlOpts(o => ({ ...o, pageSize: e.target.value }))}>
                            <option value="A4">A4 (210 × 297 мм)</option>
                            <option value="Letter">Letter (216 × 279 мм)</option>
                            <option value="Legal">Legal (216 × 356 мм)</option>
                            <option value="A3">A3 (297 × 420 мм)</option>
                          </select>
                        </div>
                        <div>
                          <div className="conv-settings-label">Орієнтація</div>
                          <select className="conv-settings-select" value={htmlOpts.orientation} onChange={e => setHtmlOpts(o => ({ ...o, orientation: e.target.value }))}>
                            <option value="portrait">Книжна (portrait)</option>
                            <option value="landscape">Альбомна (landscape)</option>
                          </select>
                        </div>
                      </div>

                      {/* Margins */}
                      <div className="conv-settings-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                        <div className="conv-settings-label">Поля сторінки</div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
                          {[
                            { key: 'normal', label: 'Звичайні', sub: '20 / 25 мм' },
                            { key: 'narrow', label: 'Вузькі',   sub: '12 мм' },
                            { key: 'wide',   label: 'Широкі',   sub: '25 / 38 мм' },
                            { key: 'none',   label: 'Без полів', sub: '0 мм' },
                          ].map(({ key, label, sub }) => (
                            <button
                              key={key}
                              onClick={() => setHtmlOpts(o => ({ ...o, marginPreset: key }))}
                              style={{
                                padding: '8px 6px',
                                borderRadius: 8,
                                border: `1.5px solid ${htmlOpts.marginPreset === key ? 'var(--green)' : 'var(--border)'}`,
                                background: htmlOpts.marginPreset === key ? 'var(--green-glow2)' : 'var(--surface)',
                                cursor: 'pointer',
                                fontSize: 12,
                                fontFamily: 'inherit',
                                fontWeight: htmlOpts.marginPreset === key ? 600 : 400,
                                color: htmlOpts.marginPreset === key ? 'var(--green)' : 'var(--text)',
                                textAlign: 'center',
                                lineHeight: 1.4,
                                transition: 'border-color 0.15s, background 0.15s',
                              }}
                            >
                              <div>{label}</div>
                              <div style={{ fontSize: 10, opacity: 0.65, marginTop: 2 }}>{sub}</div>
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Page numbers */}
                      <div className="conv-settings-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                          <input
                            type="checkbox"
                            checked={htmlOpts.pageNumbers}
                            onChange={e => setHtmlOpts(o => ({ ...o, pageNumbers: e.target.checked }))}
                            className="conv-ocr-checkbox"
                          />
                          <span>
                            <strong style={{ fontSize: 13 }}>Нумерація сторінок</strong>
                            <span className="conv-settings-hint">номер у нижньому колонтитулі</span>
                          </span>
                        </label>
                      </div>

                      {/* Header / Footer text */}
                      <div className="conv-settings-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <div>
                          <div className="conv-settings-label">Верхній колонтитул</div>
                          <input
                            type="text"
                            placeholder="Текст у верхньому полі (необов'язково)"
                            value={htmlOpts.headerText}
                            onChange={e => setHtmlOpts(o => ({ ...o, headerText: e.target.value }))}
                            maxLength={120}
                            style={{
                              width: '100%', boxSizing: 'border-box',
                              height: 36, padding: '0 12px',
                              borderRadius: 8, border: '1px solid var(--border)',
                              background: 'var(--surface)', color: 'var(--text)',
                              fontSize: 13, fontFamily: 'inherit',
                              outline: 'none',
                            }}
                          />
                        </div>
                        <div>
                          <div className="conv-settings-label">Нижній колонтитул</div>
                          <input
                            type="text"
                            placeholder="Текст у нижньому полі (необов'язково)"
                            value={htmlOpts.footerText}
                            onChange={e => setHtmlOpts(o => ({ ...o, footerText: e.target.value }))}
                            maxLength={120}
                            style={{
                              width: '100%', boxSizing: 'border-box',
                              height: 36, padding: '0 12px',
                              borderRadius: 8, border: '1px solid var(--border)',
                              background: 'var(--surface)', color: 'var(--text)',
                              fontSize: 13, fontFamily: 'inherit',
                              outline: 'none',
                            }}
                          />
                        </div>
                      </div>

                    </div>
                  )}
                </div>
              )}

              <div className="pages-actions" style={{ marginTop: 16 }}>
                {tDoneImgItems.length >= 2 && (
                  <button className="btn-preview" onClick={tCombineImages}>🖼 Об'єднати {tDoneImgItems.length} зображень → PDF</button>
                )}
                {tDoneItems.length > 1  && <button className="btn-preview" onClick={tDownloadZip}>↓ ZIP ({tDoneItems.length} файли)</button>}
                {tDoneItems.length === 1 && <button className="btn-preview" onClick={() => tDownloadOne(tDoneItems[0])}>↓ Завантажити PDF</button>}
                <button className="btn-merge" onClick={tConvertAll} disabled={!tCanConvert}>
                  {tConverting ? 'Конвертація…' : `Конвертувати в PDF${tIdleItems.length > 0 ? ` (${tIdleItems.length})` : ''}`}
                </button>
              </div>
            </div>
          )}

          {/* PDF preview modal */}
          {tPreview && (
            <PDFViewerModal
              pdfBytes={tPreview.result}
              title={tPreview.name.replace(/\.[^.]+$/, '.pdf')}
              subtitle={`Сконвертовано з «${tPreview.name}» — так файл буде надруковано`}
              onClose={() => setTPreview(null)}
              onDownload={() => { tDownloadOne(tPreview); setTPreview(null) }}
              downloadLabel="Завантажити PDF"
            />
          )}

          {/* Post-action */}
          {tItems.some(i => i.status === 'done' && i.result) && onSwitchTool && (() => {
            const done     = tItems.filter(i => i.status === 'done' && i.result)
            const selected = done.length === 1 ? done[0] : (done[tSelectedDoneIdx] || null)
            return (
              <div className="card-section">
                {done.length > 1 && (
                  <div className="split-pipeline-pick">
                    <div className="split-pipeline-pick-title">
                      Який файл передати далі?
                    </div>
                    <div className="split-pipeline-pick-list">
                      {done.map((item, i) => (
                        <button
                          key={item.id}
                          className={`split-pipeline-pick-btn${tSelectedDoneIdx === i ? ' selected' : ''}`}
                          onClick={() => setTSelectedDoneIdx(i)}
                          type="button"
                        >
                          <span className="split-pipeline-pick-num">{i + 1}</span>
                          <span className="split-pipeline-pick-name" title={item.name}>{item.name.replace(/\.[^.]+$/, '.pdf')}</span>
                          <span className="split-pipeline-pick-meta">{formatSize(item.result.byteLength)}</span>
                          {tSelectedDoneIdx === i && (
                            <span className="split-pipeline-pick-check">✓</span>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <PostActionBlock
                  onGoHome={() => onSwitchTool('home')}
                  requireSelection={done.length > 1 && !selected}
                  getResultFile={selected ? async () => new File([selected.result], selected.name.replace(/\.[^.]+$/, '.pdf'), { type: 'application/pdf' }) : undefined}
                  resultInfo={selected ? { name: selected.name.replace(/\.[^.]+$/, '.pdf'), size: selected.result.byteLength, sourceLabel: 'Конвертація' } : undefined}
                />
              </div>
            )
          })()}
        </>
      )}

      {/* ══════════════════════ З PDF → ════════════════════════════════════ */}

      {mode === 'from-pdf' && (
        <>
          {/* Drop zone */}
          <div className="card-section">
            <FileDropZone onFilesAdded={fAddFiles} accept=".pdf" disabled={fConverting} tags={[]} />
            <FormatBadges formats={['PDF']} />
            {fUploadErr && (
              <div className="conv-upload-err">
                <span>⚠ {fUploadErr}</span>
                <button onClick={() => setFUploadErr(null)}>×</button>
              </div>
            )}
          </div>

          {/* Output format selector */}
          <div className="card-section" style={{ paddingTop: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="conv-settings-label" style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                Формат виводу
              </div>
              <select
                className="conv-settings-select"
                value={fOutputFmt}
                onChange={e => setFOutputFmt(e.target.value)}
              >
                {OUTPUT_FORMATS.map(f => (
                  <option key={f.key} value={f.key} disabled={!f.available}>
                    {f.label}{!f.available ? ' — незабаром' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Export settings */}
          <div className="card-section" style={{ paddingTop: 0 }}>
            <button
              className="conv-settings-toggle"
              onClick={() => setFShowSettings(s => !s)}
            >
              <span className="conv-settings-icon">⚙</span>
              {fOutputFmt === 'html' ? 'Налаштування HTML' : 'Налаштування експорту'}
              {(
                (fOutputFmt !== 'html' && (fOcrMode || fEngine !== 'auto')) ||
                (fOutputFmt === 'html' && (
                  fHtmlOpts.ocr ||
                  fHtmlOpts.imageQuality !== 85 ||
                  (fHtmlOpts.mode === 'precise' && (fHtmlOpts.dpi !== 144 || fHtmlOpts.bgFormat !== 'png')) ||
                  (fHtmlOpts.mode !== 'precise' && (!fHtmlOpts.embedImages || fHtmlOpts.embedFonts || !fHtmlOpts.preserveLinks || !fHtmlOpts.preserveTables))
                ))
              ) && <span className="conv-settings-badge">●</span>}
              <span style={{ marginLeft: 'auto', opacity: 0.5, fontSize: 11 }}>{fShowSettings ? '▲' : '▼'}</span>
            </button>

            {fShowSettings && (
              <div className="conv-settings-panel">

                {/* ── DOCX settings ── */}
                {fOutputFmt !== 'html' && (
                  <>
                    <div className="conv-settings-row">
                      <div className="conv-settings-label">
                        Метод конвертації
                        <span className="conv-settings-hint">авто — оптимальний вибір для кожного файлу</span>
                      </div>
                      <select
                        className="conv-settings-select"
                        value={fEngine}
                        onChange={e => {
                          const v = e.target.value
                          setFEngine(v)
                          if (v === 'ocrmypdf' || v === 'tesseract' || v === 'easyocr') setFOcrMode(true)
                          if (v === 'pdf2docx') setFOcrMode(false)
                        }}
                      >
                        <option value="auto">Авто (рекомендовано)</option>
                        <option value="pdf2docx">pdf2docx — текстовий PDF, кращий макет</option>
                        <option value="ocrmypdf">OCRmyPDF → pdf2docx — скан, висока якість</option>
                        <option value="tesseract">Tesseract — скан, швидко</option>
                        <option value="easyocr">EasyOCR — поганий скан / низька якість</option>
                      </select>
                    </div>

                    <div className="conv-settings-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                      <div className="conv-ocr-panel" style={{ padding: 0 }}>
                        <label className="conv-ocr-main-label">
                          <input type="checkbox" checked={fOcrMode}
                            onChange={e => setFOcrMode(e.target.checked)}
                            className="conv-ocr-checkbox" disabled={fEngine === 'pdf2docx'} />
                          <span>
                            <strong>Відсканований PDF (OCR)</strong>
                            <span className="conv-settings-hint">для документів без текстового шару</span>
                          </span>
                        </label>
                        {fOcrMode && (
                          <div className="conv-ocr-langs">
                            <span className="docx-editor-section-label">Мови розпізнавання:</span>
                            <div className="conv-ocr-lang-list">
                              {OCR_LANGS.map(({ code, label }) => (
                                <label key={code} className="conv-ocr-lang-item">
                                  <input type="checkbox" checked={fOcrLangs.includes(code)}
                                    onChange={e => setFOcrLangs(prev =>
                                      e.target.checked ? [...prev, code] : prev.filter(l => l !== code)
                                    )} />
                                  {label}
                                </label>
                              ))}
                            </div>
                            {fOcrLangs.length === 0 && (
                              <div className="conv-err-text" style={{ marginTop: 6 }}>Оберіть принаймні одну мову</div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}

                {/* ── HTML settings ── */}
                {fOutputFmt === 'html' && (
                  <>
                    {/* Conversion mode */}
                    <div className="conv-settings-row">
                      <div className="conv-settings-label">Режим конвертації</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                        {[
                          { key: 'precise',  label: 'Точна копія',  desc: 'pixel-perfect, абсолютне позиціонування' },
                          { key: 'adaptive', label: 'Адаптивний',   desc: 'flow-layout, responsive для веб' },
                          { key: 'semantic', label: 'Семантичний',  desc: 'чистий HTML5 з <h1–h6>, <article>' },
                        ].map(({ key, label, desc }) => (
                          <label key={key} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer' }}>
                            <input type="radio" name="html-mode" value={key}
                              checked={fHtmlOpts.mode === key}
                              onChange={() => setFHtmlOpts(o => ({ ...o, mode: key }))}
                              className="conv-ocr-checkbox" style={{ marginTop: 2 }} />
                            <span>
                              <strong style={{ fontSize: 13 }}>{label}</strong>
                              <span className="conv-settings-hint">{desc}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>

                    {/* DPI + bg format — only relevant for precise mode */}
                    {fHtmlOpts.mode === 'precise' && (
                      <div className="conv-settings-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                          <div>
                            <div className="conv-settings-label">Якість рендеру</div>
                            <select className="conv-settings-select" value={fHtmlOpts.dpi}
                              onChange={e => setFHtmlOpts(o => ({ ...o, dpi: Number(e.target.value) }))}>
                              <option value={96}>Стандартна (96 DPI)</option>
                              <option value={144}>Висока (144 DPI)</option>
                              <option value={200}>Максимальна (200 DPI)</option>
                            </select>
                          </div>
                          <div>
                            <div className="conv-settings-label">Формат фону</div>
                            <select className="conv-settings-select" value={fHtmlOpts.bgFormat}
                              onChange={e => setFHtmlOpts(o => ({ ...o, bgFormat: e.target.value }))}>
                              <option value="png">PNG — точно, більший файл</option>
                              <option value="jpg">JPEG — менший файл, стиснення</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* JPEG quality slider — shown only when bg=jpg in precise mode,
                        or always for adaptive/semantic (inline images) */}
                    {(fHtmlOpts.bgFormat === 'jpg' && fHtmlOpts.mode === 'precise') || fHtmlOpts.mode !== 'precise' ? (
                      <div className="conv-settings-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                        <div className="conv-settings-label">
                          Якість зображень: <strong>{fHtmlOpts.imageQuality}%</strong>
                        </div>
                        <input type="range" min={50} max={100} step={5}
                          value={fHtmlOpts.imageQuality}
                          onChange={e => setFHtmlOpts(o => ({ ...o, imageQuality: Number(e.target.value) }))}
                          style={{ width: '100%', marginTop: 8, accentColor: 'var(--green)' }} />
                      </div>
                    ) : null}

                    {/* Embedding options — adaptive/semantic only (precise mode already embeds everything) */}
                    {fHtmlOpts.mode !== 'precise' && (
                    <div className="conv-settings-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                      <div className="conv-settings-label">Вбудовування ресурсів</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                        {[
                          { key: 'embedImages',    label: 'Вбудувати зображення (base64)', desc: 'один HTML-файл без залежностей' },
                          { key: 'embedFonts',     label: 'Вбудувати шрифти',             desc: '@font-face з base64' },
                          { key: 'preserveLinks',  label: 'Зберігати гіперпосилання',     desc: '<a href="…">' },
                          { key: 'preserveTables', label: 'Таблиці як <table>',           desc: 'pdfplumber детектор' },
                        ].map(({ key, label, desc }) => (
                          <label key={key} style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                            <input type="checkbox" className="conv-ocr-checkbox"
                              checked={fHtmlOpts[key]}
                              onChange={e => setFHtmlOpts(o => ({ ...o, [key]: e.target.checked }))} />
                            <span>
                              <strong style={{ fontSize: 13 }}>{label}</strong>
                              <span className="conv-settings-hint">{desc}</span>
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>
                    )}

                    {/* Links preserve — shown in precise mode too */}
                    {fHtmlOpts.mode === 'precise' && (
                      <div className="conv-settings-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                          <input type="checkbox" className="conv-ocr-checkbox"
                            checked={fHtmlOpts.preserveLinks}
                            onChange={e => setFHtmlOpts(o => ({ ...o, preserveLinks: e.target.checked }))} />
                          <span>
                            <strong style={{ fontSize: 13 }}>Зберігати гіперпосилання</strong>
                            <span className="conv-settings-hint">{'<a>'} поверх растрового шару</span>
                          </span>
                        </label>
                      </div>
                    )}

                    {/* OCR for HTML */}
                    <div className="conv-settings-row" style={{ borderTop: '1px solid var(--border)', paddingTop: 12 }}>
                      <div className="conv-ocr-panel" style={{ padding: 0 }}>
                        <label className="conv-ocr-main-label">
                          <input type="checkbox" className="conv-ocr-checkbox"
                            checked={fHtmlOpts.ocr}
                            onChange={e => setFHtmlOpts(o => ({ ...o, ocr: e.target.checked }))} />
                          <span>
                            <strong>OCR для сканованих PDF</strong>
                            <span className="conv-settings-hint">Tesseract, мови обираються нижче</span>
                          </span>
                        </label>
                        {fHtmlOpts.ocr && (
                          <div className="conv-ocr-langs">
                            <span className="docx-editor-section-label">Мови розпізнавання:</span>
                            <div className="conv-ocr-lang-list">
                              {OCR_LANGS.map(({ code, label }) => (
                                <label key={code} className="conv-ocr-lang-item">
                                  <input type="checkbox" checked={fOcrLangs.includes(code)}
                                    onChange={e => setFOcrLangs(prev =>
                                      e.target.checked ? [...prev, code] : prev.filter(l => l !== code)
                                    )} />
                                  {label}
                                </label>
                              ))}
                            </div>
                            {fOcrLangs.length === 0 && (
                              <div className="conv-err-text" style={{ marginTop: 6 }}>Оберіть принаймні одну мову</div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </>
                )}

              </div>
            )}
          </div>

          {/* File list */}
          {fItems.length > 0 && (
            <div className="card-section">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <div className="section-heading" style={{ marginBottom: 0 }}>
                  Файли ({fItems.length}{fItems.length === MAX_FILES ? ` / макс. ${MAX_FILES}` : ''})
                </div>
                {fHasErrors && (
                  <button className="btn-remove-errors" onClick={fRemoveErrors}>
                    Видалити пошкоджені ({fErrCount})
                  </button>
                )}
              </div>
              {fHasErrors && <div className="validation-error-banner" style={{ marginBottom: 10 }}>⚠ Пошкоджені файли буде пропущено при конвертації.</div>}

              <div className="conv-list">
                {fItems.map(item => (
                  <div key={item.id}
                    className={['conv-row',
                      item.validation?.status === 'error' ? 'conv-row-err' : '',
                      item.status === 'error' && item.validation?.status !== 'error' ? 'conv-row-err' : '',
                      item.status === 'done' ? 'conv-row-done' : '',
                    ].filter(Boolean).join(' ')}
                  >
                    {/* Green PDF badge */}
                    <span className="conv-badge" style={{ color: 'var(--green-mid)', background: 'var(--green-glow2)' }}>PDF</span>

                    {/* Info */}
                    <div className="conv-info">
                      <div className="conv-name" title={item.name} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: 1, minWidth: 0 }}>{item.name}</span>
                        <ValidationBadge validation={item.validation}/>
                      </div>
                      <AiAnalysisBadge analysis={fAnalysis[item.id]} analyzing={!!fAnalyzing[item.id]} />
                      <div className="conv-meta">
                        {formatSize(item.size)}
                        {item.validation?.status === 'validating' && <span className="conv-status-tag" style={{ color: 'var(--text-muted)' }}>Перевірка…</span>}
                        {item.status === 'done'       && <span className="conv-status-tag conv-tag-done">✓ {fFmtLabel.split(' ')[0]} готовий</span>}
                        {item.status === 'idle' && item.validation?.status !== 'validating' && (
                          <span className="conv-status-tag conv-tag-idle">{item.validation?.status === 'error' ? 'Пошкоджений' : 'Очікує'}</span>
                        )}
                        {item.status === 'converting' && <span className="conv-status-tag conv-tag-conv">{item.progress}%</span>}
                        {item.status === 'error' && item.validation?.status !== 'error' && <span className="conv-status-tag conv-tag-err">Помилка конвертації</span>}
                      </div>
                      {item.validation?.status === 'error'   && <div className="conv-err-text">{item.validation.message}</div>}
                      {item.validation?.status === 'warning' && <div className="conv-warn-text">{item.validation.message}</div>}
                      {item.status === 'converting' && <div className="conv-prog-track"><div className="conv-prog-fill" style={{ width: `${item.progress}%` }}/></div>}
                      {item.status === 'error' && item.error && item.validation?.status !== 'error' && (
                        <div className="conv-err-text">
                          {item.error}
                          <button className="conv-retry-btn" onClick={() => fConvertOne(item)}>🔄 Повторити</button>
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="conv-btns">
                      {item.validation?.status !== 'error' && (
                        <button className="conv-dl-btn" onClick={() => fOpenPreview(item)} disabled={fPreviewLoad || item.status === 'converting'} title="Переглянути PDF">
                          {fPreviewLoad ? '…' : '👁 Перегляд'}
                        </button>
                      )}
                      {item.status === 'done' && (
                        <button className="conv-dl-btn" onClick={() => fDownloadOne(item)} title={`Завантажити ${fFmtLabel}`}>
                          ↓ {fFmtLabel.split(' ')[0]}
                        </button>
                      )}
                      <button className="conv-rm-btn" onClick={() => fRemoveItem(item.id)} disabled={item.status === 'converting'} title="Видалити" aria-label="Видалити">×</button>
                    </div>
                  </div>
                ))}
              </div>

              <ConvSteps steps={fConvSteps} currentStep={fCurrentStep} estimatedSec={0} />

              <div className="pages-actions" style={{ marginTop: 16 }}>
                {fDoneItems.length > 1  && <button className="btn-preview" onClick={fDownloadZip}>↓ ZIP ({fDoneItems.length} файли)</button>}
                {fDoneItems.length === 1 && <button className="btn-preview" onClick={() => fDownloadOne(fDoneItems[0])}>↓ Завантажити {fFmtLabel}</button>}
                <button className="btn-merge" onClick={fConvertAll} disabled={!fCanConvert || ((fOutputFmt === 'html' ? fHtmlOpts.ocr : fOcrMode) && fOcrLangs.length === 0)}>
                  {fConverting ? 'Конвертація…' : `Конвертувати${fIdleItems.length > 0 ? ` (${fIdleItems.length})` : ''}`}
                </button>
              </div>
            </div>
          )}

          {/* PDF preview modal */}
          {fPreview && <PDFViewerModal pdfBytes={fPreview.pdfBytes} title={fPreview.name} onClose={() => setFPreview(null)}/>}

          {/* Post-action */}
          {fItems.some(i => i.status === 'done') && onSwitchTool && (
            <div className="card-section">
              <PostActionBlock onGoHome={() => onSwitchTool('home')} />
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default PDFConverterUnified
