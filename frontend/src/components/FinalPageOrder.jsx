import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext,
  closestCenter,
  PointerSensor,
  KeyboardSensor,
  useSensor,
  useSensors,
  DragOverlay,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  rectSortingStrategy,
  verticalListSortingStrategy,
  arrayMove,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { getCachedPdfDoc } from '../pdfCache'

// Canvas render scale — ≈327px physical for A4, displayed at card width (~160px)
const RENDER_SCALE   = 0.55
const PREVIEW_SCALE  = 1.6

// ─── Page Preview Modal ───────────────────────────────────────────────────────

function PagePreviewModal({ items, fileMap, fileMetaMap, pageRotations, onRotatePage, initialIdx, onClose }) {
  const [currentIdx, setCurrentIdx] = useState(initialIdx)
  const canvasRef = useRef(null)

  const item     = items[currentIdx]
  const file     = item ? fileMap.get(item.localId) : null
  const meta     = item ? fileMetaMap.get(item.localId) : null
  const rotation = item ? (pageRotations?.[item.id] || 0) : 0

  // Render page at preview scale
  useEffect(() => {
    if (!item || !file?.file || !canvasRef.current) return
    let cancelled = false
    ;(async () => {
      try {
        const doc  = await getCachedPdfDoc(file.localId, file.file)
        const page = await doc.getPage(item.pageNum)
        const vp   = page.getViewport({ scale: PREVIEW_SCALE, rotation })
        const canvas = canvasRef.current
        if (!canvas || cancelled) return
        canvas.width  = Math.round(vp.width)
        canvas.height = Math.round(vp.height)
        const ctx = canvas.getContext('2d')
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        await page.render({ canvasContext: ctx, viewport: vp }).promise
      } catch {}
    })()
    return () => { cancelled = true }
  }, [item, file, rotation])

  // Keyboard navigation
  useEffect(() => {
    const h = (e) => {
      if (e.key === 'Escape')      onClose()
      if (e.key === 'ArrowLeft')   setCurrentIdx((i) => Math.max(0, i - 1))
      if (e.key === 'ArrowRight')  setCurrentIdx((i) => Math.min(items.length - 1, i + 1))
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [items.length, onClose])

  if (!item || !file) return null

  const NBTN = {
    padding: '7px 18px', borderRadius: 8, border: '1px solid var(--border)',
    background: 'var(--surface2)', cursor: 'pointer', fontSize: 13, fontWeight: 500,
    color: 'var(--text)',
  }
  const RBTN = {
    padding: '5px 11px', borderRadius: 6, border: '1px solid var(--border)',
    background: 'none', cursor: 'pointer', fontSize: 17, lineHeight: 1,
    color: 'var(--text)',
  }

  return createPortal(
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 9000,
        background: 'rgba(0,0,0,0.72)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        animation: 'pp-fade-in 0.16s ease',
      }}
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}
    >
      <div style={{
        background: 'var(--surface)', borderRadius: 14, overflow: 'hidden',
        maxWidth: '90vw', maxHeight: '90vh',
        display: 'flex', flexDirection: 'column',
        boxShadow: '0 24px 80px rgba(0,0,0,0.42)',
        animation: 'pp-scale-in 0.16s ease',
      }}>
        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '11px 16px', borderBottom: '1px solid var(--border)',
        }}>
          {meta && <span style={{ width: 10, height: 10, borderRadius: '50%', flexShrink: 0, background: meta.color }} />}
          <span style={{ fontWeight: 600, fontSize: 13, flex: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {file.filename} — Сторінка {item.pageNum}
          </span>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
            <button style={RBTN} onClick={() => onRotatePage(item.id, -90)} title="Повернути ліворуч">↺</button>
            <button style={RBTN} onClick={() => onRotatePage(item.id,  90)} title="Повернути праворуч">↻</button>
            <span style={{ color: 'var(--text-muted)', fontSize: 12, padding: '0 6px' }}>
              {currentIdx + 1} / {items.length}
            </span>
            <button style={{ ...RBTN, fontSize: 20, padding: '2px 8px' }} onClick={onClose} title="Закрити (Esc)">×</button>
          </span>
        </div>

        {/* Canvas area */}
        <div style={{ flex: 1, overflow: 'auto', display: 'flex', justifyContent: 'center', padding: 20, background: 'var(--surface2)' }}>
          <canvas
            ref={canvasRef}
            style={{ maxWidth: '100%', maxHeight: 'calc(80vh - 100px)', objectFit: 'contain', boxShadow: '0 4px 20px rgba(0,0,0,0.18)', borderRadius: 4 }}
          />
        </div>

        {/* Navigation footer */}
        <div style={{ display: 'flex', justifyContent: 'center', gap: 10, padding: '11px 16px', borderTop: '1px solid var(--border)' }}>
          <button style={NBTN} disabled={currentIdx === 0} onClick={() => setCurrentIdx((i) => i - 1)}>← Попередня</button>
          <button style={NBTN} disabled={currentIdx === items.length - 1} onClick={() => setCurrentIdx((i) => i + 1)}>Наступна →</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// ─── Zoom overlay (portal) ────────────────────────────────────────────────────

function ZoomOverlay({ sourceCanvas, cardBounds }) {
  const destRef = useRef(null)

  useEffect(() => {
    const dest = destRef.current
    if (!dest || !sourceCanvas || sourceCanvas.width === 0) return
    dest.width  = sourceCanvas.width
    dest.height = sourceCanvas.height
    dest.getContext('2d').drawImage(sourceCanvas, 0, 0)
  }, [sourceCanvas])

  if (!sourceCanvas || !cardBounds) return null

  const ZOOM_W = 288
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
    <div
      style={{
        position: 'fixed', left, top, width: ZOOM_W, height: ZOOM_H, zIndex: 9999,
        pointerEvents: 'none', borderRadius: '10px', overflow: 'hidden',
        border: '2px solid var(--green)', boxShadow: '0 16px 48px rgba(0,0,0,0.30)',
        background: '#fff',
      }}
    >
      <canvas ref={destRef} style={{ width: '100%', height: '100%', display: 'block' }} />
    </div>,
    document.body,
  )
}

// ─── Individual thumbnail ─────────────────────────────────────────────────────

function FinalThumb({
  item, file, fileIdx, fileColor, seqNum,
  onRemove, dragProps, isOverlay, mode,
  onZoom, onZoomEnd,
  rotation, selected, onRotate, onToggleSelect, onDoubleClick,
}) {
  const canvasRef    = useRef(null)
  const wrapRef      = useRef(null)
  const renderedRef  = useRef(false)

  // Reset rendered flag when item ID, rotation or view mode changes so it re-renders.
  // Mode must be included because grid/list layouts differ structurally, so switching
  // between them remounts the <canvas> node (fresh, blank) even though this component
  // instance survives — without `mode` here the guard below would skip the redraw.
  useEffect(() => { renderedRef.current = false }, [item.id, rotation, mode])

  useEffect(() => {
    if (!file?.file || !canvasRef.current) return
    const canvas = canvasRef.current
    const observer = new IntersectionObserver(
      async ([entry]) => {
        if (!entry.isIntersecting || renderedRef.current) return
        renderedRef.current = true
        observer.disconnect()
        try {
          const doc  = await getCachedPdfDoc(file.localId, file.file)
          const page = await doc.getPage(item.pageNum)
          const vp   = page.getViewport({ scale: RENDER_SCALE, rotation: rotation || 0 })
          canvas.width  = Math.round(vp.width)
          canvas.height = Math.round(vp.height)
          const ctx = canvas.getContext('2d')
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, canvas.width, canvas.height)
          await page.render({ canvasContext: ctx, viewport: vp }).promise
        } catch {}
      },
      { rootMargin: '500px' },
    )
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [file, item.pageNum, rotation, mode])

  const shortName = (() => {
    if (!file) return `Ф${fileIdx}`
    const base = file.filename.replace(/\.pdf$/i, '')
    return base.length > 18 ? base.slice(0, 17) + '…' : base
  })()

  const handleMouseEnter = () => {
    if (isOverlay) return
    const canvas = canvasRef.current
    const wrap   = wrapRef.current
    if (canvas && wrap && canvas.width > 0) onZoom?.(canvas, wrap.getBoundingClientRect())
  }

  const ROT_BTN_STYLE = {
    padding: '2px 7px', fontSize: 13, border: '1px solid var(--border)',
    borderRadius: 4, background: 'var(--surface2)', cursor: 'pointer', lineHeight: 1.4,
    color: 'var(--text)',
  }

  // ── List mode ──────────────────────────────────────────────────────────────

  if (mode === 'list') {
    return (
      <div
        ref={wrapRef}
        className={`fo-list-row${isOverlay ? ' is-overlay' : ''}${selected ? ' fo-selected' : ''}`}
        {...dragProps}
        title={`${file?.filename || ''} — сторінка ${item.pageNum}`}
      >
        <div className="fo-list-thumb" style={{ borderColor: fileColor }}>
          <canvas ref={canvasRef} className="fo-list-canvas" />
        </div>
        <div className="fo-list-meta">
          <span className="fo-list-seq" style={{ color: fileColor }}>#{seqNum}</span>
          <span className="fo-list-file" style={{ color: fileColor }}>{shortName}</span>
          <span className="fo-list-page">с.&nbsp;{item.pageNum}</span>
        </div>
        {!isOverlay && (
          <div style={{ display: 'flex', gap: 4, alignItems: 'center', flexShrink: 0 }}>
            <button
              style={ROT_BTN_STYLE}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onRotate(-90) }}
              title="Повернути ліворуч"
            >↺</button>
            <button
              style={ROT_BTN_STYLE}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onRotate(90) }}
              title="Повернути праворуч"
            >↻</button>
            <button
              className="fo-list-remove"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); onRemove() }}
              title="Прибрати сторінку"
            >×</button>
          </div>
        )}
      </div>
    )
  }

  // ── Grid card ──────────────────────────────────────────────────────────────

  return (
    <div
      ref={wrapRef}
      className={`final-thumb${isOverlay ? ' is-overlay' : ''}${selected ? ' fo-selected' : ''}`}
      {...dragProps}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={() => onZoomEnd?.()}
      title={`${file?.filename || ''} — сторінка ${item.pageNum} (подвійний клік — збільшити)`}
    >
      <div className="final-thumb-stripe" style={{ background: fileColor }} />

      {/* Selection checkbox */}
      {!isOverlay && (
        <div
          style={{ position: 'absolute', top: 5, left: 5, zIndex: 3 }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onToggleSelect(e.ctrlKey || e.metaKey) }}
        >
          <input
            type="checkbox"
            readOnly
            checked={selected}
            style={{ cursor: 'pointer', width: 14, height: 14, accentColor: 'var(--blue)' }}
          />
        </div>
      )}

      {/* Canvas — double-click opens full preview */}
      <div
        className="final-thumb-canvas-box"
        onDoubleClick={(e) => { e.stopPropagation(); onDoubleClick?.() }}
        style={{ cursor: 'zoom-in' }}
      >
        <canvas ref={canvasRef} className="final-thumb-canvas" />
      </div>

      {/* Remove button */}
      {!isOverlay && (
        <button
          className="final-thumb-remove"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); onRemove() }}
          title="Прибрати сторінку"
        >×</button>
      )}

      {/* Rotation buttons */}
      {!isOverlay && (
        <div
          style={{ display: 'flex', justifyContent: 'center', gap: 4, padding: '4px 4px 0' }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            style={ROT_BTN_STYLE}
            onClick={(e) => { e.stopPropagation(); onRotate(-90) }}
            title="Повернути ліворуч"
          >↺</button>
          <button
            style={ROT_BTN_STYLE}
            onClick={(e) => { e.stopPropagation(); onRotate(90) }}
            title="Повернути праворуч"
          >↻</button>
        </div>
      )}

      <div className="final-thumb-label">
        <span className="final-thumb-seq">#{seqNum}</span>
        <span className="final-thumb-file" style={{ color: fileColor }}>{shortName}</span>
        <span className="final-thumb-page">с.&nbsp;{item.pageNum}</span>
      </div>
    </div>
  )
}

