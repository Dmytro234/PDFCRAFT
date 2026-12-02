import { useState } from 'react'
import { formatSize } from '../utils'
import { usePdfFiles } from '../context/PdfFilesContext'

/**
 * Rendered after a successful tool operation.
 * Props:
 *   onGoHome       – () => void            navigate to home page
 *   resultInfo?    – { name, size, sourceLabel }  shown as info row
 *   getResultFile? – async () => File       if provided, clears context and
 *                                           injects the processed file before navigating
 */
export default function PostActionBlock({ onGoHome, resultInfo, getResultFile, requireSelection = false }) {
  const [preparing, setPreparing] = useState(false)
  const [error,     setError]     = useState(null)
  const { clearFiles, addFiles } = usePdfFiles() || {}

  const handleContinue = async () => {
    if (preparing) return
    setError(null)

    if (getResultFile && clearFiles && addFiles) {
      setPreparing(true)
      try {
        const file = await getResultFile()
        clearFiles()
        addFiles([file])
      } catch {
        setPreparing(false)
        setError('Не вдалося підготувати файл. Спробуйте ще раз.')
        return
      }
      setPreparing(false)
    }

    onGoHome()
  }

  return (
    <div className="pab-wrap">

      {resultInfo && (
        <div className="pab-result">
          <span className="pab-dot" aria-hidden="true">●</span>
          <span className="pab-name" title={resultInfo.name}>{resultInfo.name}</span>
          <span className="pab-size">{formatSize(resultInfo.size)}</span>
          {resultInfo.sourceLabel && (
            <span className="pab-source">← {resultInfo.sourceLabel}</span>
          )}
        </div>
      )}

      {requireSelection && (
        <p style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8, fontFamily: 'var(--font-ui)' }}>
          ↑ Оберіть файл вище, щоб продовжити
        </p>
      )}
      {error && (
        <p style={{ fontSize: 12, color: 'var(--color-error)', marginBottom: 8, fontFamily: 'var(--font-ui)' }}>
          {error}
        </p>
      )}
      <button className="pab-btn" onClick={handleContinue} disabled={preparing || requireSelection}>
        {preparing ? (
          <>
            <span className="pab-spinner" />
            Підготовка…
          </>
        ) : (
          <>
            Продовжити
            <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ marginLeft: 6 }}>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </>
        )}
      </button>

    </div>
  )
}
