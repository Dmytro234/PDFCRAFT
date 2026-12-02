import { useState, useCallback, useEffect, useRef, useMemo, lazy, Suspense } from 'react'
import axios from 'axios'
import FileDropZone from './components/FileDropZone'
import FileList from './components/FileList'
import ProgressBar from './components/ProgressBar'
import ResultPanel from './components/ResultPanel'
import FilePreviewModal from './components/FilePreviewModal'
import FinalPageOrder from './components/FinalPageOrder'
import PDFCraftLogo from './components/PDFCraftLogo'
import ThemeToggleMorph from './components/ThemeToggleMorph'
import ErrorBoundary from './components/ErrorBoundary'
import { evictCachedPdfDoc } from './pdfCache'
import { PdfFilesProvider, usePdfFiles } from './context/PdfFilesContext'
import { historyService } from './historyService'
import PostActionBlock from './components/PostActionBlock'
import { safeLoadPDF } from './utils/pdfLoader'
import ToolSwitchModal from './components/ToolSwitchModal'
import { trackToolUsage, TOOLS } from './config/toolsConfig'
import { LIMITS } from './config/limits'
import HotkeysCheatSheet from './components/HotkeysCheatSheet'
import { useGlobalHotkeys } from './hooks/useGlobalHotkeys'

// ── Header search with tool navigation ────────────────────────────────────────
function HeaderSearch({ onSelect }) {
  const [query, setQuery]     = useState('')
  const [open,  setOpen]      = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef              = useRef(null)
  const wrapRef               = useRef(null)

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return []
    return TOOLS.filter(t =>
      t.name.toLowerCase().includes(q) ||
      (t.keywords || []).some(k => k.toLowerCase().includes(q))
    ).slice(0, 6)
  }, [query])

  // Keep the highlighted result in range as the result set changes
  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  // ⌘K / Ctrl+K global shortcut
  useEffect(() => {
    const handler = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        inputRef.current?.focus()
        setOpen(true)
      }
      if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur() }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  // Close on outside click
  useEffect(() => {
    const handler = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const handleSelect = (id) => {
    onSelect(id)
    setQuery('')
    setOpen(false)
    inputRef.current?.blur()
  }

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown' && results.length > 0) {
      e.preventDefault()
      setOpen(true)
      setActiveIndex(i => (i + 1) % results.length)
    }
    if (e.key === 'ArrowUp' && results.length > 0) {
      e.preventDefault()
      setOpen(true)
      setActiveIndex(i => (i - 1 + results.length) % results.length)
    }
    if (e.key === 'Enter' && results.length > 0) handleSelect(results[Math.min(activeIndex, results.length - 1)].id)
    if (e.key === 'Escape') { setOpen(false); inputRef.current?.blur() }
  }

  return (
    <div className="header-search-wrap" ref={wrapRef}>
      <div className={`header-search${open || query ? ' focused' : ''}`} role="search">
        <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
          <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.5"/>
          <path d="M9.5 9.5L12 12" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
        </svg>
        <input
          ref={inputRef}
          className="header-search-input"
          type="text"
          value={query}
          onChange={e => { setQuery(e.target.value); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onKeyDown={handleKeyDown}
          placeholder="Пошук інструментів…"
          aria-label="Пошук інструментів"
          autoComplete="off"
        />
        {query
          ? <button className="header-search-clear" onClick={() => { setQuery(''); setOpen(false); inputRef.current?.focus() }} aria-label="Очистити">✕</button>
          : <kbd className="header-search-kbd">⌘ K</kbd>
        }
      </div>

      {open && results.length > 0 && (
        <div className="header-search-dropdown" role="listbox">
          {results.map((t, i) => (
            <button
              key={t.id}
              className={`header-search-result${i === activeIndex ? ' active' : ''}`}
              onClick={() => handleSelect(t.id)}
              onMouseEnter={() => setActiveIndex(i)}
              role="option"
              aria-selected={i === activeIndex}
              type="button"
            >
              <span className="hsr-dot" style={{ background: t.badgeColor }} />
              <span className="hsr-name">{t.name}</span>
              <span className="hsr-desc">{t.description.slice(0, 48)}…</span>
              <span className="hsr-enter">↵</span>
            </button>
          ))}
        </div>
      )}

      {open && query && results.length === 0 && (
        <div className="header-search-dropdown">
          <div className="header-search-empty">Нічого не знайдено</div>
        </div>
      )}
    </div>
  )
}

const TOOL_LABELS = {
  home:     'Головна',
  merge:     "Об'єднання",
  split:     'Розділення',
  pages:     'Сторінки',
  compress:  'Стиснення',
  converter: 'Конвертер',
  eml2pdf:   'EML → PDF',
  pagenums:  'Нумерація',
  edit:      'Редагування',
  search:    'Пошук',
  renameid:  'Перейменування',
  autorename: 'Авто-перейменування',
  enhance:   'Покращення',
  protect:   'Захист',
  classify:  'Класифікація',
  attach:    'Додати файл',
  history:   'Історія',
}

const LandingPage        = lazy(() => import('./components/LandingPage'))

// Lazy-loaded tool components (loaded only when first activated)
const PDFSplitter        = lazy(() => import('./components/PDFSplitter'))
const PDFCompressor      = lazy(() => import('./components/PDFCompressor'))
const PDFPages           = lazy(() => import('./components/PDFPages'))
const PDFConverterUnified = lazy(() => import('./components/PDFConverterUnified'))
const PDFPageNumbers     = lazy(() => import('./components/PDFPageNumbers'))
const PDFEditor          = lazy(() => import('./components/PDFEditor'))
const PDFSearch          = lazy(() => import('./components/PDFSearch'))

const PDFRenameId        = lazy(() => import('./components/PDFRenameId'))
const PDFAutoRename      = lazy(() => import('./components/PDFAutoRename'))
const PDFAttachFile      = lazy(() => import('./components/PDFAttachFile'))
const PDFEnhancer        = lazy(() => import('./components/PDFEnhancer'))
const PDFProtect         = lazy(() => import('./components/PDFProtect'))
const PDFClassifier      = lazy(() => import('./components/PDFClassifier'))
const HistoryPage        = lazy(() => import('./components/HistoryPage'))
const PDFEmlToPdf        = lazy(() => import('./components/PDFEmlToPdf'))
// Fallback shown while a lazy tool chunk is loading
function ToolLoader() {
  return (
    <div className="card" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 200 }}>
      <div className="preview-spinner" />
    </div>
  )
}

const FILE_SIZE_LIMIT_MB  = 500
const FILE_SIZE_LIMIT_BYTES = FILE_SIZE_LIMIT_MB * 1024 * 1024

const API = ''

const INVALID_CHARS = /[<>:"/\\|?*\x00-\x1f]/

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
  })
}