// ─── Sortable wrapper ─────────────────────────────────────────────────────────

function SortableFinalThumb({
  item, file, fileIdx, fileColor, seqNum, onRemove, mode, onZoom, onZoomEnd,
  rotation, selected, onRotate, onToggleSelect, onDoubleClick,
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.id })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.22 : 1,
    zIndex:  isDragging ? 50 : 'auto',
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={mode === 'list' ? 'fo-list-sortable' : 'final-thumb-sortable'}
    >
      <FinalThumb
        item={item}
        file={file}
        fileIdx={fileIdx}
        fileColor={fileColor}
        seqNum={seqNum}
        onRemove={onRemove}
        dragProps={{ ...attributes, ...listeners }}
        mode={mode}
        onZoom={onZoom}
        onZoomEnd={onZoomEnd}
        rotation={rotation}
        selected={selected}
        onRotate={onRotate}
        onToggleSelect={onToggleSelect}
        onDoubleClick={onDoubleClick}
      />
    </div>
  )
}

// ─── Colour palette for files ─────────────────────────────────────────────────

const FILE_COLORS = [
  '#3eb54a', '#1a3a8c', '#e05252', '#f5a623',
  '#9b59b6', '#1abc9c', '#e67e22', '#2980b9',
]

// ─── Main FinalPageOrder component ───────────────────────────────────────────

