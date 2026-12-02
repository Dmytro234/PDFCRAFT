import { useState, useEffect, useRef, useCallback } from 'react'
import { pdfjsLib } from '../pdfCache'
import { triggerDownload } from '../utils'
import FileDropZone from './FileDropZone'
import { ValidationBadge } from './ToolSwitcherPanel'
import PostActionBlock from './PostActionBlock'
import { validatePdf } from '../utils/validatePdf'
import { safeLoadPDF } from '../utils/pdfLoader'
import { usePdfFiles } from '../context/PdfFilesContext'
import { historyService } from '../historyService'

// ─── Constants ────────────────────────────────────────────────────────────────

const POSITIONS = [
  { id: 'tl', label: 'Зверху зліва' },
  { id: 'tc', label: 'Зверху центр' },
  { id: 'tr', label: 'Зверху справа' },
  { id: 'ml', label: 'По центру зліва' },
  { id: 'mc', label: 'По центру' },
  { id: 'mr', label: 'По центру справа' },
  { id: 'bl', label: 'Знизу зліва' },
  { id: 'bc', label: 'Знизу центр' },
  { id: 'br', label: 'Знизу справа' },
]

const FONT_OPTIONS = [
  { id: 'Helvetica',      label: 'Helvetica',       css: (sz) => `${sz}px Helvetica, Arial, sans-serif`,          style: { fontFamily: 'Helvetica, Arial, sans-serif' } },
  { id: 'Helvetica-Bold', label: 'Helvetica Bold',  css: (sz) => `bold ${sz}px Helvetica, Arial, sans-serif`,     style: { fontFamily: 'Helvetica, Arial, sans-serif', fontWeight: 700 } },
  { id: 'Times-Roman',    label: 'Times New Roman', css: (sz) => `${sz}px "Times New Roman", serif`,              style: { fontFamily: '"Times New Roman", serif' } },
  { id: 'Times-Bold',     label: 'Times Bold',      css: (sz) => `bold ${sz}px "Times New Roman", serif`,         style: { fontFamily: '"Times New Roman", serif', fontWeight: 700 } },
  { id: 'Courier',        label: 'Courier',         css: (sz) => `${sz}px "Courier New", monospace`,              style: { fontFamily: '"Courier New", monospace' } },
  { id: 'Courier-Bold',   label: 'Courier Bold',    css: (sz) => `bold ${sz}px "Courier New", monospace`,         style: { fontFamily: '"Courier New", monospace', fontWeight: 700 } },
]

const FORMAT_OPTIONS = [
  { id: '1',        label: '1',        preview: (n, t) => `${n}` },
  { id: '1/N',      label: '1/N',      preview: (n, t) => `${n}/${t}` },
  { id: 'Стор. 1',  label: 'Стор. 1',  preview: (n, t) => `Стор. ${n}` },
  { id: '- 1 -',    label: '- 1 -',    preview: (n, t) => `- ${n} -` },
]

// ─── Position button (mini SVG document with dot) ─────────────────────────────

