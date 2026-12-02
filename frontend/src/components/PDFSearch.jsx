import React, {
  useState, useCallback, useRef, useEffect, memo
} from 'react'
import { pdfjsLib } from '../pdfCache'
import FileDropZone from './FileDropZone'
import ProgressBar from './ProgressBar'
import PostActionBlock from './PostActionBlock'
import { usePdfFiles } from '../context/PdfFilesContext'
import { historyService } from '../historyService'

// ─── constants ───────────────────────────────────────────────────────────────
const MAX_MATCHES = 20
const CONTEXT_LEN = 60
const OCR_LANGS   = 'ukr+eng'   // Tesseract language pack

// ─── helpers ─────────────────────────────────────────────────────────────────

function findInText(text, query, caseSensitive) {
  if (!text || !query) return []
  const hay = caseSensitive ? text  : text.toLowerCase()
  const ndl = caseSensitive ? query : query.toLowerCase()
  const out = []
  let pos = 0
  while (out.length < MAX_MATCHES) {
    const idx = hay.indexOf(ndl, pos)
    if (idx === -1) break
    out.push({
      matchText: text.slice(idx, idx + query.length),
      before:    text.slice(Math.max(0, idx - CONTEXT_LEN), idx),
      after:     text.slice(idx + query.length, Math.min(text.length, idx + query.length + CONTEXT_LEN)),
      start:     idx,
    })
    pos = idx + query.length || pos + 1
  }
  return out
}

/** Render a PDF page to an off-screen canvas and return it (for OCR). */
async function renderPageToCanvas(page, scale = 2) {
  const viewport = page.getViewport({ scale })
  const canvas   = document.createElement('canvas')
  canvas.width   = viewport.width
  canvas.height  = viewport.height
  await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise
  return canvas
}

/**
 * Search one PDF for an array of terms.
 * If a page has no native text layer and doOcr=true, OCR is applied via Tesseract.js.
 *
 * @param {File}     file
 * @param {string[]} terms
 * @param {boolean}  caseSensitive
 * @param {boolean}  doOcr
 * @param {Function} onOcrProgress   (currentPage, totalPages) => void
 * @param {{ current: boolean }} abortRef
 */
async function searchPdf(file, terms, caseSensitive, doOcr, onOcrProgress, abortRef) {
  const buf = await file.arrayBuffer()
  const pdf = await pdfjsLib.getDocument({ data: buf }).promise
  const matches  = []
  let hasText    = false
  let capped     = false
  let isScanned  = false
  let tWorker    = null   // lazy-init Tesseract worker

  for (let p = 1; p <= pdf.numPages; p++) {
    if (abortRef?.current) break
    if (capped) break

    const page    = await pdf.getPage(p)
    const content = await page.getTextContent()
    const text    = content.items.map(i => i.str ?? '').join('')

    if (text.trim()) {
      // ── Native text layer ──────────────────────────────────────────────────
      hasText = true
      for (const term of terms) {
        for (const m of findInText(text, term, caseSensitive)) {
          if (matches.length >= MAX_MATCHES) { capped = true; break }
          matches.push({ page: p, term, via: 'native', ...m })
        }
        if (capped) break
      }
    } else if (doOcr) {
      // ── Scanned page — run OCR ─────────────────────────────────────────────
      isScanned = true
      onOcrProgress?.(p, pdf.numPages)

      // Lazy-init the Tesseract worker (once per PDF)
      if (!tWorker) {
        const { createWorker } = await import('tesseract.js')
        tWorker = await createWorker(OCR_LANGS)
      }

      const canvas = await renderPageToCanvas(page, 2)
      const { data: { text: ocrText } } = await tWorker.recognize(canvas)

      if (ocrText.trim()) {
        for (const term of terms) {
          for (const m of findInText(ocrText, term, caseSensitive)) {
            if (matches.length >= MAX_MATCHES) { capped = true; break }
            matches.push({ page: p, term, via: 'ocr', ...m })
          }
          if (capped) break
        }
      }
    }
  }

  if (tWorker) await tWorker.terminate()

  return { matches, hasText, capped, isScanned }
}

