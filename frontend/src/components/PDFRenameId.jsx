import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import {
  DndContext, closestCenter,
  PointerSensor, KeyboardSensor,
  useSensor, useSensors,
} from '@dnd-kit/core'
import {
  SortableContext, verticalListSortingStrategy,
  arrayMove, useSortable, sortableKeyboardCoordinates,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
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

// ─── ZIP constants ────────────────────────────────────────────────────────────

const ZIP_MAX_FILES_PER_ARCHIVE = 20
const ZIP_MAX_BYTES_PER_ARCHIVE = 90 * 1024 * 1024  // 90 MB

// ─── Helpers ──────────────────────────────────────────────────────────────────

const FORBIDDEN = /[/\\:*?"<>|]/g

function sanitizeId(id) {
  return id.replace(FORBIDDEN, '_')
}

function parseIds(text) {
  return text.split(/[\s,\n]+/).map(s => s.trim()).filter(Boolean)
}

function parseNames(text) {
  return text.split('\n').map(s => s.trim()).filter(Boolean)
}

function buildName(originalName, id, position, sep) {
  const base   = originalName.replace(/\.pdf$/i, '')
  const safeId = sanitizeId(id)
  const combined = position === 'prefix'
    ? `${safeId}${sep}${base}`
    : `${base}${sep}${safeId}`
  return `${combined}.pdf`
}

// A run of 4–18 digits kept from the original name, used by "trim" mode —
// everything else gets discarded.
// 'left'  → digits anchored at the start (^\d{4,10})
// 'right' → digits anchored at the end   (\d{4,10}$)
// 'both'  → first digit-run found anywhere in the name
function extractKeptId(base, side) {
  const re = side === 'left' ? /^\d{4,18}/ : side === 'right' ? /\d{4,18}$/ : /\d{4,18}/
  const m  = base.match(re)
  return m ? m[0] : base
}

function buildTrimName(originalName, side) {
  const base = originalName.replace(/\.pdf$/i, '')
  return `${extractKeptId(base, side)}.pdf`
}

function buildReplaceName(newName) {
  const base = newName.replace(/\.pdf$/i, '')
  return `${sanitizeId(base)}.pdf`
}

// "keep-id" mode: same digit-run extraction as trim, but instead of
// discarding the rest of the name, combine the kept ID with a user-typed
// replacement name (both sanitized, since the new name is free-typed text).
function buildKeepIdName(newName, originalName, side, position, sep) {
  const id       = extractKeptId(originalName.replace(/\.pdf$/i, ''), side)
  const safeBase = sanitizeId(newName.replace(/\.pdf$/i, ''))
  const safeId   = sanitizeId(id)
  const combined = position === 'prefix'
    ? `${safeId}${sep}${safeBase}`
    : `${safeBase}${sep}${safeId}`
  return `${combined}.pdf`
}

function genId() {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)
}

// Split file-pair array into chunks respecting count and byte limits
function chunkPairs(pairs, maxFiles, maxBytes) {
  const chunks = []
  let cur = [], curBytes = 0
  for (const p of pairs) {
    if (cur.length >= maxFiles || (cur.length > 0 && curBytes + p.size > maxBytes)) {
      chunks.push(cur)
      cur = []
      curBytes = 0
    }
    cur.push(p)
    curBytes += p.size
  }
  if (cur.length > 0) chunks.push(cur)
  return chunks
}

// Uniquify file names within a single ZIP: "file.pdf" → "file (2).pdf"
function uniquifyName(name, seen) {
  if (!seen[name]) { seen[name] = 1; return name }
  seen[name]++
  return name.replace(/\.pdf$/i, ` (${seen[name]}).pdf`)
}

// ─── ID side toggle (shared by "trim" and "keep-id" modes) ──────────────────

function IdSideToggle({ value, onChange }) {
  return (
    <div className="rid-toggle rid-trim-side-toggle">
      <button
        className={`rid-toggle-btn${value === 'left' ? ' active' : ''}`}
        onClick={() => onChange('left')}
        title="Число на початку назви"
      >
        Зліва
      </button>
      <button
        className={`rid-toggle-btn${value === 'right' ? ' active' : ''}`}
        onClick={() => onChange('right')}
        title="Число в кінці назви"
      >
        Справа
      </button>
      <button
        className={`rid-toggle-btn${value === 'both' ? ' active' : ''}`}
        onClick={() => onChange('both')}
        title="Число будь-де в назві"
      >
        Обидва
      </button>
    </div>
  )
}

// ─── Sortable row ─────────────────────────────────────────────────────────────

function RidSortableRow({ item, index, onRemove }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.id })
  const style = { transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.5 : 1 }
  return (
    <div ref={setNodeRef} style={style} className={`rid-file-row${item.validation?.status === 'error' ? ' rid-file-row--err' : ''}`}>
      <button {...attributes} {...listeners} className="rid-drag-handle" title="Перетягніть для зміни порядку" aria-label="Drag handle">
        <svg width="12" height="14" viewBox="0 0 16 16" fill="currentColor">
          <circle cx="5"  cy="4"  r="1.4"/><circle cx="11" cy="4"  r="1.4"/>
          <circle cx="5"  cy="8"  r="1.4"/><circle cx="11" cy="8"  r="1.4"/>
          <circle cx="5"  cy="12" r="1.4"/><circle cx="11" cy="12" r="1.4"/>
        </svg>
      </button>
      <span className="rid-file-num">{index + 1}</span>
      <div className="rid-file-info">
        <span className="rid-file-name" title={item.name}>{item.name}</span>
        <span className="rid-file-size">{formatSize(item.size)}</span>
      </div>
      {item.validation?.status === 'error' && (
        <span className="rid-file-badge rid-file-badge--err" title={item.validation.message}>Пошкоджений</span>
      )}
      <button className="rid-file-rm" onClick={() => onRemove(item.id)} title="Видалити">×</button>
    </div>
  )
}

