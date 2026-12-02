import React from 'react'

const PHASES = [
  { key: 'upload',  label: 'Завантаження' },
  { key: 'process', label: 'Обробка' },
  { key: 'done',    label: 'Готово' },
]

function ProgressBar({ progress, label, sublabel, phase }) {
  const phaseIdx = phase === 'upload' ? 0 : phase === 'process' ? 1 : phase === 'done' ? 2 : -1

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>

      {/* Phase steps */}
      {phaseIdx >= 0 && (
        <div className="prog-phases">
          {PHASES.map((p, i) => {
            const isDone   = i < phaseIdx
            const isActive = i === phaseIdx
            const isLast   = i === PHASES.length - 1
            return (
              <React.Fragment key={p.key}>
                <div className={`prog-phase-step${isDone ? ' done' : isActive ? ' active' : ''}`}>
                  <div className="prog-phase-dot">
                    {isDone ? (
                      <svg width="8" height="8" viewBox="0 0 12 12" fill="none">
                        <path d="M2 6l3 3 5-5" stroke="currentColor" strokeWidth="2.5"
                              strokeLinecap="round" strokeLinejoin="round"/>
                      </svg>
                    ) : isActive && phase !== 'done' ? (
                      <div className="prog-phase-spin" />
                    ) : null}
                  </div>
                  <span className="prog-phase-label">{p.label}</span>
                </div>
                {!isLast && (
                  <div className={`prog-phase-connector${isDone ? ' done' : ''}`} />
                )}
              </React.Fragment>
            )
          })}
        </div>
      )}

      {/* Label + percentage */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text)' }}>
          {label}
        </span>
        <span style={{
          fontSize: '13px', fontWeight: 700,
          color: 'var(--green-dark)', fontFamily: 'var(--font-display)',
        }}>
          {Math.round(progress)}%
        </span>
      </div>

      {/* Track */}
      <div
        className="prog-track"
        role="progressbar"
        aria-valuenow={Math.round(progress)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="prog-fill" style={{ width: `${Math.min(progress, 100)}%` }} />
      </div>

      {sublabel && (
        <p style={{ fontSize: '11px', color: 'var(--text-muted)', margin: 0 }}>{sublabel}</p>
      )}
    </div>
  )
}

export default ProgressBar
