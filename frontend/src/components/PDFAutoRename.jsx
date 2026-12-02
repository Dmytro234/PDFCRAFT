import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import FileDropZone from './FileDropZone'
import { formatSize, triggerDownload } from '../utils'
import PostActionBlock from './PostActionBlock'
import { validatePdf } from '../utils/validatePdf'
import { usePdfFiles } from '../context/PdfFilesContext'
import { LIMITS } from '../config/limits'
import { computeFilesStats, checkLimits, computeExcess } from '../utils/memoryUtils'
import { planBatches, downloadBatches } from '../utils/batchZip'
import { extractArchive, ARCHIVE_EXTS } from '../utils/archiveExtract'
import LimitWarningBanner from './LimitWarningBanner'
import HardLimitModal from './HardLimitModal'
import BatchDownloadPanel from './BatchDownloadPanel'
import FilePreviewModal from './FilePreviewModal'
import { historyService } from '../historyService'

// ─── Constants ────────────────────────────────────────────────────────────────

const FORBIDDEN = /[/\\:*?"<>|]/g

// Keep each /api/suggest-filenames request reasonably sized
const ANALYZE_BATCH_FILES = 15
const ANALYZE_BATCH_MB    = 200

// Formats /api/convert-v2 (ConversionEngine) can turn into PDF
const CONVERTIBLE_EXTS = new Set([
  'docx', 'doc', 'docm', 'odt', 'rtf', 'txt', 'xlsx', 'xls', 'xlsm', 'ods', 'csv',
  'pptx', 'ppt', 'pptm', 'odp', 'jpg', 'jpeg', 'png', 'gif', 'bmp', 'tiff', 'tif', 'webp',
  'svg', 'html', 'htm', 'md', 'eml',
])

const ACCEPT_EXT = [
  '.pdf',
  ...[...CONVERTIBLE_EXTS].map(e => `.${e}`),
  ...[...ARCHIVE_EXTS].map(e => `.${e}`),
].join(',')

// ─── Helpers ──────────────────────────────────────────────────────────────────

function genId() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)
}

function getExt(name) {
  const i = name.lastIndexOf('.')
  return i === -1 ? '' : name.slice(i + 1).toLowerCase()
}

function buildFinalName(suggestedName, originalName) {
  // The downloaded file is always a PDF (converted or native) — even with
  // no detected title, the name must carry a .pdf extension, not whatever
  // the original format was (e.g. "photo.jpeg" must become "photo.pdf",
  // not stay "photo.jpeg" while actually containing PDF bytes).
  const fallback = originalName.replace(/\.[^./\\]+$/, '') + '.pdf'
  if (!suggestedName) return fallback
  const safe = suggestedName.replace(FORBIDDEN, '_').trim()
  return safe ? `${safe}.pdf` : fallback
}

// "titre.pdf" → "titre (2).pdf" for any name reused by a later file
function uniquifyNames(names) {
  const seen = {}
  return names.map(name => {
    if (!seen[name]) { seen[name] = 1; return name }
    seen[name]++
    return name.replace(/\.pdf$/i, ` (${seen[name]}).pdf`)
  })
}

function chunkForAnalysis(items) {
  const chunks = []
  let cur = [], curMB = 0
  for (const item of items) {
    const mb = item.size / (1024 * 1024)
    if (cur.length >= ANALYZE_BATCH_FILES || (cur.length > 0 && curMB + mb > ANALYZE_BATCH_MB)) {
      chunks.push(cur)
      cur = []
      curMB = 0
    }
    cur.push(item)
    curMB += mb
  }
  if (cur.length > 0) chunks.push(cur)
  return chunks
}

// Parse a fetch Response as JSON, turning empty/non-JSON bodies into a
// readable error instead of letting `res.json()` throw an opaque SyntaxError.
async function parseJsonResponse(res) {
  let data = null
  try {
    data = await res.json()
  } catch {
    throw new Error(`Сервер повернув порожню або некоректну відповідь (${res.status})`)
  }
  if (!res.ok) throw new Error(data?.error || `Помилка сервера (${res.status})`)
  return data
}

