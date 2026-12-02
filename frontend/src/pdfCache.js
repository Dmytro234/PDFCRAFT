/**
 * Module-level PDF document cache.
 * Prevents loading the same File multiple times across components
 * (PageSelector thumbnails + FinalPageOrder thumbnails share the same PDFDocumentProxy).
 */
import * as pdfjsLib from 'pdfjs-dist'

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).href

// localId → Promise<PDFDocumentProxy>
const docCache = new Map()
const MAX_CACHED_DOCS = 10   // evict oldest entry when limit is exceeded

/**
 * Returns a cached PDFDocumentProxy for the given file.
 * Loads from the File object on first access.
 * Evicts the oldest entry when the cache exceeds MAX_CACHED_DOCS.
 */
export async function getCachedPdfDoc(localId, fileObj) {
  if (!docCache.has(localId)) {
    // Evict oldest entry if at capacity
    if (docCache.size >= MAX_CACHED_DOCS) {
      const oldestKey = docCache.keys().next().value
      docCache.delete(oldestKey)
    }
    docCache.set(
      localId,
      fileObj.arrayBuffer().then((buf) => pdfjsLib.getDocument({ data: buf }).promise),
    )
  } else {
    // Refresh insertion order (LRU-style: move to end)
    const entry = docCache.get(localId)
    docCache.delete(localId)
    docCache.set(localId, entry)
  }
  return docCache.get(localId)
}

/**
 * Removes the cached entry (call when a file is removed from the list).
 */
export function evictCachedPdfDoc(localId) {
  docCache.delete(localId)
}

export { pdfjsLib }
