import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import FileDropZone from './FileDropZone'
import { formatSize, triggerDownload } from '../utils'
import PostActionBlock from './PostActionBlock'
import { validatePdf } from '../utils/validatePdf'
import { usePdfFiles } from '../context/PdfFilesContext'
import { LIMITS } from '../config/limits'
import { computeFilesStats, checkLimits, computeExcess } from '../utils/memoryUtils'
import { planBatches, downloadBatches } from '../utils/batchZip'
import LimitWarningBanner from './LimitWarningBanner'
import HardLimitModal from './HardLimitModal'
import BatchDownloadPanel from './BatchDownloadPanel'
import { historyService } from '../historyService'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function genId() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DOMException('Aborted', 'AbortError')) })
  })
}

// Large batches (200+ main files, real multi-MB scans) can outrun the
// per-minute rate limit AND trip transient connection failures
// (ERR_CONNECTION_TIMED_OUT / ERR_CONNECTION_RESET) under sustained load on
// the dev server. Retry both instead of failing the file outright — but let
// a real user-initiated cancel (signal.aborted) through immediately.
async function fetchWithRetry(url, options, maxRetries = 6) {
  for (let attempt = 0; ; attempt++) {
    let res
    try {
      res = await fetch(url, options)
    } catch (err) {
      if (options?.signal?.aborted || attempt >= maxRetries) throw err
      await wait(Math.min(1500 * 2 ** attempt, 20000), options?.signal)
      continue
    }
    if (res.status !== 429 || attempt >= maxRetries) return res
    const retryAfter = Number(res.headers.get('Retry-After'))
    const waitMs = retryAfter > 0 ? retryAfter * 1000 : Math.min(1500 * 2 ** attempt, 20000)
    await wait(waitMs, options?.signal)
  }
}

async function uploadOne(file, signal) {
  const fd = new FormData()
  fd.append('files', file)
  const res = await fetchWithRetry('/api/upload', { method: 'POST', body: fd, signal })
  if (!res.ok) {
    let msg = `Помилка завантаження (${res.status})`
    try { const d = await res.json(); msg = d.error || msg } catch {}
    throw new Error(msg)
  }
  const data = await res.json()
  return data[0].id
}

async function mergeTwo(firstId, secondId, outputName, signal) {
  const procRes = await fetchWithRetry('/api/process', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ file_ids: [firstId, secondId], output_name: outputName }),
    signal,
  })
  if (!procRes.ok) {
    let msg = `Помилка об'єднання (${procRes.status})`
    try { const d = await procRes.json(); msg = d.error || msg } catch {}
    throw new Error(msg)
  }
  const { download_token } = await procRes.json()

  const dlRes = await fetchWithRetry(`/api/download/${download_token}`, { signal })
  if (!dlRes.ok) throw new Error(`Помилка завантаження результату (${dlRes.status})`)
  const buf = await dlRes.arrayBuffer()

  fetch(`/api/cleanup/${download_token}`, { method: 'DELETE' }).catch(() => {})

  return new Uint8Array(buf)
}

// Cap in-flight upload+merge pairs so a 200+ file batch finishes faster than
// one request at a time. Kept modest (not higher) because the merge itself
// is CPU-bound work on a single dev-server process — piling on more
// concurrent large-file merges doesn't speed them up (Python's GIL still
// serializes the work) and instead risks connection timeouts under load.
const PROCESS_CONCURRENCY = 2

// ─── Row ──────────────────────────────────────────────────────────────────────