const STATUS = {
  IDLE:       'idle',
  UPLOADING:  'uploading',
  PROCESSING: 'processing',
  DONE:       'done',
  ERROR:      'error',
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// Insert pageNum for localId into finalOrder at the natural position
// (preserving file-order and page-number order within each file's run)
function insertIntoFinalOrder(prev, files, localId, pageNum) {
  const id = `${localId}_p${pageNum}`
  if (prev.find((e) => e.id === id)) return prev // already present

  const result = [...prev]

  // Find existing entries for this file
  const fileEntries = result
    .map((e, i) => ({ ...e, _i: i }))
    .filter((e) => e.localId === localId)

  let insertAt
  if (fileEntries.length === 0) {
    // No entries for this file yet — insert relative to file order
    const fileIdx = files.findIndex((f) => f.localId === localId)
    insertAt = result.length
    for (let i = 0; i < result.length; i++) {
      const eFileIdx = files.findIndex((f) => f.localId === result[i].localId)
      if (eFileIdx > fileIdx) { insertAt = i; break }
    }
  } else {
    // Insert after the last existing entry with pageNum < newPage,
    // or before the first entry of this file if newPage is smallest
    const before = fileEntries.filter((e) => e.pageNum < pageNum)
    insertAt = before.length > 0
      ? before[before.length - 1]._i + 1
      : fileEntries[0]._i
  }

  result.splice(insertAt, 0, { id, localId, pageNum })
  return result
}

// ─────────────────────────────────────────────────────────────────────────────

function AppContent() {
  const [tool, setTool] = useState('home') // 'home' | 'merge' | 'split' | 'renameid' | 'autorename' | 'compress' | 'pages' | 'converter' | 'pagenums' | 'edit' | 'search' | 'postal'

  // ── Sidebar mobile toggle ─────────────────────────────────────────────────
  const [sidebarOpen,      setSidebarOpen]      = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const closeSidebar = useCallback(() => setSidebarOpen(false), [])

  // ── Cheat sheet ──────────────────────────────────────────────────────────
  const [cheatSheetOpen, setCheatSheetOpen] = useState(false)

  // ── File picker ref (forwarded from FileDropZone) ─────────────────────────
  const dropZoneRef = useRef(null)

  // ── Tool-switch guard modal ───────────────────────────────────────────────
  const [showSwitchModal,  setShowSwitchModal]  = useState(false)
  const [pendingToolSwitch, setPendingToolSwitch] = useState(null)

  const handleToolSwitch = useCallback((t) => {
    if (t === tool) { setSidebarOpen(false); return }
    if (t !== 'home' && t !== 'history') trackToolUsage(t)
    setSidebarOpen(false)
    setTool(t)
  }, [tool])

  // ── Theme ────────────────────────────────────────────────────────────────
  const [theme, setTheme] = useState(() => localStorage.getItem('pdfcraft-theme') || 'dark')

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    localStorage.setItem('pdfcraft-theme', theme)
  }, [theme])

  const toggleTheme = useCallback(() => {
    setTheme(t => t === 'light' ? 'dark' : 'light')
  }, [])

  // ── Shared PDF file store (context) ──────────────────────────────────────
  const { files: ctxFiles, addFiles: ctxAddFiles, removeFile: ctxRemoveFile,
          removeErrorFiles: ctxRemoveErrors, markFileError: ctxMarkFileError, clearFiles: ctxClearFiles,
          reorderFiles: ctxReorderFiles,
          toasts, dismissToast, showToast,
          pendingToolState, reportToolState } = usePdfFiles()

  // ── Action history: register toast + run daily 21:00 auto-cleanup check ──
  useEffect(() => {
    historyService.registerToast(showToast)
    historyService.checkScheduledCleanup()
    return () => historyService.destroy()
  }, [showToast])

  // Map context files to merge-tool format (localId = id, filename = name)
  const files = useMemo(() =>
    ctxFiles.map(cf => ({ ...cf, localId: cf.id, filename: cf.name })),
  [ctxFiles])

  // Validation map: localId → validation
  const validationMap = useMemo(() => {
    const m = {}
    ctxFiles.forEach(cf => { m[cf.id] = cf.validation })
    return m
  }, [ctxFiles])

  const hasErrors   = ctxFiles.some(f => f.validation?.status === 'error')
  const errorCount  = ctxFiles.filter(f => f.validation?.status === 'error').length
  const [outputName,     setOutputName]     = useState('')
  const [fileNameError,  setFileNameError]  = useState(false)
  const [status,         setStatus]         = useState(STATUS.IDLE)

  // Sidebar interceptor — checks for unprocessed files before switching tools
  const requestToolSwitch = useCallback((t) => {
    if (t === tool) { setSidebarOpen(false); return }
    const mergeHasUnprocessed = tool === 'merge' && ctxFiles.length > 0 && status !== STATUS.DONE && t !== 'history'
    const otherHasUnprocessed =
      tool !== 'merge' && tool !== 'home' && t !== 'history' &&
      (ctxFiles.length > 0 || (pendingToolState?.toolKey === tool && (pendingToolState?.fileCount || 0) > 0)) &&
      !(pendingToolState?.toolKey === tool && pendingToolState?.isDone)
    if (mergeHasUnprocessed || otherHasUnprocessed) {
      setPendingToolSwitch(t)
      setShowSwitchModal(true)
      setSidebarOpen(false)
      return
    }
    if (t !== 'home' && t !== 'history') trackToolUsage(t)
    setSidebarOpen(false)
    // A finished merge's result lives in a Blob/on the server, not in ctxFiles
    // (ctxFiles still holds the pre-merge originals) — carry the merged PDF
    // over so the next tool picks it up instead of the first uploaded file.
    if (tool === 'merge' && status === STATUS.DONE) {
      getMergeResultFile()
        .then((file) => { ctxClearFiles(); ctxAddFiles([file]) })
        .catch(() => {})
        .finally(() => setTool(t))
    } else {
      setTool(t)
    }
  // getMergeResultFile is intentionally omitted below — it's declared further down
  // in this component (after pdfBlob/result state), so referencing it here would
  // throw "Cannot access before initialization" at render time. Safe to omit: this
  // callback only reads it once `status` flips to DONE, and `status` is already a
  // dep, so requestToolSwitch is recreated in the same render that getMergeResultFile
  // becomes current.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, ctxFiles.length, status, pendingToolState, ctxClearFiles, ctxAddFiles])

  const [progress,       setProgress]       = useState(0)
  const [result,         setResult]         = useState(null)
  const [error,          setError]          = useState(null)
  const [pdfBlobUrl,      setPdfBlobUrl]      = useState(null)
  const [pdfBlob,         setPdfBlob]         = useState(null)   // stored Blob for pipeline
  const [mergePreviewItem, setMergePreviewItem] = useState(null) // { url, name, size }
  const [previewLoading,  setPreviewLoading]  = useState(false)

  // ── Page selection mode ───────────────────────────────────────────────────
  const [mergeMode,      setMergeMode]      = useState('full')  // 'full' | 'pages'
  const [pageSelection,  setPageSelection]  = useState({})      // { [localId]: number[] }
  const [pageCounts,     setPageCounts]     = useState({})      // { [localId]: number }
  // Flat ordered list of every page that will end up in the merged PDF
  const [finalPageOrder, setFinalPageOrder] = useState([])      // { id, localId, pageNum }[]
  // Rotation map: { [pageId]: 90|180|270 }  (absent = 0°)
  const [pageRotations,  setPageRotations]  = useState({})
  // Conversion queue for non-PDF files
  const [conversionQueue, setConversionQueue] = useState([])    // { id, name, ext, status, errorMsg }

  // ── Sort ──────────────────────────────────────────────────────────────────
  const [sortBy,     setSortBy]     = useState(() => localStorage.getItem('tool_sort_preference') || 'manual')
  const [orderSaved, setOrderSaved] = useState(false)
  const [viewMode,   setViewMode]   = useState(() => localStorage.getItem('tool_view_mode') || 'grid')

  // Stable refs used inside callbacks to read latest state without dependencies
  const filesRef         = useRef(files)
  const pageSelectionRef = useRef(pageSelection)
  useEffect(() => { filesRef.current = files },              [files])
  useEffect(() => { pageSelectionRef.current = pageSelection }, [pageSelection])

  // ── File management ───────────────────────────────────────────────────────

  // Supported non-PDF extensions for auto-conversion
  const SUPPORTED_CONV_EXTS = useMemo(() => new Set([
    'docx','doc','xlsx','xls','pptx','ppt','odt','ods','odp','txt','html','htm',
    'jpg','jpeg','png','gif','webp','bmp','tiff','tif',
  ]), [])

  const handleAddFiles = useCallback((incoming) => {
    const oversized = incoming.filter((f) => f.size > FILE_SIZE_LIMIT_BYTES)
    if (oversized.length > 0) {
      setError(`Файли перевищують ліміт ${FILE_SIZE_LIMIT_MB} МБ: ${oversized.map((f) => f.name).join(', ')}`)
      return
    }

    const pdfs    = incoming.filter((f) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf'))
    const nonPdfs = incoming.filter((f) => !(f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')))

    if (pdfs.length > 0) ctxAddFiles(pdfs)

    for (const file of nonPdfs) {
      const ext = file.name.includes('.') ? file.name.split('.').pop().toLowerCase() : ''
      if (!SUPPORTED_CONV_EXTS.has(ext)) {
        setError(`Непідтримуваний формат: .${ext}`)
        continue
      }
      const qId = generateId()
      setConversionQueue((prev) => [...prev, { id: qId, name: file.name, ext, status: 'converting', errorMsg: null }])

      const fd = new FormData()
      fd.append('file', file)
      // /api/convert (LibreOffice fast-path) only accepts docx/doc/xlsx/xls/odt/ods —
      // it 400s on everything else. /api/convert-v2 (ConversionEngine) covers the full
      // SUPPORTED_CONV_EXTS set (incl. pptx/ppt/odp/txt/html/htm and images), so route
      // auto-conversion there instead.
      axios.post(`${API}/api/convert-v2`, fd, { responseType: 'arraybuffer' })
        .then((res) => {
          const pdfName = file.name.replace(/\.[^.]+$/, '.pdf')
          const pdfFile = new File([res.data], pdfName, { type: 'application/pdf' })
          ctxAddFiles([pdfFile])
          setConversionQueue((prev) => prev.map((q) => q.id === qId ? { ...q, status: 'done' } : q))
          setTimeout(() => setConversionQueue((prev) => prev.filter((q) => q.id !== qId)), 4000)
        })
        .catch((err) => {
          let msg = err.message
          if (err.response?.data) {
            try { msg = JSON.parse(new TextDecoder().decode(err.response.data)).error || msg } catch {}
          }
          setConversionQueue((prev) => prev.map((q) => q.id === qId ? { ...q, status: 'error', errorMsg: msg } : q))
        })
    }
    setResult(null)
    setError(null)
  }, [ctxAddFiles, SUPPORTED_CONV_EXTS])

  // ── "Завантажити PDF" з лендінгу — відкриває picker, додає файли, переходить на merge
  const handleUploadFromLanding = useCallback(() => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'application/pdf,.pdf'
    input.multiple = true
    input.onchange = (e) => {
      const picked = Array.from(e.target.files || [])
      if (picked.length === 0) return
      handleToolSwitch('merge')
      handleAddFiles(picked)
    }
    input.click()
  }, [handleToolSwitch, handleAddFiles])

  const handleRemoveFile = useCallback((localId) => {
    ctxRemoveFile(localId) // localId === id in context
    setPageSelection((prev) => { const n = { ...prev }; delete n[localId]; return n })
    setPageCounts((prev)    => { const n = { ...prev }; delete n[localId]; return n })
    setFinalPageOrder((prev) => prev.filter((e) => e.localId !== localId))
    evictCachedPdfDoc(localId)
  }, [ctxRemoveFile])

  const handleReorder = useCallback((newFiles) => {
    ctxReorderFiles(newFiles.map(f => f.localId))
    setSortBy('manual')
  }, [ctxReorderFiles])

  const handleSort = useCallback((type) => {
    setSortBy(type)
    localStorage.setItem('tool_sort_preference', type)
    if (type === 'manual') return
    const sorted = [...ctxFiles]
    if      (type === 'name-asc')  sorted.sort((a, b) => a.name.localeCompare(b.name))
    else if (type === 'name-desc') sorted.sort((a, b) => b.name.localeCompare(a.name))
    else if (type === 'size-asc')  sorted.sort((a, b) => a.size - b.size)
    else if (type === 'size-desc') sorted.sort((a, b) => b.size - a.size)
    else if (type === 'date-asc')  sorted.sort((a, b) => (a.file?.lastModified||0) - (b.file?.lastModified||0))
    else if (type === 'date-desc') sorted.sort((a, b) => (b.file?.lastModified||0) - (a.file?.lastModified||0))
    ctxReorderFiles(sorted.map(f => f.id))
  }, [ctxFiles, ctxReorderFiles])

  const handleViewMode = useCallback((mode) => {
    setViewMode(mode)
    localStorage.setItem('tool_view_mode', mode)
  }, [])

  const handleSaveOrder = useCallback(() => {
    localStorage.setItem('merge_file_order', JSON.stringify(files.map(f => ({ name: f.filename, size: f.size }))))
    setOrderSaved(true)
    setTimeout(() => setOrderSaved(false), 2000)
  }, [files])

  // ── Page selection callbacks ──────────────────────────────────────────────

  /**
   * Called when user changes selection in a file's accordion.
   * Syncs finalPageOrder: removes deselected pages, inserts newly selected ones.
   */
  const handlePageSelectionChange = useCallback((localId, newPages) => {
    setPageSelection((prev) => ({ ...prev, [localId]: newPages }))

    setFinalPageOrder((prev) => {
      const newSet = new Set(newPages)

      // 1. Remove deselected pages for this file
      const filtered = prev.filter((e) => e.localId !== localId || newSet.has(e.pageNum))

      // 2. Add newly selected pages (those not already in filtered)
      const existingNums = new Set(
        filtered.filter((e) => e.localId === localId).map((e) => e.pageNum),
      )
      const toAdd = newPages.filter((n) => !existingNums.has(n)).sort((a, b) => a - b)

      let result = filtered
      for (const pNum of toAdd) {
        result = insertIntoFinalOrder(result, filesRef.current, localId, pNum)
      }
      return result
    })
  }, [])

  /**
   * Called when a file's accordion is opened and page count is known.
   * Initialises pageSelection + finalPageOrder for that file.
   */
  const handlePageCountLoaded = useCallback((localId, n) => {
    const allPages = Array.from({ length: n }, (_, i) => i + 1)

    setPageCounts((prev) => prev[localId] === n ? prev : { ...prev, [localId]: n })

    setPageSelection((prev) => {
      if (prev[localId] !== undefined) return prev
      return { ...prev, [localId]: allPages }
    })

    setFinalPageOrder((prev) => {
      // Skip if this file already has entries (e.g., accordion was re-opened)
      if (prev.some((e) => e.localId === localId)) return prev

      const files   = filesRef.current
      const fileIdx = files.findIndex((f) => f.localId === localId)

      // Find insertion point: after all entries for files that come before this one
      let insertAt = prev.length
      for (let i = 0; i < prev.length; i++) {
        const eFileIdx = files.findIndex((f) => f.localId === prev[i].localId)
        if (eFileIdx > fileIdx) { insertAt = i; break }
      }

      const newEntries = allPages.map((pNum) => ({
        id: `${localId}_p${pNum}`, localId, pageNum: pNum,
      }))
      return [...prev.slice(0, insertAt), ...newEntries, ...prev.slice(insertAt)]
    })
  }, [])

  // Clear page state when switching back to full mode
  useEffect(() => {
    if (mergeMode === 'full') {
      setPageSelection({})
      setPageCounts({})
      setFinalPageOrder([])
    }
  }, [mergeMode])

  // ── Final page order callbacks ────────────────────────────────────────────

  const handleFinalReorder = useCallback((newOrder) => setFinalPageOrder(newOrder), [])

  /** Rotate a single page by delta degrees (±90) */
  const handleRotatePage = useCallback((pageId, delta) => {
    setPageRotations((prev) => {
      const current = prev[pageId] || 0
      const next    = ((current + delta) % 360 + 360) % 360
      if (next === 0) { const { [pageId]: _r, ...rest } = prev; return rest }
      return { ...prev, [pageId]: next }
    })
  }, [])

  /** Remove a single page from the final list (also deselects it in pageSelection) */
  const handleRemoveFromFinalOrder = useCallback((id, localId, pageNum) => {
    setFinalPageOrder((prev) => prev.filter((e) => e.id !== id))
    setPageSelection((prev) => ({
      ...prev,
      [localId]: (prev[localId] || []).filter((n) => n !== pageNum),
    }))
    setPageRotations((prev) => { const { [id]: _r, ...rest } = prev; return rest })
  }, [])

  /** Rebuild final order from current pageSelection in files order */
  const handleResetFinalOrder = useCallback(() => {
    const files     = filesRef.current
    const selection = pageSelectionRef.current
    const rebuilt   = []
    for (const file of files) {
      const pages = selection[file.localId]
      if (!pages) continue
      pages.forEach((pNum) =>
        rebuilt.push({ id: `${file.localId}_p${pNum}`, localId: file.localId, pageNum: pNum }),
      )
    }
    setFinalPageOrder(rebuilt)
  }, [])

  // ── Merge (full mode — server) ────────────────────────────────────────────

  const handleMergeFull = async () => {
    const nameEmpty   = outputName.trim() === ''
    const nameInvalid = !nameEmpty && INVALID_CHARS.test(outputName)
    if (nameEmpty)   { setFileNameError(true); return }
    if (nameInvalid) { setError('Назва файлу містить недопустимі символи.');   return }

    setError(null); setResult(null); setProgress(0)

    try {
      setStatus(STATUS.UPLOADING)
      const formData = new FormData()
      files.forEach((f) => formData.append('files', f.file))

      const uploadRes = await axios.post(`${API}/api/upload`, formData, {
        onUploadProgress: (evt) => {
          if (evt.total) setProgress(Math.round((evt.loaded / evt.total) * 45))
        },
      })

      const uploadedFiles = uploadRes.data
      setProgress(50)

      setStatus(STATUS.PROCESSING)
      const timer = setInterval(() => setProgress((p) => p < 90 ? p + 2 : p), 400)

      let processRes
      try {
        processRes = await axios.post(`${API}/api/process`, {
          file_ids:    uploadedFiles.map((f) => f.id),
          output_name: outputName.trim(),
        })
      } finally {
        clearInterval(timer)
      }

      setProgress(100)
      setResult(processRes.data)
      setStatus(STATUS.DONE)

      historyService.addEntry({
        tool:  'merge',
        files: files.map(f => ({ name: f.filename, size: f.size })),
        result: {
          status:     'success',
          outputName: `${outputName.trim()}.pdf`,
          outputSize: processRes.data?.output_size || 0,
        },
      })
    } catch (err) {
      const msg = err.response?.data?.error || err.message || 'Сталася неочікувана помилка.'
      setError(msg)
      setStatus(STATUS.ERROR)

      // Backend rejected one specific file (e.g. "\"name.pdf\" не є коректним PDF
      // файлом") — light up that file's card red too, not just the page-level banner
      const badFileMatch = msg.match(/^"(.+?)"/)
      if (badFileMatch) ctxMarkFileError(badFileMatch[1], msg)

      historyService.addEntry({
        tool:  'merge',
        files: files.map(f => ({ name: f.filename, size: f.size })),
        result: { status: 'error', errorMessage: msg },
      })
    }
  }

  // ── Merge (pages mode — client-side pdf-lib) ──────────────────────────────

  const handleMergePages = async () => {
    const nameEmpty   = outputName.trim() === ''
    const nameInvalid = !nameEmpty && INVALID_CHARS.test(outputName)
    if (nameEmpty)   { setFileNameError(true); return }
    if (nameInvalid) { setError('Назва файлу містить недопустимі символи.');   return }

    setError(null); setResult(null); setProgress(0)
    setStatus(STATUS.PROCESSING)

    try {
      const { PDFDocument, degrees } = await import('pdf-lib')
      const mergedDoc = await PDFDocument.create()

      // Determine the ordered list of (localId, pageNum) to merge
      // If finalPageOrder has entries, use it — otherwise fall back to pageSelection order
      const order = finalPageOrder.length > 0
        ? finalPageOrder
        : files.flatMap((f) => {
            const pages = pageSelection[f.localId]
            const count = pageCounts[f.localId]
            const nums  = pages === undefined && count
              ? Array.from({ length: count }, (_, i) => i + 1)
              : (pages || [])
            return nums.map((pNum) => ({ localId: f.localId, pageNum: pNum }))
          })

      // Load each unique source PDF once
      const uniqueIds = [...new Set(order.map((e) => e.localId))]
      const srcDocMap = new Map()
      for (let i = 0; i < uniqueIds.length; i++) {
        const localId = uniqueIds[i]
        const file    = files.find((f) => f.localId === localId)
        if (!file) continue
        const buf = await file.file.arrayBuffer()
        srcDocMap.set(localId, await safeLoadPDF(buf))
        setProgress(Math.round(((i + 1) / uniqueIds.length) * 60))
      }

      // Add pages in final order (with rotation support)
      for (const item of order) {
        const srcDoc = srcDocMap.get(item.localId)
        if (!srcDoc) continue
        const idx = item.pageNum - 1
        if (idx < 0 || idx >= srcDoc.getPageCount()) continue
        const [page] = await mergedDoc.copyPages(srcDoc, [idx])
        const rotation = pageRotations[item.id] || 0
        if (rotation !== 0) {
          const existing = page.getRotation().angle
          page.setRotation(degrees((existing + rotation) % 360))
        }
        mergedDoc.addPage(page)
      }

      const pdfBytes = await mergedDoc.save()
      setProgress(100)

      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl)
      const blob = new Blob([pdfBytes], { type: 'application/pdf' })
      const url  = URL.createObjectURL(blob)
      setPdfBlobUrl(url)
      setPdfBlob(blob)
      setResult({ output_size: pdfBytes.byteLength, pages_mode: true })
      setStatus(STATUS.DONE)

      historyService.addEntry({
        tool:  'merge',
        files: files.map(f => ({ name: f.filename, size: f.size })),
        result: {
          status:     'success',
          outputName: `${outputName.trim()}.pdf`,
          outputSize: pdfBytes.byteLength,
        },
        settings: { mode: 'pages' },
      })
    } catch (err) {
      const msg = err.message || "Помилка при об'єднанні сторінок."
      setError(msg)
      setStatus(STATUS.ERROR)
      historyService.addEntry({
        tool:  'merge',
        files: files.map(f => ({ name: f.filename, size: f.size })),
        result: { status: 'error', errorMessage: msg },
      })
    }
  }

  const handleMerge = () => {
    if (files.length === 0) return
    if (mergeMode === 'pages') handleMergePages()
    else handleMergeFull()
  }

  // ── Download / Preview ────────────────────────────────────────────────────

  const handleDownload = () => {
    if (result?.pages_mode && pdfBlobUrl) {
      const a = document.createElement('a')
      a.href     = pdfBlobUrl
      a.download = `${outputName.trim()}.pdf`
      a.click()
      return
    }
    if (!result?.download_token) return
    window.open(`${API}/api/download/${result.download_token}`, '_blank')
  }

  const handlePreview = useCallback(async () => {
    const name = `${outputName.trim()}.pdf`
    if (pdfBlobUrl) {
      setMergePreviewItem({ url: pdfBlobUrl, name, size: result?.output_size || 0 })
      return
    }
    if (!result?.download_token) return

    setPreviewLoading(true)
    setError(null)
    try {
      const response = await fetch(`${API}/api/download/${result.download_token}`)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const blob = await response.blob()
      const url  = URL.createObjectURL(blob)
      setPdfBlobUrl(url)
      setMergePreviewItem({ url, name, size: result?.output_size || blob.size })
    } catch {
      setError('Не вдалося завантажити PDF для перегляду.')
    } finally {
      setPreviewLoading(false)
    }
  }, [pdfBlobUrl, result, outputName])

  // ── Reset ─────────────────────────────────────────────────────────────────

  const handleReset = () => {
    if (pdfBlobUrl) { URL.revokeObjectURL(pdfBlobUrl); setPdfBlobUrl(null) }
    setPdfBlob(null)
    setMergePreviewItem(null)
    setPreviewLoading(false)
    // Clear all context files
    ctxFiles.forEach(f => evictCachedPdfDoc(f.id))
    ctxClearFiles()
    setResult(null)
    setError(null)
    setStatus(STATUS.IDLE)
    setProgress(0)
    setOutputName('')
    setFileNameError(false)
    setPageSelection({})
    setPageCounts({})
    setFinalPageOrder([])
  }

  // ── Pipeline: result file for passing to next tool ────────────────────────

  const getMergeResultFile = useCallback(async () => {
    const name = `${outputName.trim()}.pdf`
    // Pages mode: we have the blob in memory
    if (pdfBlob) {
      return new File([pdfBlob], name, { type: 'application/pdf' })
    }
    // Full mode: fetch from the server
    if (result?.download_token) {
      const response = await fetch(`${API}/api/download/${result.download_token}`)
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const blob = await response.blob()
      return new File([blob], name, { type: 'application/pdf' })
    }
    throw new Error('Результат недоступний')
  }, [pdfBlob, result, outputName])

  // ── Tool-switch modal handlers ────────────────────────────────────────────

  const handleSwitchContinue = useCallback(() => {
    const next = pendingToolSwitch
    setShowSwitchModal(false)
    setPendingToolSwitch(null)
    // Reset merge processing state but keep files in ctxFiles
    if (tool === 'merge') {
      if (pdfBlobUrl) { URL.revokeObjectURL(pdfBlobUrl); setPdfBlobUrl(null) }
      setPdfBlob(null); setMergePreviewItem(null); setPreviewLoading(false)
      setResult(null); setError(null); setStatus(STATUS.IDLE); setProgress(0)
      setOutputName(''); setFileNameError(false)
      setPageSelection({}); setPageCounts({}); setFinalPageOrder([]); setConversionQueue([])
    }
    if (next !== 'home') trackToolUsage(next)
    setTool(next)
  }, [pendingToolSwitch, tool, pdfBlobUrl])

  const handleSwitchFresh = useCallback(() => {
    const next = pendingToolSwitch
    setShowSwitchModal(false)
    setPendingToolSwitch(null)
    ctxFiles.forEach(f => evictCachedPdfDoc(f.id))
    ctxClearFiles()
    reportToolState(null, 0, false)
    if (tool === 'merge') {
      if (pdfBlobUrl) { URL.revokeObjectURL(pdfBlobUrl); setPdfBlobUrl(null) }
      setPdfBlob(null); setMergePreviewItem(null); setPreviewLoading(false)
      setResult(null); setError(null); setStatus(STATUS.IDLE); setProgress(0)
      setOutputName(''); setFileNameError(false)
      setPageSelection({}); setPageCounts({}); setFinalPageOrder([]); setConversionQueue([])
    }
    if (next !== 'home') trackToolUsage(next)
    setTool(next)
  }, [pendingToolSwitch, tool, pdfBlobUrl, ctxFiles, ctxClearFiles, reportToolState])

  const handleSwitchCancel = useCallback(() => {
    setShowSwitchModal(false)
    setPendingToolSwitch(null)
  }, [])

  // ── beforeunload guard ────────────────────────────────────────────────────
  useEffect(() => {
    const mergeUnprocessed = tool === 'merge' && ctxFiles.length > 0 && status !== STATUS.DONE
    const otherUnprocessed =
      tool !== 'merge' &&
      (ctxFiles.length > 0 || (pendingToolState?.fileCount || 0) > 0) &&
      !(pendingToolState?.toolKey === tool && pendingToolState?.isDone)

    if (!mergeUnprocessed && !otherUnprocessed) return
    const handler = (e) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [tool, ctxFiles.length, status, pendingToolState])

  // ── Derived ───────────────────────────────────────────────────────────────

  const isProcessing = status === STATUS.UPLOADING || status === STATUS.PROCESSING
  const nameOk       = outputName.trim() !== '' && !INVALID_CHARS.test(outputName)

  // Pages that will be in the merge (for button label)
  const pagesInMerge = mergeMode === 'pages'
    ? (finalPageOrder.length > 0
        ? finalPageOrder.length
        : files.reduce((sum, f) => {
            const sel = pageSelection[f.localId]
            if (sel === undefined) return sum + (pageCounts[f.localId] || 0)
            return sum + sel.length
          }, 0))
    : 0

  const filesInMerge = mergeMode === 'pages'
    ? (finalPageOrder.length > 0
        ? new Set(finalPageOrder.map((e) => e.localId)).size
        : files.filter((f) =>
            pageSelection[f.localId] === undefined ||
            (pageSelection[f.localId]?.length || 0) > 0,
          ).length)
    : files.length

  const canMerge = files.length >= 1 && !isProcessing && !INVALID_CHARS.test(outputName) && !hasErrors && (
    mergeMode === 'full'
      ? true
      : pagesInMerge > 0
  )

  const mergeLabel = isProcessing
    ? (status === STATUS.UPLOADING ? 'Завантаження…' : "Об'єднання…")
    : mergeMode === 'full'
      ? `Об'єднати ${files.length} PDF`
      : pagesInMerge > 0
        ? `Об'єднати ${pagesInMerge} стор. з ${filesInMerge} файлів`
        : "Об'єднати вибрані сторінки"

  const progressLabel = status === STATUS.UPLOADING ? 'Завантаження файлів…' : "Об'єднання PDF…"
  const progressSublabel = status === STATUS.UPLOADING
    ? `${files.length} файл${files.length === 1 ? '' : files.length < 5 ? 'и' : 'ів'} → сервер`
    : mergeMode === 'pages'
      ? 'Обробка на клієнті…'
      : 'Це може зайняти деякий час для великих файлів'

  // ── Global hotkeys ────────────────────────────────────────────────────────
  useGlobalHotkeys({
    tool,
    requestToolSwitch,
    toggleTheme,
    toggleSidebar: () => setSidebarCollapsed(c => !c),
    openCheatSheet: () => setCheatSheetOpen(true),
    openFilePicker: () => dropZoneRef.current?.openPicker(),
    triggerProcess: canMerge && tool === 'merge' ? handleMerge : undefined,
    cancelProcess:  isProcessing ? handleReset : undefined,
    downloadResult: status === STATUS.DONE ? handleDownload : undefined,
    downloadAll:    undefined, // per-tool responsibility
    resetTool:      handleReset,
    hasFiles:       ctxFiles.length > 0,
  })

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="app-root">
    <header className="app-header flex items-center gap-3 px-4">
      <div className="app-header-brand flex items-center gap-2">
        <button
          className="burger-btn"
          onClick={() => setSidebarOpen(o => !o)}
          aria-label={sidebarOpen ? 'Закрити меню' : 'Відкрити меню'}
          aria-expanded={sidebarOpen}
        >
          <span className={`burger-icon${sidebarOpen ? ' open' : ''}`}>
            <span /><span /><span />
          </span>
        </button>
        <PDFCraftLogo onClick={() => requestToolSwitch('home')} />
      </div>

      {/* ── Search bar (center) ── */}
      <HeaderSearch onSelect={requestToolSwitch} />

      <div className="app-header-right flex items-center gap-2 ml-auto">
        {/* Instruction guide — opens in the same theme as the app right now */}
        <a
          className="help-topbar-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium border transition-all duration-150"
          href={`/instruction/index.html?theme=${theme}`}
          title="Відкрити мануал користувача"
          aria-label="Мануал — посібник користувача"
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M6 2.5h8.5L19 7v14.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-18a1 1 0 0 1 1-1Z"
              stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
            <path d="M14.5 2.5V7a1 1 0 0 0 1 1H19" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"/>
            <path d="M8 12h8M8 15.3h8M8 18.6h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"/>
          </svg>
          <span>Мануал</span>
        </a>

        <ThemeToggleMorph initialTheme={theme} onChange={setTheme} className="theme-toggle-btn" />

      </div>
    </header>
    <div className={`page-wrap${tool === 'home' ? ' page-wrap--home' : ''}`}>

      {/* ── Mobile sidebar overlay ────────────────────────────────────────── */}
      {sidebarOpen && (
        <div className="sidebar-overlay" onClick={closeSidebar} aria-hidden="true" />
      )}

      {/* ── Sidebar navigation ────────────────────────────────────────────── */}
      <aside className={`tool-nav-bar flex flex-col gap-0.5 py-3 px-2${sidebarOpen ? ' sidebar-mobile-open' : ''}${sidebarCollapsed ? ' sidebar-collapsed' : ''}`}>

        {/* Tool list — flat, scrollable */}
        <nav className="sidebar-tools flex flex-col gap-0.5 w-full">

          <button className={`tool-nav-btn${tool === 'home' ? ' active' : ''}`} onClick={() => requestToolSwitch('home')} title="Головна сторінка">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2.5 8L9 2.5L15.5 8V15.5H12V11H6V15.5H2.5V8Z"/>
                <path d="M7 15.5V12.5H11V15.5"/>
              </svg>
            </div>
            <span className="nav-label">Головна</span>
          </button>

          <div className="tnb-group-sep" />

          <button className={`tool-nav-btn${tool === 'merge' ? ' active' : ''}`} onClick={() => requestToolSwitch('merge')} title="Об'єднати PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="1.5" y="2" width="5.5" height="8" rx="1.3"/>
                <rect x="11" y="2" width="5.5" height="8" rx="1.3"/>
                <path d="M7 6H11"/>
                <path d="M5.5 4.5L7 6L5.5 7.5"/>
                <path d="M12.5 4.5L11 6L12.5 7.5"/>
                <path d="M4.5 10V13H13.5V10"/>
                <path d="M9 13V16"/>
                <path d="M7 14.5L9 16L11 14.5"/>
              </svg>
            </div>
            <span className="nav-label">Об'єднання</span>
          </button>

          <button className={`tool-nav-btn${tool === 'split' ? ' active' : ''}`} onClick={() => requestToolSwitch('split')} title="Розділити PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 2V5.5"/>
                <path d="M7 3.5L9 2L11 3.5"/>
                <path d="M9 5.5L4.5 9.5V15.5"/>
                <path d="M9 5.5L13.5 9.5V15.5"/>
                <rect x="1.5" y="11.5" width="6" height="4" rx="1.2"/>
                <rect x="10.5" y="11.5" width="6" height="4" rx="1.2"/>
              </svg>
            </div>
            <span className="nav-label">Розділення</span>
          </button>

          <button className={`tool-nav-btn${tool === 'pages' ? ' active' : ''}`} onClick={() => requestToolSwitch('pages')} title="Сторінки PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2.5" y="1.5" width="11" height="15" rx="1.5"/>
                <path d="M5.5 7L8 10L13 5.5"/>
                <line x1="5.5" y1="13" x2="12.5" y2="13"/>
              </svg>
            </div>
            <span className="nav-label">Сторінки</span>
          </button>

          <button className={`tool-nav-btn${tool === 'compress' ? ' active' : ''}`} onClick={() => requestToolSwitch('compress')} title="Стиснути PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="1.5" width="10" height="13" rx="1.5"/>
                <path d="M9 1.5L13 1.5L13 5.5Z"/>
                <path d="M9 8V12"/>
                <path d="M7 10.5L9 12L11 10.5"/>
                <path d="M1.5 6.5V9.5M0.5 9L1.5 9.5L2.5 9M1.5 17V14M0.5 14.5L1.5 14L2.5 14.5"/>
              </svg>
            </div>
            <span className="nav-label">Стиснення</span>
          </button>

          <button className={`tool-nav-btn${tool === 'converter' ? ' active' : ''}`} onClick={() => requestToolSwitch('converter')} title="Конвертер PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="1.5" y="2" width="6" height="8.5" rx="1.3"/>
                <path d="M5 2.5L7.5 2.5L7.5 5.5Z"/>
                <rect x="10.5" y="7.5" width="6" height="8.5" rx="1.3"/>
                <path d="M14 8L16.5 8L16.5 11Z"/>
                <path d="M7.5 6.5C8.5 4.5 10.5 4.5 10.5 6.5"/>
                <path d="M7.5 6.5L7.5 7.5M10.5 5.5L10.5 6.5"/>
              </svg>
            </div>
            <span className="nav-label">Конвертер</span>
          </button>

          <button className={`tool-nav-btn${tool === 'eml2pdf' ? ' active' : ''}`} onClick={() => requestToolSwitch('eml2pdf')} title="EML → PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="1.5" y="3.5" width="15" height="11" rx="1.5"/>
                <path d="M2 4.5L9 10L16 4.5"/>
              </svg>
            </div>
            <span className="nav-label">EML → PDF</span>
          </button>

          <button className={`tool-nav-btn${tool === 'pagenums' ? ' active' : ''}`} onClick={() => requestToolSwitch('pagenums')} title="Нумерація сторінок">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2.5" y="1.5" width="13" height="15" rx="1.5"/>
                <line x1="5.5" y1="6" x2="12.5" y2="6"/>
                <line x1="5.5" y1="9" x2="12.5" y2="9"/>
                <line x1="5.5" y1="12" x2="9.5" y2="12"/>
                <rect x="2.5" y="13.5" width="13" height="3" rx="1.5"/>
              </svg>
            </div>
            <span className="nav-label">Нумерація</span>
          </button>

          <button className={`tool-nav-btn${tool === 'edit' ? ' active' : ''}`} onClick={() => requestToolSwitch('edit')} title="Редагувати PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="2" width="9" height="12" rx="1.3"/>
                <path d="M7 2L11 2L11 6Z"/>
                <path d="M13 8.5L15.5 11L10 16.5L7.5 16.5L7.5 14Z"/>
                <path d="M12 9.5L14.5 12"/>
              </svg>
            </div>
            <span className="nav-label">Редагування</span>
          </button>

          <button className={`tool-nav-btn${tool === 'search' ? ' active' : ''}`} onClick={() => requestToolSwitch('search')} title="Пошук тексту в PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="7.5" cy="7.5" r="5"/>
                <line x1="11.5" y1="11.5" x2="16" y2="16"/>
                <line x1="5.5" y1="7.5" x2="9.5" y2="7.5"/>
                <line x1="7.5" y1="5.5" x2="7.5" y2="9.5"/>
              </svg>
            </div>
            <span className="nav-label">Пошук</span>
          </button>

          <button className={`tool-nav-btn${tool === 'renameid' ? ' active' : ''}`} onClick={() => requestToolSwitch('renameid')} title="Додати ID до назви файлу">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="1.5" width="9.5" height="12.5" rx="1.5"/>
                <path d="M7 2L11.5 2L11.5 6Z"/>
                <line x1="4.5" y1="7" x2="9" y2="7"/>
                <line x1="4.5" y1="9.5" x2="8" y2="9.5"/>
                <path d="M11.5 12L16 12"/>
                <path d="M13.5 10L16 12L13.5 14"/>
              </svg>
            </div>
            <span className="nav-label">Перейменування</span>
          </button>

          <button className={`tool-nav-btn${tool === 'autorename' ? ' active' : ''}`} onClick={() => requestToolSwitch('autorename')} title="Авто-перейменування за жирним чорним заголовком">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="1.5" width="9.5" height="12.5" rx="1.5"/>
                <path d="M7 2L11.5 2L11.5 6Z"/>
                <line x1="4.5" y1="7" x2="9" y2="7" strokeWidth="2.4"/>
                <line x1="4.5" y1="9.5" x2="7.5" y2="9.5"/>
                <path d="M13 11.5L15.5 14L16.5 10.5Z"/>
              </svg>
            </div>
            <span className="nav-label">Авто-перейменування</span>
          </button>

          <button className={`tool-nav-btn${tool === 'attach' ? ' active' : ''}`} onClick={() => requestToolSwitch('attach')} title="Додати файл до кожного PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="1.5" width="9.5" height="12.5" rx="1.5"/>
                <path d="M7 2L11.5 2L11.5 6Z"/>
                <line x1="4.5" y1="9.5" x2="9" y2="9.5"/>
                <circle cx="14.5" cy="13" r="3"/>
                <line x1="14.5" y1="11.5" x2="14.5" y2="14.5"/>
                <line x1="13" y1="13" x2="16" y2="13"/>
              </svg>
            </div>
            <span className="nav-label">Додати файл</span>
          </button>

          <button className={`tool-nav-btn${tool === 'enhance' ? ' active' : ''}`} onClick={() => requestToolSwitch('enhance')} title="Покращення якості PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 2L11.5 7.5H17L12.5 10.8L14 16.5L10 13.2L6 16.5L7.5 10.8L3 7.5H8.5Z"/>
              </svg>
            </div>
            <span className="nav-label">Покращення</span>
          </button>

          <button className={`tool-nav-btn${tool === 'classify' ? ' active' : ''}`} onClick={() => requestToolSwitch('classify')} title="Класифікація документів PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="9" cy="9" r="5.5"/>
                <path d="M14 14l3 3"/>
                <path d="M7 7h4M7 10h3"/>
              </svg>
            </div>
            <span className="nav-label">Класифікація</span>
          </button>

          <button className={`tool-nav-btn${tool === 'protect' ? ' active' : ''}`} onClick={() => requestToolSwitch('protect')} title="Захист паролем PDF">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="9" width="14" height="10" rx="2"/>
                <path d="M7 9V6a3 3 0 016 0v3"/>
              </svg>
            </div>
            <span className="nav-label">Захист</span>
          </button>

        </nav>

        {/* Separated section — Action history (not part of the tools group) */}
        <div className="tool-nav-divider" role="separator" aria-hidden="true" />
        <nav className="tool-nav tool-nav--secondary">
          <button className={`tool-nav-btn${tool === 'history' ? ' active' : ''}`} onClick={() => requestToolSwitch('history')} title="Історія дій">
            <div className="tnb-icon">
              <svg width="16" height="16" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="9" cy="9.5" r="6.5"/>
                <path d="M9 6V9.5L11.5 11.5"/>
                <path d="M5.5 2.5L3 4"/>
                <path d="M12.5 2.5L15 4"/>
              </svg>
            </div>
            <span className="nav-label">Історія</span>
          </button>
        </nav>

        {/* Memory / Storage indicator */}
        {(() => {
          const usedBytes = ctxFiles.reduce((s, f) => s + (f.size || 0), 0)
          const usedMB    = usedBytes / (1024 * 1024)
          const maxMB     = LIMITS.MAX_TOTAL_SIZE_MB
          const pct       = Math.min(100, (usedMB / maxMB) * 100)
          const fillClass = pct > 90 ? ' danger' : pct > 70 ? ' warn' : ''
          return (
            <div className="sidebar-memory">
              <div className="sidebar-memory-label">
                <span>Сховище сесії</span>
                <span>{usedMB < 0.1 ? '0' : usedMB.toFixed(0)} / {maxMB} МБ</span>
              </div>
              <div className="sidebar-memory-bar">
                <div className={`sidebar-memory-fill${fillClass}`} style={{ width: `${pct}%` }} />
              </div>
            </div>
          )
        })()}

      </aside>

      {/* ── Landing page ──────────────────────────────────────────────────── */}
      {tool === 'home' && (
        <ErrorBoundary key="home"><Suspense fallback={<ToolLoader />}>
          <LandingPage onSelectTool={handleToolSwitch} onUploadPdf={handleUploadFromLanding} />
        </Suspense></ErrorBoundary>
      )}

      {/* ── Lazy tools wrapped in ErrorBoundary + Suspense ────────────────── */}
      {tool === 'search' && (
        <ErrorBoundary key="search"><Suspense fallback={<ToolLoader />}>
          <PDFSearch onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'edit' && (
        <ErrorBoundary key="edit"><Suspense fallback={<ToolLoader />}>
          <PDFEditor onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'converter' && (
        <ErrorBoundary key="converter"><Suspense fallback={<ToolLoader />}>
          <PDFConverterUnified onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'eml2pdf' && (
        <ErrorBoundary key="eml2pdf"><Suspense fallback={<ToolLoader />}>
          <PDFEmlToPdf onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'pagenums' && (
        <ErrorBoundary key="pagenums"><Suspense fallback={<ToolLoader />}>
          <PDFPageNumbers onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'pages' && (
        <ErrorBoundary key="pages"><Suspense fallback={<ToolLoader />}>
          <PDFPages onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'split' && (
        <ErrorBoundary key="split"><Suspense fallback={<ToolLoader />}>
          <PDFSplitter onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'renameid' && (
        <ErrorBoundary key="renameid"><Suspense fallback={<ToolLoader />}>
          <PDFRenameId onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'autorename' && (
        <ErrorBoundary key="autorename"><Suspense fallback={<ToolLoader />}>
          <PDFAutoRename onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'attach' && (
        <ErrorBoundary key="attach"><Suspense fallback={<ToolLoader />}>
          <PDFAttachFile onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'history' && (
        <ErrorBoundary key="history"><Suspense fallback={<ToolLoader />}>
          <HistoryPage onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'compress' && (
        <ErrorBoundary key="compress"><Suspense fallback={<ToolLoader />}>
          <PDFCompressor onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'enhance' && (
        <ErrorBoundary key="enhance"><Suspense fallback={<ToolLoader />}>
          <PDFEnhancer onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'protect' && (
        <ErrorBoundary key="protect"><Suspense fallback={<ToolLoader />}>
          <PDFProtect onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {tool === 'classify' && (
        <ErrorBoundary key="classify"><Suspense fallback={<ToolLoader />}>
          <PDFClassifier onSwitchTool={handleToolSwitch} />
        </Suspense></ErrorBoundary>
      )}
      {/* ── Merge tool ────────────────────────────────────────────────────── */}
      {tool === 'merge' && <div className="card">

        {/* Header */}
        <div className="card-header">
          <h1 className="card-h1">Об'єднання PDF</h1>
          <p className="card-subtitle">Завантажте файли, впорядкуйте та об'єднайте в один документ</p>
        </div>

        {/* Two-column body */}
        <div className="tool-body">

          {/* ── Left: controls ── */}
          <div className="tool-col-left">

            {/* Merge mode toggle */}
            <div>
              <div className="section-label">Режим</div>
              <div className="merge-mode-toggle">
                <button
                  className={`mode-btn${mergeMode === 'full' ? ' active' : ''}`}
                  onClick={() => setMergeMode('full')}
                  title="Об'єднати всі сторінки кожного файлу"
                >
                  Весь файл
                </button>
                <button
                  className={`mode-btn${mergeMode === 'pages' ? ' active' : ''}`}
                  onClick={() => setMergeMode('pages')}
                  title="Вибрати конкретні сторінки з кожного файлу"
                >
                  Вибрати сторінки
                </button>
              </div>
            </div>

            {/* Output filename */}
            {files.length > 0 && (
              <div>
                <div className="section-label">Назва файлу *</div>
                <div className="output-row">
                  <input
                    type="text"
                    value={outputName}
                    onChange={(e) => { setOutputName(e.target.value); if (fileNameError) setFileNameError(false) }}
                    disabled={isProcessing}
                    placeholder="Введіть назву файлу…"
                    maxLength={100}
                    className={`field-input${(outputName && INVALID_CHARS.test(outputName)) || fileNameError ? ' error' : ''}`}
                    style={{ flex: 1 }}
                  />
                  <span className="output-ext">.pdf</span>
                </div>
                <div className={`char-counter${(100 - outputName.length) <= 10 ? ' near-limit' : ''}`}>
                  {outputName.length} / 100
                </div>
                {fileNameError && (
                  <p style={{ marginTop: '4px', fontSize: '12px', color: 'var(--red)' }}>
                    Будь ласка, введіть назву файлу
                  </p>
                )}
                {!fileNameError && outputName && INVALID_CHARS.test(outputName) && (
                  <p style={{ marginTop: '4px', fontSize: '12px', color: 'var(--red)' }}>
                    Назва файлу містить недопустимі символи.
                  </p>
                )}
              </div>
            )}

            {/* CTA */}
            {files.length > 0 && (
              <button className="btn-merge" onClick={handleMerge} disabled={!canMerge}>
                {mergeLabel}
              </button>
            )}

            {hasErrors && files.length > 0 && (
              <p style={{ fontSize: '12px', color: 'var(--red)' }}>
                Об'єднання заблоковано: є пошкоджені файли.
              </p>
            )}

            {/* Progress */}
            {isProcessing && (
              <ProgressBar
                progress={progress}
                label={progressLabel}
                sublabel={progressSublabel}
                phase={status === STATUS.UPLOADING ? 'upload' : 'process'}
              />
            )}

            {/* Result */}
            {result && status === STATUS.DONE && (
              <>
                <div className="section-label" style={{ marginBottom: 0 }}>Результат</div>
                <ResultPanel
                  result={result}
                  outputName={outputName.trim()}
                  onDownload={handleDownload}
                  onPreview={handlePreview}
                  previewLoading={previewLoading}
                  onReset={handleReset}
                />
              </>
            )}

            {/* Empty state hint */}
            {files.length === 0 && !isProcessing && (
              <div className="merge-flow-hint" style={{ flexDirection: 'column', alignItems: 'flex-start' }}>
                <div className="mfh-step"><span className="mfh-num">1</span><span>Завантажте файли</span></div>
                <div className="mfh-step"><span className="mfh-num">2</span><span>Впорядкуйте їх</span></div>
                <div className="mfh-step"><span className="mfh-num">3</span><span>Вкажіть назву і натисніть «Об'єднати»</span></div>
                <div className="mfh-step"><span className="mfh-num">4</span><span>Завантажте результат</span></div>
              </div>
            )}

          </div>

          {/* ── Right: drop zone + file list ── */}
          <div className="tool-col-right">

            <FileDropZone
              ref={dropZoneRef}
              onFilesAdded={handleAddFiles}
              disabled={isProcessing}
              accept=".pdf,.docx,.doc,.xlsx,.xls,.pptx,.ppt,.jpg,.jpeg,.png,.gif,.webp,.bmp,.tiff,.tif,.txt,.html,.odt,.ods,.odp"
            />

            {/* Conversion queue */}
            {conversionQueue.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {conversionQueue.map((item) => (
                  <div
                    key={item.id}
                    className={[
                      'conv-queue-item',
                      item.status === 'error' ? 'conv-queue-item--error' : '',
                      item.status === 'done'  ? 'conv-queue-item--done'  : '',
                    ].filter(Boolean).join(' ')}
                  >
                    <span className="conv-queue-item__icon" aria-hidden="true">
                      {item.status === 'converting' ? '⏳' : item.status === 'done' ? '✅' : '❌'}
                    </span>
                    <span className="conv-queue-item__name">{item.name}</span>
                    <span className="conv-queue-item__ext">.{item.ext} → PDF</span>
                    {item.status === 'converting' && <span className="ed-save-spinner" style={{ width: 14, height: 14 }} />}
                    {item.status === 'done' && (
                      <span className="conv-queue-item__status conv-queue-item__status--done">Готово</span>
                    )}
                    {item.status === 'error' && (
                      <>
                        <span className="conv-queue-item__status conv-queue-item__status--error" title={item.errorMsg}>Помилка</span>
                        <button className="conv-rm-btn" onClick={() => setConversionQueue((prev) => prev.filter((q) => q.id !== item.id))}>×</button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* File list */}
            {files.length > 0 && (
              <>
                {hasErrors && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div className="validation-error-banner" style={{ flex: 1, margin: 0 }}>
                      ⚠ Виявлено пошкоджені файли. Видаліть їх перед об'єднанням.
                    </div>
                    <button className="btn-remove-errors" onClick={ctxRemoveErrors}>
                      Видалити пошкоджені ({errorCount})
                    </button>
                  </div>
                )}

                {files.length > 1 && (
                  <div className="sort-bar">
                    <div className="sort-bar-left">
                      <div className="view-toggle">
                        <button
                          type="button"
                          className={`view-toggle-btn${viewMode === 'grid' ? ' active' : ''}`}
                          onClick={() => handleViewMode('grid')}
                          title="Сітка"
                          aria-label="Відображення сіткою"
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3" y="3" width="7" height="7" rx="1.5"/>
                            <rect x="14" y="3" width="7" height="7" rx="1.5"/>
                            <rect x="3" y="14" width="7" height="7" rx="1.5"/>
                            <rect x="14" y="14" width="7" height="7" rx="1.5"/>
                          </svg>
                        </button>
                        <button
                          type="button"
                          className={`view-toggle-btn${viewMode === 'list' ? ' active' : ''}`}
                          onClick={() => handleViewMode('list')}
                          title="Список"
                          aria-label="Відображення списком"
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="4" y1="6" x2="20" y2="6"/>
                            <line x1="4" y1="12" x2="20" y2="12"/>
                            <line x1="4" y1="18" x2="20" y2="18"/>
                          </svg>
                        </button>
                      </div>
                      <span className="sort-label">Порядок:</span>
                      <div className="sort-btns">
                        <button className={`sort-btn${sortBy === 'manual' ? ' active' : ''}`} onClick={() => handleSort('manual')}>Вручну</button>
                        <button className={`sort-btn${sortBy.startsWith('name') ? ' active' : ''}`} onClick={() => handleSort(sortBy === 'name-asc' ? 'name-desc' : 'name-asc')}>
                          Назва {sortBy === 'name-asc' ? 'A→Z' : sortBy === 'name-desc' ? 'Z→A' : 'A→Z'}
                        </button>
                        <button className={`sort-btn${sortBy.startsWith('size') ? ' active' : ''}`} onClick={() => handleSort(sortBy === 'size-asc' ? 'size-desc' : 'size-asc')}>
                          Розмір {sortBy === 'size-asc' ? '↑' : sortBy === 'size-desc' ? '↓' : ''}
                        </button>
                        <button className={`sort-btn${sortBy.startsWith('date') ? ' active' : ''}`} onClick={() => handleSort(sortBy === 'date-asc' ? 'date-desc' : 'date-asc')}>
                          Дата {sortBy === 'date-asc' ? '↑' : sortBy === 'date-desc' ? '↓' : ''}
                        </button>
                      </div>
                    </div>
                    <button className={`sort-save-btn${orderSaved ? ' saved' : ''}`} onClick={handleSaveOrder}>
                      {orderSaved ? '✓ Збережено' : 'Зберегти порядок'}
                    </button>
                  </div>
                )}

                <FileList
                  files={files}
                  onReorder={handleReorder}
                  onRemove={handleRemoveFile}
                  disabled={isProcessing}
                  isPageMode={mergeMode === 'pages'}
                  pageSelection={pageSelection}
                  onPageSelectionChange={handlePageSelectionChange}
                  onPageCountLoaded={handlePageCountLoaded}
                  validationMap={validationMap}
                  viewMode={viewMode}
                  onAddMore={() => dropZoneRef.current?.openPicker()}
                />

                {mergeMode === 'pages' && (
                  <FinalPageOrder
                    items={finalPageOrder}
                    files={files}
                    onReorder={handleFinalReorder}
                    onRemovePage={handleRemoveFromFinalOrder}
                    onReset={handleResetFinalOrder}
                    pageRotations={pageRotations}
                    onRotatePage={handleRotatePage}
                  />
                )}
              </>
            )}

          </div>
        </div>

        {/* Post-action */}
        {result && status === STATUS.DONE && (
          <div className="card-section">
            <PostActionBlock
              onGoHome={() => setTool('home')}
              getResultFile={getMergeResultFile}
              resultInfo={{
                name: `${outputName.trim()}.pdf`,
                size: result.output_size || 0,
                sourceLabel: "Об'єднання",
              }}
            />
          </div>
        )}

        {/* PDF preview modal */}
        {mergePreviewItem && (
          <FilePreviewModal
            src={mergePreviewItem}
            onClose={() => setMergePreviewItem(null)}
          />
        )}

        {/* Error */}
        {error && (
          <div className="error-block">
            <span className="error-block-icon">⚠️</span>
            <span className="error-block-text">{error}</span>
            <button className="error-block-close" onClick={() => setError(null)}>×</button>
          </div>
        )}

      </div>}

      {/* ── Toast notifications ────────────────────────────────────────────── */}
      {toasts.length > 0 && (
        <div className="toast-container">
          {toasts.map(t => (
            <div key={t.id} className={`toast toast-${t.type}`}>
              <span>{t.message}</span>
              <button className="toast-close" onClick={() => dismissToast(t.id)}>×</button>
            </div>
          ))}
        </div>
      )}

    </div>

    {/* ── Tool-switch guard modal ─────────────────────────────────────────── */}
    <ToolSwitchModal
      isOpen={showSwitchModal}
      fileCount={
        ctxFiles.length > 0
          ? ctxFiles.length
          : (pendingToolState?.fileCount || 0)
      }
      fromToolLabel={TOOL_LABELS[tool] || tool}
      toToolLabel={TOOL_LABELS[pendingToolSwitch] || pendingToolSwitch || ''}
      onContinue={handleSwitchContinue}
      onFresh={handleSwitchFresh}
      onCancel={handleSwitchCancel}
    />


    {/* ── Hotkeys cheat sheet ─────────────────────────────────────────────── */}
    <HotkeysCheatSheet open={cheatSheetOpen} onClose={() => setCheatSheetOpen(false)} />

    </div>
  )
}

function App() {
  return (
    <PdfFilesProvider>
      <AppContent />
    </PdfFilesProvider>
  )
}

export default App