// ─── PagePreview ─────────────────────────────────────────────────────────────
const PagePreview = memo(function PagePreview({
  fileEntry, pageNum, terms, caseSensitive, onClose,
}) {
  const canvasRef         = useRef(null)
  const [ready, setReady] = useState(false)
  const [err,   setErr]   = useState(null)

  useEffect(() => {
    let dead = false
    setReady(false); setErr(null)

    ;(async () => {
      try {
        const buf      = await fileEntry.file.arrayBuffer()
        const pdf      = await pdfjsLib.getDocument({ data: buf }).promise
        const page     = await pdf.getPage(pageNum)
        const scale    = 1.5
        const viewport = page.getViewport({ scale })
        const canvas   = canvasRef.current
        if (!canvas || dead) return

        canvas.width  = viewport.width
        canvas.height = viewport.height
        const ctx = canvas.getContext('2d')
        await page.render({ canvasContext: ctx, viewport }).promise
        if (dead) return

        // Highlight all terms on the page
        const content    = await page.getTextContent()
        let   fullText   = ''
        const boundaries = []
        for (const item of content.items) {
          if (!item.str) continue
          boundaries.push({ item, start: fullText.length, end: fullText.length + item.str.length })
          fullText += item.str
        }

        ctx.save()
        ctx.fillStyle = 'rgba(29,158,117,0.35)'

        for (const term of terms) {
          const hay = caseSensitive ? fullText : fullText.toLowerCase()
          const ndl = caseSensitive ? term     : term.toLowerCase()
          let pos = 0
          while (pos < hay.length) {
            const idx = hay.indexOf(ndl, pos)
            if (idx === -1) break
            const matchEnd = idx + ndl.length
            for (const b of boundaries) {
              if (b.end <= idx || b.start >= matchEnd) continue
              const t = pdfjsLib.Util.transform(viewport.transform, b.item.transform)
              ctx.fillRect(t[4], t[5] - Math.max(b.item.height * scale, 10),
                           Math.max(b.item.width * scale, 6), Math.max(b.item.height * scale, 10))
            }
            pos = matchEnd || pos + 1
          }
        }
        ctx.restore()
        if (!dead) setReady(true)
      } catch (e) {
        if (!dead) setErr(e.message || 'Не вдалося рендерити сторінку')
      }
    })()

    return () => { dead = true }
  }, [fileEntry, pageNum, terms, caseSensitive])

  return (
    <div className="srch-preview-backdrop" onClick={e => e.target === e.currentTarget && onClose()}>
      <div className="srch-preview-panel">
        <div className="srch-preview-bar">
          <span className="srch-preview-title">
            <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M2 2h7l3 3v7H2V2z" strokeLinejoin="round"/>
            </svg>
            {fileEntry.name} — стор. {pageNum}
          </span>
          <button className="srch-preview-close" onClick={onClose} aria-label="Закрити">×</button>
        </div>
        <div className="srch-preview-body">
          {!ready && !err && (
            <div className="srch-preview-spinner">
              <span className="ed-save-spinner" style={{ width: 22, height: 22 }} />
              <span>Рендеринг…</span>
            </div>
          )}
          {err && <div className="srch-preview-err">{err}</div>}
          <canvas ref={canvasRef} className="srch-preview-canvas"
            style={{ display: ready ? 'block' : 'none' }} />
        </div>
      </div>
    </div>
  )
})

