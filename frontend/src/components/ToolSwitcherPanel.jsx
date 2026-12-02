import { useState } from 'react'
import { usePdfFiles } from '../context/PdfFilesContext'
import { formatSize } from '../utils'

const TOOLS = [
  {
    key: 'merge',
    label: "Об'єднати",
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M17 8l4 4m0 0l-4 4m4-4H3" />
      </svg>
    ),
  },
  {
    key: 'split',
    label: 'Розділити',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M9 7H6a2 2 0 00-2 2v9a2 2 0 002 2h9a2 2 0 002-2v-3M9 7V4a1 1 0 011-1h5l5 5v3a1 1 0 01-1 1h-3M9 7h6" />
      </svg>
    ),
  },
  {
    key: 'renameid',
    label: '+ID',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M3 5.5v7L13 22l7-7L10 5H3z"/>
        <circle cx="7" cy="8" r="1" fill="currentColor" stroke="none"/>
        <line strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} x1="15" y1="9" x2="21" y2="9"/>
        <line strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} x1="18" y1="6" x2="18" y2="12"/>
      </svg>
    ),
  },
  {
    key: 'autorename',
    label: 'Авто-назва',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 2v6h6" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M18 15l1 2.2 2.2 1-2.2 1L18 21l-1-1.8-2.2-1 2.2-1z"/>
      </svg>
    ),
  },
  {
    key: 'attach',
    label: '+Файл',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 2v6h6" />
        <circle cx="18" cy="18" r="3" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18 17v2M17 18h2" />
      </svg>
    ),
  },
  {
    key: 'compress',
    label: 'Стиснути',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M19 14l-7 7m0 0l-7-7m7 7V3" />
      </svg>
    ),
  },
  {
    key: 'pages',
    label: 'Сторінки',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M9 17H7A5 5 0 017 7h2M15 7h2a5 5 0 010 10h-2M9 12h6" />
      </svg>
    ),
  },
  {
    key: 'converter',
    label: 'Конвертер',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3M8 7V5a2 2 0 012-2h4a2 2 0 012 2v2M8 7h8" />
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 14l2 2 4-4" />
      </svg>
    ),
  },
  {
    key: 'pagenums',
    label: 'Нумерація',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M7 20h10M7 4h10M9 8h1m4 0h1M9 12h1m4 0h1M9 16h1m4 0h1" />
      </svg>
    ),
  },
  {
    key: 'edit',
    label: 'Редагувати',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
      </svg>
    ),
  },
  {
    key: 'search',
    label: 'Пошук',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <circle cx="11" cy="11" r="8" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}/>
        <line x1="21" y1="21" x2="16.65" y2="16.65" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}/>
      </svg>
    ),
  },
  {
    key: 'eml2pdf',
    label: 'EML→PDF',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M3 6l9 6 9-6M4 5h16a1 1 0 011 1v12a1 1 0 01-1 1H4a1 1 0 01-1-1V6a1 1 0 011-1z" />
      </svg>
    ),
  },
  {
    key: 'classify',
    label: 'Класифікація',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M4 6h16M4 12h10M4 18h6" />
      </svg>
    ),
  },
  {
    key: 'protect',
    label: 'Захист',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-4z" />
      </svg>
    ),
  },
  {
    key: 'enhance',
    label: 'Покращення',
    icon: (
      <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
          d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />
      </svg>
    ),
  },
]

// ─── ValidationBadge ──────────────────────────────────────────────────────────

export function ValidationBadge({ validation, showText = false }) {
  if (!validation) return null

  const { status, message } = validation

  if (status === 'validating') {
    return (
      <span className="vbadge vbadge-checking" title="Перевірка…">
        <span className="vbadge-spinner" />
        {showText && <span className="vbadge-text">Перевірка…</span>}
      </span>
    )
  }
  if (status === 'ok') {
    return (
      <span className="vbadge vbadge-ok" title="Файл в порядку">
        <svg width="9" height="9" viewBox="0 0 10 10" fill="none">
          <circle cx="5" cy="5" r="4.5" fill="#22c55e"/>
          <path d="M2.5 5l2 2 3-3" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
        </svg>
        {showText && <span className="vbadge-text">OK</span>}
      </span>
    )
  }
  if (status === 'warning') {
    return (
      <span className="vbadge vbadge-warn" title={message || 'Попередження'}>
        <svg width="9" height="9" viewBox="0 0 10 10" fill="none">
          <circle cx="5" cy="5" r="4.5" fill="#f59e0b"/>
          <path d="M5 3v2.5M5 7h.01" stroke="#fff" strokeWidth="1.5" strokeLinecap="round"/>
        </svg>
        {showText && <span className="vbadge-text">{message || 'Попередження'}</span>}
      </span>
    )
  }
  // error
  return (
    <span className="vbadge vbadge-err" title={message || 'Пошкоджений файл'}>
      <svg width="9" height="9" viewBox="0 0 10 10" fill="none">
        <circle cx="5" cy="5" r="4.5" fill="#ef4444"/>
        <path d="M3 3l4 4M7 3l-4 4" stroke="#fff" strokeWidth="1.5" strokeLinecap="round"/>
      </svg>
      {showText && <span className="vbadge-text">{message || 'Пошкоджений'}</span>}
    </span>
  )
}

