import React, { useEffect, useState } from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { getCachedPdfDoc } from '../pdfCache'
import { formatSize } from '../utils'
import { ValidationBadge } from './ToolSwitcherPanel'

async function renderThumb(localId, fileObj, width = 220) {
  try {
    const doc      = await getCachedPdfDoc(localId, fileObj)
    const page     = await doc.getPage(1)
    const viewport = page.getViewport({ scale: 1 })
    const vp       = page.getViewport({ scale: width / viewport.width })
    const canvas   = document.createElement('canvas')
    canvas.width   = vp.width; canvas.height = vp.height
    await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise
    return canvas.toDataURL('image/jpeg', 0.82)
  } catch { return null }
}

function FileCard({
  id, file, index,
  onRemove, disabled, onPreview,
  validation, removing,
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id, disabled })

  const style = { transform: CSS.Transform.toString(transform), transition }

  const [thumbUrl, setThumbUrl] = useState(null)
  const [thumbFailed, setThumbFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    setThumbUrl(null)
    setThumbFailed(false)
    renderThumb(file.localId, file.file).then((url) => {
      if (cancelled) return
      if (url) setThumbUrl(url)
      else setThumbFailed(true)
    })
    return () => { cancelled = true }
  }, [file.localId, file.file])

  const cardClass = [
    'fg-card',
    isDragging ? 'dragging' : '',
    disabled   ? 'disabled' : '',
    removing   ? 'removing' : '',
    validation?.status === 'error' ? 'error' : '',
  ].filter(Boolean).join(' ')

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={cardClass}
      {...attributes}
      {...listeners}
    >
      <div className="fg-thumb-wrap">
        {thumbUrl && <img src={thumbUrl} alt={file.filename} className="fg-thumb-img" draggable={false} />}
        {!thumbUrl && !thumbFailed && (
          <div className="fg-thumb-spinner"><span className="conv-thumb-spin" /></div>
        )}
        {!thumbUrl && thumbFailed && (
          <div className="fg-thumb-fallback" aria-hidden="true">
            <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
            </svg>
          </div>
        )}

        <span className="fg-num-badge">{index + 1}</span>

        <div className="fg-thumb-actions">
          <button
            type="button"
            className="fg-icon-btn fg-icon-btn--zoom"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onPreview?.() }}
            disabled={disabled}
            title="Переглянути PDF"
          >
            <svg width="13" height="13" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
            </svg>
          </button>
          <button
            type="button"
            className="fg-icon-btn fg-icon-btn--remove"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); onRemove?.() }}
            disabled={disabled}
            title="Видалити файл"
          >
            <svg width="13" height="13" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0-1 14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2L4 6h16Z"/>
            </svg>
          </button>
        </div>
      </div>

      <div className="fg-name" title={file.filename}>{file.filename}</div>
      <div className="fg-meta">
        <span className="fg-size">{formatSize(file.size)}</span>
        {validation && <ValidationBadge validation={validation} />}
      </div>
    </div>
  )
}

export default React.memo(FileCard)