// ─── ResultCard ───────────────────────────────────────────────────────────────
const ResultCard = memo(function ResultCard({ result, onPreview }) {
  const [open, setOpen] = useState(true)

  if (result.error) {
    return (
      <div className="srch-err-card">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round">
          <circle cx="12" cy="12" r="10"/>
          <line x1="12" y1="8" x2="12" y2="12"/>
          <circle cx="12" cy="16" r=".5" fill="currentColor"/>
        </svg>
        <strong>{result.name}</strong>: {result.error}
      </div>
    )
  }
  if (result.matchCount === 0) return null

  const ocrCount = result.matches.filter(m => m.via === 'ocr').length
  const hasOcr   = ocrCount > 0

  return (
    <div className="srch-result-card">
      <button className="srch-result-header" onClick={() => setOpen(o => !o)}>
        <span className="srch-result-name">
          <svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="M2 2h7l3 3v7H2V2z" strokeLinejoin="round"/>
          </svg>
          {result.name}
        </span>
        <span className="srch-count-badge">
          {result.capped ? '20+' : result.matchCount}&nbsp;
          {result.matchCount === 1 ? 'збіг' : result.matchCount < 5 ? 'збіги' : 'збігів'}
        </span>
        {hasOcr && (
          <span className="srch-ocr-badge srch-ocr-badge--header" title="Частину результатів знайдено через OCR">
            OCR
          </span>
        )}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2" strokeLinecap="round"
          style={{ transform: open ? 'rotate(180deg)' : '', transition: 'transform 0.2s' }}>
          <polyline points="6 9 12 15 18 9"/>
        </svg>
      </button>

      {open && (
        <div className="srch-match-list">
          {result.matches.map((m, i) => (
            <button key={i} className="srch-match-item"
              onClick={() => onPreview(result.fileEntry, m.page)}
              title={`Переглянути стор. ${m.page}`}>
              <span className="srch-match-page">стор. {m.page}</span>
              {m.via === 'ocr' && (
                <span className="srch-ocr-badge" title="Розпізнано через OCR">OCR</span>
              )}
              {m.term && m.term !== result.matches[i - 1]?.term && (
                <span className="srch-match-term">«{m.term}»</span>
              )}
              <span className="srch-match-ctx">
                <span className="srch-match-before">{m.before}</span>
                <mark className="srch-match-mark">{m.matchText}</mark>
                <span className="srch-match-after">{m.after}</span>
              </span>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                className="srch-match-peek">
                <circle cx="11" cy="11" r="8"/>
                <line x1="21" y1="21" x2="16.65" y2="16.65"/>
              </svg>
            </button>
          ))}
          {result.capped && <div className="srch-capped">Показано перші 20 збігів</div>}
        </div>
      )}
    </div>
  )
})

