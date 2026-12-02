import { useState, useCallback, useRef, useEffect, useMemo, Fragment } from 'react'
import { createPortal } from 'react-dom'
import ProgressBar from './ProgressBar'
import FilePreviewModal from './FilePreviewModal'
import FileDropZone from './FileDropZone'
import { pdfjsLib } from '../pdfCache'
import { formatSize, triggerDownload } from '../utils'
import { ValidationBadge } from './ToolSwitcherPanel'
import PostActionBlock from './PostActionBlock'
import { validatePdf } from '../utils/validatePdf'
import { safeLoadPDF } from '../utils/pdfLoader'
import { usePdfFiles } from '../context/PdfFilesContext'
import { historyService } from '../historyService'

const MIN_SIZE_MB = 4

const RANGE_COLORS = [
  '#4CAF50', '#2196F3', '#FF9800', '#9C27B0',
  '#F44336', '#00BCD4', '#FF5722', '#795548',
]

// ─── Range thumbnail ──────────────────────────────────────────────────────────

function RangeThumb({
  doc, pageNum, rangeColor,
  isConflict, isCurrent, isDragPreview, isHoverPreview, isPending,
  isStart, isEnd, inFilmstrip,
  onMouseDown, onMouseEnter, onClick,
}) {
  const canvasRef   = useRef(null)
  const renderedRef = useRef(false)

  useEffect(() => { renderedRef.current = false }, [doc])

  useEffect(() => {
    if (!doc || !canvasRef.current) return
    const canvas = canvasRef.current
    const scale  = inFilmstrip ? 0.1 : 0.22
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || renderedRef.current) return
      renderedRef.current = true
      observer.disconnect()
      try {
        const page = await doc.getPage(pageNum)
        const vp   = page.getViewport({ scale })
        canvas.width  = Math.round(vp.width)
        canvas.height = Math.round(vp.height)
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise
      } catch {}
    }, { rootMargin: '300px' })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [doc, pageNum, inFilmstrip])

  // Compute visual state (priority: conflict > current > range > drag > hover/pending)
  let outlineStyle = {}
  if (isConflict) {
    outlineStyle = { outline: '2.5px solid #e05252', background: 'rgba(224,82,82,0.18)' }
  } else if (isCurrent) {
    outlineStyle = { outline: '2px solid #ffffff' }
  } else if (rangeColor) {
    outlineStyle = { outline: `2.5px solid ${rangeColor}`, background: `${rangeColor}33` }
  } else if (isDragPreview) {
    outlineStyle = { outline: '2.5px solid #2196F3', background: 'rgba(33,150,243,0.18)' }
  } else if (isHoverPreview || isPending) {
    outlineStyle = { outline: '2px dashed #2196F3', background: 'rgba(33,150,243,0.10)' }
  }

  const cls = ['rm-thumb', inFilmstrip && 'rm-thumb-film'].filter(Boolean).join(' ')

  return (
    <div
      className={cls}
      style={outlineStyle}
      data-page={pageNum}
      onMouseDown={onMouseDown}
      onMouseEnter={onMouseEnter}
      onClick={onClick}
      title={`Сторінка ${pageNum}`}
    >
      {rangeColor && (isStart || isEnd) && (
        <div className="rm-thumb-badge" style={{ background: rangeColor }}>
          {isStart ? 'від' : 'до'}
        </div>
      )}
      {isConflict && <div className="rm-thumb-conflict">⚠</div>}
      <canvas ref={canvasRef} className="rm-thumb-canvas" />
      <span className="rm-thumb-num">{pageNum}</span>
    </div>
  )
}

// ─── Main page canvas (strip view) ────────────────────────────────────────────

function MainPageCanvas({ doc, pageNum }) {
  const canvasRef     = useRef(null)
  const renderTaskRef = useRef(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    if (!doc || !canvasRef.current) return
    let cancelled = false
    setLoading(true)
    async function render() {
      if (renderTaskRef.current) { try { renderTaskRef.current.cancel() } catch {} }
      try {
        const page     = await doc.getPage(pageNum)
        if (cancelled) return
        const viewport = page.getViewport({ scale: 1.5 })
        const canvas   = canvasRef.current
        if (!canvas) return
        canvas.width   = Math.round(viewport.width)
        canvas.height  = Math.round(viewport.height)
        const task = page.render({ canvasContext: canvas.getContext('2d'), viewport })
        renderTaskRef.current = task
        await task.promise
        if (!cancelled) setLoading(false)
      } catch (e) {
        if (e?.name !== 'RenderingCancelledException') console.warn(e)
      }
    }
    render()
    return () => { cancelled = true }
  }, [doc, pageNum])

  return (
    <div className="rm-main-wrap">
      {loading && <div className="rm-main-spinner"><div className="fpm-spinner" /></div>}
      <canvas
        ref={canvasRef}
        className="rm-main-canvas"
        style={{ opacity: loading ? 0 : 1, transition: 'opacity 0.15s' }}
      />
    </div>
  )
}

// ─── Range card (right panel) ─────────────────────────────────────────────────

function RangeCard({ range, index, totalPages, isOverlap, onUpdate, onDelete }) {
  const [editing, setEditing] = useState(false)

  const fNum    = parseInt(range.from, 10)
  const tNum    = parseInt(range.to,   10)
  const isValid = !isNaN(fNum) && !isNaN(tNum) && fNum >= 1 && tNum >= fNum && tNum <= totalPages
  const count   = isValid ? tNum - fNum + 1 : 0
  const fromErr = range.from !== '' && (isNaN(fNum) || fNum < 1 || fNum > totalPages)
  const toErr   = range.to   !== '' && (isNaN(tNum) || tNum < fNum || tNum > totalPages)

  return (
    <div className={`rm-range-card${isOverlap ? ' overlap' : ''}`} style={{ borderLeftColor: range.color }}>
      <div className="rm-rc-top">
        <div className="rm-rc-dot" style={{ background: range.color }} />
        <span className="rm-rc-name">{range.name || `Частина ${index + 1}`}</span>
        {isValid && (
          <span className="rm-rc-info">
            {fNum}–{tNum}<span className="rm-rc-count"> ({count})</span>
          </span>
        )}
        <button
          className="rm-rc-btn"
          onClick={() => setEditing(e => !e)}
          title={editing ? 'Згорнути' : 'Редагувати'}
        >
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M11.5 2.5l2 2-9 9H2.5v-2l9-9z"/>
          </svg>
        </button>
        <button className="rm-rc-btn rm-rc-del" onClick={onDelete} title="Видалити">
          <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 4h10M5.5 4V2.5h5V4M6.5 7v5M9.5 7v5M4 4l.7 9h6.6l.7-9"/>
          </svg>
        </button>
      </div>
      {editing && (
        <div className="rm-rc-edit">
          <input
            type="number"
            className={`rm-range-input${fromErr ? ' error' : ''}`}
            placeholder="від"
            min={1} max={totalPages}
            value={range.from}
            onChange={(e) => onUpdate('from', e.target.value)}
          />
          <span className="rm-range-dash">—</span>
          <input
            type="number"
            className={`rm-range-input${toErr ? ' error' : ''}`}
            placeholder="до"
            min={1} max={totalPages}
            value={range.to}
            onChange={(e) => onUpdate('to', e.target.value)}
          />
          <input
            type="text"
            className="rm-range-name-input"
            placeholder="Назва частини"
            maxLength={40}
            value={range.name}
            onChange={(e) => onUpdate('name', e.target.value)}
          />
        </div>
      )}
    </div>
  )
}

// ─── Overlap detection ────────────────────────────────────────────────────────

function getOverlappingIds(ranges) {
  const overlapping = new Set()
  const valid = ranges.filter((r) => {
    const f = parseInt(r.from, 10), t = parseInt(r.to, 10)
    return !isNaN(f) && !isNaN(t) && f >= 1 && t >= f
  })
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const af = parseInt(valid[i].from, 10), at = parseInt(valid[i].to, 10)
      const bf = parseInt(valid[j].from, 10), bt = parseInt(valid[j].to, 10)
      if (af <= bt && at >= bf) {
        overlapping.add(valid[i].id)
        overlapping.add(valid[j].id)
      }
    }
  }
  return overlapping
}

// ─── Ranges modal ─────────────────────────────────────────────────────────────

