import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

function pluralFiles(n) {
  if (n === 1) return '1 файл'
  if (n >= 2 && n <= 4) return `${n} файли`
  return `${n} файлів`
}

export default function ToolSwitchModal({
  isOpen,
  fileCount,
  fromToolLabel,
  toToolLabel,
  onContinue,
  onFresh,
  onCancel,
}) {
  const continueRef = useRef(null)

  useEffect(() => {
    if (isOpen) continueRef.current?.focus()
  }, [isOpen])

  useEffect(() => {
    if (!isOpen) return
    const handler = (e) => { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [isOpen, onCancel])

  if (!isOpen) return null

  return createPortal(
    <div
      className="ts-overlay"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="ts-title"
    >
      <div className="ts-modal" onClick={(e) => e.stopPropagation()}>
        <button className="ts-close" onClick={onCancel} aria-label="Скасувати">×</button>

        <div className="ts-icon" aria-hidden="true">
          <svg width="20" height="20" fill="none" stroke="currentColor" viewBox="0 0 24 24"
            strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
            <line x1="12" y1="18" x2="12" y2="12"/>
            <line x1="9" y1="15" x2="15" y2="15"/>
          </svg>
        </div>

        <div id="ts-title" className="ts-title">У вас є завантажені файли</div>
        <div className="ts-desc">
          Ви завантажили <strong>{pluralFiles(fileCount)}</strong> в інструмент{' '}
          <strong>«{fromToolLabel}»</strong>. Що зробити при переході до{' '}
          <strong>«{toToolLabel}»</strong>?
        </div>

        <div className="ts-actions">
          <button
            ref={continueRef}
            className="ts-btn-continue"
            onClick={onContinue}
          >
            Продовжити  роботу з цими файлами
          </button>
          <button className="ts-btn-fresh" onClick={onFresh}>
            Почати з нуля
          </button>
          <button className="ts-btn-cancel" onClick={onCancel}>
            Скасувати
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
