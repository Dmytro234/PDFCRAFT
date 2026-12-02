/**
 * Shared utility functions used across PDF tool components.
 */

/**
 * Format a byte count into a human-readable string.
 * Returns '—' for falsy / zero values.
 */
export function formatSize(bytes) {
  if (!bytes)              return '—'
  if (bytes < 1024)        return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

/**
 * Trigger a browser download for an in-memory PDF byte array.
 * The object URL is revoked automatically after 1.5 s.
 */
export function triggerDownload(bytes, filename, mimeType = 'application/pdf') {
  const blob = new Blob([bytes], { type: mimeType })
  const url  = URL.createObjectURL(blob)
  const a    = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

/**
 * Parse a page-range string like "1-5, 8, 12-15" into a sorted array of
 * 1-indexed page numbers, clamped to [1, total]. Unparseable parts are
 * silently skipped rather than throwing, since this runs on every keystroke.
 */
export function parseRanges(str, total) {
  const pages = new Set()
  str.split(',').forEach((part) => {
    const m = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/)
    if (!m) return
    const from = parseInt(m[1])
    const to   = m[2] ? parseInt(m[2]) : from
    for (let i = Math.max(1, from); i <= Math.min(total, to); i++) pages.add(i)
  })
  return [...pages].sort((a, b) => a - b)
}