// A file selected via the folder picker carries its position as
// "TopFolder/sub/file.ext" in webkitRelativePath — group by the top folder.
function folderPathFromRelative(file) {
  const rel = file.webkitRelativePath
  if (!rel) return null
  const parts = rel.split('/').filter(Boolean)
  return parts.length > 1 ? parts.slice(0, -1).join('/') : null
}

function sanitizeName(name) {
  return name.replace(FORBIDDEN, '_').trim() || 'файли'
}

// ─── Row ──────────────────────────────────────────────────────────────────────

function AutoRenameRow({ item, previewName, onRemove, onPreview }) {
  const isErr    = item.validation?.status === 'error'
  const isDone   = item.status === 'done'
  // Whether a real content-based title/bank/ID was found — NOT just whether
  // the displayed name differs from the original (that also changes for a
  // converted file with no detected title, since it always gains a .pdf
  // extension even then).
  const renamed  = isDone && Boolean(item.suggestedName)

  return (
    <div className={`ar-row-wrap${isDone ? ' ar-row-wrap--done' : ''}`}>
      {isDone ? (
        // Ready file — only the final name, no old-name clutter
        <div className={`ar-done-row${isErr ? ' rid-file-row--err' : ''}`}>
          <span className="ar-done-name" title={item.name}>{previewName}</span>
        </div>
      ) : (
        <div className={`rid-preview-row${isErr ? ' rid-file-row--err' : ''}`}>
          <span className="rid-preview-orig" title={item.name}>{item.name}</span>
          <span className="rid-preview-arrow" aria-hidden="true">→</span>
          <span className="rid-preview-new" title={previewName}>{previewName}</span>
        </div>
      )}

      {item.status === 'pending-convert' && <span className="af-status af-status--processing">Конвертація…</span>}
      {item.status === 'analyzing' && <span className="af-status af-status--processing">Аналіз…</span>}
      {isDone && renamed && <span className="af-status af-status--done">✓ Заголовок знайдено</span>}
      {isDone && !renamed && <span className="af-status af-status--muted">Без змін</span>}
      {item.status === 'error-convert' && (
        <span className="af-status af-status--error" title={item.error}>Помилка конвертації</span>
      )}
      {item.status === 'error-analyze' && (
        <span className="af-status af-status--error" title={item.error}>Не вдалось проаналізувати</span>
      )}
      {item.status === 'unsupported' && (
        <span className="af-status af-status--muted">Формат не підтримується</span>
      )}

      <span className="rid-file-size">{formatSize(item.size)}</span>
      {isErr && (
        <span className="rid-file-badge rid-file-badge--err" title={item.validation.message}>Пошкоджений</span>
      )}
      {item.pdfFile && (
        <button className="conv-preview-btn" onClick={() => onPreview(item)} title="Переглянути" aria-label="Переглянути">👁</button>
      )}
      <button className="rid-file-rm" onClick={() => onRemove(item.id)} title="Видалити">×</button>
    </div>
  )
}

// ─── Folder tree ──────────────────────────────────────────────────────────────

// Build a nested tree from flat folderPath strings like "Cases/ClientA/Sub" —
// each path segment becomes its own node, so multi-level subfolders inside
// one archive stay distinguishable instead of collapsing into one group.
function buildFolderTree(localFiles) {
  const root = { name: null, fullPath: '', children: new Map(), fileIndices: [] }
  const ungroupedIndices = []
  localFiles.forEach((f, i) => {
    if (!f.folderPath) { ungroupedIndices.push(i); return }
    const parts = f.folderPath.split('/').filter(Boolean)
    let node = root
    let acc = ''
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part
      if (!node.children.has(part)) {
        node.children.set(part, { name: part, fullPath: acc, children: new Map(), fileIndices: [] })
      }
      node = node.children.get(part)
    }
    node.fileIndices.push(i)
  })
  return { root, ungroupedIndices }
}

