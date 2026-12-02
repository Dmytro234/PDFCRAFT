// historyService — singleton store for "Історія дій" (action history)
// Persists to localStorage, caps at MAX_ENTRIES (FIFO), and runs a daily
// auto-cleanup at 21:00 local time.

const STORAGE_KEY      = 'pdfcraft_history'
const LAST_CLEANUP_KEY = 'pdfcraft_last_cleanup'
const MAX_ENTRIES      = 200
const CLEANUP_HOUR     = 21 // 21:00

function makeId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return 'h_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10)
}

function readEntries() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeEntries(entries) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entries))
  } catch {
    /* storage full / unavailable — ignore */
  }
}

function isSameLocalDay(aIso, b) {
  if (!aIso) return false
  const a = new Date(aIso)
  return a.getFullYear() === b.getFullYear()
      && a.getMonth()    === b.getMonth()
      && a.getDate()     === b.getDate()
}

class HistoryService {
  constructor() {
    this._entries   = readEntries()
    this._listeners = new Set()
    this._toastFn   = null   // registered by App / a top-level component
    this._timeoutId = null
  }

  // ── Subscription (for useHistory hook) ──────────────────────────────────
  subscribe(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }

  _emit() {
    for (const fn of this._listeners) fn(this._entries)
  }

  // ── Toast hookup ─────────────────────────────────────────────────────────
  registerToast(fn) {
    this._toastFn = fn
  }

  _toast(message, type = 'success') {
    if (this._toastFn) this._toastFn(message, type)
  }

  // ── Public API ───────────────────────────────────────────────────────────
  getAll() {
    return this._entries
  }

  addEntry(partial) {
    const entry = {
      id:        makeId(),
      timestamp: Date.now(),
      tool:      partial.tool,
      files:     partial.files || [],
      result:    partial.result || { status: 'success' },
      settings:  partial.settings,
    }
    let next = [entry, ...this._entries]
    if (next.length > MAX_ENTRIES) next = next.slice(0, MAX_ENTRIES)
    this._entries = next
    writeEntries(this._entries)
    this._emit()
    return entry
  }

  removeEntry(id) {
    this._entries = this._entries.filter(e => e.id !== id)
    writeEntries(this._entries)
    this._emit()
  }

  clearAll() {
    this._entries = []
    writeEntries(this._entries)
    this._emit()
  }

  // ── Daily auto-cleanup at 21:00 ──────────────────────────────────────────
  checkScheduledCleanup() {
    const lastCleanup = localStorage.getItem(LAST_CLEANUP_KEY)
    const now = new Date()
    const todayAt21 = new Date()
    todayAt21.setHours(CLEANUP_HOUR, 0, 0, 0)

    // If today's 21:00 has already passed and we haven't cleaned since, a
    // cleanup was missed (tab wasn't open at 21:00) — catch up immediately
    // instead of silently waiting for tomorrow's timer.
    const missedToday = now >= todayAt21 && !isSameLocalDay(lastCleanup, now)
    if (missedToday) {
      this.performCleanup() // wipes now and reschedules for tomorrow's 21:00
    } else {
      this.scheduleCleanupAt2100()
    }
  }

  scheduleCleanupAt2100() {
    if (this._timeoutId != null) {
      clearTimeout(this._timeoutId)
      this._timeoutId = null
    }
    const now    = new Date()
    const target = new Date()
    target.setHours(CLEANUP_HOUR, 0, 0, 0)
    if (now >= target) target.setDate(target.getDate() + 1)
    const msUntil = target.getTime() - now.getTime()

    this._timeoutId = setTimeout(() => this.performCleanup(), msUntil)
    return this._timeoutId
  }

  performCleanup() {
    this._entries = []
    writeEntries(this._entries)
    localStorage.setItem(LAST_CLEANUP_KEY, new Date().toISOString())
    this._emit()
    this._toast('Історію очищено автоматично (щоденне очищення)', 'success')
    this.scheduleCleanupAt2100()
  }

  // Returns ms remaining until the next 21:00 cleanup (for the live countdown)
  msUntilNextCleanup() {
    const now    = new Date()
    const target = new Date()
    target.setHours(CLEANUP_HOUR, 0, 0, 0)
    if (now >= target) target.setDate(target.getDate() + 1)
    return Math.max(0, target.getTime() - now.getTime())
  }

  destroy() {
    if (this._timeoutId != null) {
      clearTimeout(this._timeoutId)
      this._timeoutId = null
    }
  }
}

export const historyService = new HistoryService()

// Tool name → Ukrainian display label
// Keys mirror App.jsx's `tool` state values so every tool can log consistently.
export const TOOL_LABELS = {
  merge:     "Об'єднання PDF",
  split:     'Розділення PDF',
  compress:  'Стиснення PDF',
  converter: 'Конвертація PDF',
  pages:     'Робота зі сторінками',
  pagenums:  'Нумерація сторінок',
  edit:      'Редагування PDF',
  search:    'Пошук тексту в PDF',
  renameid:  'Перейменування / ID',
  autorename: 'Авто-перейменування',
  eml2pdf:   'EML → PDF',
  attach:    'Додати файл до кожного',
  enhance:   'Покращення якості PDF',
  classify:  'Класифікація документів',
  protect:   'Захист паролем PDF',
}
