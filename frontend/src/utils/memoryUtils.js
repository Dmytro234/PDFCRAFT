export function getAvailableMemoryMB() {
  if (typeof performance !== 'undefined' && performance.memory) {
    const { jsHeapSizeLimit, usedJSHeapSize } = performance.memory
    return (jsHeapSizeLimit - usedJSHeapSize) / 1024 / 1024
  }
  return null
}

export function computeFilesStats(files) {
  const totalBytes = files.reduce((s, f) => s + (f.size || 0), 0)
  const totalCount = files.length
  const totalMB    = totalBytes / 1024 / 1024
  return { totalBytes, totalCount, totalMB }
}

export function checkLimits(stats, limits) {
  const { totalMB, totalCount } = stats
  const limitMB    = limits.MAX_TOTAL_SIZE_MB
  const limitCount = limits.MAX_FILES_COUNT
  const softMB     = limitMB * limits.SOFT_LIMIT_RATIO
  const softCount  = limitCount * limits.SOFT_LIMIT_RATIO

  if (totalMB > limitMB || totalCount > limitCount) {
    return { status: 'hard', totalMB, totalCount, limitMB, limitCount }
  }
  if (totalMB > softMB || totalCount > softCount) {
    return { status: 'soft', totalMB, totalCount, limitMB, limitCount }
  }
  return { status: 'ok', totalMB, totalCount, limitMB, limitCount }
}

export function computeExcess(stats, limits) {
  const { totalBytes, totalCount, totalMB } = stats
  const limitMB = limits.MAX_TOTAL_SIZE_MB
  const limitCount = limits.MAX_FILES_COUNT

  const excessMB    = Math.max(0, totalMB - limitMB)
  const avgFileMB   = totalCount > 0 ? totalMB / totalCount : 0
  const removeByMB  = avgFileMB > 0 ? Math.ceil(excessMB / avgFileMB) : 0
  const removeByCount = Math.max(0, totalCount - limitCount)
  const removeCount = Math.max(removeByMB, removeByCount)
  const removeMB    = Math.round(removeCount * avgFileMB)

  return { removeCount, removeMB }
}