// ─── ToolSwitcherPanel ────────────────────────────────────────────────────────

/**
 * Props:
 *   currentTool   – key of the currently active tool
 *   onSwitchTool  – (toolKey: string) => void
 *   fileCount     – number of input files (shown in header when no result)
 *   errorCount    – number of broken files
 *   getResultFile – async () => File — if provided, the result file is injected
 *                   into PdfFilesContext before switching tools
 *   resultInfo    – { name, size, sourceLabel } — metadata to display for the result file
 */
function ToolSwitcherPanel({
  currentTool,
  onSwitchTool,
  fileCount = 0,
  errorCount = 0,
  getResultFile,
  resultInfo,
}) {
  const [selected,   setSelected]   = useState(currentTool)
  const [switching,  setSwitching]  = useState(false)
  const [switchErr,  setSwitchErr]  = useState(null)
  const { clearFiles, addFiles } = usePdfFiles() || {}

  const handleChipClick = (key) => {
    if (!switching) {
      setSelected(key)
      setSwitchErr(null)
    }
  }

  const handleContinue = async () => {
    if (selected === currentTool || switching) return
    setSwitchErr(null)

    if (getResultFile) {
      setSwitching(true)
      try {
        const f = await getResultFile()
        if (clearFiles) clearFiles()
        if (addFiles) addFiles([f])
      } catch {
        setSwitching(false)
        setSwitchErr('Не вдалося підготувати файл. Спробуйте ще раз.')
        return
      }
      setSwitching(false)
    }

    onSwitchTool(selected)
  }

  return (
    <div className="tsp-wrap">

      {/* ── Result file indicator ──────────────────────────────────────────── */}
      {resultInfo && (
        <div className="tsp-result-row">
          <span className="tsp-result-dot" aria-hidden="true">●</span>
          <span className="tsp-result-name" title={resultInfo.name}>{resultInfo.name}</span>
          <span className="tsp-result-size">{formatSize(resultInfo.size)}</span>
          {resultInfo.sourceLabel && (
            <span className="tsp-result-source">← {resultInfo.sourceLabel}</span>
          )}
        </div>
      )}

      {/* ── Header ────────────────────────────────────────────────────────── */}
      <div className="tsp-header">
        <span className="tsp-title">Що далі?</span>
        {!resultInfo && fileCount > 0 && (
          <span className="tsp-file-info">
            {fileCount} файл{fileCount === 1 ? '' : fileCount < 5 ? 'и' : 'ів'}
            {errorCount > 0 && (
              <span className="tsp-err-badge"> · {errorCount} пошкоджен{errorCount === 1 ? 'ий' : 'их'}</span>
            )}
          </span>
        )}
      </div>

      {/* ── Tool chips ────────────────────────────────────────────────────── */}
      <div className="tsp-chips">
        {TOOLS.map(t => (
          <button
            key={t.key}
            className={[
              'tsp-chip',
              t.key === currentTool ? 'tsp-chip-current' : '',
              t.key === selected && t.key !== currentTool ? 'tsp-chip-selected' : '',
            ].filter(Boolean).join(' ')}
            onClick={() => handleChipClick(t.key)}
            title={t.key === currentTool ? 'Поточний інструмент' : `Перейти: ${t.label}`}
            disabled={switching}
          >
            <span className="tsp-chip-icon">{t.icon}</span>
            <span className="tsp-chip-label">{t.label}</span>
            {t.key === currentTool && <span className="tsp-chip-here">тут</span>}
            {t.key === selected && t.key !== currentTool && resultInfo && (
              <span className="tsp-chip-next">→</span>
            )}
          </button>
        ))}
      </div>

      {/* ── Error ─────────────────────────────────────────────────────────── */}
      {switchErr && (
        <p className="tsp-switch-err">{switchErr}</p>
      )}

      {/* ── Continue button ───────────────────────────────────────────────── */}
      <button
        className="tsp-continue-btn"
        onClick={handleContinue}
        disabled={selected === currentTool || switching}
      >
        {switching ? (
          <>
            <span className="tsp-continue-spinner" />
            Підготовка…
          </>
        ) : (
          <>
            {resultInfo ? 'Застосувати до наступного інструменту' : 'Продовжити'}
            <svg width="14" height="14" fill="none" stroke="currentColor" viewBox="0 0 24 24" style={{ marginLeft: 6 }}>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
            </svg>
          </>
        )}
      </button>
    </div>
  )
}

export default ToolSwitcherPanel