function RangesModal({ fileObj, totalPages, filename, onClose, onSplit, initialRanges }) {
  const [doc,         setDoc]         = useState(null)
  const [ranges,      setRanges]      = useState(() =>
    (initialRanges ?? []).map((r, i) => ({
      id: i + 1, from: String(r.from), to: String(r.to), name: r.name || '',
      color: RANGE_COLORS[i % RANGE_COLORS.length],
    }))
  )
  const [viewMode,    setViewMode]    = useState('strip')   // 'strip' | 'grid'
  const [currentPage, setCurrentPage] = useState(1)
  const [pendingFrom, setPendingFrom] = useState(null)
  const [hoverPage,   setHoverPage]   = useState(null)
  const [dragStart,   setDragStart]   = useState(null)
  const [dragCur,     setDragCur]     = useState(null)
  const [isDragging,  setIsDragging]  = useState(false)
  const nextIdRef    = useRef((initialRanges?.length ?? 0) + 1)
  const filmstripRef = useRef(null)

  // Load pdfjs doc for thumbnails
  useEffect(() => {
    let cancelled = false
    fileObj.arrayBuffer().then((buf) => {
      if (cancelled) return
      pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise
        .then((loaded) => { if (!cancelled) setDoc(loaded) })
        .catch(() => {})
    })
    return () => { cancelled = true }
  }, [fileObj])

  // Keyboard: arrows navigate strip, Escape cancels/closes
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        if (isDragging)              { setIsDragging(false); setDragStart(null); setDragCur(null) }
        else if (pendingFrom !== null) { setPendingFrom(null); setHoverPage(null) }
        else                           onClose()
        return
      }
      if (e.key === 'ArrowLeft')  setCurrentPage(p => Math.max(1, p - 1))
      if (e.key === 'ArrowRight') setCurrentPage(p => Math.min(totalPages, p + 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isDragging, pendingFrom, onClose, totalPages])

  // Global mouseup: finalize drag selection
  useEffect(() => {
    if (!isDragging) return
    const onUp = () => {
      if (dragStart !== null && dragCur !== null && dragStart !== dragCur) {
        doAddRange(Math.min(dragStart, dragCur), Math.max(dragStart, dragCur))
      }
      setIsDragging(false); setDragStart(null); setDragCur(null)
    }
    window.addEventListener('mouseup', onUp)
    return () => window.removeEventListener('mouseup', onUp)
  }, [isDragging, dragStart, dragCur]) // eslint-disable-line react-hooks/exhaustive-deps

  // Prevent text selection while dragging
  useEffect(() => {
    if (!isDragging) return
    document.body.style.userSelect = 'none'
    return () => { document.body.style.userSelect = '' }
  }, [isDragging])

  // Auto-scroll filmstrip to current page
  useEffect(() => {
    if (viewMode !== 'strip' || !filmstripRef.current) return
    const el = filmstripRef.current.querySelector(`[data-page="${currentPage}"]`)
    if (el) el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
  }, [currentPage, viewMode])

  const doAddRange = useCallback((from, to) => {
    setRanges(prev => {
      const id    = nextIdRef.current++
      const color = RANGE_COLORS[prev.length % RANGE_COLORS.length]
      return [...prev, { id, from: String(from), to: String(to), name: '', color }]
    })
  }, [])

  // Scissors: cut right after `pageNum` — auto-creates the next consecutive range
  const scissorSplit = useCallback((pageNum) => {
    setRanges(prev => {
      const lastTo = prev.reduce((max, r) => Math.max(max, parseInt(r.to, 10) || 0), 0)
      if (pageNum <= lastTo) return prev
      const id    = nextIdRef.current++
      const color = RANGE_COLORS[prev.length % RANGE_COLORS.length]
      return [...prev, { id, from: String(lastTo + 1), to: String(pageNum), name: '', color }]
    })
  }, [])

  const deleteRange   = useCallback((id)           => setRanges(prev => prev.filter(r => r.id !== id)), [])
  const updateRange   = useCallback((id, fld, val) => setRanges(prev => prev.map(r => r.id === id ? { ...r, [fld]: val } : r)), [])
  const addEmptyRange = useCallback(() => {
    setRanges(prev => {
      const id    = nextIdRef.current++
      const color = RANGE_COLORS[prev.length % RANGE_COLORS.length]
      return [...prev, { id, from: '', to: '', name: '', color }]
    })
  }, [])

  // Cut all remaining pages (after last defined range) into one final range
  const cutToEnd = useCallback(() => {
    setRanges(prev => {
      const lastTo = prev.reduce((max, r) => Math.max(max, parseInt(r.to, 10) || 0), 0)
      const from   = lastTo + 1
      if (from > totalPages) return prev
      const id    = nextIdRef.current++
      const color = RANGE_COLORS[prev.length % RANGE_COLORS.length]
      return [...prev, { id, from: String(from), to: String(totalPages), name: '', color }]
    })
  }, [totalPages])

  // ── Thumb interaction handlers ─────────────────────────────────────────────

  const onThumbMouseDown = useCallback((pageNum, e) => {
    e.preventDefault()
    setPendingFrom(null); setHoverPage(null)
    setDragStart(pageNum); setDragCur(pageNum); setIsDragging(true)
  }, [])

  const onThumbMouseEnter = useCallback((pageNum) => {
    if (isDragging)           setDragCur(pageNum)
    else if (pendingFrom !== null) setHoverPage(pageNum)
  }, [isDragging, pendingFrom])

  const onThumbClick = useCallback((pageNum, e) => {
    if (isDragging) return
    if (viewMode === 'strip') setCurrentPage(pageNum)

    if (e.shiftKey && ranges.length > 0) {
      const lastTo = parseInt(ranges[ranges.length - 1].to, 10)
      const from   = isNaN(lastTo) ? pageNum : lastTo + 1
      doAddRange(Math.min(from, pageNum), Math.max(from, pageNum))
      return
    }

    if (pendingFrom === null) {
      setPendingFrom(pageNum); setHoverPage(pageNum)
    } else {
      doAddRange(Math.min(pendingFrom, pageNum), Math.max(pendingFrom, pageNum))
      setPendingFrom(null); setHoverPage(null)
    }
  }, [isDragging, viewMode, ranges, pendingFrom, doAddRange])

  // ── Derived data ───────────────────────────────────────────────────────────

  const pageMap = useMemo(() => {
    const map = {}
    ranges.forEach((r) => {
      const f = parseInt(r.from, 10), t = parseInt(r.to, 10)
      if (!isNaN(f) && !isNaN(t) && f >= 1 && t >= f && t <= totalPages) {
        for (let p = f; p <= t; p++) {
          if (!map[p]) map[p] = { color: r.color, isStart: p === f, isEnd: p === t }
        }
      }
    })
    return map
  }, [ranges, totalPages])

  const overlappingIds = useMemo(() => getOverlappingIds(ranges), [ranges])

  const conflictPages = useMemo(() => {
    const s = new Set()
    ranges.filter(r => overlappingIds.has(r.id)).forEach(r => {
      const f = parseInt(r.from, 10), t = parseInt(r.to, 10)
      if (!isNaN(f) && !isNaN(t)) for (let p = f; p <= t; p++) s.add(p)
    })
    return s
  }, [ranges, overlappingIds])

  const previewRange = useMemo(() => {
    if (isDragging && dragStart !== null && dragCur !== null)
      return { from: Math.min(dragStart, dragCur), to: Math.max(dragStart, dragCur), type: 'drag' }
    if (pendingFrom !== null && hoverPage !== null)
      return { from: Math.min(pendingFrom, hoverPage), to: Math.max(pendingFrom, hoverPage), type: 'hover' }
    return null
  }, [isDragging, dragStart, dragCur, pendingFrom, hoverPage])

  // How many pages are uncovered at the tail (after the last range's "to")
  const trailingFrom = useMemo(() => {
    if (ranges.length === 0) return null
    const lastTo = ranges.reduce((max, r) => {
      const t = parseInt(r.to, 10)
      return !isNaN(t) ? Math.max(max, t) : max
    }, 0)
    return lastTo > 0 && lastTo < totalPages ? lastTo + 1 : null
  }, [ranges, totalPages])

  const canSubmit = ranges.length > 0 &&
    ranges.every(r => {
      const f = parseInt(r.from, 10), t = parseInt(r.to, 10)
      return !isNaN(f) && !isNaN(t) && f >= 1 && t >= f && t <= totalPages
    }) && overlappingIds.size === 0

  const pages = useMemo(() => Array.from({ length: totalPages }, (_, i) => i + 1), [totalPages])

  // Pages after which a range boundary ("to") falls — rendered as an active divider line
  const splitAfterSet = useMemo(() => {
    const s = new Set()
    ranges.forEach(r => {
      const t = parseInt(r.to, 10)
      if (!isNaN(t) && t >= 1 && t < totalPages) s.add(t)
    })
    return s
  }, [ranges, totalPages])

  // ── Render a single thumbnail ──────────────────────────────────────────────

  const renderThumb = (pageNum, inFilmstrip) => {
    const pm = pageMap[pageNum]
    return (
      <RangeThumb
        key={`${pageNum}-${inFilmstrip ? 'f' : 'g'}`}
        doc={doc}
        pageNum={pageNum}
        rangeColor={pm?.color ?? null}
        isConflict={conflictPages.has(pageNum)}
        isCurrent={viewMode === 'strip' && pageNum === currentPage}
        isDragPreview={previewRange?.type === 'drag' && pageNum >= previewRange.from && pageNum <= previewRange.to}
        isHoverPreview={previewRange?.type === 'hover' && pageNum >= previewRange.from && pageNum <= previewRange.to}
        isPending={pageNum === pendingFrom}
        isStart={pm?.isStart ?? false}
        isEnd={pm?.isEnd ?? false}
        inFilmstrip={inFilmstrip}
        onMouseDown={(e) => onThumbMouseDown(pageNum, e)}
        onMouseEnter={() => onThumbMouseEnter(pageNum)}
        onClick={(e) => onThumbClick(pageNum, e)}
      />
    )
  }

  const hintText = isDragging
    ? 'Відпустіть для підтвердження виділення'
    : pendingFrom !== null
      ? `Початок: стор. ${pendingFrom} — оберіть кінець (Escape — скасувати)`
      : 'Потягніть мишею або клікніть двічі для виділення. Shift+клік — від кінця попереднього.'

  const modal = (
    <div className="rm-overlay" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="rm-modal">

        {/* ── Header ── */}
        <div className="rm-header">
          <span className="rm-title" title={filename}>{filename}</span>
          <span className="rm-page-count">{totalPages} стор.</span>

          {/* View mode toggle */}
          <div className="rm-view-toggle">
            <button
              className={`rm-view-btn${viewMode === 'strip' ? ' active' : ''}`}
              onClick={() => setViewMode('strip')}
              title="Режим стрічки"
            >
              <svg width="15" height="15" viewBox="0 0 20 20" fill="none">
                <rect x="1" y="2" width="18" height="10" rx="2" stroke="currentColor" strokeWidth="1.8"/>
                <rect x="1" y="15" width="3.5" height="3.5" rx="0.8" fill="currentColor"/>
                <rect x="6" y="15" width="3.5" height="3.5" rx="0.8" fill="currentColor"/>
                <rect x="11" y="15" width="3.5" height="3.5" rx="0.8" fill="currentColor"/>
                <rect x="16" y="15" width="3" height="3.5" rx="0.8" fill="currentColor"/>
              </svg>
            </button>
            <button
              className={`rm-view-btn${viewMode === 'grid' ? ' active' : ''}`}
              onClick={() => setViewMode('grid')}
              title="Режим сітки"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
                <rect x="1" y="1" width="6" height="6" rx="1.2"/>
                <rect x="9" y="1" width="6" height="6" rx="1.2"/>
                <rect x="1" y="9" width="6" height="6" rx="1.2"/>
                <rect x="9" y="9" width="6" height="6" rx="1.2"/>
              </svg>
            </button>
          </div>

          {viewMode === 'strip' && (
            <span className="rm-strip-counter">Стор. {currentPage} / {totalPages}</span>
          )}

          <button className="fpm-close-btn" onClick={onClose} title="Закрити (Escape)">
            <svg width="16" height="16" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* ── Body ── */}
        <div className="rm-body">

          {/* Left panel */}
          <div className="rm-left-panel">
            {viewMode === 'strip' ? (

              /* ─ Strip mode ─ */
              <div className="rm-strip">
                <div className="rm-strip-viewport">
                  {!doc ? (
                    <div className="rm-loading"><div className="fpm-spinner" /><span>Завантаження…</span></div>
                  ) : (
                    <>
                      <button
                        className="rm-nav-btn"
                        onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                        disabled={currentPage <= 1}
                        title="Назад (←)"
                      >‹</button>
                      <div className="rm-strip-canvas-area">
                        <MainPageCanvas doc={doc} pageNum={currentPage} />
                      </div>
                      <button
                        className="rm-nav-btn"
                        onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                        disabled={currentPage >= totalPages}
                        title="Вперед (→)"
                      >›</button>
                    </>
                  )}
                </div>

                <div className={`rm-hint${pendingFrom !== null || isDragging ? ' rm-hint-active' : ''}`}>
                  {hintText}
                </div>

                <div
                  ref={filmstripRef}
                  className="rm-filmstrip"
                  onMouseLeave={() => { if (pendingFrom !== null) setHoverPage(null) }}
                >
                  {doc && pages.map(n => renderThumb(n, true))}
                </div>
              </div>

            ) : (

              /* ─ Grid mode ─ */
              <div className="rm-thumbs-panel">
                {pendingFrom !== null && (
                  <div className="rm-pending-hint">
                    Початок:&nbsp;<strong>стор. {pendingFrom}</strong>&nbsp;— оберіть кінець
                  </div>
                )}
                {!doc ? (
                  <div className="rm-loading"><div className="fpm-spinner" /><span>Завантаження…</span></div>
                ) : (
                  <div
                    className="rm-thumbs-grid rm-thumbs-grid--cards"
                    onMouseLeave={() => { if (pendingFrom !== null) setHoverPage(null) }}
                  >
                    {pages.map((n, i) => (
                      <Fragment key={n}>
                        <div
                          className={`rm-grid-cell${n === pendingFrom ? ' rm-grid-cell--pending' : ''}`}
                          onMouseEnter={() => onThumbMouseEnter(n)}
                          onClick={(e) => onThumbClick(n, e)}
                        >
                          {renderThumb(n, false)}
                          <span className="rm-grid-label" title={filename}>{filename}</span>
                          <span className="rm-grid-pagenum">{n}</span>
                        </div>
                        {i < pages.length - 1 && splitAfterSet.has(n) && (
                          <div className="rm-split-divider" />
                        )}
                        {i < pages.length - 1 && (
                          <button
                            type="button"
                            className={`rm-scissor-btn${splitAfterSet.has(n) ? ' rm-scissor-btn--active' : ''}`}
                            title={`Розділити після стор. ${n}`}
                            onClick={(e) => { e.stopPropagation(); scissorSplit(n) }}
                          >
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/>
                              <line x1="20" y1="4" x2="8.12" y2="15.88"/>
                              <line x1="14.47" y1="14.48" x2="20" y2="20"/>
                              <line x1="8.12" y1="8.12" x2="12" y2="12"/>
                            </svg>
                          </button>
                        )}
                      </Fragment>
                    ))}
                  </div>
                )}
              </div>

            )}
          </div>

          {/* Right: ranges panel */}
          <div className="rm-ranges-panel">
            {initialRanges && initialRanges.length > 0 && (
              <div className="rm-auto-banner">
                🤖&nbsp;Межі документів визначено автоматично — перевірте та за потреби скоригуйте перед розділенням.
              </div>
            )}

            <div className="rm-ranges-header">
              <span className="rm-ranges-title">Діапазони ({ranges.length})</span>
              <div className="rm-header-btns">
                <button className="rm-add-btn" onClick={addEmptyRange}>+ Додати</button>
                {trailingFrom !== null && (
                  <button className="rm-cut-end-btn" onClick={cutToEnd} title={`Додати діапазон ${trailingFrom}–${totalPages}`}>
                    ✂ До кінця
                  </button>
                )}
              </div>
            </div>

            {trailingFrom !== null && (
              <div className="rm-trailing-hint">
                <span className="rm-trailing-icon">⚠</span>
                <span>Сторінки <strong>{trailingFrom}–{totalPages}</strong> не охоплені жодним діапазоном</span>
                <button className="rm-trailing-add" onClick={cutToEnd}>+ Додати</button>
              </div>
            )}

            {ranges.length === 0 ? (
              <div className="rm-empty-hint">
                <div className="rm-empty-hint-icon">✂️</div>
                <div className="rm-empty-hint-title">Немає діапазонів</div>
                <div className="merge-flow-hint" style={{ flexDirection: 'column', alignItems: 'flex-start', marginTop: 8 }}>
                  <div className="mfh-step"><span className="mfh-num">1</span><span>Клікніть по сторінці-початку діапазону</span></div>
                  <div className="mfh-step"><span className="mfh-num">2</span><span>Клікніть по сторінці-кінці — частина створиться автоматично</span></div>
                  <div className="mfh-step"><span className="mfh-num">3</span><span>Або натисніть на ✂️ між сторінками для швидкого розрізу</span></div>
                  <div className="mfh-step"><span className="mfh-num">4</span><span>Перевірте діапазони праворуч і натисніть «Нарізати PDF»</span></div>
                </div>
              </div>
            ) : (
              <div className="rm-ranges-list">
                {ranges.map((r, i) => (
                  <RangeCard
                    key={r.id}
                    range={r}
                    index={i}
                    totalPages={totalPages}
                    isOverlap={overlappingIds.has(r.id)}
                    onUpdate={(fld, val) => updateRange(r.id, fld, val)}
                    onDelete={() => deleteRange(r.id)}
                  />
                ))}
              </div>
            )}

            {overlappingIds.size > 0 && (
              <div className="rm-overlap-error">⚠ Діапазони перетинаються</div>
            )}

            <div className="rm-footer">
              <button className="btn-secondary" onClick={onClose}>Скасувати</button>
              <button className="btn-merge" onClick={() => onSplit(ranges)} disabled={!canSubmit}>
                ✂️ Нарізати PDF
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )

  return createPortal(modal, document.body)
}

