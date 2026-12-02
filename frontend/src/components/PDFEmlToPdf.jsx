import { useState, useCallback, useEffect } from 'react'
import FileDropZone from './FileDropZone'
import ProgressBar from './ProgressBar'
import PostActionBlock from './PostActionBlock'
import PDFViewerModal from './PDFViewerModal'
import { formatSize, triggerDownload } from '../utils'
import { historyService } from '../historyService'
import { usePdfFiles } from '../context/PdfFilesContext'

const MAX_FILES    = 6000
const MAX_MB       = 250   // per-file cap
const MAX_TOTAL_MB = 3000  // must match backend EML_MERGE_MAX_TOTAL_MB

function makeId() { return Math.random().toString(36).slice(2, 10) }

const SORT_OPTIONS = [
  { value: 'date',     label: 'За датою (нові спочатку)' },
  { value: 'received', label: 'За датою отримання' },
  { value: 'subject',  label: 'За темою' },
  { value: 'sender',   label: 'За відправником' },
  { value: 'none',     label: 'Без сортування' },
]

async function mergeEmlsToPdf(files, opts, onProg) {
  const fd = new FormData()
  for (const f of files) fd.append('files', f)
  fd.append('sort', opts.sort)
  fd.append('dedupe', opts.dedupe ? '1' : '0')
  fd.append('thread_latest', opts.threadLatest ? '1' : '0')
  if (opts.filterSubject) fd.append('filter_subject', opts.filterSubject)
  if (opts.filterSender)  fd.append('filter_sender', opts.filterSender)

  onProg(8)
  let prog = 8
  const ticker = setInterval(() => { prog = Math.min(prog + (88 - prog) * 0.06, 88); onProg(Math.round(prog)) }, 700)
  try {
    const res = await fetch('/api/eml-merge-to-pdf', { method: 'POST', body: fd })
    clearInterval(ticker); onProg(92)
    if (!res.ok) {
      let msg = `Помилка сервера (${res.status})`
      try { const d = await res.json(); msg = d.error || msg } catch {}
      throw new Error(msg)
    }
    const count      = res.headers.get('X-Email-Count')
    const partCount  = res.headers.get('X-Part-Count')
    const isZip      = (res.headers.get('Content-Type') || '').includes('zip')
    const buf = await res.arrayBuffer(); onProg(100)
    return {
      bytes:   new Uint8Array(buf),
      count:   count ? parseInt(count, 10) : null,
      isZip,
      partCount: partCount ? parseInt(partCount, 10) : null,
    }
  } catch (err) { clearInterval(ticker); throw err }
}