// All file indices in this node AND every descendant subfolder.
function collectAllIndices(node) {
  let all = [...node.fileIndices]
  for (const child of node.children.values()) all = all.concat(collectAllIndices(child))
  return all
}

function FolderGroup({ node, depth, localFiles, previewNames, onRemove, onPreview, onDownloadFolder, downloadDisabled }) {
  const allIndices = useMemo(() => collectAllIndices(node), [node])
  const readyCount = allIndices.filter(i => localFiles[i].pdfFile).length

  return (
    <div className="ar-folder-group" style={depth > 0 ? { marginLeft: depth * 18 } : undefined}>
      <div className="ar-folder-header">
        <span className="ar-folder-icon" aria-hidden="true">📁</span>
        <span className="ar-folder-name" title={node.fullPath}>{node.name}</span>
        <span className="ar-folder-count">
          {allIndices.length} файл{allIndices.length === 1 ? '' : allIndices.length < 5 ? 'и' : 'ів'}
        </span>
        <button
          className="btn-secondary ar-folder-dl"
          onClick={() => onDownloadFolder(node)}
          disabled={readyCount === 0 || downloadDisabled}
          title="Завантажити перейменовані файли цієї папки (з підпапками) одним ZIP-архівом"
        >
          ⬇ Завантажити папку
        </button>
      </div>

      {node.fileIndices.length > 0 && (
        <div className="rid-preview-list">
          {node.fileIndices.map(i => (
            <AutoRenameRow
              key={localFiles[i].id}
              item={localFiles[i]}
              previewName={previewNames[i]}
              onRemove={onRemove}
              onPreview={onPreview}
            />
          ))}
        </div>
      )}

      {[...node.children.values()].map(child => (
        <FolderGroup
          key={child.fullPath}
          node={child}
          depth={depth + 1}
          localFiles={localFiles}
          previewNames={previewNames}
          onRemove={onRemove}
          onPreview={onPreview}
          onDownloadFolder={onDownloadFolder}
          downloadDisabled={downloadDisabled}
        />
      ))}
    </div>
  )
}

// ─── PDFAutoRename ────────────────────────────────────────────────────────────