// ─── Image compression / rasterization helpers ────────────────────────────────

async function rasterizePages(pdfjsDoc, pageIndices, scale, jpegQuality) {
  const { PDFDocument } = await import('pdf-lib')
  const outDoc = await PDFDocument.create()
  for (const idx of pageIndices) {
    const page     = await pdfjsDoc.getPage(idx + 1)          // pdfjs is 1-based
    const viewport = page.getViewport({ scale })
    const canvas   = document.createElement('canvas')
    canvas.width   = Math.round(viewport.width)
    canvas.height  = Math.round(viewport.height)
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport }).promise
    const dataUrl   = canvas.toDataURL('image/jpeg', jpegQuality)
    const b64       = dataUrl.slice(dataUrl.indexOf(',') + 1)
    const jpegBytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    const img = await outDoc.embedJpg(jpegBytes)
    const pg  = outDoc.addPage([Math.round(viewport.width), Math.round(viewport.height)])
    pg.drawImage(img, { x: 0, y: 0, width: Math.round(viewport.width), height: Math.round(viewport.height) })
  }
  return outDoc.save()
}

async function tryCompressToFit(pdfjsDoc, pageIndices, maxBytes) {
  const levels = [
    { scale: 1.4, q: 0.65 },
    { scale: 1.2, q: 0.55 },
    { scale: 1.0, q: 0.45 },
    { scale: 0.85, q: 0.38 },
    { scale: 0.85, q: 0.28 },
  ]
  for (const { scale, q } of levels) {
    const bytes = await rasterizePages(pdfjsDoc, pageIndices, scale, q)
    if (bytes.byteLength <= maxBytes) return { bytes, oversized: false }
  }
  // Last resort: minimum quality
  const bytes = await rasterizePages(pdfjsDoc, pageIndices, 0.85, 0.22)
  return { bytes, oversized: bytes.byteLength > maxBytes }
}

// ─── Automatic document-boundary detection ─────────────────────────────────────
//
// Heuristic, client-side only (no OCR/ML available in this app): combines four
// independent signals per page transition, then merges segments shorter than
// `minPages` back into their neighbour unless the boundary came from a strong
// signal (page numbering restarting at 1, or a right-anchored document header
// like a Ukrainian court filing's "Позивач" block).

function extractPageNumber(text) {
  if (!text) return null
  const head = text.slice(0, 60).trim()
  const tail = text.slice(-60).trim()
  for (const chunk of [head, tail]) {
    let m = chunk.match(/(?:page|стор\.?|сторінка)\s*[:.]?\s*(\d{1,4})\b/i)
    if (m) return parseInt(m[1], 10)
    m = chunk.match(/^(\d{1,4})$/)
    if (m) return parseInt(m[1], 10)
  }
  return null
}

// Detects the "шапка" layout typical of court filings: a multi-line text block
// anchored to the right half of the page (court name / "Позивач" / party names
// / address), starting at or near the top margin — as opposed to a running
// header/footer, which is typically a single short line (page number, case
// reference) repeated identically on every page of the same document.
function detectRightHeaderStart(items, vp) {
  const points = items
    .filter((it) => it.str && it.str.trim())
    .map((it) => {
      const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5])
      return { x, y, len: it.str.trim().length }
    })
  if (!points.length) return false

  const topY = Math.min(...points.map((p) => p.y))
  if (topY / vp.height >= 0.45) return false // starts too far down the page — not a title block

  // Cluster into visual lines (points within ~4pt of each other vertically)
  const sorted = [...points].sort((a, b) => a.y - b.y)
  const lines = []
  for (const p of sorted) {
    const last = lines[lines.length - 1]
    if (last && p.y - last.y <= 4) last.items.push(p)
    else lines.push({ y: p.y, items: [p] })
  }

  // Header block = consecutive lines starting right at the top, within the
  // first ~28% of the page height
  const regionLimit = topY + vp.height * 0.28
  const headerLines = []
  for (const line of lines) {
    if (line.y > regionLimit) break
    headerLines.push(line)
  }
  // A single short line is more likely a running header/page marker than a
  // genuine title-page address block, which normally spans several lines
  if (headerLines.length < 2) return false

  const totalChars = headerLines.reduce(
    (sum, l) => sum + l.items.reduce((s, it) => s + it.len, 0), 0
  )
  if (totalChars < 15) return false

  return headerLines.every((l) => (Math.min(...l.items.map((it) => it.x)) / vp.width) > 0.4)
}

// Groups text items into visual lines (top→bottom), each with its joined text
// and left edge, in viewport coordinates.
function toVisualLines(items, vp) {
  const points = items
    .filter((it) => it.str && it.str.trim())
    .map((it) => {
      const [x, y] = vp.convertToViewportPoint(it.transform[4], it.transform[5])
      return { x, y, str: it.str }
    })
    .sort((a, b) => a.y - b.y || a.x - b.x)
  const lines = []
  for (const p of points) {
    const last = lines[lines.length - 1]
    if (last && p.y - last.y <= 4) last.items.push(p)
    else lines.push({ y: p.y, items: [p] })
  }
  return lines.map((l) => {
    const its = [...l.items].sort((a, b) => a.x - b.x)
    return {
      y:    l.y,
      x:    its[0].x,
      text: its.map((it) => it.str).join(' ').replace(/\s+/g, ' ').trim(),
    }
  })
}

