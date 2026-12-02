import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { pdfjsLib } from '../pdfCache'
import FileDropZone from './FileDropZone'
import FilePreviewModal from './FilePreviewModal'
import { formatSize, triggerDownload } from '../utils'
import PostActionBlock from './PostActionBlock'
import { validatePdf } from '../utils/validatePdf'
import { historyService } from '../historyService'
import { usePdfFiles } from '../context/PdfFilesContext'
import { LIMITS } from '../config/limits'
import { computeFilesStats, checkLimits, computeExcess } from '../utils/memoryUtils'
import { planBatches, downloadBatches } from '../utils/batchZip'
import LimitWarningBanner from './LimitWarningBanner'
import HardLimitModal from './HardLimitModal'
import BatchDownloadPanel from './BatchDownloadPanel'

const LEVELS = [
  { key: 'low',    label: 'Низьке',      hint: 'Висока якість, менше стиснення',   scale: 2.0,  quality: 0.90, autoPercent: 20  },
  { key: 'medium', label: 'Середнє',     hint: 'Баланс якості та розміру',          scale: 1.5,  quality: 0.70, autoPercent: 50,  recommended: true },
  { key: 'high',   label: 'Максимальне', hint: 'Мінімальний розмір, нижча якість',  scale: 1.0,  quality: 0.40, autoPercent: 75  },
  { key: 'custom', label: 'Власний %',   hint: 'Задайте точний відсоток стиснення', scale: null, quality: null, autoPercent: null },
]

function sizeDelta(before, after) {
  if (!before || !after) return null
  return ((before - after) / before * 100).toFixed(1)
}

function genId() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)
}

// ─── Side-by-side comparison modal ────────────────────────────────────────────

