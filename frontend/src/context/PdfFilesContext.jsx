
import { createContext, useCallback, useContext, useState } from 'react'
import { validatePdf } from '../utils/validatePdf'
import { LIMITS } from '../config/limits'

// pendingToolState: { toolKey: string, fileCount: number, isDone: boolean } | null
// Tools call reportToolState to signal their file/processing state to App.jsx

function makeId() {
  return Math.random().toString(36).slice(2, 10)
}

// ─── Context ──────────────────────────────────────────────────────────────────
// Normalized file shape: { id, file, name, size, validation }
// validation: { status: 'validating'|'ok'|'warning'|'error', message: string|null }

export const PdfFilesContext = createContext(null)

export function PdfFilesProvider({ children }) {
  const [files,            setFiles]            = useState([])
  const [toasts,           setToasts]           = useState([])   // { id, message, type }
  const [pendingToolState, setPendingToolState] = useState(null) // { toolKey, fileCount, isDone }

  // ── Toast helpers ────────────────────────────────────────────────────────

  const showToast = useCallback((message, type = 'error') => {
    const id = makeId()
    setToasts(prev => [...prev, { id, message, type }])
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 5000)
  }, [])
  

  const dismissToast = useCallback((id) => {
    setToasts(prev => prev.filter(t => t.id !== id))
  }, [])

  // ── File management ──────────────────────────────────────────────────────

  const addFiles = useCallback((rawFiles) => {
    const pdfs = Array.from(rawFiles).filter(
      f => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')
    )
    if (pdfs.length === 0) return

    // Create entries (skip exact duplicates by file object reference), enforcing
    // the session storage cap (LIMITS.MAX_TOTAL_SIZE_MB) and file-count cap here —
    // this is the single shared intake point every tool's uploads funnel through,
    // so this is the only place that can actually stop the total from growing
    // past the limit shown in the sidebar (which was previously a display only).
    const entries = []
    let skippedForSize  = 0
    let skippedForCount = 0
    setFiles(prev => {
      const toAdd = pdfs.filter(f => !prev.some(p => p.file === f))

      const maxBytes = LIMITS.MAX_TOTAL_SIZE_MB * 1024 * 1024
      let usedBytes  = prev.reduce((s, f) => s + (f.size || 0), 0)
      let usedCount  = prev.length

      const accepted = []
      for (const f of toAdd) {
        if (usedCount + 1 > LIMITS.MAX_FILES_COUNT) { skippedForCount++; continue }
        if (usedBytes + f.size > maxBytes)          { skippedForSize++;  continue }
        accepted.push(f)
        usedBytes += f.size
        usedCount += 1
      }

      const newEntries = accepted.map(f => ({
        id:         makeId(),
        file:       f,
        name:       f.name,
        size:       f.size,
        validation: { status: 'validating', message: null },
      }))
      entries.push(...newEntries)
      return [...prev, ...newEntries]
    })

    if (skippedForSize > 0) {
      showToast(`Перевищено ліміт сховища сесії (${LIMITS.MAX_TOTAL_SIZE_MB} МБ) — не додано ${skippedForSize} файл(ів)`)
    }
    if (skippedForCount > 0) {
      showToast(`Перевищено ліміт кількості файлів (${LIMITS.MAX_FILES_COUNT}) — не додано ${skippedForCount} файл(ів)`)
    }

    // Validate asynchronously after state update
    setTimeout(() => {
      entries.forEach(entry => {
        validatePdf(entry.file).then(result => {
          setFiles(prev => prev.map(f => f.id === entry.id ? { ...f, validation: result } : f))
          if (result.status === 'error') {
            showToast(`Пошкоджений файл: ${entry.name}`)
          }
        })
      })
    }, 0)
  }, [showToast])

  const removeFile = useCallback((id) => {
    setFiles(prev => prev.filter(f => f.id !== id))
  }, [])

  const removeErrorFiles = useCallback(() => {
    setFiles(prev => prev.filter(f => f.validation.status !== 'error'))
  }, [])

  // Server rejected a file only at upload time (e.g. merge submission) — mark
  // the matching entry as errored so its card lights up red too, not just a toast
  const markFileError = useCallback((name, message) => {
    setFiles(prev => prev.map(f =>
      f.name === name ? { ...f, validation: { status: 'error', message } } : f
    ))
  }, [])

  const clearFiles = useCallback(() => setFiles([]), [])

  const reportToolState = useCallback((toolKey, fileCount, isDone) => {
    setPendingToolState(toolKey && fileCount > 0 ? { toolKey, fileCount, isDone } : null)
  }, [])

  const reorderFiles = useCallback((ids) => {
    setFiles(prev => {
      const map = new Map(prev.map(f => [f.id, f]))
      return ids.map(id => map.get(id)).filter(Boolean)
    })
  }, [])

  // Look up validation by File object reference (for tools that hold their own File ref)
  const getFileValidation = useCallback((fileObj) => {
    return files.find(f => f.file === fileObj)?.validation ?? null
  }, [files])

  return (
    <PdfFilesContext.Provider value={{
      files,
      addFiles,
      removeFile,
      removeErrorFiles,
      markFileError,
      clearFiles,
      reorderFiles,
      getFileValidation,
      toasts,
      showToast,
      dismissToast,
      pendingToolState,
      reportToolState,
    }}>
      {children}
    </PdfFilesContext.Provider>
  )
}

export function usePdfFiles() {
  return useContext(PdfFilesContext)
}
