import { formatSize } from '../utils'

function ResultPanel({ result, outputName, onDownload, onPreview, previewLoading, onReset }) {
  const size = result.output_size ?? result.compressed_size ?? 0

  return (
    <div className="result-panel">
      {/* File info row */}
      <div className="result-file-row">
        <div className="result-file-icon">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--green)' }}>
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
          </svg>
        </div>
        <div className="result-file-info">
          <div className="result-file-name">{outputName}.pdf</div>
          <div className="result-file-size">{formatSize(size)}</div>
        </div>
        <div className="result-done-badge">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12"/>
          </svg>
          Готово
        </div>
      </div>

      {/* Primary action: Download */}
      <button className="btn-merge" style={{ width: '100%', marginBottom: '8px' }} onClick={onDownload}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 6 }}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="7 10 12 15 17 10"/>
          <line x1="12" y1="15" x2="12" y2="3"/>
        </svg>
        Завантажити {outputName}.pdf
      </button>

      {/* Secondary row */}
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          className="btn-ghost"
          onClick={onPreview}
          disabled={previewLoading}
          title="Переглянути PDF у браузері"
          style={{ flex: 1 }}
        >
          {previewLoading ? (
            <><div className="preview-spinner preview-spinner-sm" /> Завантаження…</>
          ) : (
            <>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 5 }}>
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/>
                <circle cx="12" cy="12" r="3"/>
              </svg>
              Переглянути
            </>
          )}
        </button>
        <button className="btn-ghost" onClick={onReset} style={{ flexShrink: 0 }}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: 5 }}>
            <line x1="12" y1="5" x2="12" y2="19"/>
            <line x1="5" y1="12" x2="19" y2="12"/>
          </svg>
          Нове
        </button>
      </div>
    </div>
  )
}

export default ResultPanel