function MainFileRow({ item, index, onRemove, disabled }) {
  const statusLabel = {
    pending:    null,
    processing: 'Обробка…',
    done:       '✓ Готово',
    error:      'Помилка',
  }[item.resultStatus] || null

  return (
    <div className={`rid-file-row${item.validation?.status === 'error' ? ' rid-file-row--err' : ''}${item.resultStatus === 'error' ? ' rid-file-row--err' : ''}`}>
      <span className="rid-file-num">{index + 1}</span>
      <div className="rid-file-info">
        <span className="rid-file-name" title={item.name}>{item.name}</span>
        <span className="rid-file-size">{formatSize(item.size)}</span>
      </div>
      {item.validation?.status === 'error' && (
        <span className="rid-file-badge rid-file-badge--err" title={item.validation.message}>Пошкоджений</span>
      )}
      {statusLabel && (
        <span
          className={`af-status af-status--${item.resultStatus}`}
          title={item.resultStatus === 'error' ? item.resultError : undefined}
        >
          {statusLabel}
        </span>
      )}
      {!disabled && (
        <button className="rid-file-rm" onClick={() => onRemove(item.id)} title="Видалити">×</button>
      )}
    </div>
  )
}

// ─── PDFAttachFile ───────────────────────────────────────────────────────────