// First page of a filing submitted via the e-court (ЄСІТС) "розширений
// клієнтський доступ": it opens with the fixed "Рішенням Вищої ради
// правосуддя…" notice, followed by the "Від <date> / Вих. № …" outgoing
// reference on the left and the court name on the right.
function detectFilingStart(lines, vp) {
  const top = lines.filter((l) => l.y / vp.height < 0.5)
  if (!top.length) return false
  if (/^Рішенням\s+Вищої\s+ради\s+правосуддя/i.test(top[0].text)) return true
  return top.some((l) => /^Вих\.?\s*№/i.test(l.text) && l.x / vp.width < 0.4)
}

// Last page of a filing: the representative's signature block — a standalone
// left-aligned "Представник позивача" line among the last few lines of the page
// (usually followed by "Адвокат <ПІБ>").
const SIGNATURE_RE = /^Представник\s+(позивача|відповідача|заявника|стягувача|скаржника|третьої\s+особи)\s*:?$/i
function detectFilingEnd(lines, vp) {
  return lines.slice(-3).some((l) => SIGNATURE_RE.test(l.text) && l.x / vp.width < 0.35)
}

// Document-start templates: a fixed heading near the top of the page marks
// the first page of a new document. Add new layouts here.
const DOC_START_TEMPLATES = [
  {
    // "Детальний розрахунок заборгованості" — borrower debt statement
    // (Позичальник / Кредитний договір № / … / signed "Директор …")
    id:    'debt-statement',
    re:    /^Детальний\s+розрахунок\s+заборгованості/i,
    maxY:  0.3,   // heading sits in the top 30% of the page
  },
  {
    // "Довідка-розрахунок заборгованості" — one-page bank certificate per
    // borrower (за кредитним договором … / № КД / П.І.Б. / signed "Директор …")
    id:    'debt-certificate',
    re:    /^Довідка\s*[-–—]\s*розрахунок/i,
    maxY:  0.3,
  },
  {
    // "Довідка про ідентифікацію" — one-page lender certificate per borrower
    // (клієнт … / укладено договір 00-… / одноразовий ідентифікатор)
    id:    'identification-certificate',
    re:    /^Довідка\s+про\s+ідентифікацію/i,
    maxY:  0.4,
  },
  {
    // "Підтвердження щодо здійснення переказу грошових коштів" — payment
    // provider letter; the landscape "Додаток №1" register that follows
    // belongs to it, so the letter + register stay one document
    id:    'transfer-confirmation',
    re:    /^Підтвердження(\s+щодо\s+здійснення\s+переказу)?$/i,
    maxY:  0.4,
  },
  {
    // "Вих. № 2050/1 … ЗА МІСЦЕМ ВИМОГИ" — lender letter confirming an offline
    // loan issue (ТОВ «Бі Ел Джи Мікрофінанс»: ПІБ / ІПН / № договору / № чеку)
    id:    'issue-confirmation',
    re:    /^Вих\.?\s*№\s*\S+.*ЗА\s+МІСЦЕМ\s+ВИМОГИ/i,
    maxY:  0.3,
  },
  {
    // "Квитанція" + "ID операції: …" — payment receipt from the acquirer
    // (Order ID / сума / «згідно договору …»); "Квитанція" alone is too
    // common a word, so the operation-ID line must be there as well
    id:    'payment-receipt',
    re:    /^Квитанція$/i,
    also:  /^ID\s+операції/i,
    maxY:  0.3,
  },
]

function detectTemplateStart(lines, vp) {
  const top = (tpl) => lines.filter((l) => l.y / vp.height < tpl.maxY)
  return DOC_START_TEMPLATES.some((tpl) => {
    const head = top(tpl)
    return head.some((l) => tpl.re.test(l.text)) && (!tpl.also || head.some((l) => tpl.also.test(l.text)))
  })
}

async function detectDocumentBoundaries(pdfjsDoc, total, minPages, onProgress) {
  const info = []
  for (let i = 1; i <= total; i++) {
    const page = await pdfjsDoc.getPage(i)
    const vp   = page.getViewport({ scale: 1 })
    let text = ''
    let rightHeaderStart = false
    let filingStart = false
    let filingEnd = false
    let templateStart = false
    try {
      const tc = await page.getTextContent()
      text = tc.items.map((it) => it.str).join(' ').trim()
      rightHeaderStart = detectRightHeaderStart(tc.items, vp)
      const lines = toVisualLines(tc.items, vp)
      filingStart   = detectFilingStart(lines, vp)
      filingEnd     = detectFilingEnd(lines, vp)
      templateStart = detectTemplateStart(lines, vp)
    } catch {}
    info.push({
      width:   Math.round(vp.width),
      height:  Math.round(vp.height),
      textLen: text.length,
      pageNum: extractPageNumber(text),
      rightHeaderStart,
      filingStart,
      filingEnd,
      templateStart,
    })
    onProgress?.(i)
  }

  // A known document layout is the most reliable signal — when the file
  // follows one, split purely on it (other heuristics would add false cuts,
  // e.g. a 1-page statement looks "short" to the min-pages merge below)
  // (a file that opens with a template page counts too — its continuation
  // pages, e.g. a landscape appendix, must not be cut off by the heuristics)
  if (info[0]?.templateStart || info.filter((p) => p.templateStart).length >= 2) {
    const starts = [1, ...info.map((p, k) => (p.templateStart && k > 0 ? k + 1 : null)).filter(Boolean)]
    const ranges = starts.map((s, k) => ({ from: s, to: k + 1 < starts.length ? starts[k + 1] - 1 : total }))
    // a recognised layout is trusted even when the whole file is one document
    ranges.byTemplate = true
    return ranges
  }

  const reasons = new Map([[1, 'start']])
  for (let i = 2; i <= total; i++) {
    const prev = info[i - 2], cur = info[i - 1]
    const sizeChanged = Math.abs(prev.width - cur.width) > 8 || Math.abs(prev.height - cur.height) > 8
    const orientFlip  = (prev.width > prev.height) !== (cur.width > cur.height)
    const blankToText = prev.textLen === 0 && cur.textLen > 0
    const numberReset = prev.pageNum != null && cur.pageNum === 1 && prev.pageNum > 1

    if (cur.filingStart)                reasons.set(i, 'filing')
    else if (prev.filingEnd)            reasons.set(i, 'signature')
    else if (numberReset)               reasons.set(i, 'reset')
    // A long party/address block can spill onto the next page — that page also
    // looks right-anchored, but it continues the same header
    else if (cur.rightHeaderStart && !prev.rightHeaderStart) reasons.set(i, 'header')
    else if (blankToText)               reasons.set(i, 'blank')
    else if (sizeChanged || orientFlip) reasons.set(i, 'size')
  }

  let starts = Array.from(reasons.keys()).sort((a, b) => a - b)

  // Merge segments shorter than minPages into the previous one, unless the
  // boundary is a strong signal (page-number-reset, right-anchored header, or
  // an e-court filing's opening notice / closing signature).
  const STRONG = new Set(['reset', 'header', 'filing', 'signature'])
  let changed = true
  while (changed) {
    changed = false
    for (let k = 1; k < starts.length; k++) {
      const segStart = starts[k]
      const segEnd   = k + 1 < starts.length ? starts[k + 1] - 1 : total
      const len      = segEnd - segStart + 1
      if (len < minPages && !STRONG.has(reasons.get(segStart))) {
        starts.splice(k, 1)
        reasons.delete(segStart)
        changed = true
        break
      }
    }
  }

  return starts.map((s, k) => ({
    from: s,
    to:   k + 1 < starts.length ? starts[k + 1] - 1 : total,
  }))
}

// ─────────────────────────────────────────────────────────────────────────────

