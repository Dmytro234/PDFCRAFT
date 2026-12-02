import { useEffect, useState, useCallback, useMemo } from 'react'
import { historyService, TOOL_LABELS } from '../historyService'
import { formatSize } from '../utils'
import { usePdfFiles } from '../context/PdfFilesContext'

// ── useHistory hook — subscribes to the historyService singleton ──────────
export function useHistory() {
  const [entries, setEntries] = useState(() => historyService.getAll())

  useEffect(() => {
    return historyService.subscribe(setEntries)
  }, [])

  return {
    entries,
    addEntry:    historyService.addEntry.bind(historyService),
    removeEntry: historyService.removeEntry.bind(historyService),
    clearAll:    historyService.clearAll.bind(historyService),
  }
}

// ── Small per-tool icon (mirrors sidebar iconography, simplified) ─────────
const TOOL_DOT_COLOR = {
  merge:     '#4ADE80',
  split:     '#38BDF8',
  compress:  '#F59E0B',
  converter: '#A78BFA',
  pages:     '#34D399',
  pagenums:  '#60A5FA',
  edit:      '#F472B6',
  search:    '#FBBF24',
  renameid:  '#818CF8',
  autorename: '#4ADE80',
  eml2pdf:   '#22D3EE',
  attach:    '#FB923C',
  enhance:   '#C084FC',
  classify:  '#2DD4BF',
  protect:   '#F87171',
}

function ToolIcon({ tool }) {
  const color = TOOL_DOT_COLOR[tool] || '#6B7280'
  return (
    <div className="hist-tool-icon" style={{ background: `${color}22`, color }}>
      <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="2" width="12" height="14" rx="1.6" />
        <line x1="6" y1="6" x2="12" y2="6" />
        <line x1="6" y1="9" x2="12" y2="9" />
        <line x1="6" y1="12" x2="10" y2="12" />
      </svg>
    </div>
  )
}

const STATUS_COLOR = {
  success:   '#22C55E',
  error:     '#EF4444',
  cancelled: '#6B7280',
}

function truncateName(name, max = 40) {
  if (!name) return ''
  return name.length > max ? name.slice(0, max - 1) + '…' : name
}

function formatTime(ts) {
  try {
    return new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' }).format(new Date(ts))
  } catch {
    return ''
  }
}

function dayLabel(ts) {
  const d = new Date(ts)
  const now = new Date()
  const oneDay = 24 * 60 * 60 * 1000
  const startOfDay = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = (startOfDay(now) - startOfDay(d)) / oneDay
  if (diff === 0) return 'Сьогодні'
  if (diff === 1) return 'Вчора'
  try {
    return new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long' }).format(d)
  } catch {
    return ''
  }
}

function inRange(ts, range) {
  if (range === 'all') return true
  const now = Date.now()
  const day = 24 * 60 * 60 * 1000
  if (range === 'today') {
    const d = new Date(ts), n = new Date(now)
    return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()
  }
  if (range === 'week')  return now - ts <= 7 * day
  if (range === 'month') return now - ts <= 30 * day
  return true
}

function formatCountdown(ms) {
  const totalMin = Math.max(0, Math.round(ms / 60000))
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  if (h > 0) return `${h} год ${m} хв`
  return `${m} хв`
}

