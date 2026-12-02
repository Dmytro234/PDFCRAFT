const isMobile =
  typeof window !== 'undefined' &&
  (/Android|iPhone|iPad/i.test(navigator.userAgent) ||
    window.matchMedia('(max-width: 768px)').matches)

export const DESKTOP_LIMITS = {
  MAX_TOTAL_SIZE_MB: 3000,
  MAX_FILES_COUNT:   40000,
  // Matches MAX_TOTAL_SIZE_MB so a full batch always fits in a single ZIP
  // instead of being forced into "_частина_N" pieces.
  ZIP_CHUNK_SIZE_MB: 3000,
  SOFT_LIMIT_RATIO:  0.8,
}

export const MOBILE_LIMITS = {
  MAX_TOTAL_SIZE_MB: 3000,
  MAX_FILES_COUNT:   40000,
  ZIP_CHUNK_SIZE_MB: 3000,
  SOFT_LIMIT_RATIO:  0.8,
}

export const LIMITS = isMobile ? MOBILE_LIMITS : DESKTOP_LIMITS
