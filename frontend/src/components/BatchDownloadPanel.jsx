function ArchiveIcon() {
  return (
    <svg className="bdp-arch-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#818CF8" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="21 8 21 21 3 21 3 8"/>
      <rect x="1" y="3" width="22" height="5"/>
      <line x1="10" y1="12" x2="14" y2="12"/>
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#4ADE80" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="20 6 9 17 4 12"/>
    </svg>
  )
}

function XIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#F87171" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18"/>
      <line x1="6" y1="6" x2="18" y2="18"/>
    </svg>
  )
}

function RedownloadIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/>
      <polyline points="7 10 12 15 17 10"/>
      <line x1="12" y1="15" x2="12" y2="3"/>
    </svg>
  )
}

function StopIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
      <rect x="3" y="3" width="18" height="18" rx="2"/>
    </svg>
  )
}

function ArchiveStatus({ archive, onRetry }) {
  if (archive.status === 'processing') {
    return (
      <div className="bdp-arch-status">
        <div className="bdp-spinner" />
      </div>
    )
  }
  if (archive.status === 'done') {
    return (
      <div className="bdp-arch-status">
        <CheckIcon />
        <button className="bdp-redown-btn" title="Завантажити повторно" onClick={() => onRetry?.(archive)}>
          <RedownloadIcon />
        </button>
      </div>
    )
  }
  if (archive.status === 'failed') {
    return (
      <div className="bdp-arch-status">
        <XIcon />
        <button className="bdp-ghost-btn" onClick={() => onRetry?.(archive)}>
          Спробувати знову
        </button>
      </div>
    )
  }
  return (
    <div className="bdp-arch-status">
      <span className="bdp-arch-pending">очікування</span>
    </div>
  )
}

export default function BatchDownloadPanel({ batchState, onStop, onRetry }) {
  const { phase, currentBatch, totalBatches, currentFile, totalFiles, archives } = batchState

  const doneCount = archives.filter(a => a.status === 'done').length
  const pct = totalBatches > 0 ? Math.round((doneCount / totalBatches) * 100) : 0

  const stepLabel = phase === 'running' && currentBatch >= 0
    ? `Архів ${currentBatch + 1} з ${totalBatches}${totalFiles > 0 ? ` · файл ${currentFile}/${totalFiles}` : ''}`
    : phase === 'running'
    ? 'Підготовка…'
    : ''

  return (
    <div className="bdp-card">
      {phase !== 'done' && phase !== 'stopped' && (
        <div>
          {stepLabel && <div className="bdp-step-label">{stepLabel}</div>}
          <div className="bdp-bar">
            <div className="bdp-bar-fill" style={{ width: `${pct}%` }} />
          </div>
          <div className="bdp-pct">{pct}%</div>
        </div>
      )}

      <div className="bdp-archive-list">
        {archives.map((archive, i) => (
          <div key={i} className="bdp-archive-item">
            <ArchiveIcon />
            <div className="bdp-arch-info">
              <div className="bdp-arch-name">{archive.name}</div>
              <div className="bdp-arch-meta">
                {archive.fileCount} файл. · {Math.round(archive.sizeMB)} МБ
              </div>
            </div>
            <ArchiveStatus archive={archive} onRetry={onRetry} />
          </div>
        ))}
      </div>

      {phase === 'running' && (
        <div className="bdp-footer">
          <button className="btn-ghost" onClick={onStop} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <StopIcon /> Зупинити
          </button>
          <span className="bdp-hint">
            Браузер може запитати дозвіл на завантаження кількох файлів — дозвольте.
          </span>
        </div>
      )}

      {phase === 'done' && (
        <div className="bdp-summary">
          Готово! Створено {archives.length} архів{archives.length === 1 ? '' : archives.length < 5 ? 'и' : 'ів'} — {archives.reduce((s, a) => s + a.fileCount, 0)} файлів перейменовано та запаковано.
        </div>
      )}

      {phase === 'stopped' && (
        <div style={{ marginTop: 14, fontSize: 13, color: 'var(--text-muted)' }}>
          Завантаження зупинено. Завершено {doneCount} з {totalBatches} архівів.
        </div>
      )}
    </div>
  )
}
