import { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import { pdfjsLib } from '../pdfCache'
import { triggerDownload, parseRanges } from '../utils'
import FileDropZone from './FileDropZone'
import PDFViewerModal from './PDFViewerModal'
import PostActionBlock from './PostActionBlock'
import { usePdfFiles } from '../context/PdfFilesContext'
import { safeLoadPDF } from '../utils/pdfLoader'
import { useHotkeys } from '../hooks/useHotkeys'
import { historyService } from '../historyService'

// ─── Extract zoom overlay ─────────────────────────────────────────────────────

function ExtractZoomOverlay({ sourceCanvas, cardBounds }) {
  const destRef = useRef(null)

  useEffect(() => {
    const dest = destRef.current
    if (!dest || !sourceCanvas || sourceCanvas.width === 0) return
    dest.width  = sourceCanvas.width
    dest.height = sourceCanvas.height
    dest.getContext('2d').drawImage(sourceCanvas, 0, 0)
  }, [sourceCanvas])

  if (!sourceCanvas || !cardBounds) return null

  const ZOOM_W = 272
  const ZOOM_H = sourceCanvas.width > 0
    ? Math.round(ZOOM_W * sourceCanvas.height / sourceCanvas.width)
    : Math.round(ZOOM_W * 1.414)

  const vpW = window.innerWidth
  const vpH = window.innerHeight

  let left = cardBounds.right + 14
  if (left + ZOOM_W > vpW - 8) left = cardBounds.left - ZOOM_W - 14
  let top = Math.round(cardBounds.top + (cardBounds.height - ZOOM_H) / 2)
  top = Math.max(8, Math.min(top, vpH - ZOOM_H - 8))

  return createPortal(
    <div style={{
      position: 'fixed', left, top,
      width: ZOOM_W, height: ZOOM_H,
      zIndex: 9999, pointerEvents: 'none',
      borderRadius: '10px', overflow: 'hidden',
      border: '2px solid var(--green)',
      boxShadow: '0 16px 48px rgba(0,0,0,0.30)',
      background: '#fff',
    }}>
      <canvas ref={destRef} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>,
    document.body
  )
}

// ─── Extract preview thumbnail ────────────────────────────────────────────────

function ExtractThumb({ pdfjsDoc, pageNum, rotation, displayNum, onZoom, onZoomEnd }) {
  const canvasRef = useRef(null)
  const wrapRef   = useRef(null)
  const doneRef   = useRef(false)

  useEffect(() => {
    if (!pdfjsDoc || !canvasRef.current) return
    const canvas = canvasRef.current
    const obs = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || doneRef.current) return
      doneRef.current = true
      obs.disconnect()
      try {
        const pg = await pdfjsDoc.getPage(pageNum)
        const vp = pg.getViewport({ scale: 0.65 })
        canvas.width  = Math.round(vp.width)
        canvas.height = Math.round(vp.height)
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await pg.render({ canvasContext: ctx, viewport: vp }).promise
      } catch {}
    }, { rootMargin: '300px' })
    obs.observe(canvas)
    return () => obs.disconnect()
  }, [pdfjsDoc, pageNum])

  const scaleForRot = (rotation === 90 || rotation === 270) ? 'scale(0.75)' : ''
  const transform   = scaleForRot
    ? `rotate(${rotation}deg) ${scaleForRot}`
    : `rotate(${rotation}deg)`

  const handleMouseEnter = () => {
    const canvas = canvasRef.current
    const wrap   = wrapRef.current
    if (canvas && wrap && canvas.width > 0) {
      onZoom?.(canvas, wrap.getBoundingClientRect())
    }
  }

  return (
    <div
      ref={wrapRef}
      className="ext-thumb"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={() => onZoomEnd?.()}
    >
      <div className="ext-thumb-inner">
        <canvas
          ref={canvasRef}
          className="ext-thumb-canvas"
          style={{ transform, transition: 'transform 0.2s' }}
        />
      </div>
      <span className="ext-thumb-num">с.&nbsp;{displayNum}</span>
    </div>
  )
}

// ─── Extract preview modal ────────────────────────────────────────────────────

function ExtractPreviewModal({ selPgs, srcs, onClose, onDownload }) {
  const [zoomData, setZoomData] = useState(null)

  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose])

  const getPdfjsDoc = (srcIdx) =>
    srcIdx >= 0 && srcIdx < srcs.length ? srcs[srcIdx].pdfjsDoc : null

  const handleZoom    = useCallback((canvasEl, cardBounds) => setZoomData({ canvasEl, cardBounds }), [])
  const handleZoomEnd = useCallback(() => setZoomData(null), [])

  return createPortal(
    <div
      className="ext-overlay"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className="ext-card">
        <div className="ext-header">
          <span className="ext-title">Витяг сторінок</span>
          <span className="ext-count">{selPgs.length}&nbsp;стор.</span>
        </div>
        <div className="ext-grid">
          {selPgs.map((page, i) => (
            <ExtractThumb
              key={page.id}
              pdfjsDoc={getPdfjsDoc(page.srcIdx)}
              pageNum={page.localPageNum}
              rotation={page.rotation}
              displayNum={i + 1}
              onZoom={handleZoom}
              onZoomEnd={handleZoomEnd}
            />
          ))}
        </div>
        <div className="ext-footer">
          <button className="btn-secondary" onClick={onClose}>← Назад</button>
          <button className="btn-merge" onClick={onDownload}>⬇ Завантажити PDF</button>
        </div>
      </div>

      {zoomData && (
        <ExtractZoomOverlay
          sourceCanvas={zoomData.canvasEl}
          cardBounds={zoomData.cardBounds}
        />
      )}
    </div>,
    document.body
  )
}

