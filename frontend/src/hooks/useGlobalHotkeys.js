import { useCallback } from 'react'
import { useHotkeys } from './useHotkeys'
import { TOOLS } from '../config/toolsConfig'

// Legacy Alt+0…Alt+9 assignment — kept stable so existing muscle memory
// doesn't break as tools get added.
const LEGACY_TOOL_BY_DIGIT = [
  'home',       // Alt+0
  'merge',      // Alt+1
  'split',      // Alt+2
  'pages',      // Alt+3
  'compress',   // Alt+4
  'converter',  // Alt+5
  'pagenums',   // Alt+6
  'edit',       // Alt+7
  'search',     // Alt+8
  'renameid',   // Alt+9
]

// Any tool present in toolsConfig.js but not covered by the legacy digit
// list automatically gets an Alt+Shift+N shortcut (in config order), so
// newly added tools get a hotkey without touching this file.
const EXTRA_TOOLS = TOOLS
  .map(t => t.id)
  .filter(id => !LEGACY_TOOL_BY_DIGIT.includes(id))

// Full navigable order for Alt+Arrow cycling: legacy order first, then
// any newly added tools appended at the end.
const TOOL_CYCLE_ORDER = [...LEGACY_TOOL_BY_DIGIT.slice(1), ...EXTRA_TOOLS]

/**
 * useGlobalHotkeys — mount in AppContent.
 *
 * @param {object} params
 * @param {string}   params.tool              - current active tool id
 * @param {function} params.requestToolSwitch - (toolId) => void
 * @param {function} params.toggleTheme       - () => void
 * @param {function} params.toggleSidebar     - () => void — collapse/expand sidebar
 * @param {function} params.openCheatSheet    - () => void
 * @param {function} params.openFilePicker    - () => void — trigger <input type="file">
 * @param {function} params.triggerProcess    - () => void — Ctrl+Enter: run processing
 * @param {function} params.cancelProcess     - () => void — Esc: cancel processing
 * @param {function} params.downloadResult    - () => void — Ctrl+S
 * @param {function} params.downloadAll       - () => void — Ctrl+Shift+S
 * @param {function} params.resetTool         - () => void — Ctrl+R
 * @param {boolean}  params.hasFiles          - guard for Ctrl+R browser-reload prevention
 */
export function useGlobalHotkeys({
  tool,
  requestToolSwitch,
  toggleTheme,
  toggleSidebar,
  openCheatSheet,
  openFilePicker,
  triggerProcess,
  cancelProcess,
  downloadResult,
  downloadAll,
  resetTool,
  hasFiles,
}) {
  // Navigate to next/prev tool (skipping 'home')
  const navigateTool = useCallback((dir) => {
    const tools = TOOL_CYCLE_ORDER
    const idx = tools.indexOf(tool)
    if (idx === -1) {
      requestToolSwitch(dir > 0 ? tools[0] : tools[tools.length - 1])
    } else {
      const next = (idx + dir + tools.length) % tools.length
      requestToolSwitch(tools[next])
    }
  }, [tool, requestToolSwitch])

  // Build Alt+digit and Alt+Shift+digit tool-switch shortcuts dynamically
  const digitHotkeys = {}
  LEGACY_TOOL_BY_DIGIT.forEach((id, i) => {
    digitHotkeys[`alt+${i}`] = () => requestToolSwitch(id)
  })
  EXTRA_TOOLS.forEach((id, i) => {
    digitHotkeys[`alt+shift+${i + 1}`] = () => requestToolSwitch(id)
  })

  useHotkeys({
    // ── Tool navigation: Alt+0…Alt+9, Alt+Shift+1…N for newer tools ───────
    ...digitHotkeys,

    // ── Alt+Arrow: prev/next tool ──────────────────────────────────────────
    'alt+arrowright': () => navigateTool(+1),
    'alt+arrowleft':  () => navigateTool(-1),

    // ── Files ──────────────────────────────────────────────────────────────
    'ctrl+o': openFilePicker,

    // ── Actions ───────────────────────────────────────────────────────────
    'ctrl+enter': triggerProcess,
    'ctrl+s':     downloadResult,
    'ctrl+shift+s': downloadAll,
    'ctrl+r': (e) => {
      // Only intercept browser reload if there are active files
      if (hasFiles) {
        e.preventDefault()
        resetTool?.()
      }
    },

    // ── Interface ─────────────────────────────────────────────────────────
    'ctrl+shift+t': toggleTheme,
    'ctrl+b':       toggleSidebar,
    '?':            openCheatSheet,

    // ── Ctrl+F → redirect to PDF Search ───────────────────────────────────
    'ctrl+f': () => requestToolSwitch('search'),
  }, { preventDefault: false }) // we call preventDefault selectively per handler
}