export default function PDFAttachFile({ onSwitchTool }) {
  const { files: ctxFiles, reportToolState } = usePdfFiles() || {}
  const [mainFiles,  setMainFiles]  = useState([])   // { id, file, name, size, validation, resultStatus, resultError, resultFile }
  const [attachFile, setAttachFile] = useState(null) // { id, file, name, size, validation }
  const [position,   setPosition]   = useState('start')  // 'start' | 'end'
  const [phase,       setPhase]       = useState('idle')   // 'idle' | 'processing' | 'done'
  const [selectedPipelineIdx, setSelectedPipelineIdx] = useState(null) // which merged file to pipe forward (when >1)
  const [isZipping,   setIsZipping]   = useState(false)
  const [showHardModal, setShowHardModal] = useState(false)
  const [softDismissed, setSoftDismissed] = useState(false)
  const [batchState,    setBatchState]    = useState({
    phase: 'idle', currentBatch: -1, totalBatches: 0,
    currentFile: 0, totalFiles: 0, archives: [],
  })
  const abortRef = useRef(null)
  const processAbortRef = useRef(null)
  const batchesRef = useRef([]) // last computed ZIP batches, for per-archive redownload
  const isProcessingRef = useRef(false) // re-entrancy guard: setPhase('processing') doesn't take effect until next render

  // Auto-load from context + resync validation as it resolves (pipeline support)
  useEffect(() => {
    if (!ctxFiles?.length) return
    setMainFiles(prev => {
      let changed = false
      const synced = prev.map(f => {
        const match = ctxFiles.find(cf => cf.id === f.id) || ctxFiles.find(cf => cf.name === f.name && cf.size === f.size)
        if (match && match.validation !== f.validation) { changed = true; return { ...f, validation: match.validation } }
        return f
      })
      const keys = new Set(synced.map(f => f.name + f.size))
      const toAdd = ctxFiles
        .filter(cf => !keys.has(cf.name + cf.size))
        .map(cf => ({
          id: cf.id, file: cf.file, name: cf.name, size: cf.size, validation: cf.validation,
          resultStatus: 'pending', resultError: null, resultFile: null,
        }))
      if (!toAdd.length && !changed) return prev
      return [...synced, ...toAdd]
    })
  }, [ctxFiles])

  useEffect(() => {
    reportToolState?.('attach', mainFiles.length, phase === 'done')
  }, [mainFiles.length, phase, reportToolState])

  // ── File management ───────────────────────────────────────────────────────

  const handleMainFilesAdded = useCallback((incoming) => {
    const pdfs = incoming.filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))
    const items = pdfs.map(f => ({
      id: genId(), file: f, name: f.name, size: f.size, validation: null,
      resultStatus: 'pending', resultError: null, resultFile: null,
    }))
    setMainFiles(prev => [...prev, ...items])
    items.forEach(async (item) => {
      const result = await validatePdf(item.file)
      setMainFiles(prev => prev.map(f => f.id === item.id ? { ...f, validation: result } : f))
    })
  }, [])

  const handleRemoveMainFile = useCallback((id) => {
    setMainFiles(prev => prev.filter(f => f.id !== id))
  }, [])

  const handleAttachFileAdded = useCallback((incoming) => {
    const f = incoming.find(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))
    if (!f) return
    const item = { id: genId(), file: f, name: f.name, size: f.size, validation: null }
    setAttachFile(item)
    validatePdf(f).then(result => {
      setAttachFile(prev => (prev && prev.id === item.id) ? { ...prev, validation: result } : prev)
    })
  }, [])

  const handleRemoveAttachFile = useCallback(() => setAttachFile(null), [])

  const handleReset = useCallback(() => {
    setMainFiles([])
    setAttachFile(null)
    setPosition('start')
    setPhase('idle')
  }, [])

  // ── Stats / limits ────────────────────────────────────────────────────────

  const allFilesForStats = useMemo(
    () => attachFile ? [...mainFiles, attachFile] : mainFiles,
    [mainFiles, attachFile],
  )
  const stats      = useMemo(() => computeFilesStats(allFilesForStats), [allFilesForStats])
  const limitCheck = useMemo(() => checkLimits(stats, LIMITS), [stats])
  const excess      = useMemo(() => computeExcess(stats, LIMITS), [stats])

  const canProcess = mainFiles.length > 0 && !!attachFile
    && attachFile.validation?.status !== 'error'
    && phase !== 'processing'

  // ── Processing: upload attach once, then merge into every main file ──────
  // Runs PROCESS_CONCURRENCY files at a time so batches of 200+ finish in a
  // reasonable time instead of one request round-trip at a time.

  const handleProcess = useCallback(async () => {
    if (!canProcess || isProcessingRef.current) return
    isProcessingRef.current = true
    // Files already marked 'done' (e.g. from a prior run that was cancelled
    // or partially failed) are left alone so re-running only redoes the rest.
    const items = mainFiles.filter(f => f.resultStatus !== 'done')
    if (items.length === 0) { isProcessingRef.current = false; setPhase('done'); return }

    setPhase('processing')
    setMainFiles(prev => prev.map(f => f.resultStatus === 'done'
      ? f
      : { ...f, resultStatus: 'pending', resultError: null, resultFile: null }))

    const controller = new AbortController()
    processAbortRef.current = controller
    const { signal } = controller

    let successCount = 0
    let cancelled = false
    const errors = []
    try {
      const attachId = await uploadOne(attachFile.file, signal)

      let cursor = 0
      const runWorker = async () => {
        while (cursor < items.length) {
          if (signal.aborted) return
          const item = items[cursor++]
          setMainFiles(prev => prev.map(f => f.id === item.id ? { ...f, resultStatus: 'processing' } : f))
          try {
            const mainId = await uploadOne(item.file, signal)
            const ids = position === 'start' ? [attachId, mainId] : [mainId, attachId]
            const outputName = item.name.replace(/\.pdf$/i, '')
            const bytes = await mergeTwo(ids[0], ids[1], outputName, signal)
            const resultFile = new File([bytes], item.name, { type: 'application/pdf' })
            setMainFiles(prev => prev.map(f => f.id === item.id
              ? { ...f, resultStatus: 'done', resultFile }
              : f))
            successCount++
          } catch (err) {
            if (signal.aborted) return
            setMainFiles(prev => prev.map(f => f.id === item.id
              ? { ...f, resultStatus: 'error', resultError: err.message }
              : f))
            errors.push(`${item.name}: ${err.message}`)
          }
        }
      }

      const workerCount = Math.min(PROCESS_CONCURRENCY, items.length)
      await Promise.all(Array.from({ length: workerCount }, runWorker))
    } catch {
      // e.g. the attach-file upload itself was aborted or failed
    } finally {
      cancelled = signal.aborted
      if (signal.aborted) {
        // Mark whatever never got a chance to start/finish as untouched so
        // "Продовжити" (below) can re-run just the remainder.
        setMainFiles(prev => prev.map(f => f.resultStatus === 'processing'
          ? { ...f, resultStatus: 'pending' }
          : f))
      }
      historyService.addEntry({
        tool:  'attach',
        files: [{ name: attachFile.name, size: attachFile.size }, ...mainFiles.map(f => ({ name: f.name, size: f.size }))],
        result: cancelled
          ? { status: successCount > 0 ? 'success' : 'error', outputName: `${successCount}/${items.length} файл(ів) (скасовано)`, errorMessage: errors.join('; ') }
          : errors.length === 0
            ? { status: 'success', outputName: `${successCount} файл(ів)` }
            : { status: successCount > 0 ? 'success' : 'error', outputName: `${successCount}/${items.length} файл(ів)`, errorMessage: errors.join('; ') },
        settings: { position },
      })
      setPhase('done')
      isProcessingRef.current = false
    }
  }, [canProcess, attachFile, mainFiles, position])

  const handleCancelProcess = useCallback(() => {
    processAbortRef.current?.abort()
  }, [])

  const remainingCount = useMemo(
    () => mainFiles.filter(f => f.resultStatus !== 'done').length,
    [mainFiles],
  )

  // ── Download ──────────────────────────────────────────────────────────────

  const doneResults = useMemo(() => mainFiles.filter(f => f.resultStatus === 'done' && f.resultFile), [mainFiles])
  const errorCount   = useMemo(() => mainFiles.filter(f => f.resultStatus === 'error').length, [mainFiles])

  const batchPlan = useMemo(() => {
    if (doneResults.length === 0) return []
    const batchedFiles = planBatches(doneResults.map(f => f.resultFile), LIMITS.ZIP_CHUNK_SIZE_MB)
    return batchedFiles.map(batchFiles => ({
      fileCount: batchFiles.length,
      sizeMB: batchFiles.reduce((s, f) => s + f.size, 0) / 1024 / 1024,
    }))
  }, [doneResults])

  const handleDownloadAll = useCallback(async () => {
    doneResults.forEach((f, i) => {
      setTimeout(async () => {
        const buf = await f.resultFile.arrayBuffer()
        triggerDownload(new Uint8Array(buf), f.resultFile.name, 'application/pdf')
      }, i * 220)
    })
  }, [doneResults])

  const startBatchDownload = useCallback(async () => {
    setShowHardModal(false)
    if (doneResults.length === 0) return

    const controller = new AbortController()
    abortRef.current = controller

    const batchedFiles = planBatches(doneResults.map(f => f.resultFile), LIMITS.ZIP_CHUNK_SIZE_MB)
    const batches = batchedFiles.map(bFiles => ({
      files: bFiles,
      names: bFiles.map(f => f.name),
      sizeMB: bFiles.reduce((s, f) => s + f.size, 0) / 1024 / 1024,
    }))
    // Kept so a later "Завантажити повторно" click can redownload one
    // archive by index without rebuilding the plan or re-merging anything.
    batchesRef.current = batches

    const archiveName = (i) => batches.length === 1 ? 'files_with_attachment.zip' : `files_with_attachment_частина_${i + 1}.zip`

    setBatchState({
      phase: 'running',
      currentBatch: -1, totalBatches: batches.length,
      currentFile: 0, totalFiles: 0,
      archives: batches.map((b, i) => ({
        name: archiveName(i), sizeMB: b.sizeMB,
        fileCount: b.files.length, status: 'pending',
      })),
    })

    await downloadBatches(batches, {
      toolName: 'Додавання файлу',
      baseName: 'files_with_attachment',
      signal:   controller.signal,
      onBatchStart: (bi, total) => setBatchState(prev => ({
        ...prev, currentBatch: bi,
        archives: prev.archives.map((a, i) => i === bi ? { ...a, status: 'processing' } : a),
      })),
      onBatchProgress: (bi, _t, fi, ftotal) => setBatchState(prev => ({
        ...prev, currentFile: fi + 1, totalFiles: ftotal,
      })),
      onBatchDone: (bi) => setBatchState(prev => ({
        ...prev,
        archives: prev.archives.map((a, i) => i === bi ? { ...a, status: 'done' } : a),
      })),
      onBatchError: (bi, err) => setBatchState(prev => ({
        ...prev,
        archives: prev.archives.map((a, i) => i === bi ? { ...a, status: 'failed', error: err?.message } : a),
      })),
      onAllDone: () => setBatchState(prev => ({ ...prev, phase: 'done', currentBatch: -1 })),
    })
  }, [doneResults])

  // The archive's automatic download can silently fail to actually save
  // anything — the browser blocking a run of auto-downloads after the
  // first, or the user dismissing the native Save-As dialog for a huge
  // file. Re-run just that one archive, driven by this fresh click so it
  // counts as a new user gesture for the browser's download/picker checks.
  const handleRedownloadArchive = useCallback(async (archive) => {
    const idx = batchState.archives.findIndex(a => a.name === archive.name)
    const batch = batchesRef.current[idx]
    if (!batch) return

    const controller = new AbortController()
    abortRef.current = controller

    setBatchState(prev => ({
      ...prev,
      archives: prev.archives.map((a, i) => i === idx ? { ...a, status: 'processing' } : a),
    }))

    await downloadBatches([batch], {
      toolName: 'Додавання файлу',
      baseName: 'files_with_attachment',
      getZipName: () => archive.name,
      signal: controller.signal,
      onBatchProgress: (_bi, _t, fi, ftotal) => setBatchState(prev => ({
        ...prev, currentFile: fi + 1, totalFiles: ftotal,
      })),
      onBatchDone: () => setBatchState(prev => ({
        ...prev,
        archives: prev.archives.map((a, i) => i === idx ? { ...a, status: 'done' } : a),
      })),
      onBatchError: (_bi, err) => setBatchState(prev => ({
        ...prev,
        archives: prev.archives.map((a, i) => i === idx ? { ...a, status: 'failed', error: err?.message } : a),
      })),
    })
  }, [batchState.archives])

  const handleDownloadZip = useCallback(async () => {
    if (limitCheck.status === 'hard') {
      setShowHardModal(true)
      return
    }
    await startBatchDownload()
  }, [limitCheck.status, startBatchDownload])

  const handleStopBatch = useCallback(() => {
    abortRef.current?.abort()
    setBatchState(prev => prev.phase === 'running' ? { ...prev, phase: 'stopped' } : prev)
  }, [])

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="card">

      {/* ── Header ──────────────────────────────────────────────────────────── */}
      <div className="card-header">
        <div className="card-header-text">
          <div className="card-h1">Додати файл до кожного</div>
          <div className="card-subtitle">Завантажте кілька PDF та один файл, який додасться до кожного з них — на початок або в кінець</div>
        </div>
      </div>

      {/* ── Block 1+2: Main files (left) + Attach file (right) ────────────────── */}
      <div className="card-section">
        <div className="af-row">

          {/* Main files */}
          <div className="af-col af-col-main">
            <div className="section-heading"><span className="step-badge">1</span>Основні файли</div>
            <FileDropZone
              onFilesAdded={handleMainFilesAdded}
              accept=".pdf"
              disabled={phase === 'processing'}
            />

            {limitCheck.status === 'soft' && !softDismissed && mainFiles.length > 0 && (
              <LimitWarningBanner
                usedMB={stats.totalMB}
                limitMB={LIMITS.MAX_TOTAL_SIZE_MB}
                onDismiss={() => setSoftDismissed(true)}
              />
            )}

            {mainFiles.length > 0 && (
              <div className="rid-file-list">
                {mainFiles.map((f, i) => (
                  <MainFileRow key={f.id} item={f} index={i} onRemove={handleRemoveMainFile} disabled={phase === 'processing'} />
                ))}
              </div>
            )}
          </div>

          {/* Attach file + position */}
          <div className="af-col af-col-attach">
            <div className="section-heading"><span className="step-badge">2</span>Файл, який додати до кожного</div>

            {!attachFile ? (
              <FileDropZone
                onFilesAdded={handleAttachFileAdded}
                accept=".pdf"
                multiple={false}
                disabled={phase === 'processing'}
                compact
              />
            ) : (
              <div className="rid-file-list">
                <div className={`af-attach-card${attachFile.validation?.status === 'error' ? ' af-attach-card--err' : ''}`}>
                  <div className="af-attach-icon" aria-hidden="true">
                    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                      <path d="M6 2.5h8.5L19 7v13a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 20V4a1.5 1.5 0 0 1 1-1.5Z"
                        fill="rgba(99,102,241,0.18)" stroke="#a5b4fc" strokeWidth="1.4" strokeLinejoin="round"/>
                      <path d="M14.5 2.5V7H19" fill="none" stroke="#a5b4fc" strokeWidth="1.4" strokeLinejoin="round"/>
                      <text x="12" y="16.5" textAnchor="middle" fontSize="6.5" fontWeight="800" fill="#c7d2fe" fontFamily="var(--font-display)">PDF</text>
                    </svg>
                  </div>
                  <div className="af-attach-info">
                    <span className="af-attach-name" title={attachFile.name}>{attachFile.name}</span>
                    <span className="af-attach-size">{formatSize(attachFile.size)}</span>
                  </div>
                  {attachFile.validation?.status === 'error' && (
                    <span className="rid-file-badge rid-file-badge--err" title={attachFile.validation.message}>Пошкоджений</span>
                  )}
                  {phase !== 'processing' && (
                    <button className="rid-file-rm" onClick={handleRemoveAttachFile} title="Видалити">×</button>
                  )}
                </div>
              </div>
            )}

            <div className="rid-options af-opts">
              <div className="rid-opt-group">
                <span className="rid-opt-label">Позиція:</span>
                <div className="rid-toggle">
                  <button
                    className={`rid-toggle-btn${position === 'start' ? ' active' : ''}`}
                    onClick={() => setPosition('start')}
                    disabled={phase === 'processing'}
                    title="Доданий файл стане першим у кожному PDF"
                  >
                    ↑ На початок
                  </button>
                  <button
                    className={`rid-toggle-btn${position === 'end' ? ' active' : ''}`}
                    onClick={() => setPosition('end')}
                    disabled={phase === 'processing'}
                    title="Доданий файл стане останнім у кожному PDF"
                  >
                    ↓ В кінець
                  </button>
                </div>
              </div>
            </div>
          </div>

        </div>
      </div>

      {/* ── Block 3: Process ─────────────────────────────────────────────────── */}
      <div className="card-section">
        <div className="section-heading"><span className="step-badge">3</span>Обробка</div>
        {canProcess && (
          <p className="rid-trim-hint">
            {mainFiles.length} файл{mainFiles.length === 1 ? '' : mainFiles.length < 5 ? 'и' : 'ів'} + «{attachFile.name}»{' '}
            {position === 'start' ? 'на початок' : 'в кінець'} кожного
          </p>
        )}
        <div className="rid-actions">
          <button className="btn-primary" onClick={handleProcess} disabled={!canProcess}>
            {phase === 'processing'
              ? 'Обробка…'
              : phase === 'done' && remainingCount > 0
                ? `Продовжити (${remainingCount})`
                : 'Обробити'}
          </button>
          {phase === 'processing' && (
            <button className="btn-ghost" onClick={handleCancelProcess}>
              Скасувати
            </button>
          )}
        </div>
        {phase === 'processing' && (
          <p className="rid-warn" style={{ marginTop: 8 }}>
            Обробляється {mainFiles.filter(f => f.resultStatus === 'done' || f.resultStatus === 'error').length} / {mainFiles.length}…
          </p>
        )}
        {phase === 'done' && errorCount > 0 && (
          <p className="rid-inline-err" style={{ marginTop: 8 }}>
            {errorCount} файл(ів) не вдалося обробити — дивіться позначку "Помилка" у списку вище
            {remainingCount > 0 && ' (натисніть "Продовжити", щоб повторити лише їх)'}
          </p>
        )}
      </div>

      {/* ── Block 4: Download ───────────────────────────────────────────────── */}
      {phase === 'done' && doneResults.length > 0 && (
        <div className="card-section">
          <div className="section-heading"><span className="step-badge">4</span>Завантажте результат</div>
          {batchState.phase !== 'idle' ? (
            <>
              <BatchDownloadPanel
                batchState={batchState}
                onStop={handleStopBatch}
                onRetry={handleRedownloadArchive}
              />
              {(batchState.phase === 'done' || batchState.phase === 'stopped') && (
                <button
                  className="btn-ghost"
                  style={{ marginTop: 12 }}
                  onClick={() => {
                    setBatchState({ phase: 'idle', currentBatch: -1, totalBatches: 0, currentFile: 0, totalFiles: 0, archives: [] })
                    setSoftDismissed(false)
                  }}
                >
                  Готово
                </button>
              )}
            </>
          ) : (
            <div className="rid-actions">
              <button className="btn-primary" onClick={handleDownloadAll} disabled={isZipping}>
                ↓ Завантажити всі ({doneResults.length})
              </button>
              <button className="btn-secondary" onClick={handleDownloadZip} disabled={isZipping}>
                {isZipping ? 'Пакування…' : limitCheck.status === 'hard' ? '⚠️ ZIP по частинах' : '↓ ZIP архівом'}
              </button>
              <button className="btn-ghost" onClick={handleReset} disabled={isZipping}>
                Новий файл
              </button>
            </div>
          )}
        </div>
      )}

      {/* ── Post-action ── */}
      {onSwitchTool && (() => {
        const selected = doneResults.length === 1
          ? doneResults[0]
          : (doneResults[selectedPipelineIdx] || null)
        return (
          <>
            {doneResults.length > 1 && (
              <div className="split-pipeline-pick">
                <div className="split-pipeline-pick-title">
                  Який файл передати далі?
                </div>
                <div className="split-pipeline-pick-list">
                  {doneResults.map((item, i) => (
                    <button
                      key={item.id}
                      className={`split-pipeline-pick-btn${selectedPipelineIdx === i ? ' selected' : ''}`}
                      onClick={() => setSelectedPipelineIdx(i)}
                      type="button"
                    >
                      <span className="split-pipeline-pick-num">{i + 1}</span>
                      <span className="split-pipeline-pick-name" title={item.name}>{item.name}</span>
                      <span className="split-pipeline-pick-meta">{formatSize(item.resultFile.size)}</span>
                      {selectedPipelineIdx === i && (
                        <span className="split-pipeline-pick-check">✓</span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <PostActionBlock
              onGoHome={() => onSwitchTool('home')}
              requireSelection={doneResults.length > 1 && !selected}
              getResultFile={selected ? async () => selected.resultFile : undefined}
              resultInfo={selected ? { name: selected.name, size: selected.resultFile.size, sourceLabel: '+Файл' } : undefined}
            />
          </>
        )
      })()}

      {showHardModal && (
        <HardLimitModal
          stats={{ totalMB: stats.totalMB, totalCount: stats.totalCount, limitMB: LIMITS.MAX_TOTAL_SIZE_MB }}
          excess={excess}
          batchPlan={batchPlan}
          onClose={() => setShowHardModal(false)}
          onSelectFiles={() => setShowHardModal(false)}
          onBatchProcess={startBatchDownload}
          onGoCompress={() => { setShowHardModal(false); onSwitchTool?.('compress') }}
        />
      )}

    </div>
  )
}