function CompareModal({ originalFile, compressedBytes, filename, originalSize, compressedSize, onClose }) {
  const [currentPage,   setCurrentPage]   = useState(1)
  const [originalDoc,   setOriginalDoc]   = useState(null)
  const [compressedDoc, setCompressedDoc] = useState(null)
  const [scale,         setScale]         = useState(1.0)

  const leftCanvasRef  = useRef(null)
  const rightCanvasRef = useRef(null)
  const leftTaskRef    = useRef(null)
  const rightTaskRef   = useRef(null)
  const leftContentRef = useRef(null)
  const pageBaseRef    = useRef(null)
  const pageCount      = originalDoc?.numPages || 0
  const pageCountRef   = useRef(pageCount)
  useEffect(() => { pageCountRef.current = pageCount }, [pageCount])

  useEffect(() => {
    let cancelled = false
    originalFile.arrayBuffer()
      .then(buf => pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise)
      .then((d) => { if (!cancelled) setOriginalDoc(d) })
    return () => { cancelled = true }
  }, [originalFile])

  useEffect(() => {
    let cancelled = false
    pdfjsLib.getDocument({ data: new Uint8Array(compressedBytes) }).promise
      .then((d) => { if (!cancelled) setCompressedDoc(d) })
    return () => { cancelled = true }
  }, [compressedBytes])

  useEffect(() => {
    if (!originalDoc) return
    originalDoc.getPage(1).then((page) => {
      const vp = page.getViewport({ scale: 1 })
      pageBaseRef.current = { w: vp.width, h: vp.height }
    })
  }, [originalDoc])

  const updateScale = useCallback(() => {
    if (!pageBaseRef.current || !leftContentRef.current) return
    const { w, h } = pageBaseRef.current
    const el = leftContentRef.current
    const availW = el.clientWidth  - 40
    const availH = el.clientHeight - 40
    if (availW <= 0 || availH <= 0) return
    const fit = Math.max(0.3, Math.min(availW / w, availH / h, 2.5))
    setScale(fit)
  }, [])

  useEffect(() => {
    if (!originalDoc || !leftContentRef.current) return
    const obs = new ResizeObserver(() => updateScale())
    obs.observe(leftContentRef.current)
    requestAnimationFrame(() => updateScale())
    return () => obs.disconnect()
  }, [originalDoc, updateScale])

  useEffect(() => {
    if (!originalDoc || !leftCanvasRef.current || scale <= 0) return
    if (leftTaskRef.current) { try { leftTaskRef.current.cancel() } catch {} leftTaskRef.current = null }
    let cancelled = false
    originalDoc.getPage(currentPage).then((page) => {
      if (cancelled || !leftCanvasRef.current) return
      const DPR    = Math.min(window.devicePixelRatio || 1, 2)
      const vp     = page.getViewport({ scale: scale * DPR })
      const canvas = leftCanvasRef.current
      canvas.width        = Math.round(vp.width)
      canvas.height       = Math.round(vp.height)
      canvas.style.width  = `${Math.round(vp.width  / DPR)}px`
      canvas.style.height = `${Math.round(vp.height / DPR)}px`
      const task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp })
      leftTaskRef.current = task
      task.promise.catch((err) => { if (err?.name !== 'RenderingCancelledException') {} })
    })
    return () => {
      cancelled = true
      if (leftTaskRef.current) { try { leftTaskRef.current.cancel() } catch {} leftTaskRef.current = null }
    }
  }, [originalDoc, currentPage, scale])

  useEffect(() => {
    if (!compressedDoc || !rightCanvasRef.current || scale <= 0) return
    if (rightTaskRef.current) { try { rightTaskRef.current.cancel() } catch {} rightTaskRef.current = null }
    let cancelled = false
    compressedDoc.getPage(currentPage).then((page) => {
      if (cancelled || !rightCanvasRef.current) return
      const DPR    = Math.min(window.devicePixelRatio || 1, 2)
      const vp     = page.getViewport({ scale: scale * DPR })
      const canvas = rightCanvasRef.current
      canvas.width        = Math.round(vp.width)
      canvas.height       = Math.round(vp.height)
      canvas.style.width  = `${Math.round(vp.width  / DPR)}px`
      canvas.style.height = `${Math.round(vp.height / DPR)}px`
      const task = page.render({ canvasContext: canvas.getContext('2d'), viewport: vp })
      rightTaskRef.current = task
      task.promise.catch((err) => { if (err?.name !== 'RenderingCancelledException') {} })
    })
    return () => {
      cancelled = true
      if (rightTaskRef.current) { try { rightTaskRef.current.cancel() } catch {} rightTaskRef.current = null }
    }
  }, [compressedDoc, currentPage, scale])

  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape') { onClose(); return }
      if (e.key === 'ArrowLeft')  { e.preventDefault(); setCurrentPage((p) => Math.max(1, p - 1)) }
      if (e.key === 'ArrowRight') { e.preventDefault(); setCurrentPage((p) => Math.min(pageCountRef.current, p + 1)) }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  return createPortal(
    <div className="cmp-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="cmp-modal">
        <div className="cmp-header">
          <span className="cmp-header-title" title={filename}>{filename}</span>
          <div className="fpm-toolbar-group">
            <button className="fpm-btn" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage <= 1} title="Попередня (←)">&#8592;</button>
            <span className="fpm-page-counter">
              {currentPage}<span className="fpm-page-total"> / {pageCount || '…'}</span>
            </span>
            <button className="fpm-btn" onClick={() => setCurrentPage((p) => Math.min(pageCountRef.current, p + 1))}
              disabled={currentPage >= pageCount} title="Наступна (→)">&#8594;</button>
          </div>
          <button className="fpm-close-btn" onClick={onClose} title="Закрити (Escape)">
            <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="cmp-body">
          <div className="cmp-panel">
            <div className="cmp-panel-label">
              <span className="cmp-panel-name">Оригінал</span>
              <span className="cmp-panel-size">{formatSize(originalSize)}</span>
            </div>
            <div ref={leftContentRef} className="cmp-panel-content">
              {!originalDoc ? <div className="fpm-spinner" /> : (
                <canvas ref={leftCanvasRef} className="cpv-canvas" />
              )}
            </div>
          </div>
          <div className="cmp-divider" />
          <div className="cmp-panel">
            <div className="cmp-panel-label">
              <span className="cmp-panel-name">Стиснений</span>
              <span className="cmp-panel-size">{formatSize(compressedSize)}</span>
            </div>
            <div className="cmp-panel-content">
              {!compressedDoc ? <div className="fpm-spinner" /> : (
                <canvas ref={rightCanvasRef} className="cpv-canvas" />
              )}
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ─── Per-file row ─────────────────────────────────────────────────────────────