// ─── PDFRenameId ─────────────────────────────────────────────────────────────

export default function PDFRenameId({ onSwitchTool }) {
  const { files: ctxFiles, reportToolState } = usePdfFiles() || {}
  const [localFiles, setLocalFiles] = useState([])   // { id, file, name, size, validation }
  const [mode,       setMode]       = useState('add-id')  // 'add-id' | 'replace' | 'trim' | 'keep-id'
  const [idText,     setIdText]     = useState('')
  const [position,   setPosition]   = useState('prefix')  // 'prefix' | 'suffix'
  const [separator,  setSeparator]  = useState('_')
  const [trimSide,    setTrimSide]    = useState('left')  // 'left' | 'right' | 'both' (pending, until applied)
  const [trimApplied, setTrimApplied] = useState(false)
  const [sortBy,     setSortBy]     = useState(() => localStorage.getItem('tool_sort_preference') || 'manual')
  const [orderSaved, setOrderSaved] = useState(false)
  const [selectedPipelineIdx, setSelectedPipelineIdx] = useState(null) // which renamed file to pipe forward (when >1)
  const [isZipping,  setIsZipping]  = useState(false)
  const [zipMsg,     setZipMsg]     = useState(null)  // { text, isError }
  const [showHardModal,   setShowHardModal]   = useState(false)
  const [softDismissed,   setSoftDismissed]   = useState(false)
  const [batchState,      setBatchState]      = useState({
    phase: 'idle', currentBatch: -1, totalBatches: 0,
    currentFile: 0, totalFiles: 0, archives: [],
  })
  const abortRef = useRef(null)

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  // Auto-load from context + resync validation as it resolves (pipeline support)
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
        .map(cf => ({ id: cf.id, file: cf.file, name: cf.name, size: cf.size, validation: cf.validation }))
      if (!toAdd.length && !changed) return prev
      return [...synced, ...toAdd]
    })
  }, [ctxFiles])

  const [hasDownloaded, setHasDownloaded] = useState(false)
  useEffect(() => { setHasDownloaded(false) }, [localFiles.length])

  useEffect(() => {
    reportToolState?.('renameid', localFiles.length, localFiles.length > 0 && hasDownloaded)
  }, [localFiles.length, hasDownloaded, reportToolState])

  // ── File management ───────────────────────────────────────────────────────

  const handleFilesAdded = useCallback((incoming) => {
    const pdfs = incoming.filter(f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))
    const items = pdfs.map(f => ({
      id:         genId(),
      file:       f,
      name:       f.name,
      size:       f.size,
      validation: null,
    }))
    setLocalFiles(prev => [...prev, ...items])
    items.forEach(async (item) => {
      const result = await validatePdf(item.file)
      setLocalFiles(prev => prev.map(f => f.id === item.id ? { ...f, validation: result } : f))
    })
  }, [])

  const handleRemoveFile = useCallback((id) => {
    setLocalFiles(prev => prev.filter(f => f.id !== id))
  }, [])

  const handleReset = useCallback(() => {
    setLocalFiles([])
    setIdText('')
    setMode('add-id')
    setPosition('prefix')
    setSeparator('_')
    setSortBy('manual')
    setTrimSide('left')
    setTrimApplied(false)
  }, [])

  const handleApplyTrim = useCallback(() => {
    setTrimApplied(true)
  }, [])

  const handleModeSwitch = useCallback((newMode) => {
    if (newMode === mode) return
    setMode(newMode)
    setIdText('')
    setTrimApplied(false)
  }, [mode])

  // ── Drag & sort ──────────────────────────────────────────────────────────

  const handleDragEnd = useCallback(({ active, over }) => {
    if (!over || active.id === over.id) return
    setLocalFiles(prev => {
      const oldIndex = prev.findIndex(f => f.id === active.id)
      const newIndex = prev.findIndex(f => f.id === over.id)
      return arrayMove(prev, oldIndex, newIndex)
    })
    setSortBy('manual')
  }, [])

  const handleSort = useCallback((type) => {
    setSortBy(type)
    localStorage.setItem('tool_sort_preference', type)
    if (type === 'manual') return
    setLocalFiles(prev => {
      const sorted = [...prev]
      if      (type === 'name-asc')  sorted.sort((a, b) => a.name.localeCompare(b.name))
      else if (type === 'name-desc') sorted.sort((a, b) => b.name.localeCompare(a.name))
      else if (type === 'size-asc')  sorted.sort((a, b) => a.size - b.size)
      else if (type === 'size-desc') sorted.sort((a, b) => b.size - a.size)
      return sorted
    })
  }, [])

  const handleSaveOrder = useCallback(() => {
    localStorage.setItem('rid_file_order', JSON.stringify(localFiles.map(f => f.name)))
    setOrderSaved(true)
    setTimeout(() => setOrderSaved(false), 2000)
  }, [localFiles])

  // ── ID / name parsing ─────────────────────────────────────────────────────

  const ids = useMemo(() => mode === 'add-id' ? parseIds(idText) : [], [mode, idText])

  const hasForbidden = useMemo(
    () => ids.some(id => FORBIDDEN.test(id)),
    [ids],
  )

  const assignedIds = useMemo(() => {
    if (ids.length === 0) return localFiles.map(() => '')
    return localFiles.map((_, i) => ids[Math.min(i, ids.length - 1)])
  }, [ids, localFiles])

  const showCountWarning = mode === 'add-id' && idText.trim() !== '' && ids.length > 1 && ids.length < localFiles.length
  const showEmptyError   = mode === 'add-id' && idText.trim() === '' && localFiles.length > 0

  // ── Replace / keep-id modes (both take a typed new name per file) ────────

  const usesNameList = mode === 'replace' || mode === 'keep-id'

  const names = useMemo(() => usesNameList ? parseNames(idText) : [], [usesNameList, idText])

  const assignedNames = useMemo(() => {
    if (names.length === 0) return localFiles.map(() => '')
    return localFiles.map((_, i) => names[Math.min(i, names.length - 1)])
  }, [names, localFiles])

  const hasReplaceForbidden = useMemo(
    () => names.some(n => FORBIDDEN.test(n)),
    [names],
  )

  const showReplaceCountWarning = usesNameList && idText.trim() !== '' && names.length > 1 && names.length < localFiles.length
  const showReplaceEmptyError   = usesNameList && idText.trim() === '' && localFiles.length > 0

  // ── Preview names ─────────────────────────────────────────────────────────

  const previewNames = useMemo(() => {
    if (mode === 'trim') {
      if (!trimApplied) return localFiles.map(() => null)
      return localFiles.map(f => buildTrimName(f.name, trimSide))
    }
    if (mode === 'replace') {
      return localFiles.map((_, i) => {
        const n = assignedNames[i]
        return n ? buildReplaceName(n) : null
      })
    }
    if (mode === 'keep-id') {
      return localFiles.map((f, i) => {
        const n = assignedNames[i]
        return n ? buildKeepIdName(n, f.name, trimSide, position, separator) : null
      })
    }
    return localFiles.map((f, i) => {
      const id = assignedIds[i]
      return id ? buildName(f.name, id, position, separator) : null
    })
  }, [mode, localFiles, assignedNames, assignedIds, position, separator, trimApplied, trimSide])

  // ── Download ──────────────────────────────────────────────────────────────

  const canDownload = mode === 'trim'
    ? localFiles.length > 0 && trimApplied
    : usesNameList
      ? localFiles.length > 0 && names.length > 0
      : localFiles.length > 0 && ids.length > 0

  const pipelineOptions = useMemo(() => {
    if (!canDownload) return []
    return localFiles
      .map((f, i) => previewNames[i] ? { id: f.id, file: f.file, name: previewNames[i] } : null)
      .filter(Boolean)
  }, [localFiles, previewNames, canDownload])

  const stats      = useMemo(() => computeFilesStats(localFiles), [localFiles])
  const limitCheck = useMemo(() => checkLimits(stats, LIMITS), [stats])
  const excess     = useMemo(() => computeExcess(stats, LIMITS), [stats])

  const batchPlan  = useMemo(() => {
    if (localFiles.length === 0) return []
    const batchedFiles = planBatches(localFiles.map(lf => lf.file), LIMITS.ZIP_CHUNK_SIZE_MB)
    return batchedFiles.map(batchFiles => ({
      fileCount: batchFiles.length,
      sizeMB: batchFiles.reduce((s, f) => s + f.size, 0) / 1024 / 1024,
    }))
  }, [localFiles])

  const handleDownloadAll = useCallback(async () => {
    for (let i = 0; i < localFiles.length; i++) {
      const f    = localFiles[i]
      const name = previewNames[i] || f.name
      const buf  = await f.file.arrayBuffer()
      setTimeout(() => triggerDownload(new Uint8Array(buf), name, 'application/pdf'), i * 220)
    }
    historyService.addEntry({
      tool:  'renameid',
      files: localFiles.map((f, i) => ({ name: f.name, size: f.file.size, newName: previewNames[i] || f.name })),
      result: { status: 'success', outputName: `${localFiles.length} файл(ів)` },
      settings: { mode, position, separator },
    })
    setHasDownloaded(true)
  }, [localFiles, previewNames, mode, position, separator])

  const startBatchDownload = useCallback(async () => {
    setShowHardModal(false)
    if (localFiles.length === 0 || !canDownload) return

    const controller = new AbortController()
    abortRef.current = controller

    const batchedFiles = planBatches(localFiles.map(lf => lf.file), LIMITS.ZIP_CHUNK_SIZE_MB)
    const nameMap = new Map(localFiles.map((lf, i) => [lf.file, previewNames[i] || lf.name]))
    const batches = batchedFiles.map((bFiles, bi) => ({
      files: bFiles,
      names: bFiles.map(f => nameMap.get(f) || f.name),
      sizeMB: bFiles.reduce((s, f) => s + f.size, 0) / 1024 / 1024,
    }))

    const archiveName = (i) => batches.length === 1 ? 'renamed_files.zip' : `renamed_files_частина_${i + 1}.zip`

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
      toolName: 'Перейменування',
      baseName: 'renamed_files',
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
      onBatchError: (bi, err) => {
        setBatchState(prev => ({
          ...prev,
          archives: prev.archives.map((a, i) => i === bi ? { ...a, status: 'failed', error: err?.message } : a),
        }))
        historyService.addEntry({
          tool:  'renameid',
          files: localFiles.map(f => ({ name: f.name, size: f.file.size })),
          result: { status: 'error', errorMessage: err?.message || 'Помилка при завантаженні архіву' },
        })
      },
      onAllDone: () => {
        setBatchState(prev => ({ ...prev, phase: 'done', currentBatch: -1 }))
        historyService.addEntry({
          tool:  'renameid',
          files: localFiles.map((f, i) => ({ name: f.name, size: f.file.size, newName: previewNames[i] || f.name })),
          result: { status: 'success', outputName: `${localFiles.length} файл(ів) (архів)` },
          settings: { mode, position, separator },
        })
        setHasDownloaded(true)
      },
    })
  }, [localFiles, canDownload, previewNames, mode, position, separator])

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
          <div className="card-h1">Перейменування файлів</div>
          <div className="card-subtitle">Введіть ID або нові назви, перегляньте результат та завантажте перейменовані файли</div>
        </div>
      </div>

      {/* ── Block 1: Upload ─────────────────────────────────────────────────── */}
      <div className="card-section">
        <div className="section-heading"><span className="step-badge">1</span>Завантажити файли</div>
        <FileDropZone
          onFilesAdded={handleFilesAdded}
          accept=".pdf"
        />

        {limitCheck.status === 'soft' && !softDismissed && localFiles.length > 0 && (
          <LimitWarningBanner
            usedMB={stats.totalMB}
            limitMB={LIMITS.MAX_TOTAL_SIZE_MB}
            onDismiss={() => setSoftDismissed(true)}
          />
        )}

        {localFiles.length > 0 && (
          <>
            {localFiles.length > 1 && (
              <div className="sort-bar">
                <div className="sort-bar-left">
                  <span className="sort-label">Порядок:</span>
                  <div className="sort-btns">
                    <button className={`sort-btn${sortBy === 'manual' ? ' active' : ''}`} onClick={() => handleSort('manual')}>Вручну</button>
                    <button className={`sort-btn${sortBy.startsWith('name') ? ' active' : ''}`} onClick={() => handleSort(sortBy === 'name-asc' ? 'name-desc' : 'name-asc')}>
                      Назва {sortBy === 'name-asc' ? 'A→Z' : sortBy === 'name-desc' ? 'Z→A' : 'A→Z'}
                    </button>
                    <button className={`sort-btn${sortBy.startsWith('size') ? ' active' : ''}`} onClick={() => handleSort(sortBy === 'size-asc' ? 'size-desc' : 'size-asc')}>
                      Розмір {sortBy === 'size-asc' ? '↑' : sortBy === 'size-desc' ? '↓' : ''}
                    </button>
                  </div>
                </div>
                <button className={`sort-save-btn${orderSaved ? ' saved' : ''}`} onClick={handleSaveOrder}>
                  {orderSaved ? '✓ Збережено' : "Запам'ятати порядок"}
                </button>
              </div>
            )}
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
              <SortableContext items={localFiles.map(f => f.id)} strategy={verticalListSortingStrategy}>
                <div className="rid-file-list">
                  {localFiles.map((f, i) => (
                    <RidSortableRow key={f.id} item={f} index={i} onRemove={handleRemoveFile} />
                  ))}
                </div>
              </SortableContext>
            </DndContext>
          </>
        )}
      </div>

      {/* ── Block 2: ID / name input ────────────────────────────────────────── */}
      <div className="card-section">
        <div className="section-heading">
          <span className="step-badge">2</span>
          {mode === 'add-id' ? 'Введіть ID'
            : mode === 'replace' ? 'Введіть нові назви файлів'
            : mode === 'keep-id' ? 'Введіть нову назву, ID буде додано'
            : 'Обрізати назву'}
        </div>

        {/* ── Mode switcher ────────────────────────────────────────────────── */}
        <div className="rid-mode-switcher">
          <button
            className={`rid-mode-btn${mode === 'add-id' ? ' active' : ''}`}
            onClick={() => handleModeSwitch('add-id')}
          >
            Додати ID до назви
          </button>
          <button
            className={`rid-mode-btn${mode === 'replace' ? ' active' : ''}`}
            onClick={() => handleModeSwitch('replace')}
          >
            Замінити назву повністю
          </button>
          <button
            className={`rid-mode-btn${mode === 'trim' ? ' active' : ''}`}
            onClick={() => handleModeSwitch('trim')}
          >
            Обрізати назву
          </button>
          <button
            className={`rid-mode-btn${mode === 'keep-id' ? ' active' : ''}`}
            onClick={() => handleModeSwitch('keep-id')}
          >
            Змінити назву, залишити ID
          </button>
        </div>

        {mode === 'trim' ? (
          <div className="rid-trim-mode">
            <p className="rid-trim-hint">
              Залишає тільки число-ID (4–18 цифр), знайдене в оригінальній назві файлу, і прибирає решту символів.
            </p>
            <div className="rid-trim-inputs">
              <IdSideToggle value={trimSide} onChange={(side) => { setTrimSide(side); setTrimApplied(false) }} />
              <button className="btn-secondary rid-trim-apply-btn" onClick={handleApplyTrim}>
                {trimApplied ? '✓ Перейменовано' : 'Перейменувати'}
              </button>
            </div>
          </div>
        ) : (
          <>
            {mode === 'keep-id' && (
              <div className="rid-trim-mode" style={{ marginBottom: 12 }}>
                <p className="rid-trim-hint">
                  Знаходить число-ID (4–18 цифр) в оригінальній назві й додає його до нової назви нижче.
                </p>
                <IdSideToggle value={trimSide} onChange={setTrimSide} />
              </div>
            )}
            <textarea
              className="rid-textarea"
              placeholder={
                mode === 'add-id'
                  ? 'Введіть ID або кілька ID через пробіл, кому або Enter\n\nПриклад: CompanyX  або  ID1, ID2, ID3'
                  : 'Одна назва на рядок. Порядок = порядок завантажених файлів.'
              }
              value={idText}
              onChange={e => setIdText(e.target.value)}
              rows={usesNameList ? Math.max(3, Math.min(localFiles.length || 3, 8)) : 3}
              spellCheck={false}
            />

            {usesNameList && idText.trim() === '' && (
              <div className="rid-example-hint">
                <span className="rid-example-label">Приклад:</span>
                <span className="rid-example-text">{'Contract_2024\nReport_Final\nInvoice_001'}</span>
              </div>
            )}

            {/* add-id mode warnings */}
            {hasForbidden && (
              <p className="rid-warn">
                Заборонені символи (/ \ : * ? " &lt; &gt; |) замінено на «_»
              </p>
            )}
            {showCountWarning && (
              <p className="rid-warn">
                ID менше, ніж файлів. Останній ID «{ids[ids.length - 1]}» буде застосовано до решти файлів
              </p>
            )}
            {showEmptyError && (
              <p className="rid-inline-err">Введіть хоча б один ID</p>
            )}

            {/* replace mode warnings */}
            {hasReplaceForbidden && (
              <p className="rid-warn">
                Заборонені символи (/ \ : * ? " &lt; &gt; |) замінено на «_»
              </p>
            )}
            {showReplaceCountWarning && (
              <p className="rid-warn">
                Назв менше, ніж файлів. Остання назва «{names[names.length - 1]}» буде застосована до решти файлів
              </p>
            )}
            {showReplaceEmptyError && (
              <p className="rid-inline-err">Введіть хоча б одну назву</p>
            )}
          </>
        )}

        {/* ── Options (add-id and keep-id modes: where the ID sits) ─────────── */}
        {(mode === 'add-id' || mode === 'keep-id') && (
          <div className="rid-options">
            <div className="rid-opt-group">
              <span className="rid-opt-label">Позиція ID:</span>
              <div className="rid-toggle">
                <button
                  className={`rid-toggle-btn${position === 'prefix' ? ' active' : ''}`}
                  onClick={() => setPosition('prefix')}
                  title="{ID}_{назва}.pdf"
                >
                  На початок
                </button>
                <button
                  className={`rid-toggle-btn${position === 'suffix' ? ' active' : ''}`}
                  onClick={() => setPosition('suffix')}
                  title="{назва}_{ID}.pdf"
                >
                  У кінець
                </button>
              </div>
            </div>

            <div className="rid-opt-group">
              <span className="rid-opt-label">Роздільник:</span>
              <div className="rid-toggle">
                {[
                  { val: '_', label: '_',  title: 'Підкреслення' },
                  { val: '-', label: '−',  title: 'Дефіс' },
                  { val: '.', label: '·',  title: 'Крапка' },
                  { val: '',  label: '∅',  title: 'Без роздільника' },
                ].map(({ val, label, title }) => (
                  <button
                    key={val === '' ? 'none' : val}
                    className={`rid-toggle-btn${separator === val ? ' active' : ''}`}
                    onClick={() => setSeparator(val)}
                    title={title}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ── Block 3: Preview ────────────────────────────────────────────────── */}
      {localFiles.length > 0 && (mode === 'trim' ? trimApplied : mode === 'add-id' ? ids.length > 0 : names.length > 0) && (
        <div className="card-section">
          <div className="section-heading"><span className="step-badge">3</span>Попередній перегляд</div>
          <div className="rid-preview-list">
            {localFiles.map((f, i) => (
              <div key={f.id} className="rid-preview-row">
                <span className="rid-preview-orig" title={f.name}>{f.name}</span>
                <span className="rid-preview-arrow" aria-hidden="true">→</span>
                <span className="rid-preview-new" title={previewNames[i] || '—'}>
                  {previewNames[i] || '—'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Block 4: Actions ────────────────────────────────────────────────── */}
      <div className="card-section">
        <div className="section-heading"><span className="step-badge">4</span>Завантажте файли</div>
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
                onClick={() => {
                  setBatchState({ phase: 'idle', currentBatch: -1, totalBatches: 0, currentFile: 0, totalFiles: 0, archives: [] })
                  setSoftDismissed(false)
                }}
              >
                Нові файли
              </button>
            )}
          </>
        ) : (
          <>
            <div className="rid-actions">
              <button className="btn-primary" onClick={handleDownloadAll} disabled={!canDownload || isZipping}>
                ↓ Завантажити всі ({localFiles.length})
              </button>
              <button className="btn-secondary" onClick={handleDownloadZip} disabled={!canDownload || isZipping}>
                {isZipping ? 'Пакування…' : limitCheck.status === 'hard' ? '⚠️ ZIP по частинах' : '↓ ZIP архівом'}
              </button>
              <button className="btn-ghost" onClick={handleReset} disabled={isZipping}>
                Новий файл
              </button>
            </div>
            {zipMsg && (
              <p className={zipMsg.isError ? 'rid-inline-err' : 'rid-warn'} style={{ marginTop: 8 }}>
                {zipMsg.text}
              </p>
            )}
          </>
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
              resultInfo={selected ? { name: selected.name, size: selected.file.size, sourceLabel: '+ID' } : undefined}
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