function PDFEmlToPdf({ onSwitchTool }) {
  const { reportToolState } = usePdfFiles() || {}
  const [items, setItems]             = useState([])
  const [uploadErr, setUploadErr]     = useState(null)
  const [converting, setConverting]   = useState(false)
  const [progress, setProgress]       = useState(0)
  const [error, setError]             = useState(null)
  const [result, setResult]           = useState(null)
  const [previewOpen, setPreviewOpen] = useState(false)

  const [sort, setSort]               = useState('date')
  const [dedupe, setDedupe]           = useState(true)
  const [threadLatest, setThreadLatest] = useState(false)
  const [filterSubject, setFilterSubject] = useState('')
  const [filterSender, setFilterSender]   = useState('')

  const addFiles = useCallback((rawFiles) => {
    const next = [], unsupported = [], tooBig = []
    for (const f of rawFiles) {
      const ext = f.name.includes('.') ? f.name.split('.').pop().toLowerCase() : ''
      if (ext !== 'eml') { unsupported.push(f.name); continue }
      if (f.size > MAX_MB * 1024 * 1024) { tooBig.push(f.name); continue }
      next.push({ id: makeId(), file: f, name: f.name, size: f.size })
    }

    let addedAny = false
    setItems(prev => {
      const maxBytes = MAX_TOTAL_MB * 1024 * 1024
      let bytes = prev.reduce((s, i) => s + i.size, 0)
      let count = prev.length
      let skippedForTotal = 0
      const accepted = []
      for (const item of next) {
        if (count >= MAX_FILES) break
        if (bytes + item.size > maxBytes) { skippedForTotal++; continue }
        accepted.push(item)
        bytes += item.size
        count += 1
      }

      const msgs = []
      if (unsupported.length > 0) {
        const shown = unsupported.slice(0, 3).join(', ')
        msgs.push(`Непідтримуваний формат: ${shown}${unsupported.length > 3 ? ` і ще ${unsupported.length - 3}` : ''}. Очікується .eml`)
      }
      if (tooBig.length > 0) {
        msgs.push(`Перевищено ліміт розміру одного файлу (${MAX_MB} МБ) — не додано ${tooBig.length} файл(ів)`)
      }
      if (skippedForTotal > 0) {
        msgs.push(`Перевищено сумарний ліміт (${MAX_TOTAL_MB} МБ) — не додано ${skippedForTotal} файл(ів)`)
      }
      setUploadErr(msgs.length ? msgs.join(' ') : null)

      if (accepted.length === 0) return prev
      addedAny = true
      return [...prev, ...accepted]
    })
    if (addedAny) { setResult(null); setError(null) }
  }, [])

  const removeItem = useCallback((id) => {
    setItems(prev => prev.filter(i => i.id !== id))
    setResult(null)
  }, [])

  const clearAll = useCallback(() => {
    setItems([]); setResult(null); setError(null); setPreviewOpen(false)
  }, [])

  const restartAll = useCallback(() => {
    setItems([]); setResult(null); setError(null); setProgress(0); setConverting(false)
    setPreviewOpen(false)
    setSort('date'); setDedupe(true); setThreadLatest(false)
    setFilterSubject(''); setFilterSender('')
  }, [])

  const runMerge = useCallback(async () => {
    if (!items.length) return
    setConverting(true); setError(null); setResult(null); setProgress(0)
    try {
      const { bytes, count, isZip, partCount } = await mergeEmlsToPdf(
        items.map(i => i.file),
        { sort, dedupe, threadLatest, filterSubject, filterSender },
        setProgress,
      )
      const name = isZip ? 'emails_merged.zip' : 'emails_merged.pdf'
      setResult({ bytes, name, count, isZip, partCount })
      historyService.addEntry({
        tool:  'eml2pdf',
        files: items.map(i => ({ name: i.file.name, size: i.file.size })),
        result: { status: 'success', outputName: name, outputSize: bytes.byteLength },
        settings: { sort, dedupe, threadLatest },
      })
    } catch (err) {
      const msg = err.message || 'Помилка об’єднання листів у PDF'
      setError(msg)
      historyService.addEntry({
        tool:  'eml2pdf',
        files: items.map(i => ({ name: i.file.name, size: i.file.size })),
        result: { status: 'error', errorMessage: msg },
      })
    } finally {
      setConverting(false)
    }
  }, [items, sort, dedupe, threadLatest, filterSubject, filterSender])

  const download = useCallback(() => {
    if (result) triggerDownload(result.bytes, result.name, result.isZip ? 'application/zip' : 'application/pdf')
  }, [result])

  useEffect(() => {
    reportToolState?.('eml2pdf', items.length, !!result)
  }, [items.length, result, reportToolState])

  return (
    <div className="card">
      <div className="card-header">
        <div className="card-h1">EML → PDF</div>
        <p className="card-subtitle">
          Об'єднайте листи електронної пошти (.eml) в один PDF — з дедуплікацією, фільтрами та сортуванням, як в оригінальному інструменті.
        </p>
      </div>

      <div className="card-section">
        <FileDropZone
          onFilesAdded={addFiles}
          accept=".eml"
          disabled={converting}
        />
        {uploadErr && (
          <div className="conv-upload-err">
            <span>⚠ {uploadErr}</span>
            <button onClick={() => setUploadErr(null)}>×</button>
          </div>
        )}
      </div>

      {items.length > 0 && (
        <div className="card-section">
          <div className="section-heading" style={{ marginBottom: 10 }}>
            Листи ({items.length}{items.length === MAX_FILES ? ` / макс. ${MAX_FILES}` : ''})
          </div>
          <div>
            {items.map(item => (
              <div key={item.id} className="eml-row">
                <div className="eml-row-icon">✉️</div>
                <div className="eml-row-info">
                  <div className="eml-row-name" title={item.name}>{item.name}</div>
                  <div className="eml-row-meta">{formatSize(item.size)}</div>
                </div>
                {!converting && (
                  <button className="eml-row-remove" onClick={() => removeItem(item.id)} title="Видалити">×</button>
                )}
              </div>
            ))}
          </div>

          <div className="eml-options-card">
            <div className="eml-options-title"><span className="eml-options-title-dot" />Параметри об'єднання</div>
            <div className="eml-options-grid">
              <label className="eml-field">
                <span>Сортування</span>
                <select value={sort} onChange={e => setSort(e.target.value)} disabled={converting}>
                  {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </label>
              <label className="eml-field">
                <span>Тема містить</span>
                <input type="text" value={filterSubject} placeholder="напр. рахунок"
                  onChange={e => setFilterSubject(e.target.value)} disabled={converting} />
              </label>
              <label className="eml-field">
                <span>Відправник містить</span>
                <input type="text" value={filterSender} placeholder="напр. boss@"
                  onChange={e => setFilterSender(e.target.value)} disabled={converting} />
              </label>
            </div>
            <div className="eml-checks">
              <label className="eml-check">
                <input type="checkbox" checked={dedupe} onChange={e => setDedupe(e.target.checked)} disabled={converting} />
                <span>Видаляти дублікати листів (за Message-ID)</span>
              </label>
              <label className="eml-check">
                <input type="checkbox" checked={threadLatest} onChange={e => setThreadLatest(e.target.checked)} disabled={converting} />
                <span>Залишати лише останній лист у кожному ланцюжку листування</span>
              </label>
            </div>
          </div>

          {converting && (
            <div style={{ marginTop: 14 }}>
              <ProgressBar progress={progress} label="Об'єднання листів у PDF…" />
            </div>
          )}
          {error && <div className="conv-row-err-msg" style={{ marginTop: 10 }}>{error}</div>}

          <div className="eml-actions">
            <button className="btn-primary" onClick={runMerge} disabled={converting || !items.length}>
              {converting ? 'Обробка…' : `Об'єднати ${items.length} лист${items.length === 1 ? '' : (items.length < 5 ? 'и' : 'ів')} у PDF`}
            </button>
            {!result?.isZip && (
              <button className="eml-btn-reset" onClick={() => setPreviewOpen(true)} disabled={!result}>
                👁 Переглянути PDF
              </button>
            )}
            <button className="eml-btn-download" onClick={download} disabled={!result}>
              {result?.isZip ? '⬇ Завантажити ZIP-архів' : '⬇ Завантажити готовий PDF'}
            </button>
            {!converting && (
              <button className="eml-btn-reset" onClick={clearAll}>Очистити список</button>
            )}
          </div>

          {result && (
            <div className="eml-result-card">
              <div className="eml-result-icon">{result.isZip ? '🗂' : '📄'}</div>
              <div className="eml-result-info">
                <div className="eml-result-name">{result.name}</div>
                <div className="eml-result-meta">
                  {result.isZip
                    ? `${result.count != null ? `${result.count} лист${result.count === 1 ? '' : (result.count < 5 ? 'и' : 'ів')} об'єднано, ` : ''}розбито на ${result.partCount} частин${result.partCount === 1 ? 'у' : ''} (ZIP-архів — файл завеликий для одного PDF)`
                    : result.count != null ? `${result.count} лист${result.count === 1 ? '' : (result.count < 5 ? 'и' : 'ів')} об'єднано у документ` : 'Готово до перегляду та завантаження'}
                </div>
              </div>
              {!result.isZip && (
                <button className="eml-btn-reset" onClick={() => setPreviewOpen(true)}>👁 Переглянути PDF</button>
              )}
              <button className="eml-btn-download" onClick={download}>⬇ Завантажити на ПК</button>
            </div>
          )}

          {result && (
            <div className="eml-restart-banner">
              <span>Бажаєте об'єднати інший набір листів? Почніть спочатку — список, файл і всі параметри буде скинуто.</span>
              <button className="eml-btn-restart" onClick={restartAll}>↻ Почати спочатку</button>
            </div>
          )}
        </div>
      )}

      {result && onSwitchTool && (
        <div className="card-section">
          {/* A ZIP of split parts isn't a single PDF the next tool can consume — skip pipelining for it. */}
          <PostActionBlock
            onGoHome={() => onSwitchTool('home')}
            getResultFile={!result.isZip ? async () => new File([result.bytes], result.name, { type: 'application/pdf' }) : undefined}
            resultInfo={!result.isZip ? { name: result.name, size: result.bytes.byteLength, sourceLabel: 'EML→PDF' } : undefined}
          />
        </div>
      )}

      {previewOpen && result && !result.isZip && (
        <PDFViewerModal
          pdfBytes={result.bytes}
          title={result.name}
          onClose={() => setPreviewOpen(false)}
        />
      )}
    </div>
  )
}

export default PDFEmlToPdf
