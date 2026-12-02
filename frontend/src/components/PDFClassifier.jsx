import { useState, useRef, useCallback, useEffect } from 'react'
import FileDropZone from './FileDropZone'
import ProgressBar from './ProgressBar'
import PostActionBlock from './PostActionBlock'
import { historyService } from '../historyService'
import { usePdfFiles } from '../context/PdfFilesContext'

const POLL_MS = 800

const TYPE_META = {
  'договір': { label: 'Договір',  emoji: '📋', color: '#3B82F6', bg: 'rgba(59,130,246,0.12)' },
  'рахунок': { label: 'Рахунок',  emoji: '💰', color: '#F59E0B', bg: 'rgba(245,158,11,0.12)' },
  'лист':    { label: 'Лист',     emoji: '✉️', color: '#10B981', bg: 'rgba(16,185,129,0.12)' },
  'скан':    { label: 'Скан',     emoji: '🖼️', color: '#8B5CF6', bg: 'rgba(139,92,246,0.12)' },
  'інше':    { label: 'Інше',     emoji: '📄', color: '#6B7280', bg: 'rgba(107,114,128,0.10)' },
}

function TypeBadge({ type, size = 'md' }) {
  const m = TYPE_META[type] || TYPE_META['інше']
  const pad = size === 'sm' ? '2px 8px' : '3px 10px'
  const fs  = size === 'sm' ? '0.72rem' : '0.78rem'
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      background: m.bg, color: m.color,
      border: `1px solid ${m.color}33`,
      borderRadius: 9999, padding: pad,
      fontSize: fs, fontWeight: 600, whiteSpace: 'nowrap',
    }}>
      <span>{m.emoji}</span>
      <span>{m.label}</span>
    </span>
  )
}

function ConfidencePill({ value }) {
  const pct  = Math.round(value * 100)
  const color = pct >= 80 ? 'var(--pc-success)' : pct >= 60 ? 'var(--pc-warning)' : 'var(--text-muted)'
  return (
    <span style={{ fontSize: '0.74rem', color, fontWeight: 600 }}>{pct}%</span>
  )
}

function SummaryBar({ results }) {
  const counts = {}
  results.forEach(r => { counts[r.type] = (counts[r.type] || 0) + 1 })
  const total = results.length
  return (
    <div className="clf-summary">
      {Object.entries(counts).map(([type, count]) => {
        const m = TYPE_META[type] || TYPE_META['інше']
        return (
          <div key={type} className="clf-summary-item" style={{ '--c': m.color }}>
            <span className="clf-summary-emoji">{m.emoji}</span>
            <span className="clf-summary-count">{count}</span>
            <span className="clf-summary-label">{m.label}</span>
            <div className="clf-bar-wrap">
              <div className="clf-bar-fill" style={{ width: `${(count/total)*100}%`, background: m.color }} />
            </div>
          </div>
        )
      })}
    </div>
  )
}

function ResultRow({ item, idx }) {
  const [open, setOpen] = useState(false)
  return (
    <div className={`clf-row${open ? ' open' : ''}`}>
      <div className="clf-row-main" onClick={() => setOpen(v => !v)} role="button" tabIndex={0}
           onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && setOpen(v => !v)}>
        <span className="clf-row-num">{idx + 1}</span>
        <div className="clf-row-name" title={item.filename}>{item.filename}</div>
        <TypeBadge type={item.type} size="sm" />
        <ConfidencePill value={item.confidence} />
        <span className="clf-row-pages">{item.pages} стор.</span>
        <span className="clf-row-chevron">{open ? '▲' : '▼'}</span>
      </div>
      {open && item.preview && (
        <div className="clf-row-preview">
          <span className="clf-row-preview-label">Фрагмент тексту:</span>
          <p className="clf-row-preview-text">{item.preview}…</p>
        </div>
      )}
      {open && item.error && (
        <div className="clf-row-preview" style={{ color: 'var(--pc-danger)' }}>
          Помилка: {item.error}
        </div>
      )}
    </div>
  )
}

