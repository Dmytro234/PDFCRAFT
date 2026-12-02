import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { pdfjsLib } from '../pdfCache'
import { formatSize } from '../utils'

// ─── Native PDF preview ───────────────────────────────────────────────────────
//
// Shows the PDF in the browser's built-in viewer (thumbnails, zoom, rotate,
// print, download) inside an iframe — exactly how the file will be printed.
//
// Props:
//   source   — { bytes?: Uint8Array|ArrayBuffer, blob?: Blob, url?: string }
//   title    — heading (usually the file name)
//   fileName — name used by the header download button (default: title)
//   subtitle — optional context line, e.g. "Сконвертовано з «x.html»"
//   size     — optional byte size shown in the subtitle
//   onDownload / downloadLabel — custom download action (default: save blob)
//
function NativePdfModal({ source, title, fileName, subtitle, size, onClose, onDownload, downloadLabel = 'Завантажити PDF' }) {
  const [url,       setUrl]       = useState(null)
  const [pageCount, setPageCount] = useState(0)
  const [loaded,    setLoaded]    = useState(false)

  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  const srcUrl  = source?.url
  const srcData = source?.blob ?? source?.bytes

  // ── Object URL for the iframe ─────────────────────────────────────────────

  useEffect(() => {
    setLoaded(false)
    if (srcUrl) { setUrl(srcUrl); return }
    if (!srcData) { setUrl(null); return }
    // Re-wrap so the blob is always typed application/pdf (dropped files may have no type)
    const objectUrl = URL.createObjectURL(new Blob([srcData], { type: 'application/pdf' }))
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [srcUrl, srcData])

  // ── Page count (metadata only, nothing is rendered) ───────────────────────

  useEffect(() => {
    if (!url) return
    let cancelled = false
    setPageCount(0)
    const task = pdfjsLib.getDocument({ url, disableAutoFetch: true })
    task.promise
      .then((doc) => { if (!cancelled) setPageCount(doc.numPages); doc.destroy() })
      .catch(() => {})  // the built-in viewer shows its own error for broken files
    return () => { cancelled = true; task.destroy() }
  }, [url])

  // ── Escape (works while focus is outside the iframe) ──────────────────────

  useEffect(() => {
    const handler = (e) => { if (e.key === 'Escape') onCloseRef.current?.() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const handleDownload = () => {
    if (onDownload) { onDownload(); return }
    if (!url) return
    const a = document.createElement('a')
    a.href = url
    a.download = fileName || title || 'document.pdf'
    a.click()
  }

  const meta = [
    subtitle,
    size ? formatSize(size) : null,
    pageCount ? `${pageCount} стор.` : null,
  ].filter(Boolean).join(' • ')

  const modal = (
    <div
      className="npv-overlay"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onCloseRef.current?.() }}
      role="dialog"
      aria-modal="true"
      aria-label={title || 'Перегляд PDF'}
    >
      <div className="npv-card">

        <div className="npv-header">
          <div className="npv-titles">
            <span className="npv-title" title={title}>{title}</span>
            {meta && <span className="npv-sub" title={meta}>{meta}</span>}
          </div>
          <div className="npv-actions">
            {url && (
              <a
                className="npv-icon-btn"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                title="Відкрити в новій вкладці"
                aria-label="Відкрити в новій вкладці"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>
                  <polyline points="15 3 21 3 21 9"/>
                  <line x1="10" y1="14" x2="21" y2="3"/>
                </svg>
              </a>
            )}
            <button
              className="npv-icon-btn"
              onClick={handleDownload}
              disabled={!url}
              title={downloadLabel}
              aria-label={downloadLabel}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
            </button>
            <button className="npv-icon-btn npv-close" onClick={onClose} title="Закрити (Escape)" aria-label="Закрити">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                <path d="M6 18L18 6M6 6l12 12"/>
              </svg>
            </button>
          </div>
        </div>

        <div className="npv-body">
          {url && (
            <iframe
              className={`npv-frame${loaded ? ' npv-frame-ready' : ''}`}
              src={url}
              title={title || 'PDF'}
              onLoad={() => setLoaded(true)}
            />
          )}
          {!loaded && (
            <div className="npv-center">
              <div className="preview-spinner" />
              <span className="npv-hint">Завантаження…</span>
            </div>
          )}
        </div>

      </div>
    </div>
  )

  return createPortal(modal, document.body)
}

export default NativePdfModal