function FinalPageOrder({
  items, files, onReorder, onRemovePage, onReset,
  pageRotations = {}, onRotatePage,
}) {
  const [activeId,    setActiveId]    = useState(null)
  const [viewMode,    setViewMode]    = useState('grid')   // 'grid' | 'list'
  const [zoomData,    setZoomData]    = useState(null)
  const [selectedIds, setSelectedIds] = useState(new Set())
  const [previewIdx,  setPreviewIdx]  = useState(null)     // null = closed

  const fileMap = useMemo(
    () => new Map(files.map((f) => [f.localId, f])),
    [files],
  )
  const fileMetaMap = useMemo(
    () => new Map(files.map((f, i) => [f.localId, { idx: i + 1, color: FILE_COLORS[i % FILE_COLORS.length] }])),
    [files],
  )

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragStart = ({ active }) => { setActiveId(active.id); setZoomData(null) }
  const handleDragEnd   = ({ active, over }) => {
    setActiveId(null)
    if (!over || active.id === over.id) return
    const oldIdx = items.findIndex((i) => i.id === active.id)
    const newIdx = items.findIndex((i) => i.id === over.id)
    onReorder(arrayMove(items, oldIdx, newIdx))
  }
  const handleDragCancel = () => setActiveId(null)

  const activeItem = activeId ? items.find((i) => i.id === activeId) : null
  const strategy   = viewMode === 'grid' ? rectSortingStrategy : verticalListSortingStrategy

  const handleZoom    = useCallback((canvasEl, cardBounds) => setZoomData({ canvasEl, cardBounds }), [])
  const handleZoomEnd = useCallback(() => setZoomData(null), [])

  // Toggle select for a single page (Ctrl = multi, else single)
  const toggleSelect = useCallback((id, isCtrl) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (isCtrl) {
        if (next.has(id)) next.delete(id)
        else next.add(id)
      } else {
        if (next.size === 1 && next.has(id)) next.clear()
        else { next.clear(); next.add(id) }
      }
      return next
    })
  }, [])

  // Bulk rotation of selected pages
  const rotateSelected = useCallback((delta) => {
    selectedIds.forEach((id) => onRotatePage?.(id, delta))
  }, [selectedIds, onRotatePage])

  return (
    <div className="final-order-wrap">

      {/* Header */}
      <div className="final-order-header">
        <span className="final-order-title">Фінальний порядок сторінок</span>
        {items.length > 0 && (
          <>
            <span className="final-order-count">{items.length}&nbsp;стор.</span>
            <button
              className="ps-btn final-reset-btn"
              onClick={onReset}
              title="Скинути до початкового порядку"
            >↺&nbsp;Скинути</button>
            <div className="fo-view-toggle">
              <button
                className={`fo-view-btn${viewMode === 'grid' ? ' active' : ''}`}
                onClick={() => setViewMode('grid')}
                title="Сітка"
              >⊞</button>
              <button
                className={`fo-view-btn${viewMode === 'list' ? ' active' : ''}`}
                onClick={() => setViewMode('list')}
                title="Список"
              >≡</button>
            </div>
          </>
        )}
      </div>

      {/* Multi-select toolbar */}
      {selectedIds.size > 0 && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, padding: '7px 12px', marginBottom: 8,
          background: 'var(--blue-light)', borderRadius: 8,
          border: '1px solid rgba(96,165,250,0.25)', fontSize: 13,
        }}>
          <span style={{ fontWeight: 600, color: 'var(--blue)' }}>{selectedIds.size} стор. вибрано</span>
          <button className="ps-btn" onClick={() => rotateSelected(-90)}>↺ Ліворуч</button>
          <button className="ps-btn" onClick={() => rotateSelected(90)}>↻ Праворуч</button>
          <button className="ps-btn" onClick={() => setSelectedIds(new Set())} style={{ marginLeft: 'auto' }}>✕ Скасувати</button>
        </div>
      )}

      {/* Body */}
      {items.length === 0 ? (
        <div className="final-order-empty">
          <div className="final-order-empty-icon">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none"
                 stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
              <line x1="9" y1="13" x2="15" y2="13"/>
              <line x1="9" y1="17" x2="13" y2="17"/>
            </svg>
          </div>
          <div className="final-order-empty-title">Немає вибраних сторінок</div>
          <div className="merge-flow-hint" style={{ flexDirection: 'column', alignItems: 'flex-start', marginTop: 8 }}>
            <div className="mfh-step"><span className="mfh-num">1</span><span>Розгорніть файл вище</span></div>
            <div className="mfh-step"><span className="mfh-num">2</span><span>Виберіть потрібні сторінки</span></div>
            <div className="mfh-step"><span className="mfh-num">3</span><span>Вони з'являться тут — перетягніть, щоб впорядкувати</span></div>
          </div>
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <SortableContext items={items.map((i) => i.id)} strategy={strategy}>
            <div className={viewMode === 'grid' ? 'fo-grid' : 'fo-list'}>
              {items.map((item, idx) => {
                const meta        = fileMetaMap.get(item.localId)
                const file        = fileMap.get(item.localId)
                const prevItem    = idx > 0 ? items[idx - 1] : null
                const isGroupStart = viewMode === 'list' && (!prevItem || prevItem.localId !== item.localId)
                return (
                  <React.Fragment key={item.id}>
                    {isGroupStart && (
                      <div className="fo-group-header">
                        <span className="fo-group-dot" style={{ background: meta?.color ?? '#888' }} />
                        <span className="fo-group-name">{file?.filename || `Файл ${meta?.idx}`}</span>
                      </div>
                    )}
                    <SortableFinalThumb
                      item={item}
                      file={file}
                      fileIdx={meta?.idx ?? '?'}
                      fileColor={meta?.color ?? '#888'}
                      seqNum={idx + 1}
                      onRemove={() => onRemovePage(item.id, item.localId, item.pageNum)}
                      mode={viewMode}
                      onZoom={handleZoom}
                      onZoomEnd={handleZoomEnd}
                      rotation={pageRotations[item.id] || 0}
                      selected={selectedIds.has(item.id)}
                      onRotate={(delta) => onRotatePage?.(item.id, delta)}
                      onToggleSelect={(isCtrl) => toggleSelect(item.id, isCtrl)}
                      onDoubleClick={() => setPreviewIdx(idx)}
                    />
                  </React.Fragment>
                )
              })}
            </div>
          </SortableContext>

          <DragOverlay dropAnimation={{ duration: 160, easing: 'ease' }}>
            {activeItem ? (() => {
              const meta     = fileMetaMap.get(activeItem.localId)
              const activeIdx = items.findIndex((i) => i.id === activeItem.id)
              return (
                <FinalThumb
                  item={activeItem}
                  file={fileMap.get(activeItem.localId)}
                  fileIdx={meta?.idx ?? '?'}
                  fileColor={meta?.color ?? '#888'}
                  seqNum={activeIdx + 1}
                  onRemove={() => {}}
                  dragProps={{}}
                  isOverlay
                  mode={viewMode}
                  rotation={pageRotations[activeItem.id] || 0}
                  selected={false}
                  onRotate={() => {}}
                  onToggleSelect={() => {}}
                />
              )
            })() : null}
          </DragOverlay>
        </DndContext>
      )}

      {/* Hover zoom overlay */}
      {viewMode === 'grid' && zoomData && (
        <ZoomOverlay sourceCanvas={zoomData.canvasEl} cardBounds={zoomData.cardBounds} />
      )}

      {/* Page preview modal */}
      {previewIdx !== null && (
        <PagePreviewModal
          items={items}
          fileMap={fileMap}
          fileMetaMap={fileMetaMap}
          pageRotations={pageRotations}
          onRotatePage={onRotatePage}
          initialIdx={previewIdx}
          onClose={() => setPreviewIdx(null)}
        />
      )}
    </div>
  )
}

export default FinalPageOrder