function PosButton({ id, active, onClick }) {
  const isTop = id.startsWith('t')
  const isMid = id.startsWith('m')
  const isCtr = id.endsWith('c')
  const isLeft = id.endsWith('l')
  const dotX = isCtr ? 11 : isLeft ? 3.5 : 18.5
  const dotY = isTop ? 4.5 : isMid ? 14 : 23.5
  return (
    <button className={`pn-pos-btn${active ? ' active' : ''}`} onClick={onClick}>
      <svg viewBox="0 0 22 28" width="20" height="26" fill="none">
        <rect x="0.75" y="0.75" width="20.5" height="26.5" rx="2.25" className="pn-pos-doc" />
        <line x1="4" y1="9"  x2="18" y2="9"  stroke="currentColor" strokeWidth="1" opacity=".22"/>
        <line x1="4" y1="13" x2="18" y2="13" stroke="currentColor" strokeWidth="1" opacity=".22"/>
        <line x1="4" y1="17" x2="18" y2="17" stroke="currentColor" strokeWidth="1" opacity=".22"/>
        <circle cx={dotX} cy={dotY} r="2.8" className="pn-pos-dot" />
      </svg>
    </button>
  )
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function hexToRgb01(hex) {
  return {
    r: parseInt(hex.slice(1, 3), 16) / 255,
    g: parseInt(hex.slice(3, 5), 16) / 255,
    b: parseInt(hex.slice(5, 7), 16) / 255,
  }
}

function isValidHex(val) { return /^#[0-9a-fA-F]{6}$/.test(val) }

function getDisplayNumber(pageNum, startFrom, skipFirst) {
  if (skipFirst && pageNum === 1) return null
  return startFrom + pageNum - 1 - (skipFirst ? 1 : 0)
}

function isPageInRange(pageNum, settings) {
  if (settings.allPages) return true
  const from = settings.fromPage || 1
  const to   = settings.toPage   || Infinity
  return pageNum >= from && pageNum <= to
}

function buildText(format, displayNum, totalNumbered) {
  if (format === '1/N')     return `${displayNum}/${totalNumbered}`
  if (format === 'Стор. 1') return `Стор. ${displayNum}`
  if (format === '- 1 -')   return `- ${displayNum} -`
  return String(displayNum)
}

function getFontOption(fontId) {
  return FONT_OPTIONS.find(f => f.id === fontId) || FONT_OPTIONS[0]
}

// pdf-lib's StandardFonts (Helvetica, Times, Courier) only support WinAnsi
// encoding — formats like "Стор. 1" contain Cyrillic and would make
// font.widthOfTextAtSize()/drawText() throw "WinAnsi cannot encode ...".
function needsFallbackFont(text) {
  return /[^\x00-\xFF]/.test(text)
}

// ─── Canvas overlay drawing ───────────────────────────────────────────────────

function drawOverlay(ov, info, settings, displayNum, totalNumbered) {
  if (!ov.width || !ov.height) return
  const ctx = ov.getContext('2d')
  ctx.clearRect(0, 0, ov.width, ov.height)
  if (displayNum === null) return

  const { pdfWidth, pdfHeight, displayScale, dpr } = info
  const text = buildText(settings.format, displayNum, totalNumbered)

  ctx.save()
  ctx.scale(dpr, dpr)

  const cssFontSize = settings.fontSize * displayScale
  ctx.font         = getFontOption(settings.fontFamily).css(cssFontSize)
  ctx.fillStyle    = settings.color
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign    = 'left'

  const textW   = ctx.measureText(text).width
  const marginC = settings.margin * displayScale
  const cssW    = pdfWidth  * displayScale
  const cssH    = pdfHeight * displayScale

  let x, y
  const pos = settings.position
  if      (pos.endsWith('l')) x = marginC
  else if (pos.endsWith('c')) x = (cssW - textW) / 2
  else                        x = cssW - marginC - textW

  if      (pos.startsWith('b')) y = cssH - marginC
  else if (pos.startsWith('m')) y = cssH / 2 + cssFontSize / 2
  else                          y = marginC + cssFontSize

  ctx.fillText(text, x, y)
  ctx.restore()
}

// ─── Component ────────────────────────────────────────────────────────────────

function PDFPageNumbers({ onSwitchTool }) {
  const [pdfFile,        setPdfFile]        = useState(null)
  const [fileValidation, setFileValidation] = useState(null)
  const { addFiles: ctxAddFiles, files: ctxFiles, reportToolState } = usePdfFiles() || {}
  const [pdfBytes,     setPdfBytes]     = useState(null)
  const [doc,          setDoc]          = useState(null)
  const [resultDoc,    setResultDoc]    = useState(null)
  const [resultBytes,  setResultBytes]  = useState(null)
  const [pageCount,    setPageCount]    = useState(0)
  const [curPage,      setCurPage]      = useState(1)
  const [activeTab,    setActiveTab]    = useState('original')
  const [docLoading,   setDocLoading]   = useState(false)
  const [pageLoading,  setPageLoading]  = useState(false)
  const [canvasReady,  setCanvasReady]  = useState(false)
  const [processing,   setProcessing]   = useState(false)
  const [progress,     setProgress]     = useState(0)
  const [error,        setError]        = useState(null)
  const [recentColors, setRecentColors] = useState([])
  const [hexInput,     setHexInput]     = useState('#000000')

  const [settings, setSettings] = useState({
    position:   'bc',
    fontFamily: 'Helvetica',
    fontSize:   12,
    color:      '#000000',
    format:     '1',
    startFrom:  1,
    skipFirst:  false,
    margin:     20,
    allPages:   true,
    fromPage:   1,
    toPage:     0,
  })
  const patch = useCallback((p) => setSettings(prev => ({ ...prev, ...p })), [])

  const mainCanvasRef    = useRef(null)
  const overlayCanvasRef = useRef(null)
  const renderInfoRef    = useRef(null)
  const inputRef         = useRef(null)
  const fontMenuRef      = useRef(null)

  const [showFontMenu, setShowFontMenu] = useState(false)

  // Close font dropdown when clicking outside — a native <select> was replaced
  // here because its popup list has unreadable low-contrast option rows in
  // dark theme (native <option> styling can't be reliably themed).
  useEffect(() => {
    if (!showFontMenu) return
    const handler = (e) => {
      if (fontMenuRef.current && !fontMenuRef.current.contains(e.target))
        setShowFontMenu(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [showFontMenu])

  useEffect(() => {
    reportToolState?.('pagenums', pdfFile ? 1 : 0, resultBytes !== null)
  }, [pdfFile, resultBytes, reportToolState])

  // Sync hexInput when color changes from swatches/picker
  useEffect(() => { setHexInput(settings.color) }, [settings.color])

  // Apply color and add to recent history
  const applyColor = useCallback((hex) => {
    patch({ color: hex })
    setRecentColors(prev => [hex, ...prev.filter(c => c !== hex)].slice(0, 10))
  }, [patch])

  const handleHexChange = useCallback((val) => {
    setHexInput(val)
    if (isValidHex(val)) applyColor(val)
  }, [applyColor])

  // ── Load file ──────────────────────────────────────────────────────────────

  const loadFile = useCallback(async (file) => {
    if (!file || !file.name.toLowerCase().endsWith('.pdf')) {
      setError('Приймаються лише PDF-файли.')
      return
    }
    setError(null)
    setDocLoading(true)
    setDoc(null)
    setResultDoc(null)
    setResultBytes(null)
    setPdfFile(file)
    setFileValidation({ status: 'validating', message: null })
    setCurPage(1)
    setActiveTab('original')
    setCanvasReady(false)
    renderInfoRef.current = null
    // Register in shared context + validate
    if (ctxAddFiles) ctxAddFiles([file])
    validatePdf(file).then(result => setFileValidation(result))
    try {
      const buf   = await file.arrayBuffer()
      const bytes = new Uint8Array(buf)
      setPdfBytes(bytes)
      const d = await pdfjsLib.getDocument({ data: bytes.slice(0) }).promise
      setDoc(d)
      setPageCount(d.numPages)
      patch({ toPage: d.numPages })
    } catch {
      setError('Не вдалося відкрити PDF.')
    } finally {
      setDocLoading(false)
    }
  }, [patch, ctxAddFiles])

  // On mount: auto-load from context if available
  useEffect(() => {
    if (pdfFile || !ctxFiles || ctxFiles.length === 0) return
    loadFile(ctxFiles[0].file)
  }, []) // eslint-disable-line

  // ── Render page ────────────────────────────────────────────────────────────

  useEffect(() => {
    const sourceDoc = activeTab === 'result' ? resultDoc : doc
    if (!sourceDoc || !mainCanvasRef.current) return

    let cancelled = false
    setPageLoading(true)
    setCanvasReady(false)

    ;(async () => {
      try {
        const page  = await sourceDoc.getPage(curPage)
        if (cancelled) return

        const dpr          = Math.min(window.devicePixelRatio || 1, 2)
        const baseVP       = page.getViewport({ scale: 1 })
        const displayScale = Math.min(480 / baseVP.width, 580 / baseVP.height)
        const vp           = page.getViewport({ scale: displayScale * dpr })

        const canvas        = mainCanvasRef.current
        canvas.width        = Math.round(vp.width)
        canvas.height       = Math.round(vp.height)
        canvas.style.width  = `${Math.round(vp.width  / dpr)}px`
        canvas.style.height = `${Math.round(vp.height / dpr)}px`

        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await page.render({ canvasContext: ctx, viewport: vp }).promise
        if (cancelled) return

        const ov = overlayCanvasRef.current
        if (ov) {
          ov.width        = canvas.width
          ov.height       = canvas.height
          ov.style.width  = canvas.style.width
          ov.style.height = canvas.style.height
        }

        renderInfoRef.current = { pdfWidth: baseVP.width, pdfHeight: baseVP.height, displayScale, dpr }
        setCanvasReady(true)
      } catch {}
      if (!cancelled) setPageLoading(false)
    })()

    return () => { cancelled = true }
  }, [doc, resultDoc, activeTab, curPage])

  // ── Draw overlay ───────────────────────────────────────────────────────────

  useEffect(() => {
    if (!canvasReady || !overlayCanvasRef.current || !renderInfoRef.current) return
    const ov  = overlayCanvasRef.current
    const ctx = ov.getContext('2d')
    ctx.clearRect(0, 0, ov.width, ov.height)
    if (activeTab !== 'original') return
    if (!isPageInRange(curPage, settings)) return

    const displayNum    = getDisplayNumber(curPage, settings.startFrom, settings.skipFirst)
    const totalNumbered = pageCount - (settings.skipFirst ? 1 : 0)
    drawOverlay(ov, renderInfoRef.current, settings, displayNum, totalNumbered)
  }, [canvasReady, settings, curPage, pageCount, activeTab])

  const handleFileChange = useCallback((e) => {
    if (e.target.files[0]) loadFile(e.target.files[0])
    e.target.value = ''
  }, [loadFile])

  // ── Process ────────────────────────────────────────────────────────────────

  const handleProcess = useCallback(async () => {
    if (!pdfBytes) return
    setProcessing(true); setProgress(0); setError(null)
    try {
      const { PDFDocument, StandardFonts, rgb, degrees } = await import('pdf-lib')
      const FONT_MAP = {
        'Helvetica':      StandardFonts.Helvetica,
        'Helvetica-Bold': StandardFonts.HelveticaBold,
        'Times-Roman':    StandardFonts.TimesRoman,
        'Times-Bold':     StandardFonts.TimesRomanBold,
        'Courier':        StandardFonts.Courier,
        'Courier-Bold':   StandardFonts.CourierBold,
      }
      setProgress(8)
      const pdfDoc = await safeLoadPDF(pdfBytes.slice(0))
      setProgress(18)
      let font            = await pdfDoc.embedFont(FONT_MAP[settings.fontFamily])
      const { r, g, b }   = hexToRgb01(settings.color)
      const totalNumbered = pageCount - (settings.skipFirst ? 1 : 0)
      const pages         = pdfDoc.getPages()

      // Formats with Cyrillic (e.g. "Стор. 1") can't be drawn with a WinAnsi
      // standard font — embed Liberation Sans (already bundled via pdfjs-dist,
      // SIL OFL, has Cyrillic coverage) as a fallback for this run.
      if (needsFallbackFont(buildText(settings.format, 1, totalNumbered))) {
        const fontkitMod = await import('@pdf-lib/fontkit')
        pdfDoc.registerFontkit(fontkitMod.default || fontkitMod)
        const fontUrl = new URL('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', import.meta.url).href
        const fontBytes = await fetch(fontUrl).then(res => res.arrayBuffer())
        font = await pdfDoc.embedFont(fontBytes, { subset: true })
      }

      const effectiveFrom = settings.allPages ? 1            : (settings.fromPage || 1)
      const effectiveTo   = settings.allPages ? pages.length : Math.min(settings.toPage || pages.length, pages.length)

      for (let i = 0; i < pages.length; i++) {
        const pageNum = i + 1
        if (pageNum < effectiveFrom || pageNum > effectiveTo) continue

        const displayNum = getDisplayNumber(pageNum, settings.startFrom, settings.skipFirst)
        if (displayNum === null) continue

        const text      = buildText(settings.format, displayNum, totalNumbered)
        const page      = pages[i]
        const pageW     = page.getWidth()
        const pageH     = page.getHeight()
        const textWidth = font.widthOfTextAtSize(text, settings.fontSize)

        // page.getWidth()/getHeight() are the raw (unrotated) MediaBox size.
        // If the page has a /Rotate entry, viewers display it rotated — so
        // "bottom-right" etc. must be computed against the VISUAL (rotated)
        // dimensions, then mapped back into raw coordinates for drawText,
        // with the glyph counter-rotated so it still reads upright once the
        // viewer applies its own rotation.
        const rotation   = ((page.getRotation().angle % 360) + 360) % 360
        const sideways   = rotation === 90 || rotation === 270
        const visW       = sideways ? pageH : pageW
        const visH       = sideways ? pageW : pageH

        let vx, vy
        const pos = settings.position
        if      (pos.endsWith('l')) vx = settings.margin
        else if (pos.endsWith('c')) vx = (visW - textWidth) / 2
        else                        vx = visW - settings.margin - textWidth

        if      (pos.startsWith('b')) vy = settings.margin
        else if (pos.startsWith('m')) vy = visH / 2 - settings.fontSize / 2
        else                          vy = visH - settings.margin - settings.fontSize

        // /Rotate is clockwise, so visual → raw turns counter-clockwise
        let x, y
        if (rotation === 90) {
          x = pageW - vy
          y = vx
        } else if (rotation === 180) {
          x = pageW - vx
          y = pageH - vy
        } else if (rotation === 270) {
          x = vy
          y = pageH - vx
        } else {
          x = vx
          y = vy
        }

        page.drawText(text, {
          x, y, size: settings.fontSize, font, color: rgb(r, g, b),
          ...(rotation && { rotate: degrees(rotation) }),
        })
        setProgress(18 + Math.round((i + 1) / pages.length * 68))
      }

      setProgress(88)
      const outBytes = await pdfDoc.save()
      setProgress(95)
      const rDoc = await pdfjsLib.getDocument({ data: outBytes.slice(0) }).promise
      setResultBytes(outBytes)
      setResultDoc(rDoc)
      setActiveTab('result')
      setProgress(100)
      if (pdfFile) {
        historyService.addEntry({
          tool:  'pagenums',
          files: [{ name: pdfFile.name, size: pdfFile.size }],
          result: {
            status:     'success',
            outputName: pdfFile.name.replace(/\.pdf$/i, '') + '_numbered.pdf',
            outputSize: outBytes.byteLength,
          },
          settings: { position: settings.position, format: settings.format, fontFamily: settings.fontFamily },
        })
      }
    } catch (err) {
      setError(err.message || 'Помилка обробки PDF')
      if (pdfFile) {
        historyService.addEntry({
          tool:  'pagenums',
          files: [{ name: pdfFile.name, size: pdfFile.size }],
          result: { status: 'error', errorMessage: err.message || 'Помилка обробки PDF' },
        })
      }
    } finally {
      setProcessing(false)
    }
  }, [pdfBytes, settings, pageCount, pdfFile])

  // ── Download ───────────────────────────────────────────────────────────────

  const handleDownload = useCallback(() => {
    if (!resultBytes || !pdfFile) return
    triggerDownload(resultBytes, pdfFile.name.replace(/\.pdf$/i, '') + '_numbered.pdf')
  }, [resultBytes, pdfFile])

  // ── Derived ────────────────────────────────────────────────────────────────

  const totalNumbered     = pageCount - (settings.skipFirst ? 1 : 0)
  const previewDisplayNum = getDisplayNumber(curPage, settings.startFrom, settings.skipFirst)
  const pageInRange       = isPageInRange(curPage, settings)
  const selectedFont      = getFontOption(settings.fontFamily)
  const selectedFormat    = FORMAT_OPTIONS.find(f => f.id === settings.format) || FORMAT_OPTIONS[0]
  const effectiveCount    = settings.allPages
    ? pageCount
    : Math.max(0, Math.min(settings.toPage || pageCount, pageCount) - (settings.fromPage || 1) + 1)

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="card pn-card">

      {/* Header */}
      <div className="card-header">
        <div className="card-header-text">
          <div className="card-h1">Нумерація сторінок</div>
          <div className="card-subtitle">Налаштуйте позицію та стиль нумерації, потім застосуйте</div>
        </div>
      </div>

      {/* Drop zone */}
      {!pdfFile && (
        <div className="card-section">
          <div className="section-heading"><span className="step-badge">1</span>Завантажте файл</div>
          <FileDropZone onFilesAdded={(files) => loadFile(files[0])} multiple={false} />
        </div>
      )}

      {/* Loading */}
      {docLoading && (
        <div style={{ padding: '50px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
          <div className="preview-spinner" />
          <span style={{ fontSize: '13px', color: 'var(--text-muted)' }}>Завантаження PDF…</span>
        </div>
      )}

      {/* ── Main: sidebar + preview ── */}
      {pdfFile && !docLoading && doc && (
        <div className="pn-body">

          {/* ── Settings sidebar ──────────────────────────────────────────── */}
          <div className="pn-settings">
            <div className="pn-settings-scroll">

              {/* File info */}
              <div className="pn-file-row">
                <span style={{ fontSize: '15px' }}>📄</span>
                <span className="pn-file-name" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span>{pdfFile.name}</span>
                  <ValidationBadge validation={fileValidation} />
                </span>
                <button className="pn-file-change" onClick={() => inputRef.current?.click()}>Змінити</button>
                <input ref={inputRef} type="file" accept=".pdf" style={{ display: 'none' }} onChange={handleFileChange} />
              </div>
              {fileValidation?.status === 'error' && (
                <div className="fi-err-text" style={{ marginBottom: 8 }}>{fileValidation.message}</div>
              )}

              {/* ── Position ── */}
              <div className="pn-setting-group">
                <div className="pn-setting-label">Позиція на сторінці</div>
                <div className="pn-pos-grid">
                  {POSITIONS.map(p => (
                    <PosButton
                      key={p.id}
                      id={p.id}
                      active={settings.position === p.id}
                      onClick={() => patch({ position: p.id })}
                    />
                  ))}
                </div>
                <div className="pn-pos-legend">
                  {POSITIONS.find(p => p.id === settings.position)?.label}
                </div>
              </div>

              {/* ── Font ── */}
              <div className="pn-setting-group">
                <div className="pn-setting-label">Шрифт</div>
                <div className="pn-font-dropdown" ref={fontMenuRef}>
                  <button
                    type="button"
                    className="pn-font-select"
                    onClick={() => setShowFontMenu(s => !s)}
                  >
                    {selectedFont.label}
                  </button>
                  {showFontMenu && (
                    <div className="pn-font-menu">
                      {FONT_OPTIONS.map(f => (
                        <button
                          key={f.id}
                          type="button"
                          className={`pn-font-option${f.id === settings.fontFamily ? ' active' : ''}`}
                          onClick={() => { patch({ fontFamily: f.id }); setShowFontMenu(false) }}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="pn-font-preview" style={selectedFont.style}>
                  Приклад 123 — {selectedFont.label}
                </div>
              </div>

              {/* ── Font size ── */}
              <div className="pn-setting-group">
                <div className="pn-setting-label">Розмір шрифту</div>
                <div className="pn-slider-row">
                  <input type="range" className="pn-slider" min={6} max={36} value={settings.fontSize}
                    onChange={e => patch({ fontSize: +e.target.value })} />
                  <input
                    type="number"
                    className="pn-size-input"
                    min={6} max={36}
                    value={settings.fontSize}
                    onChange={e => patch({ fontSize: Math.min(36, Math.max(6, parseInt(e.target.value) || 6)) })}
                  />
                </div>
              </div>

              {/* ── Color ── */}
              <div className="pn-setting-group">
                <div className="pn-setting-label">Колір тексту</div>
                <div className="pn-color-row">
                  <label className="pn-color-picker-wrap" title="Відкрити палітру">
                    <div className="pn-color-picker-swatch" style={{ background: settings.color }} />
                    <input type="color" value={settings.color} onChange={e => applyColor(e.target.value)} />
                  </label>
                  <input
                    type="text"
                    className="pn-hex-input"
                    value={hexInput}
                    maxLength={7}
                    placeholder="#000000"
                    onChange={e => handleHexChange(e.target.value)}
                    spellCheck={false}
                  />
                </div>
                {recentColors.length > 0 && (
                  <div className="pn-recent-wrap">
                    <span className="pn-recent-label">Нещодавні</span>
                    <div className="pn-recent-colors">
                      {recentColors.map((c, i) => (
                        <button
                          key={i}
                          className={`pn-color-swatch${settings.color === c ? ' active' : ''}`}
                          style={{ background: c, outline: c === '#ffffff' ? '1.5px solid var(--border2)' : 'none', outlineOffset: c === '#ffffff' ? '-1px' : 0 }}
                          onClick={() => applyColor(c)}
                          title={c}
                        />
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* ── Format ── */}
              <div className="pn-setting-group">
                <div className="pn-setting-label">Формат нумерації</div>
                <div className="pn-format-grid">
                  {FORMAT_OPTIONS.map(f => (
                    <button
                      key={f.id}
                      className={`pn-format-chip${settings.format === f.id ? ' active' : ''}`}
                      onClick={() => patch({ format: f.id })}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
                <div className="pn-format-preview-text">
                  Приклад:&nbsp;
                  <strong>{selectedFormat.preview(previewDisplayNum ?? settings.startFrom, totalNumbered || pageCount)}</strong>
                </div>
              </div>

              {/* ── Start from ── */}
              <div className="pn-setting-group">
                <div className="pn-setting-label">Стартовий номер</div>
                <input type="number" className="field-input" min={1} max={9999} value={settings.startFrom}
                  onChange={e => patch({ startFrom: Math.max(1, parseInt(e.target.value) || 1) })}
                  style={{ fontSize: '13px' }}
                />
              </div>

              {/* ── Page range ── */}
              <div className="pn-setting-group">
                <div className="pn-setting-label">Діапазон сторінок</div>
                <label className="pn-check-row">
                  <input type="checkbox" checked={settings.allPages}
                    onChange={e => patch({ allPages: e.target.checked })} />
                  <span className="pn-check-label">Всі сторінки</span>
                </label>
                {!settings.allPages && (
                  <div className="pn-range-row">
                    <div className="pn-range-field">
                      <span className="pn-range-lbl">З стор.</span>
                      <input
                        type="number"
                        className="pn-range-input"
                        min={1} max={pageCount}
                        value={settings.fromPage}
                        onChange={e => patch({ fromPage: Math.min(Math.max(1, parseInt(e.target.value) || 1), pageCount) })}
                      />
                    </div>
                    <span className="pn-range-sep">—</span>
                    <div className="pn-range-field">
                      <span className="pn-range-lbl">По стор.</span>
                      <input
                        type="number"
                        className="pn-range-input"
                        min={1} max={pageCount}
                        value={settings.toPage || pageCount}
                        onChange={e => patch({ toPage: Math.min(Math.max(1, parseInt(e.target.value) || 1), pageCount) })}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* ── Skip first ── */}
              <div className="pn-setting-group">
                <label className="pn-check-row">
                  <input type="checkbox" checked={settings.skipFirst}
                    onChange={e => patch({ skipFirst: e.target.checked })} />
                  <span className="pn-check-label">Пропустити першу сторінку (титульна)</span>
                </label>
              </div>

              {/* ── Margin ── */}
              <div className="pn-setting-group">
                <div className="pn-setting-label">Відступ від краю</div>
                <div className="pn-slider-row">
                  <input type="range" className="pn-slider" min={5} max={60} value={settings.margin}
                    onChange={e => patch({ margin: +e.target.value })} />
                  <span className="pn-slider-val">{settings.margin}pt</span>
                </div>
              </div>

            </div>{/* /pn-settings-scroll */}

            {/* ── Sticky footer ── */}
            <div className="pn-settings-foot">
              {processing && (
                <div style={{ marginBottom: '10px' }}>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginBottom: '5px', fontWeight: 500 }}>
                    Додавання номерів… {progress}%
                  </div>
                  <div className="prog-track">
                    <div className="prog-fill" style={{ width: `${progress}%` }} />
                  </div>
                </div>
              )}
              {resultBytes && (
                <button className="btn-preview" onClick={handleDownload}
                  style={{ width: '100%', marginBottom: '8px', justifyContent: 'center' }}>
                  ↓ Завантажити PDF
                </button>
              )}
              <button className="btn-merge" onClick={handleProcess} disabled={processing || fileValidation?.status === 'error'} style={{ width: '100%' }}>
                {processing
                  ? 'Обробка…'
                  : resultBytes
                    ? '↺ Застосувати знову'
                    : `Додати нумерацію (${effectiveCount} стор.)`}
              </button>
            </div>

          </div>{/* /pn-settings */}

          {/* ── Preview panel ─────────────────────────────────────────────── */}
          <div className="pn-preview">

            {/* Tabs */}
            <div className="pn-tabs">
              <button className={`pn-tab-btn${activeTab === 'original' ? ' active' : ''}`}
                onClick={() => setActiveTab('original')}>
                Оригінал
              </button>
              <button className={`pn-tab-btn${activeTab === 'result' ? ' active' : ''}`}
                onClick={() => setActiveTab('result')} disabled={!resultDoc}>
                Результат
              </button>
              <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', paddingRight: '12px', gap: '6px' }}>
                <span style={{ fontSize: '11px', color: 'var(--text-muted)', fontWeight: 500 }}>
                  {pageCount} стор.
                </span>
                {!settings.allPages && (
                  <span style={{ fontSize: '10px', color: 'var(--text-light)', background: 'var(--surface2)', borderRadius: '4px', padding: '2px 6px', border: '1px solid var(--border)' }}>
                    стор. {settings.fromPage}–{settings.toPage || pageCount}
                  </span>
                )}
                {settings.skipFirst && (
                  <span style={{ fontSize: '10px', color: 'var(--text-light)', background: 'var(--surface2)', borderRadius: '4px', padding: '2px 6px', border: '1px solid var(--border)' }}>
                    без стор. 1
                  </span>
                )}
              </div>
            </div>

            {/* Canvas */}
            <div className="pn-canvas-area">
              {pageLoading && (
                <div className="pn-canvas-loading">
                  <div className="preview-spinner" />
                </div>
              )}
              <div className="pn-canvas-container">
                <canvas ref={mainCanvasRef} style={{ display: 'block' }} />
                <canvas ref={overlayCanvasRef} className="pn-overlay-canvas" />
              </div>
            </div>

            {/* Page navigation */}
            <div className="pn-page-nav">
              <button className="pn-nav-btn" onClick={() => setCurPage(p => Math.max(1, p - 1))} disabled={curPage <= 1}>←</button>
              <span className="pn-page-counter">{curPage} / {pageCount}</span>
              <button className="pn-nav-btn" onClick={() => setCurPage(p => Math.min(pageCount, p + 1))} disabled={curPage >= pageCount}>→</button>
              {activeTab === 'original' && (
                <span className={`pn-page-preview-badge${!pageInRange ? ' muted' : ''}`}>
                  {!pageInRange
                    ? 'поза діапазоном'
                    : previewDisplayNum === null
                      ? 'без номера'
                      : buildText(settings.format, previewDisplayNum, totalNumbered || pageCount)}
                </span>
              )}
            </div>

          </div>{/* /pn-preview */}

        </div>
      )}

      {/* Error */}
      {error && (
        <div className="error-block">
          <span className="error-block-icon">⚠️</span>
          <span className="error-block-text">{error}</span>
          <button className="error-block-close" onClick={() => setError(null)}>×</button>
        </div>
      )}

      {/* Post-action */}
      {resultBytes && onSwitchTool && (
        <div className="card-section">
          <PostActionBlock
            onGoHome={() => onSwitchTool('home')}
            getResultFile={async () => {
              const name = pdfFile.name.replace(/\.pdf$/i, '') + '_numbered.pdf'
              return new File([resultBytes], name, { type: 'application/pdf' })
            }}
            resultInfo={{
              name: pdfFile.name.replace(/\.pdf$/i, '') + '_numbered.pdf',
              size: resultBytes.byteLength,
              sourceLabel: 'Нумерація',
            }}
          />
        </div>
      )}

    </div>
  )
}

export default PDFPageNumbers
