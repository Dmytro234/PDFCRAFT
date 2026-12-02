import { useState, useEffect, useRef } from 'react'
import { getCachedPdfDoc } from '../pdfCache'
import { parseRanges } from '../utils'

// ─── Single thumbnail ────────────────────────────────────────────────────────

function PageThumb({ pdfDoc, pageNum, isSelected, onToggle }) {
  const canvasRef   = useRef(null)
  const renderedRef = useRef(false)

  useEffect(() => {
    if (!canvasRef.current || !pdfDoc) return
    const canvas = canvasRef.current

    const observer = new IntersectionObserver(
      async ([entry]) => {
        if (!entry.isIntersecting || renderedRef.current) return
        renderedRef.current = true
        observer.disconnect()
        try {
          const page = await pdfDoc.getPage(pageNum)
          const dpr  = Math.min(window.devicePixelRatio || 1, 2)
          const vp   = page.getViewport({ scale: 0.4 * dpr })
          canvas.width  = Math.round(vp.width)
          canvas.height = Math.round(vp.height)
          await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise
        } catch {}
      },
      { rootMargin: '200px' },
    )

    observer.observe(canvas)
    return () => observer.disconnect()
  }, [pdfDoc, pageNum])

  return (
    <div
      className={`page-thumb${isSelected ? ' selected' : ''}`}
      onClick={onToggle}
      title={`Сторінка ${pageNum}`}
    >
      <div className="page-thumb-inner">
        <canvas ref={canvasRef} className="page-thumb-canvas" />
        {isSelected && <div className="page-thumb-check">✓</div>}
      </div>
      <div className="page-thumb-num">{pageNum}</div>
    </div>
  )
}

// ─── Page selector panel ─────────────────────────────────────────────────────

function PageSelector({ file, selectedPages, onSelectionChange, onPageCountLoaded }) {
  const [pdfDoc,   setPdfDoc]   = useState(null)
  const [total,    setTotal]    = useState(0)
  const [loading,  setLoading]  = useState(true)
  const [rangeVal, setRangeVal] = useState('')

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        // Uses shared cache — won't re-parse the PDF if already loaded
        const doc = await getCachedPdfDoc(file.localId, file.file)
        if (cancelled) return
        const n = doc.numPages
        setPdfDoc(doc)
        setTotal(n)
        onPageCountLoaded(n)
        // Initialize with all pages if not yet set
        if (!selectedPages || selectedPages.length === 0) {
          onSelectionChange(Array.from({ length: n }, (_, i) => i + 1))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }
    load()
    return () => { cancelled = true }
  }, [file.localId]) // eslint-disable-line react-hooks/exhaustive-deps

  const selected = new Set(selectedPages || [])

  const toggle = (n) => {
    const next = new Set(selected)
    if (next.has(n)) next.delete(n)
    else next.add(n)
    onSelectionChange([...next].sort((a, b) => a - b))
  }

  const allPages  = () => onSelectionChange(Array.from({ length: total }, (_, i) => i + 1))
  const noPages   = () => onSelectionChange([])
  const oddPages  = () => onSelectionChange(Array.from({ length: total }, (_, i) => i + 1).filter((n) => n % 2 !== 0))
  const evenPages = () => onSelectionChange(Array.from({ length: total }, (_, i) => i + 1).filter((n) => n % 2 === 0))

  const applyRange = () => {
    if (!rangeVal.trim() || !total) return
    onSelectionChange(parseRanges(rangeVal, total))
    setRangeVal('')
  }

  if (loading) {
    return (
      <div className="page-selector-loading">
        <div className="preview-spinner preview-spinner-sm" />
        Завантаження сторінок…
      </div>
    )
  }

  return (
    <div className="page-selector">
      <div className="page-selector-toolbar">
        <span className="ps-count">
          <strong>{selected.size}</strong>&nbsp;/ {total} стор. вибрано
        </span>
        <div className="ps-quick-btns">
          <button className="ps-btn" onClick={allPages}>Всі</button>
          <button className="ps-btn" onClick={noPages}>Жодної</button>
          <button className="ps-btn" onClick={oddPages}>Непарні</button>
          <button className="ps-btn" onClick={evenPages}>Парні</button>
        </div>
        <div className="ps-range-row">
          <input
            className="ps-range-input"
            placeholder="напр. 1-5, 8, 12-15"
            value={rangeVal}
            onChange={(e) => setRangeVal(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && applyRange()}
          />
          <button className="ps-btn ps-btn-apply" onClick={applyRange}>Застосувати</button>
        </div>
      </div>

      <div className="page-thumbs-grid">
        {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
          <PageThumb
            key={n}
            pdfDoc={pdfDoc}
            pageNum={n}
            isSelected={selected.has(n)}
            onToggle={() => toggle(n)}
          />
        ))}
      </div>
    </div>
  )
}

export default PageSelector