function PDFSplitter({ onSwitchTool }) {
  const [file,           setFile]           = useState(null)   // { file: File, filename, size }
  const [fileValidation, setFileValidation] = useState(null)   // { status, message }
  const { addFiles: ctxAddFiles, files: ctxFiles, reportToolState } = usePdfFiles() || {}
  const [totalPages,     setTotalPages]     = useState(null)   // loaded from PDF on file select
  const [splitMode,      setSplitMode]      = useState('pages') // 'pages' | 'size' | 'ranges' | 'auto'
  const [autoMinPages,   setAutoMinPages]   = useState('2')     // auto mode: min pages per detected document
  const [autoRanges,     setAutoRanges]     = useState(null)    // auto mode: detected ranges fed into RangesModal
  const [pagesPerPart,   setPagesPerPart]   = useState('')      // pages mode
  const [partsMode,      setPartsMode]      = useState('perPart') // 'perPart' | 'equalParts'
  const [partsCount,     setPartsCount]     = useState('')      // equal-parts mode: number of parts
  const [sizeTarget,     setSizeTarget]     = useState('')      // size mode
  const [status,         setStatus]         = useState('idle')  // 'idle'|'processing'|'done'|'error'
  const [progress,       setProgress]       = useState(0)
  const [results,        setResults]        = useState([])      // { name, bytes, pageCount, size }
  const [error,          setError]          = useState(null)
  const [previewItem,    setPreviewItem]    = useState(null)    // part being previewed
  const [appendix,       setAppendix]       = useState(null)    // { file, filename, size } | null
  const [appendixError,  setAppendixError]  = useState(null)    // validation error string | null
  const [idMode,         setIdMode]         = useState(false)   // ID form open
  const [idText,         setIdText]         = useState('')      // raw textarea value
  const [showRangesModal,setShowRangesModal] = useState(false)  // ranges modal open
  const [progressLabel,  setProgressLabel]  = useState('Розділення PDF…')
  const [selectedPartIdx,setSelectedPartIdx] = useState(null)  // index of part chosen for pipeline
  // Name-by-content: { status: 'loading'|'ready'|'error', done, numbers: string[], error }
  const [contentNames,   setContentNames]   = useState(null)
  const [contentFormat,  setContentFormat]  = useState('base')  // 'base' = назва + номер | 'only' = тільки номер
  const appendixRef = useRef(null)

  useEffect(() => {
    reportToolState?.('split', file ? 1 : 0, results.length > 0)
  }, [file, results.length, reportToolState])

  // ── Load page count from PDF (using pdf-lib, no worker needed) ────────────

  const loadPageCount = useCallback(async (f) => {
    try {
      const buf = await f.arrayBuffer()
      const doc = await safeLoadPDF(buf)
      setTotalPages(doc.getPageCount())
    } catch {
      setTotalPages(null)
    }
  }, [])

  // ── Appendix file handling ────────────────────────────────────────────────

  const acceptAppendix = useCallback(async (f) => {
    if (!f) return
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      setAppendix({ file: f, filename: f.name, size: f.size })
      setAppendixError('Приймаються лише PDF-файли.')
      return
    }
    setAppendix({ file: f, filename: f.name, size: f.size })
    setAppendixError(null)
    try {
      const buf = await f.arrayBuffer()
      await safeLoadPDF(buf)
    } catch {
      setAppendixError('Не вдалося прочитати PDF-файл')
    }
  }, [])

  const removeAppendix = useCallback(() => { setAppendix(null); setAppendixError(null) }, [])

  // ── File handling ─────────────────────────────────────────────────────────

  const acceptFile = useCallback((f) => {
    if (!f) return
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      setError('Приймаються лише PDF-файли.')
      return
    }
    if (f.size > 500 * 1024 * 1024) {
      setError('Файл перевищує ліміт 500 МБ.')
      return
    }
    setFile({ file: f, filename: f.name, size: f.size })
    setFileValidation({ status: 'validating', message: null })
    setTotalPages(null)
    setError(null)
    setResults([])
    setStatus('idle')
    loadPageCount(f)
    // Register in shared context + validate
    if (ctxAddFiles) ctxAddFiles([f])
    validatePdf(f).then(result => setFileValidation(result))
  }, [loadPageCount, ctxAddFiles])

  // If context has files and no local file selected yet, auto-load first valid file
  useEffect(() => {
    if (file || !ctxFiles || ctxFiles.length === 0) return
    const first = ctxFiles[0]
    setFile({ file: first.file, filename: first.name, size: first.size })
    setFileValidation(first.validation)
    loadPageCount(first.file)
  }, []) // run once on mount

  // ── Validation ────────────────────────────────────────────────────────────

  const pagesNum  = parseInt(pagesPerPart, 10)
  const pagesError = (() => {
    if (pagesPerPart === '') return null
    if (isNaN(pagesNum) || !Number.isInteger(pagesNum) || pagesNum < 1)
      return 'Введіть ціле число більше 0'
    if (totalPages && pagesNum > totalPages)
      return `Не більше ${totalPages} сторінок (розмір документа)`
    return null
  })()

  const partsCountNum = parseInt(partsCount, 10)
  const partsCountError = (() => {
    if (partsCount === '') return null
    if (isNaN(partsCountNum) || !Number.isInteger(partsCountNum) || partsCountNum < 2)
      return 'Введіть ціле число не менше 2'
    if (totalPages && partsCountNum > totalPages)
      return `Не більше ${totalPages} частин (кількість сторінок)`
    return null
  })()

  const sizeNum   = parseFloat(sizeTarget)
  const sizeError = sizeTarget !== '' && (isNaN(sizeNum) || sizeNum < MIN_SIZE_MB)
    ? `Мінімальний розмір — ${MIN_SIZE_MB} МБ`
    : null

  const isProcessing = status === 'processing'

  const canSplit = file && !isProcessing && !appendixError &&
    fileValidation?.status !== 'error' && (
    splitMode === 'pages'  ? (
      partsMode === 'perPart'
        ? pagesPerPart !== '' && !pagesError
        : partsCount   !== '' && !partsCountError
    ) :
    splitMode === 'size'   ? sizeTarget   !== '' && !sizeError  :
    /* ranges | auto */       true
  )

  // ── Split ─────────────────────────────────────────────────────────────────

  const handleSplit = async () => {
    if (!canSplit) return
    // Ranges mode: open the modal instead of processing directly
    if (splitMode === 'ranges') {
      setShowRangesModal(true)
      return
    }
    // Auto mode: detect document boundaries first, then open the modal for review
    if (splitMode === 'auto') {
      await runAutoDetect()
      return
    }

    setError(null)
    setResults([])
    setProgress(0)
    setProgressLabel('Розділення PDF…')
    setStatus('processing')

    try {
      const { PDFDocument } = await import('pdf-lib')
      const srcBytes = await file.file.arrayBuffer()
      const srcDoc   = await safeLoadPDF(srcBytes)
      const total    = srcDoc.getPageCount()
      const baseName = file.filename.replace(/\.pdf$/i, '')
      const parts    = []

      if (splitMode === 'pages') {
        // Load appendix doc once (if provided)
        let appDoc = null
        if (appendix && !appendixError) {
          const appBuf = await appendix.file.arrayBuffer()
          appDoc = await safeLoadPDF(appBuf)
        }

        const saveChunk = async (indices) => {
          const outDoc = await PDFDocument.create()
          const copied = await outDoc.copyPages(srcDoc, indices)
          copied.forEach((p) => outDoc.addPage(p))
          if (appDoc) {
            const appIndices = Array.from({ length: appDoc.getPageCount() }, (_, j) => j)
            const appPages   = await outDoc.copyPages(appDoc, appIndices)
            appPages.forEach((p) => outDoc.addPage(p))
          }
          const bytes   = await outDoc.save()
          const pgCount = indices.length + (appDoc ? appDoc.getPageCount() : 0)
          const idx     = parts.length + 1
          const numStr  = String(idx).padStart(2, '0')
          parts.push({ name: `${numStr}_${baseName}.pdf`, bytes, pageCount: pgCount, size: bytes.byteLength })
        }

        if (partsMode === 'equalParts') {
          // Equal parts: last part always gets ≤ pages than others
          const n         = partsCountNum
          const basePages = Math.floor(total / n)
          const remainder = total % n
          let startPage   = 0
          for (let i = 0; i < n; i++) {
            const chunkSize = i < remainder ? basePages + 1 : basePages
            if (chunkSize === 0) break
            const indices = Array.from({ length: chunkSize }, (_, j) => startPage + j)
            await saveChunk(indices)
            startPage += chunkSize
            setProgress(Math.round((startPage / total) * 95))
          }
        } else {
          // Split into chunks of pagesNum pages each
          const chunkSize = Math.max(1, pagesNum)
          for (let start = 0; start < total; start += chunkSize) {
            const end     = Math.min(start + chunkSize, total)
            const indices = Array.from({ length: end - start }, (_, j) => start + j)
            await saveChunk(indices)
            setProgress(Math.round((end / total) * 95))
          }
        }
      } else {
        // ── Smart size split: guaranteed ≤ targetBytes per output ──────────
        const targetBytes = sizeNum * 1024 * 1024
        let pdfjsDoc  = null
        let startPage = 0
        // Initial pages-per-chunk estimate from file-size ratio
        let countHint = Math.max(1, Math.round(targetBytes / (file.size / total)))

        const renderPages = async (start, count) => {
          const indices = Array.from({ length: count }, (_, j) => start + j)
          const outDoc  = await PDFDocument.create()
          const copied  = await outDoc.copyPages(srcDoc, indices)
          copied.forEach((p) => outDoc.addPage(p))
          return outDoc.save()
        }

        while (startPage < total) {
          const remaining = total - startPage
          let count = Math.min(countHint, remaining)
          let bytes = await renderPages(startPage, count)

          // ── Phase 1: trim until chunk fits within limit ─────────────────
          let tries = 0
          while (bytes.byteLength > targetBytes && count > 1) {
            count = Math.max(1, Math.floor(count * (targetBytes / bytes.byteLength) * 0.95))
            bytes = await renderPages(startPage, count)
            if (++tries > 15) { count = 1; bytes = await renderPages(startPage, 1); break }
          }

          // ── Phase 2: greedy fill — keep adding pages while under limit ──
          // Fixes the "premature close" bug: if there is still room, we must
          // use it instead of opening a new (smaller) output file.
          if (bytes.byteLength <= targetBytes && count < remaining) {
            while (count < remaining) {
              // Estimate how many more pages the remaining headroom can absorb
              const extra     = Math.max(1, Math.floor(count * (targetBytes / bytes.byteLength - 1) * 0.9))
              const nextCount = Math.min(count + extra, remaining)
              const nextBytes = await renderPages(startPage, nextCount)
              if (nextBytes.byteLength <= targetBytes) {
                // All extra pages fit — accept and try to add even more
                count = nextCount
                bytes = nextBytes
                if (count === remaining) break
              } else {
                // Too many — binary-search the exact maximum in [count+1, nextCount-1]
                let lo = count + 1
                let hi = nextCount - 1
                while (lo <= hi) {
                  const mid      = Math.floor((lo + hi) / 2)
                  const midBytes = await renderPages(startPage, mid)
                  if (midBytes.byteLength <= targetBytes) {
                    count = mid
                    bytes = midBytes
                    lo    = mid + 1
                  } else {
                    hi = mid - 1
                  }
                }
                break
              }
            }
          }

          let compressed = false
          let oversized  = false

          // ── Phase 3: single page still too large → rasterize ───────────
          if (bytes.byteLength > targetBytes) {
            if (!pdfjsDoc) {
              setProgressLabel('Завантаження для стиснення…')
              const buf = await file.file.arrayBuffer()
              pdfjsDoc  = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise
            }
            const pageLabel = count === 1
              ? `Стиснення стор. ${startPage + 1}…`
              : `Стиснення стор. ${startPage + 1}–${startPage + count}…`
            setProgressLabel(pageLabel)
            const indices = Array.from({ length: count }, (_, j) => startPage + j)
            const result  = await tryCompressToFit(pdfjsDoc, indices, targetBytes)
            bytes      = result.bytes
            compressed = true
            oversized  = result.oversized
          }

          // Carry the fitted count forward as the next hint — no backoff,
          // because Phase 2 already maximised the chunk.
          countHint = count

          const idx    = parts.length + 1
          const numStr = String(idx).padStart(2, '0')
          parts.push({
            name:       `${numStr}_${baseName}.pdf`,
            bytes,
            pageCount:  count,
            size:       bytes.byteLength,
            compressed,
            oversized,
          })

          startPage += count
          setProgressLabel('Розділення PDF…')
          setProgress(Math.round((startPage / total) * 90))
        }
      }

      if (parts.length === 0) {
        setError('Не вдалося розділити PDF.')
        setStatus('error')
        return
      }

      setResults(parts)
      setProgress(100)
      setStatus('done')
      setSelectedPartIdx(parts.length === 1 ? 0 : null)
      if (file) {
        historyService.addEntry({
          tool:  'split',
          files: [{ name: file.filename, size: file.size }],
          result: { status: 'success', outputName: `${parts.length} файл(ів)`, outputSize: parts.reduce((s, p) => s + p.size, 0) },
        })
      }
    } catch (err) {
      const msg = err.message || "Помилка при розділенні PDF."
      setError(msg)
      setStatus('error')
      if (file) {
        historyService.addEntry({ tool: 'split', files: [{ name: file.filename, size: file.size }], result: { status: 'error', errorMessage: msg } })
      }
    }
  }

  // ── Auto-detect document boundaries ───────────────────────────────────────

  const runAutoDetect = async () => {
    setError(null)
    setProgress(0)
    setProgressLabel('Аналіз структури документа…')
    setStatus('processing')
    try {
      const buf      = await file.file.arrayBuffer()
      const pdfjsDoc = await pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise
      const total    = pdfjsDoc.numPages
      const minPages = Math.max(1, parseInt(autoMinPages, 10) || 1)
      const detected = await detectDocumentBoundaries(pdfjsDoc, total, minPages, (done) => {
        setProgress(Math.round((done / total) * 95))
      })

      setStatus('idle')
      setProgress(0)

      if (detected.length <= 1 && !detected.byTemplate) {
        setError('Не вдалося автоматично виявити межі окремих документів. Спробуйте розділити вручну (діапазони).')
        return
      }

      setAutoRanges(detected)
      setShowRangesModal(true)
    } catch (err) {
      setError(err.message || 'Помилка аналізу документа.')
      setStatus('error')
    }
  }

  // ── Ranges split (called from RangesModal) ────────────────────────────────

  const handleRangesSplit = async (ranges) => {
    setShowRangesModal(false)
    setError(null)
    setResults([])
    setProgress(0)
    setProgressLabel('Розділення PDF…')
    setStatus('processing')

    try {
      const { PDFDocument } = await import('pdf-lib')
      const srcBytes = await file.file.arrayBuffer()
      const srcDoc   = await safeLoadPDF(srcBytes)
      const baseName = file.filename.replace(/\.pdf$/i, '')
      const parts    = []

      for (let i = 0; i < ranges.length; i++) {
        const r       = ranges[i]
        const from    = parseInt(r.from, 10) - 1   // convert to 0-based index
        const to      = parseInt(r.to, 10)          // exclusive upper bound (1-based to → 0-based exclusive)
        const indices = Array.from({ length: to - from }, (_, j) => from + j)

        const outDoc = await PDFDocument.create()
        const copied = await outDoc.copyPages(srcDoc, indices)
        copied.forEach((p) => outDoc.addPage(p))
        const bytes    = await outDoc.save()
        const namePart = r.name.trim()
          ? `${baseName}_${r.name.trim()}.pdf`
          : `${baseName}_ч${parts.length + 1}.pdf`
        parts.push({ name: namePart, bytes, pageCount: indices.length, size: bytes.byteLength })
        setProgress(Math.round(((i + 1) / ranges.length) * 95))
      }

      if (parts.length === 0) {
        setError('Не вдалося розділити PDF.')
        setStatus('error')
        return
      }

      setResults(parts)
      setProgress(100)
      setStatus('done')
      setSelectedPartIdx(parts.length === 1 ? 0 : null)
      if (file) {
        historyService.addEntry({
          tool:  'split',
          files: [{ name: file.filename, size: file.size }],
          result: { status: 'success', outputName: `${parts.length} файл(ів)`, outputSize: parts.reduce((s, p) => s + p.size, 0) },
          settings: { ranges },
        })
      }
    } catch (err) {
      const msg = err.message || "Помилка при розділенні PDF."
      setError(msg)
      setStatus('error')
      if (file) {
        historyService.addEntry({ tool: 'split', files: [{ name: file.filename, size: file.size }], result: { status: 'error', errorMessage: msg } })
      }
    }
  }

  // ── Download helpers ──────────────────────────────────────────────────────

  const downloadPart = (part) => triggerDownload(part.bytes, part.name)

  const previewPart = (part) => setPreviewItem(part)

  const downloadAll = () => results.forEach((p, i) => setTimeout(() => downloadPart(p), i * 250))

  const downloadAllZip = async () => {
    const { zipSync } = await import('fflate')
    const files = {}
    results.forEach((part) => {
      files[part.name] = [new Uint8Array(part.bytes), { level: 0 }]
    })
    const zipBytes = zipSync(files)
    const baseName = file?.filename.replace(/\.pdf$/i, '') ?? 'archive'
    triggerDownload(zipBytes, `${baseName}.zip`, 'application/zip')
  }

  // ── Reset ─────────────────────────────────────────────────────────────────

  const reset = () => {
    setFile(null)
    setTotalPages(null)
    setResults([])
    setStatus('idle')
    setProgress(0)
    setError(null)
    setPagesPerPart('')
    setSizeTarget('')
    setAppendix(null)
    setAppendixError(null)
    setIdMode(false)
    setIdText('')
    setContentNames(null)
    setShowRangesModal(false)
    setSelectedPartIdx(null)
    setAutoRanges(null)
  }

  // ── ID assignment ─────────────────────────────────────────────────────────

  const parseIds = (text) => text.split(/[\s,]+/).filter((s) => s.trim() !== '')

  const openIdMode  = () => { setIdText(''); setIdMode(true) }
  const cancelIdMode = () => { setIdMode(false); setIdText('') }

  const confirmIds = () => {
    const ids = parseIds(idText)
    if (ids.length !== results.length) return
    setResults((prev) =>
      prev.map((part, i) => ({
        ...part,
        // Drop the auto-numbering: "001_" prefix (pages/size modes) or
        // "_ч1" suffix (ranges/auto modes) — the ID replaces it
        name: part.name.replace(/^\d+_/, '').replace(/\.pdf$/i, '').replace(/_ч\d+$/, '') + ' ' + ids[i] + '.pdf',
      })),
    )
    setIdMode(false)
    setIdText('')
  }

  // ── Name by content: credit-agreement number from each part ──────────────

  // "позовна заява 7_ч12.pdf" / "012_name.pdf" → "позовна заява 7"
  const baseOfPart = (name) =>
    name.replace(/^\d+_/, '').replace(/\.pdf$/i, '').replace(/_ч\d+$/, '').trim()

  const CONTENT_BATCH = 25

  const fetchContractBatch = async (batch, offset) => {
    // Hundreds of parts → dozens of requests; retry transient network drops
    let lastErr
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt) await new Promise(r => setTimeout(r, 1000 * attempt))
      try {
        const fd = new FormData()
        batch.forEach((part, j) =>
          fd.append('files', new Blob([part.bytes], { type: 'application/pdf' }), `part_${offset + j}.pdf`))
        const res  = await fetch('/api/contract-numbers', { method: 'POST', body: fd })
        const data = await res.json().catch(() => ({}))
        if (res.ok) return data.results
        lastErr = new Error(data.error || `Помилка сервера (${res.status})`)
        if (res.status < 500 && res.status !== 429) break   // client error — retry won't help
      } catch (err) {
        lastErr = err
      }
    }
    throw lastErr
  }

  // `resume` continues after a failed batch instead of starting over
  const startContentNames = async (resume = false) => {
    setIdMode(false)
    const numbers = resume && contentNames ? [...contentNames.numbers] : new Array(results.length).fill('')
    const from    = resume && contentNames ? contentNames.done : 0
    setContentNames({ status: 'loading', done: from, numbers })
    let start = from
    try {
      for (; start < results.length; start += CONTENT_BATCH) {
        const found = await fetchContractBatch(results.slice(start, start + CONTENT_BATCH), start)
        found.forEach((r, j) => { numbers[start + j] = r.number || '' })
        setContentNames({ status: 'loading', done: Math.min(start + CONTENT_BATCH, results.length), numbers: [...numbers] })
      }
      setContentNames({ status: 'ready', done: results.length, numbers: [...numbers] })
    } catch (err) {
      const msg = err?.message === 'Failed to fetch' ? 'Немає зв\'язку з сервером' : (err?.message || 'Не вдалося розпізнати')
      setContentNames({ status: 'error', done: start, numbers: [...numbers], error: `${msg} (оброблено ${start} з ${results.length})` })
    }
  }

  const editContentNumber = (i, value) =>
    setContentNames(prev => ({ ...prev, numbers: prev.numbers.map((n, k) => k === i ? value : n) }))

  // Final names for preview / apply; parts without a number keep their name.
  // Duplicate names get " (2)", " (3)" … so nothing overwrites in the ZIP.
  const contentNamePreview = (() => {
    if (!contentNames) return []
    const used = new Map()
    return results.map((part, i) => {
      const num = (contentNames.numbers[i] || '').trim().replace(/[\\/:*?"<>|]/g, '-')
      if (!num) return part.name
      let stem = contentFormat === 'only' ? num : `${baseOfPart(part.name)} ${num}`
      const key = stem.toLowerCase()
      const n = (used.get(key) || 0) + 1
      used.set(key, n)
      if (n > 1) stem += ` (${n})`
      return `${stem}.pdf`
    })
  })()

  const applyContentNames = () => {
    const names = contentNamePreview
    setResults(prev => prev.map((part, i) => ({ ...part, name: names[i] })))
    setContentNames(null)
  }

  // ── Derived: part count hint ──────────────────────────────────────────────

  const partsHint = (() => {
    if (splitMode === 'pages') {
      if (partsMode === 'perPart' && pagesPerPart !== '' && !pagesError && totalPages) {
        const n = Math.ceil(totalPages / pagesNum)
        return `PDF буде розділено на ~${n} ${n === 1 ? 'частину' : n < 5 ? 'частини' : 'частин'}`
      }
      if (partsMode === 'equalParts' && partsCount !== '' && !partsCountError && totalPages) {
        const n         = partsCountNum
        const basePages = Math.floor(totalPages / n)
        const remainder = totalPages % n
        if (remainder === 0) {
          return `${n} частин по ${basePages} стор.`
        }
        return `Частини 1–${remainder}: по ${basePages + 1} стор. · Частини ${remainder + 1}–${n}: по ${basePages} стор.`
      }
    }
    if (splitMode === 'size' && sizeTarget !== '' && !sizeError && file) {
      const n = Math.ceil(file.size / (sizeNum * 1024 * 1024))
      return `Приблизно ${n} ${n === 1 ? 'частина' : n < 5 ? 'частини' : 'частин'}`
    }
    return null
  })()

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="card">

      {/* Header */}
      <div className="card-header">
        <div className="card-header-text">
          <div className="card-h1">Розділення PDF</div>
          <div className="card-subtitle">Оберіть режим розділення та завантажте частини</div>
        </div>
      </div>

      {/* ── Upload file ─────────────────────────────────────────────────── */}
      <div className="card-section">
        <div className="section-heading"><span className="step-badge">1</span>Завантажити файл</div>

        {!file ? (
          <FileDropZone onFilesAdded={(files) => acceptFile(files[0])} multiple={false} />
        ) : (
          <div className="split-file-info">
            <div className="split-file-icon">📄</div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="split-file-name" title={file.filename} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.filename}</span>
                <ValidationBadge validation={fileValidation} />
              </div>
              {fileValidation?.status === 'error' && (
                <div className="fi-err-text">{fileValidation.message}</div>
              )}
              {fileValidation?.status === 'warning' && (
                <div className="fi-warn-text">{fileValidation.message}</div>
              )}
              <div className="split-file-size">
                {formatSize(file.size)}
                {totalPages && <span style={{ marginLeft: '6px' }}>· {totalPages} стор.</span>}
              </div>
            </div>
            {status !== 'done' && !isProcessing && (
              <button className="file-btn remove" onClick={reset} title="Видалити файл">
                <svg width="13" height="13" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>
        )}
      </div>

      {/* ── Split settings ───────────────────────────────────────────────── */}
      {file && status !== 'done' && (
        <div className="card-section">
          <div className="section-heading"><span className="step-badge">2</span>Режим розділення</div>

          {/* Mode toggle */}
          <div className="split-mode-toggle">
            <button
              className={`split-mode-btn${splitMode === 'pages' ? ' active' : ''}`}
              onClick={() => setSplitMode('pages')}
            >
              ✂️&nbsp;&nbsp;По сторінках
            </button>
            <button
              className={`split-mode-btn${splitMode === 'size' ? ' active' : ''}`}
              onClick={() => setSplitMode('size')}
            >
              📦&nbsp;&nbsp;По пам'яті
            </button>
            <button
              className={`split-mode-btn${splitMode === 'ranges' ? ' active' : ''}`}
              onClick={() => setSplitMode('ranges')}
            >
              🔖&nbsp;&nbsp;Вручну (діапазони)
            </button>
            <button
              className={`split-mode-btn${splitMode === 'auto' ? ' active' : ''}`}
              onClick={() => setSplitMode('auto')}
            >
              🤖&nbsp;&nbsp;Автоматично
            </button>
          </div>

          {/* ── Pages mode ─────────────────────────────────────────────── */}
          {splitMode === 'pages' && (
            <div style={{ marginTop: '20px' }}>
              <div className="merge-flow-hint" style={{ flexDirection: 'column', alignItems: 'flex-start', marginBottom: '18px' }}>
                <div className="mfh-step"><span className="mfh-num">1</span><span>Оберіть спосіб: «Сторінок на частину» або «Кількість частин»</span></div>
                <div className="mfh-step"><span className="mfh-num">2</span><span>Вкажіть число — скільки сторінок або частин потрібно</span></div>
                <div className="mfh-step"><span className="mfh-num">3</span><span>За потреби додайте додаток (PDF, що додасться до кожної частини)</span></div>
                <div className="mfh-step"><span className="mfh-num">4</span><span>Натисніть «Розділити PDF» і завантажте результат</span></div>
              </div>
              {/* Sub-toggle: per-part vs equal-parts */}
              <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
                <button
                  className={`split-mode-btn${partsMode === 'perPart' ? ' active' : ''}`}
                  style={{ fontSize: '13px', padding: '6px 14px' }}
                  onClick={() => setPartsMode('perPart')}
                  disabled={isProcessing}
                >
                  Сторінок на частину
                </button>
                <button
                  className={`split-mode-btn${partsMode === 'equalParts' ? ' active' : ''}`}
                  style={{ fontSize: '13px', padding: '6px 14px' }}
                  onClick={() => setPartsMode('equalParts')}
                  disabled={isProcessing}
                >
                  Кількість частин
                </button>
              </div>

              {partsMode === 'perPart' && (
                <>
                  <div className="section-heading" style={{ marginBottom: '10px' }}>
                    Сторінок у кожній частині
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      inputMode="numeric"
                      className={`field-input${pagesError ? ' error' : ''}`}
                      style={{ width: '110px' }}
                      placeholder="напр. 10"
                      value={pagesPerPart}
                      onKeyDown={(e) => {
                        if (!/^\d$/.test(e.key) && !['Backspace','Delete','ArrowLeft','ArrowRight','Tab','Home','End'].includes(e.key)) {
                          e.preventDefault()
                        }
                      }}
                      onChange={(e) => setPagesPerPart(e.target.value.replace(/\D/g, ''))}
                      disabled={isProcessing}
                    />
                    <span style={{ fontSize: '14px', color: 'var(--text-muted)', fontWeight: 500 }}>
                      стор. / частина
                    </span>
                  </div>
                  {pagesError && (
                    <p style={{ marginTop: '6px', fontSize: '12px', color: 'var(--red)' }}>
                      {pagesError}
                    </p>
                  )}
                </>
              )}

              {partsMode === 'equalParts' && (
                <>
                  <div className="section-heading" style={{ marginBottom: '10px' }}>
                    Розділити на рівних частин
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <input
                      type="text"
                      inputMode="numeric"
                      className={`field-input${partsCountError ? ' error' : ''}`}
                      style={{ width: '110px' }}
                      placeholder="напр. 12"
                      value={partsCount}
                      onKeyDown={(e) => {
                        if (!/^\d$/.test(e.key) && !['Backspace','Delete','ArrowLeft','ArrowRight','Tab','Home','End'].includes(e.key)) {
                          e.preventDefault()
                        }
                      }}
                      onChange={(e) => setPartsCount(e.target.value.replace(/\D/g, ''))}
                      disabled={isProcessing}
                    />
                    <span style={{ fontSize: '14px', color: 'var(--text-muted)', fontWeight: 500 }}>
                      частин
                    </span>
                  </div>
                  {partsCountError && (
                    <p style={{ marginTop: '6px', fontSize: '12px', color: 'var(--red)' }}>
                      {partsCountError}
                    </p>
                  )}
                </>
              )}

              {partsHint && !pagesError && !partsCountError && (
                <p style={{ marginTop: '7px', fontSize: '12px', color: 'var(--green-dark)', fontWeight: 500 }}>
                  {partsHint}
                </p>
              )}

              {/* ── Appendix ─────────────────────────────────────────── */}
              <div style={{ marginTop: '16px' }}>
                <input
                  ref={appendixRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  style={{ display: 'none' }}
                  onChange={(e) => { acceptAppendix(e.target.files[0]); e.target.value = '' }}
                />
                {!appendix ? (
                  <button
                    className="btn-add-appendix"
                    onClick={() => appendixRef.current?.click()}
                    disabled={isProcessing}
                  >
                    + Додати Додаток
                  </button>
                ) : (
                  <div>
                    <div className="split-file-info" style={{ marginBottom: 0 }}>
                      <div className="split-file-icon">📎</div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="split-file-name" title={appendix.filename}>
                          Додаток:&nbsp;{appendix.filename}
                        </div>
                        <div className="split-file-size">{formatSize(appendix.size)}</div>
                      </div>
                      {!isProcessing && (
                        <button className="file-btn remove" onClick={removeAppendix} title="Видалити додаток">
                          <svg width="13" height="13" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      )}
                    </div>
                    {appendixError && (
                      <p style={{ marginTop: '6px', fontSize: '12px', color: 'var(--red)' }}>
                        {appendixError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ── Size mode ──────────────────────────────────────────────── */}
          {splitMode === 'size' && (
            <div style={{ marginTop: '20px' }}>
              <div className="section-heading" style={{ marginBottom: '10px' }}>
                Бажаний розмір кожної частини
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  inputMode="decimal"
                  className={`field-input${sizeError ? ' error' : ''}`}
                  style={{ width: '110px' }}
                  placeholder="напр. 10"
                  value={sizeTarget}
                  onKeyDown={(e) => {
                    if (!/^\d$/.test(e.key) && e.key !== '.' && !['Backspace','Delete','ArrowLeft','ArrowRight','Tab','Home','End'].includes(e.key)) {
                      e.preventDefault()
                    }
                    // prevent second dot
                    if (e.key === '.' && sizeTarget.includes('.')) e.preventDefault()
                  }}
                  onChange={(e) => setSizeTarget(e.target.value.replace(/[^\d.]/g, '').replace(/^(\d*\.?\d*).*$/, '$1'))}
                  disabled={isProcessing}
                />
                <span style={{ fontSize: '14px', color: 'var(--text-muted)', fontWeight: 500 }}>МБ</span>
                <span style={{ fontSize: '12px', color: 'var(--text-light)' }}>
                  МБ / частина (гарантований ліміт)
                </span>
              </div>
              {sizeError && (
                <p className="split-size-error">{sizeError}</p>
              )}
              {partsHint && !sizeError && (
                <p style={{ marginTop: '7px', fontSize: '12px', color: 'var(--green-dark)', fontWeight: 500 }}>
                  {partsHint}
                </p>
              )}
            </div>
          )}

          {/* ── Ranges mode hint ───────────────────────────────────────── */}
          {splitMode === 'ranges' && (
            <div style={{ marginTop: '20px' }}>
              <p style={{ fontSize: '13px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                Після натискання «Розділити PDF» відкриється редактор діапазонів.
                Виберіть сторінки вручну або введіть номери сторінок.
              </p>
            </div>
          )}

          {/* ── Auto mode ──────────────────────────────────────────────── */}
          {splitMode === 'auto' && (
            <div style={{ marginTop: '20px' }}>
              <div className="merge-flow-hint" style={{ flexDirection: 'column', alignItems: 'flex-start', marginBottom: '18px' }}>
                <div className="mfh-step"><span className="mfh-num">1</span><span>Завантажте файл, що складається з декількох менших документів</span></div>
                <div className="mfh-step"><span className="mfh-num">2</span><span>Інструмент проаналізує розмір сторінок, порожні роздільники, нумерацію та шапку документа (напр. правосторонній блок «Позивач»)</span></div>
                <div className="mfh-step"><span className="mfh-num">3</span><span>Перевірте знайдені межі в редакторі та за потреби скоригуйте</span></div>
                <div className="mfh-step"><span className="mfh-num">4</span><span>Натисніть «Нарізати PDF» і завантажте результат</span></div>
              </div>

              <div className="section-heading" style={{ marginBottom: '10px' }}>
                Мінімум сторінок на документ
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  inputMode="numeric"
                  className="field-input"
                  style={{ width: '110px' }}
                  placeholder="напр. 2"
                  value={autoMinPages}
                  onKeyDown={(e) => {
                    if (!/^\d$/.test(e.key) && !['Backspace','Delete','ArrowLeft','ArrowRight','Tab','Home','End'].includes(e.key)) {
                      e.preventDefault()
                    }
                  }}
                  onChange={(e) => setAutoMinPages(e.target.value.replace(/\D/g, ''))}
                  disabled={isProcessing}
                />
                <span style={{ fontSize: '12px', color: 'var(--text-light)' }}>
                  менші знахідки об'єднуються з сусіднім документом (фільтрує хибні розриви)
                </span>
              </div>
              <p style={{ marginTop: '10px', fontSize: '12px', color: 'var(--text-muted)', lineHeight: 1.5 }}>
                Визначення меж наближене — результат завжди можна перевірити й підправити перед розділенням.
              </p>
            </div>
          )}

          {/* Split button */}
          <div style={{ marginTop: '24px' }}>
            <button className="btn-merge" onClick={handleSplit} disabled={!canSplit}>
              {isProcessing
                ? (splitMode === 'auto' ? 'Аналіз…' : 'Розділення…')
                : splitMode === 'ranges'
                  ? '🔖 Відкрити редактор діапазонів'
                  : splitMode === 'auto'
                    ? '🤖 Знайти документи'
                    : '✂️ Розділити PDF'}
            </button>
          </div>

          {isProcessing && (
            <div style={{ marginTop: '16px' }}>
              <ProgressBar
                progress={progress}
                label={progressLabel}
                sublabel="Обробка на клієнті…"
              />
            </div>
          )}
        </div>
      )}

      {/* ── Results ─────────────────────────────────────────────────────── */}
      {status === 'done' && results.length > 0 && (
        <div className="card-section">
          <div className="section-heading"><span className="step-badge step-badge--done">✓</span>Готово</div>

          <div className="merge-result" style={{ marginBottom: '16px' }}>
            <div className="merge-result-icon">✅</div>
            <div className="merge-result-info">
              <div className="merge-result-name">
                Розділено на {results.length}&nbsp;
                {results.length === 1 ? 'частину' : results.length < 5 ? 'частини' : 'частин'}
              </div>
              <div className="merge-result-size">
                {file.filename}
                {results.some(r => r.compressed) && (
                  <span style={{ marginLeft: '8px', color: 'var(--yellow)', fontSize: '11px', fontWeight: 600 }}>
                    · деякі стор. стиснено
                  </span>
                )}
              </div>
            </div>
          </div>

          {results.some(r => r.oversized) && (
            <div className="split-oversized-warning">
              ⚠ Окремі сторінки перевищують ліміт навіть після максимального стиснення.
              Для них потрібен зовнішній компресор.
            </div>
          )}

          <div className="split-parts-list">
            {results.map((part, i) => (
              <div key={i} className={`split-part-row${part.oversized ? ' oversized' : ''}`}>
                <span className="split-part-num">{i + 1}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="split-part-name">{part.name}</div>
                  <div className="split-part-meta">
                    {part.pageCount}&nbsp;стор.&nbsp;·&nbsp;{formatSize(part.size)}
                    {part.compressed && !part.oversized && (
                      <span className="split-part-badge badge-compressed">стиснено</span>
                    )}
                    {part.oversized && (
                      <span className="split-part-badge badge-oversized">⚠ &gt;ліміт</span>
                    )}
                  </div>
                </div>
                <button
                  className="btn-part-preview"
                  onClick={() => previewPart(part)}
                  title="Переглянути PDF"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                  Перегляд
                </button>
                <button
                  className="btn-preview"
                  style={{ padding: '6px 14px', fontSize: '12px' }}
                  onClick={() => downloadPart(part)}
                >
                  ⬇&nbsp;Завантажити
                </button>
              </div>
            ))}
          </div>

          {/* ── Name by content (credit-agreement number) ─────────────────── */}
          {contentNames && (
            <div className="id-form">
              <div className="id-form-title">
                Назва за вмістом — номер кредитного договору
              </div>

              {contentNames.status === 'loading' && (
                <p className="id-count-hint">
                  Аналіз файлів… {contentNames.done} / {results.length}
                </p>
              )}
              {contentNames.status === 'error' && (
                <p className="id-count-hint warn">⚠ {contentNames.error}</p>
              )}

              {contentNames.status === 'ready' && (() => {
                const found = contentNames.numbers.filter(n => n.trim()).length
                return (
                  <>
                    <p className={`id-count-hint${found === results.length ? ' ok' : ' warn'}`}>
                      {found === results.length
                        ? `✓ Номер знайдено у всіх ${found} файлах`
                        : `Знайдено ${found} з ${results.length}. Порожні можна заповнити вручну — інакше назва не зміниться`}
                    </p>

                    <div className="content-name-format">
                      <button
                        className={`split-mode-btn${contentFormat === 'base' ? ' active' : ''}`}
                        onClick={() => setContentFormat('base')}
                      >Назва + номер</button>
                      <button
                        className={`split-mode-btn${contentFormat === 'only' ? ' active' : ''}`}
                        onClick={() => setContentFormat('only')}
                      >Тільки номер</button>
                    </div>

                    <div className="id-preview content-name-list">
                      {results.map((part, i) => (
                        <div key={i} className="id-preview-row content-name-row">
                          <span className="content-name-idx">{i + 1}</span>
                          <input
                            className={`content-name-input${contentNames.numbers[i].trim() ? '' : ' empty'}`}
                            value={contentNames.numbers[i]}
                            placeholder="не знайдено"
                            onChange={e => editContentNumber(i, e.target.value)}
                          />
                          <span className="id-preview-name" title={contentNamePreview[i]}>
                            → {contentNamePreview[i]}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                )
              })()}

              <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                {contentNames.status === 'error' ? (
                  <button className="btn-merge" style={{ flex: 1 }} onClick={() => startContentNames(true)}>
                    Продовжити
                  </button>
                ) : (
                  <button
                    className="btn-merge"
                    style={{ flex: 1 }}
                    onClick={applyContentNames}
                    disabled={contentNames.status !== 'ready'}
                  >
                    Застосувати назви
                  </button>
                )}
                <button className="btn-secondary" onClick={() => setContentNames(null)} style={{ flexShrink: 0 }}>
                  Скасувати
                </button>
              </div>
            </div>
          )}

          {/* ── ID assignment ──────────────────────────────────────────── */}
          {contentNames ? null : !idMode ? (
            <div style={{ display: 'flex', gap: '8px', marginTop: '14px', flexWrap: 'wrap' }}>
              <button className="btn-add-appendix" onClick={openIdMode}>
                + Додати ID
              </button>
              <button
                className="btn-add-appendix"
                onClick={() => startContentNames()}
                title="Назвати файли за номером кредитного договору з їхнього тексту"
              >
                📄 Назва за вмістом
              </button>
            </div>
          ) : (() => {
            const parsedIds = parseIds(idText)
            const countOk   = parsedIds.length === results.length
            const hasInput  = idText.trim() !== ''
            return (
              <div className="id-form">
                <div className="id-form-title">
                  Введіть {results.length} ID (через пробіл, кому або Enter)
                </div>

                <textarea
                  className="id-textarea"
                  rows={3}
                  placeholder={'Наприклад:\n123 456 789\nабо 123, 456, 789'}
                  value={idText}
                  onChange={(e) => setIdText(e.target.value)}
                  autoFocus
                />

                {/* Count feedback */}
                {hasInput && (
                  <p className={`id-count-hint${countOk ? ' ok' : ' warn'}`}>
                    {countOk
                      ? `✓ Введено ${parsedIds.length} ID — відповідає кількості файлів`
                      : `Введено ${parsedIds.length} ID, очікується ${results.length}`}
                  </p>
                )}

                {/* Live preview */}
                {hasInput && parsedIds.length > 0 && (
                  <div className="id-preview">
                    {results.map((part, i) => (
                      <div key={i} className="id-preview-row">
                        <span className="id-preview-name" title={part.name}>{part.name}</span>
                        <span className={`id-preview-id${parsedIds[i] ? '' : ' empty'}`}>
                          {parsedIds[i] ?? '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                  <button
                    className="btn-merge"
                    style={{ flex: 1 }}
                    onClick={confirmIds}
                    disabled={!countOk}
                  >
                    Підтвердити
                  </button>
                  <button className="btn-secondary" onClick={cancelIdMode} style={{ flexShrink: 0 }}>
                    Скасувати
                  </button>
                </div>
              </div>
            )
          })()}

          <div style={{ display: 'flex', gap: '10px', marginTop: '16px', flexWrap: 'wrap' }}>
            <button
              className="btn-merge"
              style={{ flex: 1, minWidth: '160px' }}
              onClick={downloadAll}
            >
              ⬇ Завантажити всі ({results.length})
            </button>
            <button
              className="btn-preview"
              style={{ flex: 1, minWidth: '160px' }}
              onClick={downloadAllZip}
            >
              ⬇ Завантажити ZIP архівом
            </button>
            <button className="btn-secondary" onClick={reset} style={{ flexShrink: 0 }}>
              Новий файл
            </button>
          </div>
        </div>
      )}

      {/* ── Post-action ── */}
      {results.length > 0 && onSwitchTool && (
        <div className="card-section">

          {/* When multiple parts exist — ask which one to pass to the next tool */}
          {results.length > 1 && (
            <div className="split-pipeline-pick">
              <div className="split-pipeline-pick-title">
                Який файл передати далі?
              </div>
              <div className="split-pipeline-pick-list">
                {results.map((part, i) => (
                  <button
                    key={i}
                    className={`split-pipeline-pick-btn${selectedPartIdx === i ? ' selected' : ''}`}
                    onClick={() => setSelectedPartIdx(i)}
                    type="button"
                  >
                    <span className="split-pipeline-pick-num">{i + 1}</span>
                    <span className="split-pipeline-pick-name" title={part.name}>{part.name}</span>
                    <span className="split-pipeline-pick-meta">{part.pageCount} стор. · {formatSize(part.size)}</span>
                    {selectedPartIdx === i && (
                      <span className="split-pipeline-pick-check">✓</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          <PostActionBlock
            onGoHome={() => onSwitchTool('home')}
            requireSelection={results.length > 1 && selectedPartIdx === null}
            getResultFile={selectedPartIdx !== null ? async () => {
              const part = results[selectedPartIdx]
              return new File([part.bytes], part.name, { type: 'application/pdf' })
            } : undefined}
            resultInfo={selectedPartIdx !== null ? {
              name: results[selectedPartIdx].name,
              size: results[selectedPartIdx].size,
              sourceLabel: 'Розділення',
            } : undefined}
          />
        </div>
      )}

      {/* ── Ranges modal ────────────────────────────────────────────────── */}
      {showRangesModal && file && (
        <RangesModal
          fileObj={file.file}
          totalPages={totalPages ?? 0}
          filename={file.filename}
          onClose={() => { setShowRangesModal(false); setAutoRanges(null) }}
          onSplit={(ranges) => { handleRangesSplit(ranges); setAutoRanges(null) }}
          initialRanges={autoRanges}
        />
      )}

      {/* ── Preview modal ───────────────────────────────────────────────── */}
      {previewItem && (
        <FilePreviewModal src={previewItem} onClose={() => setPreviewItem(null)} />
      )}

      {/* ── Error ───────────────────────────────────────────────────────── */}
      {error && (
        <div style={{
          margin: '0 32px 24px',
          padding: '12px 14px',
          background: 'var(--red-light)',
          border: '1px solid rgba(224,82,82,0.3)',
          borderRadius: '10px',
          display: 'flex', alignItems: 'flex-start', gap: '10px',
        }}>
          <span style={{ fontSize: '15px', flexShrink: 0, marginTop: '1px' }}>⚠️</span>
          <span style={{ fontSize: '13px', color: '#c0392b', flex: 1 }}>{error}</span>
          <button
            onClick={() => setError(null)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '16px', color: '#c0392b', padding: 0, lineHeight: 1, flexShrink: 0 }}
          >×</button>
        </div>
      )}

    </div>
  )
}

export default PDFSplitter