export default function PDFAutoRename({ onSwitchTool }) {
  const { files: ctxFiles, reportToolState } = usePdfFiles() || {}
  // item: { id, file (original), pdfFile (File|null — actual PDF used for analysis/download),
  //         name, size, folderPath (string|null — top-level folder/zip group), validation,
  //         status, suggestedName, error }
  // status: 'pending-convert' | 'pending' | 'analyzing' | 'done'
  //       | 'error-convert' | 'error-analyze' | 'unsupported'
  const [localFiles, setLocalFiles] = useState([])
  const [analyzing,  setAnalyzing]  = useState(false)
  const [converting, setConverting] = useState(false)
  const [analyzeErr, setAnalyzeErr] = useState(null)
  const [archiveErr,     setArchiveErr]     = useState(null)
  const [isZipping,  setIsZipping]  = useState(false)
  const [showHardModal, setShowHardModal] = useState(false)
  const [softDismissed, setSoftDismissed] = useState(false)
  const [batchState, setBatchState] = useState({
    phase: 'idle', currentBatch: -1, totalBatches: 0,
    currentFile: 0, totalFiles: 0, archives: [],
  })
  const [previewItem, setPreviewItem] = useState(null)
  const [selectedPipelineIdx, setSelectedPipelineIdx] = useState(null) // which renamed file to pipe forward (when >1)
  const abortRef      = useRef(null)
  const analyzedRef   = useRef(new Set())  // ids already sent for analysis
  const convertedRef  = useRef(new Set())  // ids already sent for conversion
  const folderInputRef = useRef(null)

  const classifyIncoming = useCallback((f, folderPath = null) => {
    const ext  = getExt(f.name)
    const base = { id: genId(), file: f, pdfFile: null, name: f.name, size: f.size, folderPath, validation: null, suggestedName: null, error: null }
    if (ext === 'pdf') return { ...base, pdfFile: f, status: 'pending' }
    if (CONVERTIBLE_EXTS.has(ext)) return { ...base, status: 'pending-convert' }
    return { ...base, status: 'unsupported' }
  }, [])

  // Auto-load from context + resync validation as it resolves (pipeline support)
  // — ctxFiles are always PDFs. Re-runs on every ctxFiles change so a file
  // pipelined in while still {status:'validating'} doesn't stay stale forever.
  useEffect(() => {
    if (!ctxFiles?.length) return
    setLocalFiles(prev => {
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
          id: cf.id, file: cf.file, pdfFile: cf.file, name: cf.name, size: cf.size, folderPath: null, validation: cf.validation,
          status: 'pending', suggestedName: null, error: null,
        }))
      if (!toAdd.length && !changed) return prev
      return [...synced, ...toAdd]
    })
  }, [ctxFiles])

  const allSettled = localFiles.length > 0 && localFiles.every(f =>
    f.status === 'done' || f.status === 'error-convert' || f.status === 'error-analyze' || f.status === 'unsupported'
  )

  useEffect(() => {
    reportToolState?.('autorename', localFiles.length, allSettled)
  }, [localFiles.length, allSettled, reportToolState])

  // ── File management ───────────────────────────────────────────────────────

  const addClassifiedFiles = useCallback((entries) => {
    // entries: [{ file, folderPath }]
    setLocalFiles(prev => {
      const keys = new Set(prev.map(f => f.name + f.size))
      const fresh = []
      for (const { file, folderPath } of entries) {
        const key = file.name + file.size
        if (keys.has(key)) continue  // skip exact duplicates
        keys.add(key)
        fresh.push(classifyIncoming(file, folderPath))
      }
      if (fresh.length === 0) return prev
      return [...prev, ...fresh]
    })
  }, [classifyIncoming])

  const handleFilesAdded = useCallback(async (incoming) => {
    const archiveFiles = incoming.filter(f => ARCHIVE_EXTS.has(getExt(f.name)))
    const normalFiles  = incoming.filter(f => !ARCHIVE_EXTS.has(getExt(f.name)))

    if (normalFiles.length > 0) {
      addClassifiedFiles(normalFiles.map(f => ({ file: f, folderPath: folderPathFromRelative(f) })))
    }

    for (const af of archiveFiles) {
      try {
        const entries = await extractArchive(af)
        if (entries.length === 0) {
          setArchiveErr(`Архів «${af.name}» порожній або не містить файлів`)
          continue
        }
        addClassifiedFiles(entries)
      } catch (err) {
        setArchiveErr(`Не вдалося розпакувати «${af.name}»: ${err.message}`)
      }
    }
  }, [addClassifiedFiles])

  const handleFolderPicked = useCallback((e) => {
    const files = Array.from(e.target.files || [])
    e.target.value = ''  // allow re-selecting the same folder later
    if (files.length === 0) return
    handleFilesAdded(files)
  }, [handleFilesAdded])

  // Validate real PDFs (uploaded directly as .pdf) once added
  useEffect(() => {
    const toValidate = localFiles.filter(f => f.status === 'pending' && f.validation === null && getExt(f.name) === 'pdf')
    toValidate.forEach(async (item) => {
      const result = await validatePdf(item.file)
      setLocalFiles(prev => prev.map(f => f.id === item.id ? { ...f, validation: result } : f))
    })
  }, [localFiles])

  const handleRemoveFile = useCallback((id) => {
    setLocalFiles(prev => prev.filter(f => f.id !== id))
    analyzedRef.current.delete(id)
    convertedRef.current.delete(id)
  }, [])

  const handlePreview = useCallback((item) => {
    setPreviewItem(item)
  }, [])

  const handleReset = useCallback(() => {
    setLocalFiles([])
    analyzedRef.current = new Set()
    convertedRef.current = new Set()
    setAnalyzeErr(null)
    setArchiveErr(null)
    setBatchState({ phase: 'idle', currentBatch: -1, totalBatches: 0, currentFile: 0, totalFiles: 0, archives: [] })
    setSoftDismissed(false)
  }, [])

  // ── Conversion (non-PDF formats → PDF via /api/convert-v2) ────────────────

  useEffect(() => {
    if (converting) return
    const pending = localFiles.filter(f => f.status === 'pending-convert' && !convertedRef.current.has(f.id))
    if (pending.length === 0) return

    pending.forEach(f => convertedRef.current.add(f.id))
    setConverting(true)

    ;(async () => {
      for (const item of pending) {
        try {
          const fd = new FormData()
          fd.append('file', item.file, item.name)
          const res = await fetch('/api/convert-v2', { method: 'POST', body: fd })
          if (!res.ok) {
            let msg = `Помилка сервера (${res.status})`
            try { const d = await res.json(); msg = d.error || msg } catch {}
            throw new Error(msg)
          }
          const buf = await res.arrayBuffer()
          const pdfName = item.name.replace(/\.[^.]+$/, '') + '.pdf'
          const pdfFile = new File([buf], pdfName, { type: 'application/pdf' })
          setLocalFiles(prev => prev.map(f => f.id === item.id ? { ...f, pdfFile, status: 'pending' } : f))
        } catch (err) {
          setLocalFiles(prev => prev.map(f =>
            f.id === item.id ? { ...f, status: 'error-convert', error: err.message } : f
          ))
        }
      }
      setConverting(false)
    })()
  }, [localFiles, converting])

  // ── Automatic analysis (trigger: bold + black text on page 1) ─────────────

  useEffect(() => {
    if (analyzing) return
    const pending = localFiles.filter(f =>
      f.status === 'pending' &&
      f.pdfFile &&
      f.validation?.status !== 'error' &&
      !analyzedRef.current.has(f.id)
    )
    if (pending.length === 0) return

    pending.forEach(f => analyzedRef.current.add(f.id))
    setLocalFiles(prev => prev.map(f =>
      pending.some(p => p.id === f.id) ? { ...f, status: 'analyzing' } : f
    ))
    setAnalyzing(true)
    setAnalyzeErr(null)

    ;(async () => {
      const chunks = chunkForAnalysis(pending)
      for (const chunk of chunks) {
        try {
          const fd = new FormData()
          chunk.forEach(item => fd.append('files', item.pdfFile, item.pdfFile.name))
          const res  = await fetch('/api/suggest-filenames', { method: 'POST', body: fd })
          const data = await parseJsonResponse(res)
          setLocalFiles(prev => prev.map(f => {
            const idx = chunk.findIndex(c => c.id === f.id)
            if (idx === -1) return f
            return { ...f, status: 'done', suggestedName: data.results?.[idx]?.suggested_name || null }
          }))
        } catch (err) {
          setLocalFiles(prev => prev.map(f =>
            chunk.some(c => c.id === f.id) ? { ...f, status: 'error-analyze', suggestedName: null, error: err.message } : f
          ))
          setAnalyzeErr(err.message)
        }
      }
      setAnalyzing(false)
    })()
  }, [localFiles, analyzing])

  // ── Preview names ─────────────────────────────────────────────────────────

  const previewNames = useMemo(() => {
    const raw = localFiles.map(f => f.status === 'done' ? buildFinalName(f.suggestedName, f.name) : f.name)
    return uniquifyNames(raw)
  }, [localFiles])

  const foundCount   = localFiles.filter(f => f.status === 'done' && Boolean(f.suggestedName)).length
  const skippedCount = localFiles.filter(f => f.status === 'unsupported' || f.status === 'error-convert').length

  // ── Grouping by folder/archive (nested tree — subfolders stay distinct) ────

  const { root: folderTreeRoot, ungroupedIndices } = useMemo(() => buildFolderTree(localFiles), [localFiles])
  const topFolders = [...folderTreeRoot.children.values()]
  const hasGroups  = topFolders.length > 0

  // ── Download (only files that produced a usable PDF) ───────────────────────

  const downloadable = useMemo(() => localFiles.filter(f => f.pdfFile), [localFiles])
  const pipelineOptions = useMemo(() =>
    localFiles
      .map((f, i) => f.pdfFile ? { id: f.id, file: f.pdfFile, name: previewNames[i] || f.name } : null)
      .filter(Boolean),
  [localFiles, previewNames])
  const canDownload   = downloadable.length > 0 && !analyzing && !converting
  const batchBusy     = batchState.phase === 'running'

  const stats      = useMemo(() => computeFilesStats(downloadable), [downloadable])
  const limitCheck = useMemo(() => checkLimits(stats, LIMITS), [stats])
  const excess     = useMemo(() => computeExcess(stats, LIMITS), [stats])

  const batchPlan = useMemo(() => {
    if (downloadable.length === 0) return []
    const batchedFiles = planBatches(downloadable.map(lf => lf.pdfFile), LIMITS.ZIP_CHUNK_SIZE_MB)
    return batchedFiles.map(batchFiles => ({
      fileCount: batchFiles.length,
      sizeMB: batchFiles.reduce((s, f) => s + f.size, 0) / 1024 / 1024,
    }))
  }, [downloadable])

  const handleDownloadAll = useCallback(async () => {
    for (let i = 0; i < localFiles.length; i++) {
      const f = localFiles[i]
      if (!f.pdfFile) continue
      const name = previewNames[i] || f.name
      const buf  = await f.pdfFile.arrayBuffer()
      setTimeout(() => triggerDownload(new Uint8Array(buf), name, 'application/pdf'), i * 220)
    }
    historyService.addEntry({
      tool:  'autorename',
      files: downloadable.map((f) => {
        const i = localFiles.indexOf(f)
        return { name: f.name, size: f.pdfFile.size, newName: previewNames[i] || f.name }
      }),
      result: { status: 'success', outputName: `${downloadable.length} файл(ів)` },
    })
  }, [localFiles, previewNames, downloadable])

  // Shared batch-zip runner — used both for "download everything" and for a
  // single folder's "download this folder" button. `entryNameFn`, when
  // given, computes the in-zip path per item (used to keep subfolder
  // structure inside a folder's downloaded archive); defaults to the flat
  // renamed filename.
  const runBatchDownload = useCallback(async (items, baseName, entryNameFn) => {
    setShowHardModal(false)
    if (items.length === 0) return

    const controller = new AbortController()
    abortRef.current = controller

    const batchedFiles = planBatches(items.map(lf => lf.pdfFile), LIMITS.ZIP_CHUNK_SIZE_MB)
    const nameMap = new Map(items.map((lf) => {
      const i = localFiles.indexOf(lf)
      const name = entryNameFn ? entryNameFn(lf) : (previewNames[i] || lf.name)
      return [lf.pdfFile, name]
    }))
    const batches = batchedFiles.map((bFiles, bi) => ({
      files: bFiles,
      names: bFiles.map(f => nameMap.get(f) || f.name),
      sizeMB: bFiles.reduce((s, f) => s + f.size, 0) / 1024 / 1024,
    }))

    const archiveName = (i) => batches.length === 1 ? `${baseName}.zip` : `${baseName}_частина_${i + 1}.zip`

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
      toolName: 'Авто-перейменування',
      baseName,
      signal:   controller.signal,
      onBatchStart: (bi) => setBatchState(prev => ({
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
      onBatchError: (bi, err) => {
        setBatchState(prev => ({
          ...prev,
          archives: prev.archives.map((a, i) => i === bi ? { ...a, status: 'failed', error: err?.message } : a),
        }))
        historyService.addEntry({
          tool:  'autorename',
          files: items.map(f => ({ name: f.name, size: f.pdfFile.size })),
          result: { status: 'error', errorMessage: err?.message || 'Помилка при завантаженні архіву' },
        })
      },
      onAllDone: () => {
        setBatchState(prev => ({ ...prev, phase: 'done', currentBatch: -1 }))
        historyService.addEntry({
          tool:  'autorename',
          files: items.map((f) => {
            const i = localFiles.indexOf(f)
            return { name: f.name, size: f.pdfFile.size, newName: previewNames[i] || f.name }
          }),
          result: { status: 'success', outputName: `${items.length} файл(ів) (архів)` },
        })
      },
    })
  }, [localFiles, previewNames])

  const startBatchDownload = useCallback(async () => {
    if (!canDownload) return
    await runBatchDownload(downloadable, 'auto_renamed_files')
  }, [canDownload, downloadable, runBatchDownload])

  // Downloads a folder node AND every nested subfolder beneath it, keeping
  // that subfolder structure inside the resulting ZIP (e.g. "ClientA/doc.pdf").
  const handleDownloadFolder = useCallback(async (node) => {
    if (batchBusy) return
    const indices = collectAllIndices(node)
    const items = indices.map(i => localFiles[i]).filter(f => f.pdfFile)
    const prefixLen = node.fullPath.length

    const entryNameFor = (item) => {
      const i = localFiles.indexOf(item)
      const finalName = previewNames[i] || item.name
      if (!item.folderPath || item.folderPath === node.fullPath) return finalName
      const rel = item.folderPath.slice(prefixLen).replace(/^\//, '')
      return rel ? `${rel}/${finalName}` : finalName
    }

    await runBatchDownload(items, sanitizeName(node.name), entryNameFor)
  }, [batchBusy, localFiles, previewNames, runBatchDownload])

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
          <div className="card-h1">Авто-перейменування за вмістом</div>
          <div className="card-subtitle">
            Будь-який формат (PDF, DOCX, XLSX, зображення, HTML тощо), а також архіви (ZIP, RAR, 7Z, TAR.GZ)
            та цілі папки — конвертується в PDF і аналізується. Тригер: жирний чорний заголовок на першій сторінці.
            Нова назва — короткий заголовок з документа; однакові назви в межах пачки отримують «(2)», «(3)» тощо.
          </div>
        </div>
      </div>

      {/* ── Upload + list ───────────────────────────────────────────────────── */}
      <div className="card-section">
        <div className="section-heading"><span className="step-badge">1</span>Завантажити файли, архів або папку</div>
        <FileDropZone
          onFilesAdded={handleFilesAdded}
          accept={ACCEPT_EXT}
        />

        <input
          ref={folderInputRef}
          type="file"
          webkitdirectory=""
          directory=""
          multiple
          style={{ display: 'none' }}
          onChange={handleFolderPicked}
        />
        <button
          type="button"
          className="btn-ghost ar-folder-pick-btn"
          onClick={() => folderInputRef.current?.click()}
        >
          📁 Вибрати папку
        </button>

        {localFiles.length > 0 && (
          <button
            type="button"
            className="btn-ghost ar-folder-pick-btn"
            onClick={handleReset}
            disabled={isZipping}
            title="Очистити список і почати з чистого аркуша"
          >
            ↻ Почати заново
          </button>
        )}

        {limitCheck.status === 'soft' && !softDismissed && downloadable.length > 0 && (
          <LimitWarningBanner
            usedMB={stats.totalMB}
            limitMB={LIMITS.MAX_TOTAL_SIZE_MB}
            onDismiss={() => setSoftDismissed(true)}
          />
        )}

        {analyzeErr && <p className="rid-inline-err" style={{ marginTop: 8 }}>{analyzeErr}</p>}
        {archiveErr && <p className="rid-inline-err" style={{ marginTop: 8 }}>{archiveErr}</p>}

        {localFiles.length > 0 && (
          <>
            <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 14 }}>
              {topFolders.map(node => (
                <FolderGroup
                  key={node.fullPath}
                  node={node}
                  depth={0}
                  localFiles={localFiles}
                  previewNames={previewNames}
                  onRemove={handleRemoveFile}
                  onPreview={handlePreview}
                  onDownloadFolder={handleDownloadFolder}
                  downloadDisabled={batchBusy || analyzing || converting}
                />
              ))}

              {ungroupedIndices.length > 0 && (
                <div className="ar-folder-group">
                  {hasGroups && (
                    <div className="ar-folder-header ar-folder-header--plain">
                      <span className="ar-folder-name">Без папки</span>
                      <span className="ar-folder-count">
                        {ungroupedIndices.length} файл{ungroupedIndices.length === 1 ? '' : ungroupedIndices.length < 5 ? 'и' : 'ів'}
                      </span>
                    </div>
                  )}
                  <div className="rid-preview-list">
                    {ungroupedIndices.map(i => (
                      <AutoRenameRow
                        key={localFiles[i].id}
                        item={localFiles[i]}
                        previewName={previewNames[i]}
                        onRemove={handleRemoveFile}
                        onPreview={handlePreview}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>

            {!analyzing && !converting && foundCount > 0 && (
              <p className="rid-warn" style={{ marginTop: 8 }}>
                Заголовок знайдено у {foundCount} з {localFiles.length} файл(ів). Решта збереже початкову назву файлу (лише як PDF).
              </p>
            )}
            {skippedCount > 0 && (
              <p className="rid-warn" style={{ marginTop: 8 }}>
                {skippedCount} файл(ів) пропущено (непідтримуваний формат або помилка конвертації) — вони не увійдуть у завантаження.
              </p>
            )}
          </>
        )}
      </div>

      {/* ── Actions ─────────────────────────────────────────────────────────── */}
      <div className="card-section">
        <div className="section-heading"><span className="step-badge">2</span>Завантажте файли</div>
        {batchState.phase !== 'idle' ? (
          <>
            <BatchDownloadPanel
              batchState={batchState}
              onStop={handleStopBatch}
              onRetry={() => {}}
            />
            {(batchState.phase === 'done' || batchState.phase === 'stopped') && (
              <button
                className="btn-ghost"
                style={{ marginTop: 12 }}
                onClick={handleReset}
              >
                Нові файли
              </button>
            )}
          </>
        ) : (
          <div className="rid-actions">
            <button className="btn-primary" onClick={handleDownloadAll} disabled={!canDownload || isZipping}>
              ↓ Завантажити всі ({downloadable.length})
            </button>
            <button className="btn-secondary" onClick={handleDownloadZip} disabled={!canDownload || isZipping}>
              {isZipping ? 'Пакування…' : limitCheck.status === 'hard' ? '⚠️ ZIP по частинах' : '↓ ZIP архівом (все)'}
            </button>
            <button className="btn-ghost" onClick={handleReset} disabled={isZipping}>
              Новий файл
            </button>
          </div>
        )}
      </div>

      {/* ── Post-action ── */}
      {onSwitchTool && (() => {
        const selected = pipelineOptions.length === 1
          ? pipelineOptions[0]
          : (pipelineOptions[selectedPipelineIdx] || null)
        return (
          <>
            {pipelineOptions.length > 1 && (
              <div className="split-pipeline-pick">
                <div className="split-pipeline-pick-title">
                  Який файл передати далі?
                </div>
                <div className="split-pipeline-pick-list">
                  {pipelineOptions.map((opt, i) => (
                    <button
                      key={opt.id}
                      className={`split-pipeline-pick-btn${selectedPipelineIdx === i ? ' selected' : ''}`}
                      onClick={() => setSelectedPipelineIdx(i)}
                      type="button"
                    >
                      <span className="split-pipeline-pick-num">{i + 1}</span>
                      <span className="split-pipeline-pick-name" title={opt.name}>{opt.name}</span>
                      <span className="split-pipeline-pick-meta">{formatSize(opt.file.size)}</span>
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
              requireSelection={pipelineOptions.length > 1 && !selected}
              getResultFile={selected ? async () => new File([selected.file], selected.name, { type: 'application/pdf' }) : undefined}
              resultInfo={selected ? { name: selected.name, size: selected.file.size, sourceLabel: 'Авто-назва' } : undefined}
            />
          </>
        )
      })()}

      {previewItem && (
        <FilePreviewModal
          file={{
            file: previewItem.pdfFile,
            filename: previewNames[localFiles.indexOf(previewItem)] || previewItem.name,
            size: previewItem.pdfFile?.size ?? previewItem.size,
            localId: previewItem.id,
          }}
          onClose={() => setPreviewItem(null)}
        />
      )}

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