export default function PDFClassifier({ onSwitchTool }) {
  const { files: ctxFiles, addFiles: ctxAddFiles, reportToolState } = usePdfFiles() || {}
  const [files,       setFiles]       = useState([])
  const [uploadErr,   setUploadErr]   = useState(null)
  const [filter,      setFilter]      = useState('all')

  const [jobId,       setJobId]       = useState(null)
  const [jobState,    setJobState]    = useState(null)
  const [processing,  setProcessing]  = useState(false)
  const [progress,    setProgress]    = useState(0)
  const [error,       setError]       = useState(null)
  const [results,     setResults]     = useState(null)

  const pollRef = useRef(null)

  const handleFilesAdded = useCallback((rawFiles) => {
    const pdfs = Array.from(rawFiles).filter(f => f.name.toLowerCase().endsWith('.pdf'))
    if (pdfs.length < rawFiles.length) {
      setUploadErr('Деякі файли не є PDF і були проігноровані')
    } else {
      setUploadErr(null)
    }
    setFiles(prev => {
      const names = new Set(prev.map(f => f.name))
      const fresh = pdfs.filter(f => !names.has(f.name))
      if (fresh.length && ctxAddFiles) ctxAddFiles(fresh)
      return [...prev, ...fresh]
    })
    setResults(null); setJobId(null); setJobState(null); setError(null); setProgress(0)
  }, [ctxAddFiles])

  // Auto-load pipelined files from the shared context on mount
  useEffect(() => {
    if (files.length || !ctxFiles?.length) return
    setFiles(ctxFiles.map(cf => cf.file))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    reportToolState?.('classify', files.length, jobState?.status === 'done')
  }, [files.length, jobState, reportToolState])

  const removeFile = (name) => {
    setFiles(prev => prev.filter(f => f.name !== name))
  }

  const handleClear = () => {
    setFiles([]); setResults(null); setJobId(null); setJobState(null)
    setError(null); setProgress(0); setProcessing(false); setFilter('all')
  }

  useEffect(() => {
    if (!jobId) return
    const poll = async () => {
      try {
        const res  = await fetch(`/api/classify-pdf/status/${jobId}`)
        const data = await res.json()
        setJobState(data)
        const total = data.total || 1
        setProgress(Math.round(((data.progress || 0) / total) * 95))
        if (data.results?.length) setResults(data.results)
        if (data.status === 'done') {
          clearInterval(pollRef.current); pollRef.current = null
          setProgress(100); setProcessing(false)
          setResults(data.results)
          historyService.addEntry({
            tool:  'classify',
            files: files.map(f => ({ name: f.name, size: f.size })),
            result: { status: 'success', outputName: `${files.length} файл(ів) класифіковано` },
          })
        }
        if (data.status === 'error') {
          clearInterval(pollRef.current); pollRef.current = null
          setProcessing(false); setError(data.error || 'Помилка класифікації')
          historyService.addEntry({
            tool:  'classify',
            files: files.map(f => ({ name: f.name, size: f.size })),
            result: { status: 'error', errorMessage: data.error || 'Помилка класифікації' },
          })
        }
      } catch {}
    }
    poll()
    pollRef.current = setInterval(poll, POLL_MS)
    return () => { clearInterval(pollRef.current); pollRef.current = null }
  }, [jobId])

  const handleStart = async () => {
    if (!files.length) return
    setProcessing(true); setError(null); setResults(null); setProgress(3)
    setJobId(null); setJobState(null); setFilter('all')

    const fd = new FormData()
    files.forEach(f => fd.append('files', f))

    try {
      const res  = await fetch('/api/classify-pdf', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `Помилка сервера (${res.status})`)
      setJobId(data.job_id)
    } catch (err) {
      setProcessing(false); setError(err.message)
    }
  }

  const isDone = jobState?.status === 'done'

  // Export CSV
  const handleExportCsv = () => {
    if (!results) return
    const header = 'Назва файлу,Тип,Впевненість,Сторінок'
    const rows = results.map(r =>
      `"${r.filename}","${r.type}",${Math.round(r.confidence * 100)}%,${r.pages}`
    )
    const csv  = [header, ...rows].join('\n')
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' })
    const url  = URL.createObjectURL(blob)
    const a    = document.createElement('a')
    a.href = url; a.download = 'класифікація.csv'; a.click()
    URL.revokeObjectURL(url)
  }

  const allTypes   = ['all', ...Object.keys(TYPE_META)]
  const displayed  = results
    ? (filter === 'all' ? results : results.filter(r => r.type === filter))
    : []
  const typeCounts = results
    ? Object.fromEntries(Object.keys(TYPE_META).map(t => [t, results.filter(r => r.type === t).length]))
    : {}

  return (
    <div className="card">
      <div className="card-header">
        <h1 className="card-h1">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
               strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
               style={{ display: 'inline', verticalAlign: '-3px', marginRight: 6, color: '#22D3EE' }}>
            <circle cx="9" cy="9" r="6"/>
            <path d="M15 15l3 3"/>
            <path d="M7 7h4M7 10h3"/>
          </svg>
          Класифікація документів
        </h1>
        <p className="card-subtitle">
          Авто-визначення типу: договір, рахунок, лист, скан — для цілого пакету PDF
        </p>
      </div>

      {/* ── Drop zone ── */}
      {!isDone && (
        <div className="card-section">
          <FileDropZone onFilesAdded={handleFilesAdded} accept=".pdf"
            disabled={processing} maxFiles={200} multiple />
          {uploadErr && (
            <div className="conv-upload-err">
              <span>⚠ {uploadErr}</span>
              <button onClick={() => setUploadErr(null)}>×</button>
            </div>
          )}
        </div>
      )}

      {/* ── File list (before processing) ── */}
      {files.length > 0 && !isDone && (
        <div className="card-section">
          <div className="clf-file-list">
            {files.map(f => (
              <div key={f.name} className="clf-file-row">
                <svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor"
                     strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"
                     style={{ color: 'var(--text-muted)', flexShrink: 0 }}>
                  <rect x="2" y="1" width="11" height="15" rx="1.5"/>
                  <path d="M8 1L13 1L13 6Z"/>
                </svg>
                <span className="clf-file-name" title={f.name}>{f.name}</span>
                {!processing && (
                  <button className="clf-file-rm" onClick={() => removeFile(f.name)}
                    aria-label="Видалити файл">×</button>
                )}
              </div>
            ))}
          </div>
          <div className="clf-file-meta">
            Вибрано: <strong>{files.length}</strong> файл{files.length === 1 ? '' : files.length < 5 ? 'и' : 'ів'}
          </div>
        </div>
      )}

      {/* ── Progress ── */}
      {processing && (
        <div className="card-section">
          <ProgressBar
            progress={progress}
            label={`Аналіз документів… ${jobState?.progress || 0} / ${jobState?.total || files.length}`}
          />
        </div>
      )}

      {error && (
        <div className="card-section">
          <div className="conv-row-err-msg">{error}</div>
        </div>
      )}

      {/* ── Actions (pre-result) ── */}
      {!isDone && files.length > 0 && (
        <div className="eml-actions">
          <button className="btn-primary" onClick={handleStart}
            disabled={processing || !files.length}>
            {processing ? 'Аналіз…' : `🔍 Класифікувати ${files.length > 1 ? `${files.length} файлів` : 'PDF'}`}
          </button>
          {!processing && (
            <button className="eml-btn-reset" onClick={handleClear}>Скинути</button>
          )}
        </div>
      )}

      {/* ── Results ── */}
      {results && results.length > 0 && (
        <div className="card-section">

          {/* Summary */}
          <SummaryBar results={results} />

          {/* Filter tabs */}
          <div className="clf-tabs">
            {allTypes.map(type => {
              const count = type === 'all' ? results.length : typeCounts[type] || 0
              if (type !== 'all' && !count) return null
              const m = type === 'all' ? null : TYPE_META[type]
              return (
                <button
                  key={type}
                  className={`clf-tab${filter === type ? ' active' : ''}`}
                  onClick={() => setFilter(type)}
                  style={filter === type && m ? { borderColor: m.color, color: m.color } : {}}
                >
                  {m ? m.emoji + ' ' : ''}{m ? m.label : 'Всі'} <span className="clf-tab-count">{count}</span>
                </button>
              )
            })}
          </div>

          {/* Rows */}
          <div className="clf-results">
            {displayed.map((item, i) => (
              <ResultRow key={item.filename + i} item={item} idx={results.indexOf(item)} />
            ))}
          </div>

          {/* Actions */}
          <div className="eml-actions" style={{ marginTop: 16 }}>
            <button className="btn-primary" onClick={handleExportCsv}>
              ⬇ Експорт CSV
            </button>
            <button className="eml-btn-reset" onClick={handleClear}>
              ↻ Новий пакет
            </button>
          </div>
        </div>
      )}

      {isDone && onSwitchTool && (
        <div className="card-section">
          <PostActionBlock onGoHome={() => onSwitchTool('home')} />
        </div>
      )}
    </div>
  )
}