function CompressRow({ item, index, onRemove, onPreview, onCompare, onDownload, disabled }) {
  const delta = item.status === 'done' ? sizeDelta(item.size, item.resultSize) : null

  return (
    <div className={`conv-row${item.status === 'error' ? ' conv-row-err' : item.status === 'done' ? ' conv-row-done' : ''}`}>
      <span className="conv-badge" style={{ color: 'var(--green-mid)', background: 'var(--green-glow2)' }}>PDF</span>

      <div className="conv-info">
        <div className="conv-name" title={item.name}>{index + 1}. {item.name}</div>
        <div className="conv-meta">
          {formatSize(item.size)}
          {item.status === 'done'        && <span className="conv-status-tag conv-tag-done">✓ −{delta}% · {formatSize(item.resultSize)}</span>}
          {item.status === 'idle'        && <span className="conv-status-tag conv-tag-idle">Очікує</span>}
          {item.status === 'compressing' && <span className="conv-status-tag conv-tag-conv">{item.progress}%</span>}
          {item.status === 'error'       && <span className="conv-status-tag conv-tag-err">Помилка</span>}
          {item.validation?.status === 'error' && <span className="conv-status-tag conv-tag-err">Пошкоджений</span>}
        </div>
        {item.status === 'compressing' && (
          <div className="conv-prog-track"><div className="conv-prog-fill" style={{ width: `${item.progress}%` }} /></div>
        )}
        {item.status === 'error' && item.errorMessage && (
          <div className="conv-err-text">{item.errorMessage}</div>
        )}
      </div>

      <div className="conv-btns">
        <button className="conv-preview-btn" onClick={() => onPreview(item)} title="Переглянути оригінал" aria-label="Переглянути">👁</button>
        {item.status === 'done' && (
          <>
            <button className="conv-preview-btn" onClick={() => onCompare(item)} title="До / Після">⇄</button>
            <button className="conv-dl-btn" onClick={() => onDownload(item)} title="Завантажити стиснений PDF">↓</button>
          </>
        )}
        <button className="conv-rm-btn" onClick={() => onRemove(item.id)} disabled={disabled && item.status === 'compressing'} title="Видалити" aria-label="Видалити">×</button>
      </div>
    </div>
  )
}

// ─── Main component ───────────────────────────────────────────────────────────

