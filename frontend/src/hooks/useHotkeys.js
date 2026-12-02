import { useEffect, useRef } from 'react'

const INPUT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

// Detect Mac for meta ↔ ctrl aliasing
const IS_MAC = typeof navigator !== 'undefined' &&
  (navigator.platform?.includes('Mac') || navigator.userAgent?.includes('Mac'))

/**
 * Normalise a key combo string to lowercase canonical form.
 * e.g. 'Ctrl+Enter' → 'ctrl+enter', 'Alt+ArrowRight' → 'alt+arrowright'
 */
function normalise(combo) {
  return combo.toLowerCase().trim()
}

/**
 * Build a canonical key string from a KeyboardEvent.
 * On Mac, meta is treated as an alias for ctrl (and vice-versa where relevant).
 */
function eventKey(e) {
  const parts = []
  if (e.ctrlKey  || (IS_MAC && e.metaKey))  parts.push('ctrl')
  if (e.altKey)   parts.push('alt')
  if (e.shiftKey) parts.push('shift')

  const key = e.key.toLowerCase()
  // Avoid duplicating modifier keys themselves
  if (!['control', 'alt', 'shift', 'meta'].includes(key)) {
    parts.push(key)
  }
  return parts.join('+')
}

/**
 * useHotkeys(keyMap, options)
 *
 * @param {Record<string, (e: KeyboardEvent) => void>} keyMap
 *   Object mapping combo strings to handler functions.
 *   e.g. { 'ctrl+enter': handleSubmit, 'alt+1': goToMerge }
 *
 * @param {object} [options]
 * @param {boolean} [options.enabled=true]  - Disable the hook entirely when false.
 * @param {boolean} [options.preventDefault=true] - Call e.preventDefault() on match.
 * @param {boolean} [options.allowInInputs=false]  - If true, fire even when an input is focused.
 */
export function useHotkeys(keyMap, {
  enabled = true,
  preventDefault = true,
  allowInInputs = false,
} = {}) {
  // Keep a ref so we never need to re-attach the listener when handlers change
  const mapRef = useRef(keyMap)
  useEffect(() => { mapRef.current = keyMap })

  useEffect(() => {
    if (!enabled) return

    const handler = (e) => {
      // Skip events from input elements unless explicitly allowed
      if (!allowInInputs && INPUT_TAGS.has(e.target?.tagName)) return

      const combo = eventKey(e)
      const fn = mapRef.current[combo]
      if (!fn) return

      if (preventDefault) e.preventDefault()
      fn(e)
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [enabled, preventDefault, allowInInputs])
}