export default function HistoryPage({ onSwitchTool }) {
  const { entries, clearAll, removeEntry } = useHistory()
  const { showToast } = usePdfFiles() || {}
  const [filterTool, setFilterTool] = useState('all')
  const [filterRange, setFilterRange] = useState('all')
  const [confirmClear, setConfirmClear] = useState(false)
  const [countdown, setCountdown] = useState(() => historyService.msUntilNextCleanup())

  useEffect(() => {
    const id = setInterval(() => setCountdown(historyService.msUntilNextCleanup()), 60 * 1000)
    return () => clearInterval(id)
  }, [])

  const filtered = useMemo(() => {
    return entries.filter(e =>
      (filterTool === 'all' || e.tool === filterTool) &&
      inRange(e.timestamp, filterRange)
    )
  }, [entries, filterTool, filterRange])

  // Group by day label, preserving order (entries are newest-first)
  const groups = useMemo(() => {
    const map = new Map()
    for (const e of filtered) {
      const key = dayLabel(e.timestamp)
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(e)
    }
    return Array.from(map.entries())
  }, [filtered])

  const handleClearAll = useCallback(() => {
    clearAll()
    setConfirmClear(false)
    showToast?.('Історію очищено', 'success')
  }, [clearAll, showToast])

  const handleRepeat = useCallback((entry) => {
    if (onSwitchTool) onSwitchTool(entry.tool)
    showToast?.('Відкрито інструмент із попередніми параметрами', 'success')
  }, [onSwitchTool, showToast])

  const lowOnTime = countdown < 30 * 60 * 1000

  return (
    <div className="hist-page">
      <div className="hist-header">
        <div className="hist-header-title">
          <span className="hist-clock-icon" aria-hidden="true">🕐</span>
          <div>
            <h2>Історія дій</h2>
            <p className="hist-sub">Записи видаляються автоматично щодня о 21:00</p>
          </div>
        </div>
        <button
          className="hist-clear-btn"
          onClick={() => setConfirmClear(true)}
          disabled={entries.length === 0}
        >
          Очистити все
        </button>
      </div>

      <div className="hist-filters">
        <select className="hist-select" value={filterTool} onChange={e => setFilterTool(e.target.value)}>
          <option value="all">Всі інструменти</option>
          {Object.entries(TOOL_LABELS).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
        <div className="hist-range-pills">
          {[
            ['all',   'Всі'],
            ['today', 'Сьогодні'],
            ['week',  'Тиждень'],
            ['month', 'Місяць'],
          ].map(([key, label]) => (
            <button
              key={key}
              className={`hist-range-pill${filterRange === key ? ' active' : ''}`}
              onClick={() => setFilterRange(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {entries.length === 0 ? (
        <div className="hist-empty">
          <div className="hist-empty-illust" aria-hidden="true">🕓</div>
          <p>Ви ще не виконували жодних операцій</p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="hist-empty">
          <div className="hist-empty-illust" aria-hidden="true">🔍</div>
          <p>Немає записів за обраним фільтром</p>
        </div>
      ) : (
        groups.map(([label, items]) => (
          <div key={label} className="hist-group">
            <div className="hist-group-label">{label} · {items.length} {items.length === 1 ? 'запис' : 'записів'}</div>
            {items.map(entry => (
              <HistoryRow
                key={entry.id}
                entry={entry}
                onRepeat={() => handleRepeat(entry)}
                onRemove={() => removeEntry(entry.id)}
              />
            ))}
          </div>
        ))
      )}

      <div className="hist-countdown" style={lowOnTime ? { color: '#F59E0B' } : undefined}>
        ⏰ Наступне очищення: сьогодні о 21:00 (залишилось {formatCountdown(countdown)})
      </div>

      {confirmClear && (
        <div className="hist-modal-overlay" onClick={() => setConfirmClear(false)}>
          <div className="hist-modal" onClick={e => e.stopPropagation()}>
            <h3>Очистити всю історію?</h3>
            <p>Цю дію неможливо скасувати — усі {entries.length} записів буде видалено.</p>
            <div className="hist-modal-actions">
              <button className="hist-modal-btn hist-modal-btn--ghost" onClick={() => setConfirmClear(false)}>Скасувати</button>
              <button className="hist-modal-btn hist-modal-btn--danger" onClick={handleClearAll}>Очистити</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function HistoryRow({ entry, onRepeat, onRemove }) {
  const { files, result, tool, timestamp } = entry
  const statusColor = STATUS_COLOR[result?.status] || STATUS_COLOR.cancelled
  const savedPct = (result?.savedBytes && result?.outputSize)
    ? Math.round((result.savedBytes / (result.outputSize + result.savedBytes)) * 100)
    : null

  return (
    <div className="hist-row">
      <span className="hist-status-dot" style={{ background: statusColor }} aria-hidden="true" />
      <ToolIcon tool={tool} />
      <div className="hist-row-body">
        <div className="hist-row-title">{TOOL_LABELS[tool] || tool}</div>
        <div className="hist-row-files">
          {files.map((f, i) => (
            <span key={i} className="hist-file-chip" title={f.name}>
              {truncateName(f.name)} <span className="hist-file-size">· {formatSize(f.size)}</span>
            </span>
          )).reduce((acc, el, i) => i === 0 ? [el] : [...acc, <span key={`sep-${i}`} className="hist-file-sep"> + </span>, el], [])}
        </div>
        {result?.status === 'success' && result?.outputName && (
          <div className="hist-row-result">
            → {truncateName(result.outputName)} · {formatSize(result.outputSize)}
            {savedPct != null && (
              <span className="hist-saved"> · Зекономлено: {formatSize(result.savedBytes)} (−{savedPct}%)</span>
            )}
          </div>
        )}
        {result?.status === 'error' && result?.errorMessage && (
          <div className="hist-row-error">{result.errorMessage}</div>
        )}
      </div>
      <div className="hist-row-meta">
        <span className="hist-row-time">{formatTime(timestamp)}</span>
        <button className="hist-repeat-btn" onClick={onRepeat} title="Повторити операцію">↩ Повт.</button>
        <button className="hist-remove-btn" onClick={onRemove} title="Видалити запис">×</button>
      </div>
    </div>
  )
}