export default function PDFCompressor({ onSwitchTool }) {
  const [files,          setFiles]          = useState([]) // { id, file, name, size, validation, status, progress, resultBytes, resultSize, errorMessage }
  const { addFiles: ctxAddFiles, files: ctxFiles, reportToolState } = usePdfFiles() || {}
  const [level,          setLevel]          = useState('medium')
  const [customPercent,  setCustomPercent]  = useState(50)
  const [compressingAll, setCompressingAll] = useState(false)
  const [previewItem,    setPreviewItem]    = useState(null) // { item, mode: 'original' | 'compressed' }
  const [compareItem,    setCompareItem]    = useState(null)
  const [selectedDoneIdx, setSelectedDoneIdx] = useState(null) // which compressed file to pipe forward (when >1)
  const [isZipping,      setIsZipping]      = useState(false)
  const [showHardModal,  setShowHardModal]  = useState(false)
  const [softDismissed,  setSoftDismissed]  = useState(false)
  const [batchState,     setBatchState]     = useState({
    phase: 'idle', currentBatch: -1, totalBatches: 0,
    currentFile: 0, totalFiles: 0, archives: [],
  })
  const abortRef = useRef(null)

  const doneItems = useMemo(() => files.filter(f => f.status === 'done'), [files])
  const errorCount = useMemo(() => files.filter(f => f.status === 'error').length, [files])
  const idleItems  = useMemo(() => files.filter(f => f.status === 'idle' || f.status === 'error'), [files])
  const allSettled = files.length > 0 && files.every(f => f.status === 'done' || f.status === 'error')

  useEffect(() => {
    reportToolState?.('compress', files.length, allSettled)
  }, [files.length, allSettled, reportToolState])

  // Auto-load from context + resync validation as it resolves (pipeline support).
  // A file just pipelined in is often still {status:'validating'} at mount —
  // this re-runs whenever ctxFiles changes so the badge/error-filtering here
  // don't stay stuck on that initial snapshot.
  useEffect(() => {
    if (!ctxFiles?.length) return
    setFiles(prev => {
      let changed = false
      const synced = prev.map(f => {
        const match = ctxFiles.find(cf => cf.id === f.id) || ctxFiles.find(cf => cf.name === f.name && cf.size === f.size)
        if (match && match.validation !== f.validation) { changed = true; return { ...f, validation: match.validation } }
        return f
      })
      const keys = new Set(synced.map(f => f.name + f.size))
      const toAdd = ctxFiles
        .filter(cf => !keys.has(cf.name + cf.size))
        .map(cf => ({
          id: cf.id, file: cf.file, name: cf.name, size: cf.size, validation: cf.validation,
          status: 'idle', progress: 0, resultBytes: null, resultSize: null, errorMessage: null,
        }))
      if (!toAdd.length && !changed) return prev
      return [...synced, ...toAdd]
    })
  }, [ctxFiles])

  // ── File management ───────────────────────────────────────────────────────

  const handleFilesAdded = useCallback((incoming) => {
    const pdfs = incoming.filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))
    if (!pdfs.length) return
    const items = pdfs.map(f => ({
      id: genId(), file: f, name: f.name, size: f.size, validation: null,
      status: 'idle', progress: 0, resultBytes: null, resultSize: null, errorMessage: null,
    }))
    setFiles(prev => [...prev, ...items])
    if (ctxAddFiles) ctxAddFiles(pdfs)
    items.forEach(async (item) => {
      const result = await validatePdf(item.file)
      setFiles(prev => prev.map(f => f.id === item.id ? { ...f, validation: result } : f))
    })
  }, [ctxAddFiles])

  const patchItem = useCallback((id, patch) => {
    setFiles(prev => prev.map(f => f.id === id ? { ...f, ...patch } : f))
  }, [])

  const handleRemove = useCallback((id) => {
    setFiles(prev => prev.filter(f => f.id !== id))
  }, [])

  const handleReset = useCallback(() => {
    setFiles([])
    setBatchState({ phase: 'idle', currentBatch: -1, totalBatches: 0, currentFile: 0, totalFiles: 0, archives: [] })
    setSoftDismissed(false)
    setSelectedDoneIdx(null)
  }, [])

  // ── Stats / limits ────────────────────────────────────────────────────────

  const stats      = useMemo(() => computeFilesStats(files), [files])
  const limitCheck = useMemo(() => checkLimits(stats, LIMITS), [stats])
  const excess     = useMemo(() => computeExcess(stats, LIMITS), [stats])
  const batchPlan  = useMemo(() => {
    if (doneItems.length === 0) return []
    const batchedFiles = planBatches(
      doneItems.map(f => new File([f.resultBytes], f.name.replace(/\.pdf$/i, '') + '_compressed.pdf', { type: 'application/pdf' })),
      LIMITS.ZIP_CHUNK_SIZE_MB,
    )
    return batchedFiles.map(bFiles => ({
      fileCount: bFiles.length,
      sizeMB: bFiles.reduce((s, f) => s + f.size, 0) / 1024 / 1024,
    }))
  }, [doneItems])

  // ── Compress one file (page-by-page raster re-encode via pdf-lib) ────────

  const compressOne = useCallback(async (item, cfg) => {
    patchItem(item.id, { status: 'compressing', progress: 0, errorMessage: null })
    try {
      const { PDFDocument } = await import('pdf-lib')
      const buf   = await item.file.arrayBuffer()
      const doc   = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise
      const pageCount = doc.numPages

      const outDoc    = await PDFDocument.create()
      const offscreen = document.createElement('canvas')

      for (let i = 1; i <= pageCount; i++) {
        const page = await doc.getPage(i)
        const vp   = page.getViewport({ scale: cfg.scale })

        offscreen.width  = Math.round(vp.width)
        offscreen.height = Math.round(vp.height)
        const ctx = offscreen.getContext('2d')
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, offscreen.width, offscreen.height)

        await page.render({ canvasContext: ctx, viewport: vp }).promise

        const dataUrl  = offscreen.toDataURL('image/jpeg', cfg.quality)
        const base64   = dataUrl.split(',')[1]
        const binary   = atob(base64)
        const jpgBytes = new Uint8Array(binary.length)
        for (let j = 0; j < binary.length; j++) jpgBytes[j] = binary.charCodeAt(j)

        const img     = await outDoc.embedJpg(jpgBytes)
        const pdfPage = outDoc.addPage([vp.width, vp.height])
        pdfPage.drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height })

        patchItem(item.id, { progress: Math.round((i / pageCount) * 95) })
      }

      const saved = await outDoc.save()
      patchItem(item.id, { status: 'done', progress: 100, resultBytes: saved, resultSize: saved.byteLength })

      const outputName = item.name.replace(/\.pdf$/i, '') + '_compressed.pdf'
      historyService.addEntry({
        tool:  'compress',
        files: [{ name: item.name, size: item.size }],
        result: {
          status:     'success',
          outputName,
          outputSize: saved.byteLength,
          savedBytes: Math.max(0, item.size - saved.byteLength),
        },
        settings: { level: cfg.key, customPercent: cfg.key === 'custom' ? customPercent : null },
      })
    } catch (err) {
      const msg = err.message || 'Помилка під час стиснення.'
      patchItem(item.id, { status: 'error', progress: 0, errorMessage: msg })
      historyService.addEntry({
        tool:  'compress',
        files: [{ name: item.name, size: item.size }],
        result: { status: 'error', errorMessage: msg },
      })
    }
  }, [patchItem, customPercent])

  const handleCompressAll = useCallback(async () => {
    let scale, quality
    if (level === 'custom') {
      const t = customPercent / 100
      quality = Math.max(0.12, 0.95 - t * 0.88)
      scale   = Math.max(0.70, 2.05 - t * 1.55)
    } else {
      const cfg = LEVELS.find(l => l.key === level)
      scale   = cfg.scale
      quality = cfg.quality
    }
    const cfg = { key: level, scale, quality }

    const queue = files.filter(f => (f.status === 'idle' || f.status === 'error') && f.validation?.status !== 'error')
    if (!queue.length) return
    setCompressingAll(true)
    for (const item of queue) await compressOne(item, cfg)
    setCompressingAll(false)
  }, [files, level, customPercent, compressOne])

  // ── Download ───────────────────────────────────────────────────────────────

  const handleDownloadOne = useCallback((item) => {
    if (!item.resultBytes) return
    triggerDownload(item.resultBytes, item.name.replace(/\.pdf$/i, '') + '_compressed.pdf')
  }, [])

  const handleDownloadAll = useCallback(() => {
    doneItems.forEach((item, i) => {
      setTimeout(() => {
        triggerDownload(item.resultBytes, item.name.replace(/\.pdf$/i, '') + '_compressed.pdf')
      }, i * 220)
    })
  }, [doneItems])

  const startBatchDownload = useCallback(async () => {
    setShowHardModal(false)
    if (doneItems.length === 0) return

    const controller = new AbortController()
    abortRef.current = controller

    const resultFiles = doneItems.map(f =>
      new File([f.resultBytes], f.name.replace(/\.pdf$/i, '') + '_compressed.pdf', { type: 'application/pdf' }),
    )
    const batchedFiles = planBatches(resultFiles, LIMITS.ZIP_CHUNK_SIZE_MB)
    const batches = batchedFiles.map(bFiles => ({
      files: bFiles,
      names: bFiles.map(f => f.name),
      sizeMB: bFiles.reduce((s, f) => s + f.size, 0) / 1024 / 1024,
    }))

    const archiveName = (i) => batches.length === 1 ? 'compressed_files.zip' : `compressed_files_частина_${i + 1}.zip`

    setBatchState({
      phase: 'running',
      currentBatch: -1, totalBatches: batches.length,
      currentFile: 0, totalFiles: 0,
      archives: batches.map((b, i) => ({
        name: archiveName(i), sizeMB: b.sizeMB,
        fileCount: b.files.length, status: 'pending',
      })),
    })

    await downloadBatches(batches, {
      toolName: 'Стиснення',
      baseName: 'compressed_files',
      signal:   controller.signal,
      onBatchStart: (bi) => setBatchState(prev => ({
        ...prev, currentBatch: bi,
        archives: prev.archives.map((a, i) => i === bi ? { ...a, status: 'processing' } : a),
      })),
      onBatchProgress: (bi, _t, fi, ftotal) => setBatchState(prev => ({
        ...prev, currentFile: fi + 1, totalFiles: ftotal,
      })),
      onBatchDone: (bi) => setBatchState(prev => ({
        ...prev,
        archives: prev.archives.map((a, i) => i === bi ? { ...a, status: 'done' } : a),
      })),
      onBatchError: (bi, err) => setBatchState(prev => ({
        ...prev,
        archives: prev.archives.map((a, i) => i === bi ? { ...a, status: 'failed', error: err?.message } : a),
      })),
      onAllDone: () => setBatchState(prev => ({ ...prev, phase: 'done', currentBatch: -1 })),
    })
  }, [doneItems])

  const handleDownloadZip = useCallback(async () => {
    if (limitCheck.status === 'hard') {
      setShowHardModal(true)
      return
    }
    await startBatchDownload()
  }, [limitCheck.status, startBatchDownload])

  const handleStopBatch = useCallback(() => {
    abortRef.current?.abort()
    setBatchState(prev => prev.phase === 'running' ? { ...prev, phase: 'stopped' } : prev)
  }, [])

  // ── Level select ──────────────────────────────────────────────────────────────

  const handleLevelSelect = (key, autoPercent) => {
    setLevel(key)
    if (autoPercent !== null) setCustomPercent(autoPercent)
  }

  // Slider fill percentage (for CSS custom property)
  const sliderFill = `${(customPercent - 10) / 80 * 100}%`

  // ── Render ────────────────────────────────────────────────────────────────────

  return (
    <div className="card">

      {/* Header */}
      <div className="card-header">
        <div className="card-header-text">
          <div className="card-h1">Стиснення PDF</div>
          <div className="card-subtitle">Оберіть рівень або задайте точний відсоток — можна завантажити кілька файлів одразу</div>
        </div>
      </div>

      {/* Two-column body */}
      <div className="tool-body" style={{ gridTemplateColumns: '320px 1fr' }}>

        {/* ── Left column: controls ── */}
        <div className="tool-col-left">

          {/* Level selection */}
          <div>
            <div className="section-label">Рівень стиснення</div>
            <div className="compress-levels" style={{ gridTemplateColumns: '1fr', gap: 8 }}>
              {LEVELS.map((l) => (
                <button
                  key={l.key}
                  className={`compress-level-card${level === l.key ? ' active' : ''}`}
                  onClick={() => handleLevelSelect(l.key, l.autoPercent)}
                  disabled={compressingAll || files.length === 0}
                >
                  {l.recommended && <span className="compress-recommended-badge">Рекомендовано</span>}
                  <span className="compress-level-label">{l.label}</span>
                  <span className="compress-level-hint">{l.hint}</span>
                </button>
              ))}
            </div>

            {/* Custom settings: animated expand */}
            <div className={`compress-custom-panel${level === 'custom' ? ' open' : ''}`}>
              <div className="compress-slider-wrap">

                <div className="compress-slider-label">
                  Зменшити на: <strong>{customPercent}%</strong>
                </div>

                <div className="compress-slider-row">
                  <input
                    type="range"
                    className="compress-target-slider"
                    min={10} max={90} step={5}
                    value={customPercent}
                    style={{ '--pct': sliderFill }}
                    onChange={e => setCustomPercent(Number(e.target.value))}
                    disabled={compressingAll}
                  />
                  <input
                    type="number"
                    className="compress-slider-number"
                    min={10} max={90}
                    value={customPercent}
                    onChange={e => {
                      const v = Math.min(90, Math.max(10, Number(e.target.value) || 10))
                      setCustomPercent(v)
                    }}
                    disabled={compressingAll}
                  />
                  <span className="compress-pct-sign">%</span>
                </div>
              </div>
            </div>
          </div>

          {/* Compress CTA */}
          <div>
            <button
              className="btn-merge"
              onClick={handleCompressAll}
              disabled={idleItems.length === 0 || compressingAll}
              style={{ width: '100%' }}
            >
              {compressingAll
                ? `Стиснення… (${files.filter(f => f.status === 'done' || f.status === 'error').length}/${files.length})`
                : `Стиснути ${idleItems.length > 1 ? `всі (${idleItems.length})` : 'PDF'}`}
            </button>

            {allSettled && errorCount > 0 && (
              <p className="rid-inline-err" style={{ marginTop: 8 }}>
                {errorCount} файл(ів) не вдалося стиснути — дивіться позначку "Помилка" у списку
              </p>
            )}
          </div>

          {/* Batch download actions */}
          {allSettled && doneItems.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {batchState.phase !== 'idle' ? (
                <>
                  <BatchDownloadPanel batchState={batchState} onStop={handleStopBatch} onRetry={() => {}} />
                  {(batchState.phase === 'done' || batchState.phase === 'stopped') && (
                    <button
                      className="btn-ghost"
                      onClick={() => setBatchState({ phase: 'idle', currentBatch: -1, totalBatches: 0, currentFile: 0, totalFiles: 0, archives: [] })}
                    >
                      Готово
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button className="btn-merge" onClick={handleDownloadAll} style={{ width: '100%' }} disabled={isZipping}>
                    ↓ Завантажити всі ({doneItems.length})
                  </button>
                  {doneItems.length > 1 && (
                    <button className="btn-secondary" onClick={handleDownloadZip} disabled={isZipping} style={{ width: '100%' }}>
                      {isZipping ? 'Пакування…' : limitCheck.status === 'hard' ? '⚠️ ZIP по частинах' : '↓ ZIP архівом'}
                    </button>
                  )}
                  <button className="btn-ghost" onClick={handleReset} style={{ width: '100%' }}>
                    Скинути
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* ── Right column: drop zone / file list ── */}
        <div className="tool-col-right">
          <FileDropZone onFilesAdded={handleFilesAdded} disabled={compressingAll} />

          {limitCheck.status === 'soft' && !softDismissed && files.length > 0 && (
            <LimitWarningBanner
              usedMB={stats.totalMB}
              limitMB={LIMITS.MAX_TOTAL_SIZE_MB}
              onDismiss={() => setSoftDismissed(true)}
            />
          )}

          {files.length > 0 && (
            <div className="card-section" style={{ paddingLeft: 0, paddingRight: 0 }}>
              <div className="section-heading" style={{ marginBottom: 10 }}>
                Файли ({files.length})
              </div>
              <div className="conv-list">
                {files.map((item, i) => (
                  <CompressRow
                    key={item.id}
                    item={item}
                    index={i}
                    disabled={compressingAll}
                    onRemove={handleRemove}
                    onPreview={(it) => setPreviewItem({ item: it, mode: 'original' })}
                    onCompare={(it) => setCompareItem(it)}
                    onDownload={handleDownloadOne}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── Post-action — only once at least one file has actually been compressed ── */}
      {onSwitchTool && allSettled && doneItems.length > 0 && (
        <div className="card-section">
          {doneItems.length > 1 && (
            <div className="split-pipeline-pick">
              <div className="split-pipeline-pick-title">
                Який файл передати далі?
              </div>
              <div className="split-pipeline-pick-list">
                {doneItems.map((item, i) => (
                  <button
                    key={item.id}
                    className={`split-pipeline-pick-btn${selectedDoneIdx === i ? ' selected' : ''}`}
                    onClick={() => setSelectedDoneIdx(i)}
                    type="button"
                  >
                    <span className="split-pipeline-pick-num">{i + 1}</span>
                    <span className="split-pipeline-pick-name" title={item.name}>{item.name}</span>
                    <span className="split-pipeline-pick-meta">{formatSize(item.resultSize)}</span>
                    {selectedDoneIdx === i && (
                      <span className="split-pipeline-pick-check">✓</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {(() => {
            const selectedItem = doneItems.length === 1 ? doneItems[0] : (selectedDoneIdx !== null ? doneItems[selectedDoneIdx] : null)
            return (
              <PostActionBlock
                onGoHome={() => onSwitchTool('home')}
                requireSelection={doneItems.length > 1 && selectedDoneIdx === null}
                getResultFile={selectedItem ? async () => {
                  const name = selectedItem.name.replace(/\.pdf$/i, '') + '_compressed.pdf'
                  return new File([selectedItem.resultBytes], name, { type: 'application/pdf' })
                } : undefined}
                resultInfo={selectedItem ? {
                  name:        selectedItem.name.replace(/\.pdf$/i, '') + '_compressed.pdf',
                  size:        selectedItem.resultSize,
                  sourceLabel: 'Стиснення',
                } : undefined}
              />
            )
          })()}
        </div>
      )}

      {/* ── Modals ── */}

      {previewItem && (
        <FilePreviewModal
          file={{ file: previewItem.item.file, filename: previewItem.item.name, size: previewItem.item.size, localId: previewItem.item.id }}
          onClose={() => setPreviewItem(null)}
        />
      )}

      {compareItem && (
        <CompareModal
          originalFile={compareItem.file}
          compressedBytes={compareItem.resultBytes}
          filename={compareItem.name}
          originalSize={compareItem.size}
          compressedSize={compareItem.resultSize}
          onClose={() => setCompareItem(null)}
        />
      )}

      {showHardModal && (
        <HardLimitModal
          stats={{ totalMB: stats.totalMB, totalCount: stats.totalCount, limitMB: LIMITS.MAX_TOTAL_SIZE_MB }}
          excess={excess}
          batchPlan={batchPlan}
          onClose={() => setShowHardModal(false)}
          onSelectFiles={() => setShowHardModal(false)}
          onBatchProcess={startBatchDownload}
        />
      )}

    </div>
  )
}