// ─── PDFSearch — main component ───────────────────────────────────────────────
export default function PDFSearch({ onSwitchTool }) {
  const { files: ctxFiles, reportToolState } = usePdfFiles() || {}

  // ── File state ────────────────────────────────────────────────────────────
  const [files,         setFiles]         = useState([])
  // ── Token-input state ─────────────────────────────────────────────────────
  const [tags,          setTags]          = useState([])
  const [inputValue,    setInputValue]    = useState('')
  const [highlightIdx,  setHighlightIdx]  = useState(null)
  // ── Search state ─────────────────────────────────────────────────────────
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [useOcr,        setUseOcr]        = useState(true)
  const [searching,     setSearching]     = useState(false)
  const [progress,      setProgress]      = useState(0)
  const [ocrStatus,     setOcrStatus]     = useState(null)   // OCR progress message
  const [results,       setResults]       = useState(null)
  const [preview,       setPreview]       = useState(null)

  const abortRef    = useRef(false)
  const tagInputRef = useRef(null)

  // Auto-load from context on mount (pipeline support)
  useEffect(() => {
    if (!ctxFiles?.length) return
    setFiles(prev => {
      const keys = new Set(prev.map(f => f.name + f.size))
      const toAdd = ctxFiles
        .filter(cf => !keys.has(cf.name + cf.size))
        .map(cf => ({
          id:    cf.id,
          file:  cf.file,
          name:  cf.name,
          size:  cf.size,
          isPdf: true,
        }))
      return toAdd.length ? [...prev, ...toAdd] : prev
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    reportToolState?.('search', files.length, results !== null)
  }, [files.length, results, reportToolState])

  // ── File management ───────────────────────────────────────────────────────
  const handleFilesAdded = useCallback((raw) => {
    const supported = raw.filter(f => {
      const ext = f.name.split('.').pop().toLowerCase()
      return ['pdf', 'docx', 'xlsx', 'pptx'].includes(ext) || f.type === 'application/pdf'
    })
    setFiles(prev => {
      const keys = new Set(prev.map(f => f.name + f.size))
      return [...prev, ...supported
        .filter(f => !keys.has(f.name + f.size))
        .map(f => ({
          id:    typeof crypto !== 'undefined' && crypto.randomUUID
                   ? crypto.randomUUID() : Math.random().toString(36).slice(2),
          file:  f,
          name:  f.name,
          size:  f.size,
          isPdf: f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf',
        }))
      ]
    })
    setResults(null)
  }, [])

  const removeFile = (id) => {
    setFiles(prev => prev.filter(f => f.id !== id))
    setResults(null)
  }

  // ── Tag management ────────────────────────────────────────────────────────
  const addTag = useCallback((text) => {
    const t = text.trim()
    if (!t) return false
    const idx = tags.findIndex(tag =>
      caseSensitive ? tag === t : tag.toLowerCase() === t.toLowerCase()
    )
    if (idx !== -1) {
      setHighlightIdx(idx)
      setTimeout(() => setHighlightIdx(null), 1000)
      return false
    }
    setTags(prev => [...prev, t])
    setResults(null)
    return true
  }, [tags, caseSensitive])

  const removeTag = useCallback((idx) => {
    setTags(prev => prev.filter((_, i) => i !== idx))
    setResults(null)
    tagInputRef.current?.focus()
  }, [])

  const handleTagKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      if (inputValue.trim()) {
        if (addTag(inputValue)) setInputValue('')
      }
    } else if (e.key === 'Backspace' && !inputValue && tags.length > 0) {
      removeTag(tags.length - 1)
    }
  }

  // ── Search logic ──────────────────────────────────────────────────────────
  const runSearch = useCallback(async (terms) => {
    if (!terms.length) return
    if (files.length === 0) { setResults([]); return }

    abortRef.current = false
    setSearching(true)
    setProgress(0)
    setOcrStatus(null)
    setResults(null)

    const all = []

    for (let i = 0; i < files.length; i++) {
      if (abortRef.current) break
      setProgress(Math.round((i / files.length) * 100))

      const entry = files[i]

      if (!entry.isPdf) {
        all.push({
          fileEntry: entry, name: entry.name,
          matchCount: 0, capped: false, hasText: null, isScanned: false, matches: [],
          error: 'Для пошуку потрібен PDF. Спочатку конвертуйте через «Конвертер».',
        })
        continue
      }

      try {
        const { matches, hasText, capped, isScanned } = await searchPdf(
          entry.file, terms, caseSensitive, useOcr,
          (cur, total) => setOcrStatus(
            `Розпізнавання сторінки ${cur} з ${total} — ${entry.name}`
          ),
          abortRef,
        )
        setOcrStatus(null)
        all.push({
          fileEntry: entry, name: entry.name,
          matchCount: matches.length, capped, hasText, isScanned, matches,
          error: null, noLayer: !hasText,
        })
      } catch (err) {
        setOcrStatus(null)
        let msg = 'Не вдалося прочитати файл'
        if (err.name === 'PasswordException')          msg = 'PDF захищено паролем'
        else if (/invalid|corrupt/i.test(err.message)) msg = 'Пошкоджений PDF файл'
        all.push({ fileEntry: entry, name: entry.name,
                   matchCount: 0, capped: false, hasText: null, isScanned: false, matches: [], error: msg })
      }
    }

    setProgress(100)
    setResults(all)
    setSearching(false)

    const totalMatches = all.reduce((s, r) => s + (r.matchCount || 0), 0)
    const failed       = all.filter(r => r.error)
    historyService.addEntry({
      tool:  'search',
      files: files.map(f => ({ name: f.name, size: f.size })),
      result: failed.length === all.length && all.length > 0
        ? { status: 'error', errorMessage: failed[0].error }
        : { status: 'success', outputName: `${totalMatches} збіг(ів) у ${all.length} файл(ах)` },
      settings: { terms, caseSensitive, useOcr },
    })
  }, [files, caseSensitive, useOcr])

  // ── Click "Знайти" ────────────────────────────────────────────────────────
  const handleSearch = () => {
    const allTerms = [...tags]
    if (inputValue.trim()) {
      const t = inputValue.trim()
      if (!allTerms.find(tag =>
        caseSensitive ? tag === t : tag.toLowerCase() === t.toLowerCase()
      )) {
        allTerms.push(t)
        setTags(prev => [...prev, t])
      }
      setInputValue('')
    }
    if (allTerms.length > 0) runSearch(allTerms)
  }

  // ── Derived ───────────────────────────────────────────────────────────────
  const canSearch      = (tags.length > 0 || inputValue.trim().length > 0) && !searching
  const withMatches    = results?.filter(r => !r.error && r.matchCount > 0)  ?? []
  const withoutMatches = results?.filter(r => !r.error && r.matchCount === 0) ?? []
  const withErrors     = results?.filter(r =>  r.error)                       ?? []
  const totalMatches   = results?.reduce((s, r) => s + r.matchCount, 0)       ?? 0
  const allTerms       = preview
    ? [...tags, ...(inputValue.trim() ? [inputValue.trim()] : [])]
    : []

  // ─────────────────────────────────────────────────────────────────────────
  return (
    <>
      <div className="card srch-card">

        {/* Header */}
        <div className="card-header">
          <div className="card-header-text">
            <div className="card-h1">Пошук тексту в PDF</div>
            <div className="card-subtitle">Завантажте файли, введіть запит та знайдіть збіги. Підтримує OCR.</div>
          </div>
        </div>

        {/* ── Drop zone ── */}
        <div className="card-section">
          <div className="section-heading"><span className="step-badge">1</span>Завантажити файли</div>
          <FileDropZone
            onFilesAdded={handleFilesAdded}
            accept=".pdf,.docx,.xlsx,.pptx,application/pdf"
            multiple
            disabled={searching}
          />
        </div>

        {/* ── File chips ── */}
        {files.length > 0 && (
          <div className="card-section">
            <div className="section-heading">
              <span className="step-badge">2</span>Файли
              <span style={{ fontWeight: 400, fontSize: 12, color: 'var(--text-light)', marginLeft: 6 }}>
                — {files.length}
              </span>
            </div>
            <div className="srch-chips">
              {files.map(f => (
                <div key={f.id} className={`srch-chip${f.isPdf ? '' : ' srch-chip--warn'}`} title={f.name}>
                  <svg width="11" height="11" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8">
                    <path d="M2 2h7l3 3v7H2V2z" strokeLinejoin="round"/>
                  </svg>
                  <span>{f.name}</span>
                  {!f.isPdf && (
                    <span className="srch-chip-ext" title="Тільки PDF підтримується">non-PDF</span>
                  )}
                  <button className="srch-chip-rm" onClick={() => removeFile(f.id)}
                    disabled={searching} aria-label={`Видалити ${f.name}`}>×</button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── Progress ── */}
        {searching && (
          <div className="card-section">
            <ProgressBar
              progress={progress}
              label={ocrStatus ? 'OCR…' : 'Пошук у PDF…'}
            />
            {ocrStatus && (
              <div className="srch-ocr-status">
                <span className="ed-save-spinner srch-ocr-spinner" />
                {ocrStatus}
              </div>
            )}
          </div>
        )}

        {/* ── Results ── */}
        {results && !searching && (
          <div className="card-section">
            <div className="section-heading" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="step-badge step-badge--done">✓</span>Результати
              {withMatches.length > 0 && (
                <span className="srch-total-badge">
                  {totalMatches}{withMatches.some(r => r.capped) ? '+' : ''}
                  &nbsp;збіг{totalMatches === 1 ? '' : totalMatches < 5 ? 'и' : 'ів'}
                  &nbsp;у {withMatches.length} з {results.length} файл
                  {results.length < 2 ? 'і' : 'ах'}
                </span>
              )}
            </div>

            {results.length === 0 && (
              <div className="srch-empty">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="1.5" strokeLinecap="round" opacity="0.3">
                  <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/>
                  <polyline points="14 2 14 8 20 8"/>
                </svg>
                <div className="srch-empty-title">Спочатку завантажте PDF</div>
                <div className="srch-empty-sub">Перетягніть файли у зону вище або натисніть «Вибрати файли»</div>
              </div>
            )}

            {results.length > 0 && withMatches.length === 0 && withErrors.length === 0 && (
              <div className="srch-empty">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                  strokeWidth="1.5" strokeLinecap="round" opacity="0.3">
                  <circle cx="11" cy="11" r="8"/>
                  <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
                <div className="srch-empty-title">Збігів не знайдено</div>
                <div className="srch-empty-sub">Спробуйте інші терміни або вимкніть «З урахуванням регістру»</div>
              </div>
            )}

            {withMatches.map((r, i) => (
              <ResultCard key={r.name + i} result={r}
                onPreview={(entry, page) => setPreview({ fileEntry: entry, pageNum: page })} />
            ))}

            {withoutMatches.length > 0 && (
              <div className="srch-no-matches">
                <span className="srch-no-matches-lbl">Без збігів:</span>
                <div className="srch-no-matches-list">
                  {withoutMatches.map((r, i) => (
                    <span key={i} className="srch-no-chip">
                      {r.noLayer && (
                        <span title={r.isScanned ? 'Скановано через OCR — збігів не знайдено' : 'Немає текстового шару'}>
                          {r.isScanned ? '🔍' : '⚠'}
                        </span>
                      )}
                      {r.name}
                    </span>
                  ))}
                </div>
                {withoutMatches.some(r => r.noLayer && !r.isScanned) && !useOcr && (
                  <p className="srch-scan-note">
                    ⚠ Деякі файли не мають текстового шару. Увімкніть «OCR для сканованих» для розпізнавання.
                  </p>
                )}
                {withoutMatches.some(r => r.isScanned) && (
                  <p className="srch-scan-note srch-scan-note--ocr">
                    🔍 OCR не знайшов шуканих термінів у сканованих сторінках.
                  </p>
                )}
              </div>
            )}

            {withErrors.map((r, i) => (
              <ResultCard key={'err' + i} result={r} onPreview={() => {}} />
            ))}
          </div>
        )}

        {/* ── Token-input search block ── */}
        <div className="card-section srch-bottom">
          <div className="section-heading" style={{ marginBottom: 12 }}><span className="step-badge">3</span>Введіть запит</div>
          <div className="srch-token-row">

            {/* Token field */}
            <div
              className="srch-token-field"
              onClick={() => tagInputRef.current?.focus()}
              role="group"
              aria-label="Пошукові терміни"
            >
              {tags.map((tag, i) => (
                <span
                  key={i}
                  className={`srch-tag${highlightIdx === i ? ' srch-tag--dup' : ''}`}
                >
                  {tag}
                  <button
                    className="srch-tag-rm"
                    onClick={e => { e.stopPropagation(); removeTag(i) }}
                    disabled={searching}
                    aria-label={`Видалити термін «${tag}»`}
                  >×</button>
                </span>
              ))}

              <input
                ref={tagInputRef}
                className="srch-tag-input"
                type="text"
                value={inputValue}
                onChange={e => setInputValue(e.target.value)}
                onKeyDown={handleTagKeyDown}
                placeholder={tags.length === 0
                  ? 'Введіть слово або речення та натисніть Enter'
                  : ''}
                disabled={searching}
                autoFocus
              />
            </div>

            {/* Search button */}
            <button
              className="srch-btn"
              onClick={handleSearch}
              disabled={!canSearch}
            >
              {searching
                ? <><span className="ed-save-spinner" style={{ width: 14, height: 14 }} />
                    {ocrStatus ? 'OCR…' : 'Пошук…'}
                  </>
                : <>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                      strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="11" cy="11" r="8"/>
                      <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                    </svg>
                    Знайти
                  </>
              }
            </button>
          </div>

          {/* Hint + options */}
          <div className="srch-bottom-meta">
            <span className="srch-hint">Натисніть Enter щоб додати термін</span>
            <label className="srch-opt">
              <input type="checkbox" checked={caseSensitive}
                onChange={e => { setCaseSensitive(e.target.checked); setResults(null) }}
                disabled={searching} />
              З урахуванням регістру
            </label>
            <label className="srch-opt srch-opt--ocr">
              <input type="checkbox" checked={useOcr}
                onChange={e => { setUseOcr(e.target.checked); setResults(null) }}
                disabled={searching} />
              OCR для сканованих
            </label>
          </div>
        </div>

        {/* Post-action */}
        {onSwitchTool && <PostActionBlock onGoHome={() => onSwitchTool('home')} />}
      </div>

      {/* Page preview modal */}
      {preview && (
        <PagePreview
          fileEntry={preview.fileEntry}
          pageNum={preview.pageNum}
          terms={allTerms.length ? allTerms : tags}
          caseSensitive={caseSensitive}
          onClose={() => setPreview(null)}
        />
      )}
    </>
  )
}