// ─── Page preview modal (double-click) ───────────────────────────────────────

function PagePreviewModal({ page, pdfjsDoc, displayNum, totalPages, onClose, onPrev, onNext }) {
  const canvasRef = useRef(null)
  const doneRef   = useRef(false)

  useEffect(() => {
    doneRef.current = false
  }, [page])

  useEffect(() => {
    if (!pdfjsDoc || !canvasRef.current) return
    const canvas = canvasRef.current
    doneRef.current = false
    ;(async () => {
      try {
        const pg  = await pdfjsDoc.getPage(page.localPageNum)
        const vp  = pg.getViewport({ scale: 1.8, rotation: page.rotation })
        canvas.width  = Math.round(vp.width)
        canvas.height = Math.round(vp.height)
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await pg.render({ canvasContext: ctx, viewport: vp }).promise
        doneRef.current = true
      } catch {}
    })()
  }, [pdfjsDoc, page])

  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape')     onClose()
      if (e.key === 'ArrowLeft')  onPrev()
      if (e.key === 'ArrowRight') onNext()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClose, onPrev, onNext])

  return createPortal(
    <div className="pp-preview-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="pp-preview-modal">
        {/* Header */}
        <div className="pp-preview-header">
          <span className="pp-preview-title">Сторінка {displayNum} / {totalPages}</span>
          <button className="pp-preview-close" onClick={onClose} aria-label="Закрити">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M1 1l12 12M13 1L1 13"/>
            </svg>
          </button>
        </div>

        {/* Canvas */}
        <div className="pp-preview-body">
          <canvas ref={canvasRef} className="pp-preview-canvas" />
        </div>

        {/* Nav footer */}
        <div className="pp-preview-footer">
          <button className="pp-preview-nav" onClick={onPrev} disabled={displayNum <= 1} title="Попередня (←)">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M10 2L4 8L10 14"/>
            </svg>
          </button>
          <span className="pp-preview-counter">{displayNum} / {totalPages}</span>
          <button className="pp-preview-nav" onClick={onNext} disabled={displayNum >= totalPages} title="Наступна (→)">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 2L12 8L6 14"/>
            </svg>
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ─── Page card ────────────────────────────────────────────────────────────────

function PageCard({
  page, pdfjsDoc, displayNum, index, isSelected, onToggle, onPreview,
  isDragging, dropSide,
  onDragStart, onDragOver, onDragEnd, onDrop,
  onTouchStart,
}) {
  const canvasRef   = useRef(null)
  const renderedRef = useRef(false)

  useEffect(() => { renderedRef.current = false }, [pdfjsDoc, page.localPageNum])

  useEffect(() => {
    if (!pdfjsDoc || !canvasRef.current) return
    const canvas   = canvasRef.current
    const observer = new IntersectionObserver(async ([entry]) => {
      if (!entry.isIntersecting || renderedRef.current) return
      renderedRef.current = true
      observer.disconnect()
      try {
        const pg  = await pdfjsDoc.getPage(page.localPageNum)
        const vp  = pg.getViewport({ scale: 0.28 })
        canvas.width  = Math.round(vp.width)
        canvas.height = Math.round(vp.height)
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await pg.render({ canvasContext: ctx, viewport: vp }).promise
      } catch {}
    }, { rootMargin: '200px' })
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [pdfjsDoc, page.localPageNum])

  const rot         = page.rotation
  const scaleForRot = (rot === 90 || rot === 270) ? 'scale(0.75)' : ''
  const transform   = scaleForRot ? `rotate(${rot}deg) ${scaleForRot}` : `rotate(${rot}deg)`
  const badgeText   = rot === 90 ? '90°' : rot === 180 ? '180°' : rot === 270 ? '270°' : null

  let cls = 'page-card'
  if (isSelected)            cls += ' page-card-selected'
  if (isDragging)            cls += ' page-card-dragging'
  if (dropSide === 'before') cls += ' drop-before'
  if (dropSide === 'after')  cls += ' drop-after'

  return (
    <div
      className={cls}
      data-idx={index}
      draggable
      onClick={onToggle}
      onDoubleClick={(e) => { e.stopPropagation(); onPreview?.() }}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        // Firefox requires setData to activate DnD
        e.dataTransfer.setData('text/plain', String(index))
        onDragStart(index, e)
      }}
      onDragOver={(e) => {
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        onDragOver(index, e)
      }}
      onDragEnd={onDragEnd}
      onDrop={(e) => { e.preventDefault(); onDrop(index, e) }}
      onTouchStart={(e) => onTouchStart(index, e)}
      title={`Сторінка ${displayNum} · Подвійний клік для перегляду`}
    >
      <div className={`page-card-check${isSelected ? ' visible' : ''}`}>✓</div>
      {badgeText && <div className="page-card-badge">{badgeText}</div>}

      <div className="page-card-thumb">
        {pdfjsDoc ? (
          <canvas
            ref={canvasRef}
            className="page-card-canvas"
            style={{ transform, transition: 'transform 0.3s ease' }}
          />
        ) : (
          <svg
            className="page-card-svg"
            viewBox="0 0 60 80"
            fill="none"
            style={{ transform, transition: 'transform 0.3s ease' }}
          >
            <rect width="60" height="80" rx="2" fill="#f4f6f8"/>
            <line x1="8" y1="16" x2="52" y2="16" stroke="#cdd4de" strokeWidth="2"/>
            <line x1="8" y1="26" x2="52" y2="26" stroke="#cdd4de" strokeWidth="2"/>
            <line x1="8" y1="36" x2="44" y2="36" stroke="#cdd4de" strokeWidth="2"/>
            <line x1="8" y1="46" x2="50" y2="46" stroke="#cdd4de" strokeWidth="2"/>
            <line x1="8" y1="56" x2="38" y2="56" stroke="#cdd4de" strokeWidth="2"/>
            <line x1="8" y1="66" x2="46" y2="66" stroke="#cdd4de" strokeWidth="2"/>
          </svg>
        )}
      </div>

      <span className="page-card-num">{displayNum}</span>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────

function PDFPages({ onSwitchTool }) {
  // srcs[i] = { buffer: ArrayBuffer (safe copy for pdf-lib), pdfjsDoc }
  const [srcs,        setSrcs]        = useState([])
  const { addFiles: ctxAddFiles, files: ctxFiles, reportToolState } = usePdfFiles() || {}
  // pages[i] = { id, srcIdx, localPageNum, rotation, deleted }
  const [pages,       setPages]       = useState([])
  const [selected,    setSelected]    = useState(new Set())
  const [rangeInput,  setRangeInput]  = useState('')
  const [outputName,  setOutputName]  = useState('')
  const [fileNameError, setFileNameError] = useState(false)
  const [showDrop,    setShowDrop]    = useState(true)
  const [appendMode,  setAppendMode]  = useState(false)
  const [toast,       setToast]       = useState(null)
  const [loading,     setLoading]     = useState(false)
  const [saving,            setSaving]            = useState(false)
  const [encryptionWarning, setEncryptionWarning] = useState(false)
  const [previewBytes,     setPreviewBytes]     = useState(null)
  const [previewBusy,      setPreviewBusy]      = useState(false)
  const [showExtractModal, setShowExtractModal] = useState(false)
  const [savedBytes,       setSavedBytes]       = useState(null)  // pipeline
  const [savedName,        setSavedName]        = useState(null)  // pipeline
  const [previewIdx,       setPreviewIdx]       = useState(null)  // double-click preview

  // ── Drag-and-drop state ──────────────────────────────────────────────────
  // Set of active-page indices currently being dragged (null when idle)
  const [draggingGroup, setDraggingGroup] = useState(null)
  // Where to show the drop indicator: { targetIdx, side: 'before'|'after' } | null
  const [dropInfo,      setDropInfo]      = useState(null)

  // Refs for values needed inside document listeners (avoid stale closures)
  const dragGroupRef = useRef(null)   // mirrors draggingGroup but ref-stable
  const dropInfoRef  = useRef(null)   // mirrors dropInfo but ref-stable

  // Always-current refs for use inside useCallback / document listeners
  const selectedRef  = useRef(selected)
  const activePgsRef = useRef([])
  selectedRef.current = selected  // updated every render

  // Touch drag tracking
  const touchRef = useRef({
    active:   false,
    groupSet: null,
    ghostEl:  null,
    startX:   0,
    startY:   0,
    origLeft: 0,
    origTop:  0,
  })

  const nextIdRef  = useRef(1)
  const toastTimer = useRef(null)

  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current) }, [])

  useEffect(() => {
    reportToolState?.('pages', srcs.length, savedBytes !== null)
  }, [srcs.length, savedBytes, reportToolState])

  // ── Toast ─────────────────────────────────────────────────────────────────

  const showToast = useCallback((msg) => {
    setToast(msg)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 2200)
  }, [])

  // ── Group reorder ─────────────────────────────────────────────────────────
  // groupSet: Set of indices within activePgs; insertBeforeIdx: position to insert before

  const reorderGroup = useCallback((groupSet, insertBeforeIdx) => {
    setPages(prev => {
      const active  = prev.filter(p => !p.deleted)
      const deleted = prev.filter(p =>  p.deleted)

      const sortedGroupIdxs = [...groupSet].sort((a, b) => a - b)
      const movingItems     = sortedGroupIdxs.map(i => active[i])
      const restItems       = active.filter((_, i) => !groupSet.has(i))

      // Adjust insertion index for items we removed before it
      const movingBefore   = sortedGroupIdxs.filter(i => i < insertBeforeIdx).length
      const adjustedInsert = Math.max(0, insertBeforeIdx - movingBefore)

      const result = [...restItems]
      result.splice(adjustedInsert, 0, ...movingItems)
      return [...result, ...deleted]
    })
  }, [])

  // ── HTML5 DnD handlers ────────────────────────────────────────────────────

  const handleDragStart = useCallback((index, e) => {
    const activePgs = activePgsRef.current
    const sel       = selectedRef.current
    const page      = activePgs[index]

    // Build group: if dragging a selected page → move all selected; else just this one
    let groupSet
    if (page && sel.has(page.id)) {
      groupSet = new Set(
        activePgs
          .map((p, i) => (sel.has(p.id) ? i : -1))
          .filter(i => i >= 0)
      )
    } else {
      groupSet = new Set([index])
    }

    dragGroupRef.current = groupSet
    setDraggingGroup(new Set(groupSet)) // new Set to trigger re-render

    // Custom ghost for group drag
    if (groupSet.size > 1 && e) {
      const ghost = document.createElement('div')
      ghost.style.cssText = [
        'position:fixed', 'top:-9999px', 'left:-9999px',
        'width:80px', 'height:96px',
        'background:#fff',
        'border:2px solid #22a05a',
        'border-radius:10px',
        'display:flex', 'align-items:center', 'justify-content:center',
        'flex-direction:column', 'gap:6px',
        'box-shadow:0 8px 24px rgba(0,0,0,0.22)',
        'font-family:DM Sans,sans-serif',
      ].join(';')
      ghost.innerHTML = `<span style="font-size:26px">📄</span><span style="font-size:11px;color:#22a05a;font-weight:600">${groupSet.size} стор.</span>`
      document.body.appendChild(ghost)
      e.dataTransfer.setDragImage(ghost, 40, 48)
      setTimeout(() => ghost.remove(), 0)
    }
  }, [])

  const handleDragOver = useCallback((index, e) => {
    const rect = e.currentTarget.getBoundingClientRect()
    const side = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    const next = { targetIdx: index, side }
    if (dropInfoRef.current?.targetIdx === index && dropInfoRef.current?.side === side) return
    dropInfoRef.current = next
    setDropInfo(next)
  }, [])

  const handleDragEnd = useCallback(() => {
    dragGroupRef.current = null
    dropInfoRef.current  = null
    setDraggingGroup(null)
    setDropInfo(null)
  }, [])

  const handleDrop = useCallback((index, e) => {
    const groupSet = dragGroupRef.current
    if (!groupSet || groupSet.size === 0) return

    const rect = e.currentTarget.getBoundingClientRect()
    const side = e.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
    const insertBefore = side === 'before' ? index : index + 1

    reorderGroup(groupSet, insertBefore)

    dragGroupRef.current = null
    dropInfoRef.current  = null
    setDraggingGroup(null)
    setDropInfo(null)
  }, [reorderGroup])

  // ── Touch DnD (mobile) ────────────────────────────────────────────────────

  const handleTouchStart = useCallback((index, e) => {
    const touch = e.touches[0]
    const td    = touchRef.current
    td.active   = false
    td.groupSet = null
    td.startX   = touch.clientX
    td.startY   = touch.clientY
    td.ghostEl  = null
    // Store the start index so onTouchMove can build the group once threshold is met
    td._startIdx = index
  }, [])

  useEffect(() => {
    const onTouchMove = (e) => {
      const td = touchRef.current
      if (td._startIdx === null && td._startIdx !== 0) return

      const touch = e.touches[0]
      const dx    = touch.clientX - td.startX
      const dy    = touch.clientY - td.startY

      if (!td.active) {
        if (Math.hypot(dx, dy) < 8) return
        td.active = true

        // Build group (same logic as handleDragStart)
        const activePgs = activePgsRef.current
        const sel       = selectedRef.current
        const page      = activePgs[td._startIdx]
        let groupSet
        if (page && sel.has(page.id)) {
          groupSet = new Set(
            activePgs
              .map((p, i) => (sel.has(p.id) ? i : -1))
              .filter(i => i >= 0)
          )
        } else {
          groupSet = new Set([td._startIdx])
        }
        td.groupSet = groupSet
        dragGroupRef.current = groupSet
        setDraggingGroup(new Set(groupSet))

        // Build ghost element
        if (groupSet.size > 1) {
          const ghost = document.createElement('div')
          ghost.style.cssText = [
            'position:fixed',
            `left:${touch.clientX - 40}px`,
            `top:${touch.clientY - 48}px`,
            'width:80px', 'height:96px',
            'background:#fff',
            'border:2px solid #22a05a',
            'border-radius:10px',
            'display:flex', 'align-items:center', 'justify-content:center',
            'flex-direction:column', 'gap:6px',
            'box-shadow:0 8px 24px rgba(0,0,0,0.22)',
            'font-family:DM Sans,sans-serif',
            'pointer-events:none', 'z-index:9999',
          ].join(';')
          ghost.innerHTML = `<span style="font-size:26px">📄</span><span style="font-size:11px;color:#22a05a;font-weight:600">${groupSet.size} стор.</span>`
          document.body.appendChild(ghost)
          td.ghostEl  = ghost
          td.origLeft = touch.clientX - 40
          td.origTop  = touch.clientY - 48
        } else {
          const cards    = document.querySelectorAll('.page-card')
          const origCard = cards[td._startIdx]
          if (origCard) {
            const rect  = origCard.getBoundingClientRect()
            const ghost = origCard.cloneNode(true)
            ghost.style.cssText = [
              'position:fixed',
              `left:${rect.left}px`,
              `top:${rect.top}px`,
              `width:${rect.width}px`,
              `height:${rect.height}px`,
              'pointer-events:none', 'z-index:9999',
              'opacity:0.85',
              'transform:scale(1.07) rotate(-2deg)',
              'box-shadow:0 14px 36px rgba(0,0,0,0.28)',
              'transition:none', 'border-radius:10px',
            ].join(';')
            document.body.appendChild(ghost)
            td.ghostEl  = ghost
            td.origLeft = rect.left
            td.origTop  = rect.top
          }
        }
      }

      if (!td.active) return
      e.preventDefault()

      // Move ghost
      if (td.ghostEl) {
        td.ghostEl.style.left = `${td.origLeft + dx}px`
        td.ghostEl.style.top  = `${td.origTop  + dy}px`
      }

      // Find card under finger
      if (td.ghostEl) td.ghostEl.style.display = 'none'
      const el = document.elementFromPoint(touch.clientX, touch.clientY)
      if (td.ghostEl) td.ghostEl.style.display = ''

      const card = el?.closest('.page-card')
      if (card) {
        const idx = parseInt(card.dataset.idx, 10)
        if (!isNaN(idx)) {
          const rect = card.getBoundingClientRect()
          const side = touch.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
          const next = { targetIdx: idx, side }
          dropInfoRef.current = next
          setDropInfo(next)
        }
      } else {
        dropInfoRef.current = null
        setDropInfo(null)
      }
    }

    const onTouchEnd = () => {
      const td = touchRef.current
      if (!td.active) {
        td._startIdx = null
        return
      }

      const groupSet = dragGroupRef.current
      const info     = dropInfoRef.current
      if (groupSet && groupSet.size > 0 && info) {
        const { targetIdx, side } = info
        const insertBefore = side === 'before' ? targetIdx : targetIdx + 1
        reorderGroup(groupSet, insertBefore)
      }

      if (td.ghostEl) td.ghostEl.remove()
      td.active   = false
      td._startIdx = null
      td.groupSet = null
      td.ghostEl  = null

      dragGroupRef.current = null
      dropInfoRef.current  = null
      setDraggingGroup(null)
      setDropInfo(null)
    }

    document.addEventListener('touchmove', onTouchMove, { passive: false })
    document.addEventListener('touchend',  onTouchEnd)
    return () => {
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('touchend',  onTouchEnd)
    }
  }, [reorderGroup])

  // ── Load PDF ──────────────────────────────────────────────────────────────

  // On mount: auto-load files from context if available
  useEffect(() => {
    if (!ctxFiles || ctxFiles.length === 0) return
    // Load valid files sequentially
    const validFiles = ctxFiles.filter(cf => cf.validation?.status !== 'error')
    if (validFiles.length === 0) return
    let chain = Promise.resolve()
    validFiles.forEach((cf, idx) => {
      chain = chain.then(() => loadFile(cf.file, idx > 0))
    })
  }, []) // eslint-disable-line

  const loadFile = useCallback(async (f, isAppend) => {
    if (!f) return
    if (f.type !== 'application/pdf' && !f.name.toLowerCase().endsWith('.pdf')) {
      showToast('Приймаються лише PDF-файли')
      return
    }
    if (f.size > 500 * 1024 * 1024) {
      showToast('Файл перевищує ліміт 500 МБ')
      return
    }
    // Register in shared context
    if (ctxAddFiles) ctxAddFiles([f])
    setLoading(true)
    try {
      const rawBuffer = await f.arrayBuffer()

      // pdfjs worker transfers (detaches) the ArrayBuffer — keep an independent copy for pdf-lib
      const pdfLibBuffer = rawBuffer.slice(0)
      const pdfjsDoc     = await pdfjsLib.getDocument({ data: new Uint8Array(rawBuffer) }).promise
      const pageCount    = pdfjsDoc.numPages
      const newSrc       = { buffer: pdfLibBuffer, pdfjsDoc }

      if (isAppend) {
        setSrcs(prev => {
          const newSrcIdx = prev.length
          const newPgs = Array.from({ length: pageCount }, (_, i) => ({
            id:           nextIdRef.current++,
            srcIdx:       newSrcIdx,
            localPageNum: i + 1,
            rotation:     0,
            deleted:      false,
          }))
          setPages(prevPgs => [...prevPgs, ...newPgs])
          return [...prev, newSrc]
        })
      } else {
        const newPgs = Array.from({ length: pageCount }, (_, i) => ({
          id:           nextIdRef.current++,
          srcIdx:       0,
          localPageNum: i + 1,
          rotation:     0,
          deleted:      false,
        }))
        setSrcs([newSrc])
        setPages(newPgs)
        setSelected(new Set())
        setOutputName(f.name.replace(/\.pdf$/i, ''))
        setEncryptionWarning(false)
      }
      setShowDrop(false)
      setAppendMode(false)
    } catch (err) {
      console.error('[PDFPages] loadFile error:', err)
      showToast('Не вдалося завантажити PDF')
    } finally {
      setLoading(false)
    }
  }, [showToast])

  // ── Drop zone drag handlers ───────────────────────────────────────────────

  // ── Page operations ───────────────────────────────────────────────────────

  const togglePage = useCallback((id) => {
    setSelected(prev => {
      const s = new Set(prev)
      if (s.has(id)) s.delete(id); else s.add(id)
      return s
    })
  }, [])

  const selectAll   = useCallback(() => {
    setSelected(new Set(pages.filter(p => !p.deleted).map(p => p.id)))
  }, [pages])

  const deselectAll = useCallback(() => setSelected(new Set()), [])

  // Even/odd/range act on the displayed 1-indexed position among active
  // (non-deleted) pages — the same number shown on each thumbnail's badge.
  const selectOdd = useCallback(() => {
    const activePgs = pages.filter(p => !p.deleted)
    setSelected(new Set(activePgs.filter((_, i) => (i + 1) % 2 !== 0).map(p => p.id)))
  }, [pages])

  const selectEven = useCallback(() => {
    const activePgs = pages.filter(p => !p.deleted)
    setSelected(new Set(activePgs.filter((_, i) => (i + 1) % 2 === 0).map(p => p.id)))
  }, [pages])

  const applyRangeSelect = useCallback(() => {
    const activePgs = pages.filter(p => !p.deleted)
    if (!rangeInput.trim() || activePgs.length === 0) return
    const nums = parseRanges(rangeInput, activePgs.length)
    setSelected(new Set(nums.map(n => activePgs[n - 1].id)))
    setRangeInput('')
  }, [pages, rangeInput])

  const rotateSelected = useCallback((deg) => {
    if (selected.size === 0) { showToast('Спочатку виберіть сторінки'); return }
    setPages(prev => prev.map(p =>
      selected.has(p.id) ? { ...p, rotation: (p.rotation + deg + 360) % 360 } : p
    ))
    showToast(`Повернуто ${selected.size} стор.`)
  }, [selected, showToast])

  const deleteSelected = useCallback(() => {
    if (selected.size === 0) { showToast('Спочатку виберіть сторінки'); return }
    const count = selected.size
    setPages(prev => prev.map(p => selected.has(p.id) ? { ...p, deleted: true } : p))
    setSelected(new Set())
    showToast(`Видалено ${count} стор.`)
  }, [selected, showToast])

  const reversePages = useCallback(() => {
    setPages(prev => {
      const active  = prev.filter(p => !p.deleted)
      const deleted = prev.filter(p =>  p.deleted)
      return [...[...active].reverse(), ...deleted]
    })
    showToast('Порядок сторінок перевернуто')
  }, [showToast])

  // ── Keyboard: move selected page(s) up/down ──────────────────────────────
  const moveSelectedUp = useCallback(() => {
    if (selected.size === 0) return
    const activePgs = pages.filter(p => !p.deleted)
    const indices   = activePgs.reduce((acc, p, i) => { if (selected.has(p.id)) acc.push(i); return acc }, [])
    if (indices[0] === 0) return                           // already at top
    reorderGroup(new Set(indices), indices[0] - 1)
  }, [selected, pages, reorderGroup])

  const moveSelectedDown = useCallback(() => {
    if (selected.size === 0) return
    const activePgs = pages.filter(p => !p.deleted)
    const indices   = activePgs.reduce((acc, p, i) => { if (selected.has(p.id)) acc.push(i); return acc }, [])
    if (indices[indices.length - 1] >= activePgs.length - 1) return // already at bottom
    reorderGroup(new Set(indices), indices[indices.length - 1] + 2)
  }, [selected, pages, reorderGroup])

  // ── Context hotkeys (active only when this tool is mounted) ───────────────
  useHotkeys({
    'r':          () => rotateSelected(90),
    'shift+r':    () => rotateSelected(-90),
    'delete':     deleteSelected,
    'ctrl+arrowup':   moveSelectedUp,
    'ctrl+arrowdown': moveSelectedDown,
    'ctrl+a':     () => selectAll(),
  }, { enabled: true })

  // ── Build PDF (pdf-lib) ───────────────────────────────────────────────────

  const buildPdf = useCallback(async (pagesToBuild) => {
    const { PDFDocument, degrees } = await import('pdf-lib')

    const srcDocCache = {}
    for (const p of pagesToBuild) {
      if (p.srcIdx < 0 || srcDocCache[p.srcIdx] !== undefined) continue
      srcDocCache[p.srcIdx] = await safeLoadPDF(
        srcs[p.srcIdx].buffer.slice(0),
        { onEncrypted: () => setEncryptionWarning(true) },
      )
    }

    const outDoc = await PDFDocument.create()
    for (const p of pagesToBuild) {
      if (p.srcIdx < 0) continue
      const srcDoc        = srcDocCache[p.srcIdx]
      const [copied]      = await outDoc.copyPages(srcDoc, [p.localPageNum - 1])
      const existingAngle = copied.getRotation().angle
      copied.setRotation(degrees((existingAngle + p.rotation) % 360))
      outDoc.addPage(copied)
    }

    return outDoc.save()
  }, [srcs])

  // ── Save all / Extract selected ───────────────────────────────────────────

  const savePages = useCallback(async () => {
    const activePgs = pages.filter(p => !p.deleted)
    if (activePgs.length === 0) { showToast('Немає сторінок для збереження'); return }
    if (srcs.length === 0)      { showToast('Завантажте PDF-файл'); return }
    if (!outputName.trim())     { setFileNameError(true); return }

    const name = `${outputName.trim()}.pdf`
    setSaving(true)
    try {
      const bytes = await buildPdf(activePgs)
      triggerDownload(bytes, name)
      setSavedBytes(bytes)
      setSavedName(name)
      showToast(`Збережено: ${name}`)
      historyService.addEntry({
        tool:  'pages',
        files: (ctxFiles || []).map(f => ({ name: f.name, size: f.size })),
        result: { status: 'success', outputName: name, outputSize: bytes.byteLength },
      })
    } catch (err) {
      console.error('[PDFPages] savePages error:', err)
      const msg = err.message?.includes('encrypt')
        ? 'Зашифрований файл: обхід не вдався — спробуйте інший файл'
        : 'Помилка при збереженні'
      showToast(msg)
      historyService.addEntry({
        tool:  'pages',
        files: (ctxFiles || []).map(f => ({ name: f.name, size: f.size })),
        result: { status: 'error', errorMessage: msg },
      })
    } finally {
      setSaving(false)
    }
  }, [pages, srcs, outputName, buildPdf, showToast, ctxFiles])

  const extractSelected = useCallback(async () => {
    const selPgs = pages.filter(p => !p.deleted && selected.has(p.id))
    if (selPgs.length === 0) { showToast('Спочатку виберіть сторінки'); return }
    if (srcs.length === 0)   { showToast('Завантажте PDF-файл'); return }
    if (!outputName.trim())  { setFileNameError(true); return }

    const name = `${outputName.trim()}_витяг.pdf`
    setSaving(true)
    setShowExtractModal(false)
    try {
      const bytes = await buildPdf(selPgs)
      triggerDownload(bytes, name)
      setSavedBytes(bytes)
      setSavedName(name)
      showToast(`Витягнуто ${selPgs.length} стор. → ${name}`)
      historyService.addEntry({
        tool:  'pages',
        files: (ctxFiles || []).map(f => ({ name: f.name, size: f.size })),
        result: { status: 'success', outputName: name, outputSize: bytes.byteLength },
        settings: { extractedPages: selPgs.length },
      })
    } catch (err) {
      console.error('[PDFPages] extractSelected error:', err)
      const msg = err.message?.includes('encrypt')
        ? 'Зашифрований файл: обхід не вдався — спробуйте інший файл'
        : 'Помилка при витягненні'
      showToast(msg)
      historyService.addEntry({
        tool:  'pages',
        files: (ctxFiles || []).map(f => ({ name: f.name, size: f.size })),
        result: { status: 'error', errorMessage: msg },
      })
    } finally {
      setSaving(false)
    }
  }, [selected, pages, srcs, outputName, buildPdf, showToast, ctxFiles])

  // ── Preview ───────────────────────────────────────────────────────────────

  const openPreview = useCallback(async () => {
    const active = pages.filter(p => !p.deleted)
    if (srcs.length === 0 || active.length === 0) {
      showToast('Немає сторінок для перегляду')
      return
    }
    setPreviewBusy(true)
    try {
      const bytes = await buildPdf(active)
      setPreviewBytes(bytes)
    } catch (err) {
      console.error('[PDFPages] openPreview error:', err)
      showToast('Помилка при підготовці перегляду')
    } finally {
      setPreviewBusy(false)
    }
  }, [pages, srcs, buildPdf, showToast])

  // ── Derived ───────────────────────────────────────────────────────────────

  const activePgs  = pages.filter(p => !p.deleted)
  activePgsRef.current = activePgs   // keep ref current every render

  const totalCount = activePgs.length
  const selCount   = selected.size

  const selPgs = activePgs.filter(p => selected.has(p.id))

  const getPdfjsDoc = (srcIdx) =>
    srcIdx >= 0 && srcIdx < srcs.length ? srcs[srcIdx].pdfjsDoc : null

  const infoText = selCount > 0
    ? `Вибрано: ${selCount} із ${totalCount} стор.`
    : `Всього: ${totalCount} стор. · клацніть для вибору, тягніть для зміни порядку`

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="card">

      {/* ── Header ── */}
      <div className="card-header">
        <div className="card-header-text">
          <div className="card-h1">Сторінки PDF</div>
          <div className="card-subtitle">Виберіть, поверніть або видаліть сторінки та збережіть результат</div>
        </div>
      </div>

      {/* ── Drop zone ── */}
      {showDrop && (
        <div className="card-section">
          {appendMode ? (
            <div className="section-heading" style={{ marginBottom: '12px' }}>
              Додати сторінки з файлу
            </div>
          ) : (
            <div className="section-heading"><span className="step-badge">1</span>Завантажте файл</div>
          )}

          <FileDropZone
            onFilesAdded={(files) => loadFile(files[0], appendMode)}
            multiple={false}
            disabled={loading}
          />

          {appendMode && (
            <button
              className="btn-secondary"
              style={{ marginTop: '10px' }}
              onClick={() => { setShowDrop(false); setAppendMode(false) }}
            >
              Скасувати
            </button>
          )}
        </div>
      )}

      {/* ── Editor ── */}
      {!showDrop && pages.length > 0 && (
        <>
          {/* Info row */}
          <div className="card-section" style={{ paddingBottom: 0 }}>
            <div className="pages-info-row">{infoText}</div>
          </div>

          {/* Encryption banner — shown after first save detects owner-level encryption */}
          {encryptionWarning && (
            <div className="card-section" style={{ paddingTop: 0, paddingBottom: 0 }}>
              <div className="encryption-banner">
                <span className="encryption-banner-icon">🔓</span>
                <span className="encryption-banner-text">
                  Документ має обмеження власника (друк / копіювання).
                  Їх буде знято при збереженні.
                </span>
                <button
                  className="encryption-banner-close"
                  onClick={() => setEncryptionWarning(false)}
                  title="Закрити"
                >×</button>
              </div>
            </div>
          )}

          {/* Toolbar */}
          <div className="card-section" style={{ paddingTop: '10px', paddingBottom: '10px' }}>
            <div className="pages-toolbar">
              <button className="pages-tb-btn" onClick={selectAll}>Вибрати всі</button>
              <button className="pages-tb-btn" onClick={deselectAll}>Скинути вибір</button>
              <div className="toolbar-sep" />
              <button className="pages-tb-btn" onClick={selectOdd}  title="Вибрати непарні сторінки">Непарні</button>
              <button className="pages-tb-btn" onClick={selectEven} title="Вибрати парні сторінки">Парні</button>
              <div className="toolbar-sep" />
              <div className="ps-range-row" style={{ marginLeft: 0 }}>
                <input
                  className="ps-range-input"
                  placeholder="напр. 1-5, 8, 12-15"
                  value={rangeInput}
                  onChange={(e) => setRangeInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && applyRangeSelect()}
                />
                <button className="pages-tb-btn ps-btn-apply" onClick={applyRangeSelect}>Застосувати</button>
              </div>
              <div className="toolbar-sep" />
              <button className="pages-tb-btn" onClick={() => rotateSelected(90)}  title="Повернути за годинниковою">↻ 90°</button>
              <button className="pages-tb-btn" onClick={() => rotateSelected(-90)} title="Повернути проти годинникової">↺ 90°</button>
              <button className="pages-tb-btn" onClick={() => rotateSelected(180)} title="Перевернути на 180°">↕ 180°</button>
              <div className="toolbar-sep" />
              <button className="pages-tb-btn" onClick={reversePages} title="Реверс порядку сторінок">⇅ Реверс</button>
              <div className="toolbar-sep" />
              <button className="pages-tb-btn pages-tb-btn-danger" onClick={deleteSelected} title="Видалити вибрані">✕ Видалити</button>
            </div>
          </div>

          {/* Pages grid */}
          <div className="card-section">
            {activePgs.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-muted)', fontSize: '13px' }}>
                Всі сторінки видалено.
                <button
                  className="btn-secondary"
                  style={{ marginTop: '12px', display: 'block', margin: '12px auto 0' }}
                  onClick={() => {
                    setPages([])
                    setSrcs([])
                    setSelected(new Set())
                    setShowDrop(true)
                  }}
                >
                  Завантажити новий файл
                </button>
              </div>
            ) : (
              <div className="pages-grid">
                {activePgs.map((page, idx) => (
                  <PageCard
                    key={page.id}
                    page={page}
                    pdfjsDoc={getPdfjsDoc(page.srcIdx)}
                    displayNum={idx + 1}
                    index={idx}
                    isSelected={selected.has(page.id)}
                    onToggle={() => togglePage(page.id)}
                    onPreview={() => setPreviewIdx(idx)}
                    isDragging={draggingGroup?.has(idx) ?? false}
                    dropSide={dropInfo?.targetIdx === idx ? dropInfo.side : null}
                    onDragStart={handleDragStart}
                    onDragOver={handleDragOver}
                    onDragEnd={handleDragEnd}
                    onDrop={handleDrop}
                    onTouchStart={handleTouchStart}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Output name + actions */}
          {activePgs.length > 0 && (
            <div className="card-section">
              <div style={{ marginBottom: '4px', fontSize: '11px', fontWeight: 600, color: 'var(--text-muted)', letterSpacing: '0.5px', textTransform: 'uppercase' }}>
                Назва файлу
                <span className="required-star">*</span>
              </div>
              <div className="output-row">
                <input
                  type="text"
                  className={`field-input${fileNameError ? ' error' : ''}`}
                  style={{ flex: 1 }}
                  value={outputName}
                  maxLength={100}
                  onChange={(e) => { setOutputName(e.target.value); if (fileNameError) setFileNameError(false) }}
                  placeholder="назва файлу без .pdf…"
                />
                <span className="output-ext">.pdf</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                {fileNameError
                  ? <p style={{ margin: 0, fontSize: '12px', color: 'var(--color-error)' }}>Будь ласка, введіть назву файлу</p>
                  : <span />
                }
                <span className={`char-counter${(100 - outputName.length) <= 10 ? ' near-limit' : ''}`}>
                  {outputName.length} / 100
                </span>
              </div>

              <div className="pages-actions">
                <button
                  className="btn-add-appendix"
                  onClick={() => { setAppendMode(true); setShowDrop(true) }}
                  disabled={saving || previewBusy}
                >
                  + Додати ще файл
                </button>
                <button
                  className="btn-preview"
                  onClick={() => setShowExtractModal(true)}
                  disabled={saving || previewBusy || selCount === 0}
                  title={selCount === 0 ? 'Спочатку виберіть сторінки' : `Переглянути та витягти ${selCount} стор.`}
                >
                  ↗ Витягти вибрані
                </button>
                <button
                  className="btn-preview"
                  onClick={openPreview}
                  disabled={saving || previewBusy || activePgs.length === 0}
                  title="Переглянути актуальний стан документа"
                >
                  {previewBusy ? 'Підготовка…' : '👁 Переглянути'}
                </button>
                <button
                  className="btn-merge"
                  onClick={savePages}
                  disabled={saving || previewBusy || activePgs.length === 0}
                >
                  {saving ? 'Збереження…' : `Зберегти PDF (${totalCount} стор.)`}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* ── Toast ── */}
      {toast && <div className="pages-toast">{toast}</div>}

      {/* ── Double-click page preview ── */}
      {previewIdx !== null && (() => {
        const page = activePgs[previewIdx]
        return page ? (
          <PagePreviewModal
            page={page}
            pdfjsDoc={getPdfjsDoc(page.srcIdx)}
            displayNum={previewIdx + 1}
            totalPages={activePgs.length}
            onClose={() => setPreviewIdx(null)}
            onPrev={() => setPreviewIdx(i => Math.max(0, i - 1))}
            onNext={() => setPreviewIdx(i => Math.min(activePgs.length - 1, i + 1))}
          />
        ) : null
      })()}

      {/* ── Full-doc preview modal ── */}
      {previewBytes && (
        <PDFViewerModal
          pdfBytes={previewBytes}
          title={`${outputName.trim() || 'документ'}.pdf — перегляд`}
          onClose={() => setPreviewBytes(null)}
          onDownload={savePages}
          downloadLabel={`Зберегти PDF (${totalCount} стор.)`}
        />
      )}

      {/* ── Extract preview modal ── */}
      {showExtractModal && selPgs.length > 0 && (
        <ExtractPreviewModal
          selPgs={selPgs}
          srcs={srcs}
          onClose={() => setShowExtractModal(false)}
          onDownload={extractSelected}
        />
      )}

      {/* ── Post-action ── */}
      {savedBytes && onSwitchTool && (
        <div className="card-section">
          <PostActionBlock
            onGoHome={() => onSwitchTool('home')}
            getResultFile={async () => new File([savedBytes], savedName || 'документ.pdf', { type: 'application/pdf' })}
            resultInfo={{
              name: savedName || 'документ.pdf',
              size: savedBytes.byteLength,
              sourceLabel: 'Сторінки PDF',
            }}
          />
        </div>
      )}

    </div>
  )
}

export default PDFPages
