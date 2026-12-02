import { useCallback, useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react'

let _pid = 0

const FileDropZone = forwardRef(function FileDropZone({
  onFilesAdded,
  accept   = '.pdf,application/pdf',
  multiple = true,
  disabled = false,
  tags     = [],
  compact  = false,
}, ref) {
  const [isDragOver, setIsDragOver] = useState(false)
  const [particles,  setParticles]  = useState([])
  const inputRef = useRef(null)

  useEffect(() => {
    const timer = setInterval(() => {
      const id   = ++_pid
      const left = 10 + Math.random() * 80
      setParticles(prev => [...prev, { id, left }])
      setTimeout(() => setParticles(prev => prev.filter(p => p.id !== id)), 3500)
    }, 700)
    return () => clearInterval(timer)
  }, [])

  const handleDragOver = useCallback((e) => {
    e.preventDefault(); e.stopPropagation()
    if (!disabled) setIsDragOver(true)
  }, [disabled])

  const handleDragLeave = useCallback((e) => {
    e.preventDefault(); e.stopPropagation()
    setIsDragOver(false)
  }, [])

  const handleDrop = useCallback((e) => {
    e.preventDefault(); e.stopPropagation()
    setIsDragOver(false)
    if (disabled) return
    const files = Array.from(e.dataTransfer.files)
    if (files.length > 0) onFilesAdded(files)
  }, [disabled, onFilesAdded])

  const handleInputChange = useCallback((e) => {
    const files = Array.from(e.target.files)
    if (files.length > 0) onFilesAdded(files)
    e.target.value = ''
  }, [onFilesAdded])

  const openPicker = useCallback(() => { if (!disabled) inputRef.current?.click() }, [disabled])

  useImperativeHandle(ref, () => ({ openPicker }), [openPicker])

  return (
    <div
      className={['drop-zone', compact ? 'drop-zone--compact' : '', isDragOver ? 'drag-over' : '', disabled ? 'disabled' : ''].filter(Boolean).join(' ')}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      onClick={openPicker}
      role="button"
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => e.key === 'Enter' && openPicker()}
      aria-label="Перетягніть файли сюди або натисніть для вибору"
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        multiple={multiple}
        style={{ display: 'none' }}
        onChange={handleInputChange}
        disabled={disabled}
      />

      {particles.map(p => (
        <span key={p.id} className="dz-particle" style={{ left: `${p.left}%` }} />
      ))}

      {/* 3D corner accents */}
      <span className="dz-corner dz-corner--tl" aria-hidden="true" />
      <span className="dz-corner dz-corner--tr" aria-hidden="true" />
      <span className="dz-corner dz-corner--bl" aria-hidden="true" />
      <span className="dz-corner dz-corner--br" aria-hidden="true" />

      <div className="dz-icon-wrap">
        {/* 3D inbox tray with rising arrow */}
        <svg width="40" height="40" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
          {/* Tray bottom face (3D side) */}
          <path d="M8 34 L8 40 L40 40 L40 34" fill="rgba(60,65,160,0.55)" stroke="none"/>
          {/* Tray body */}
          <path d="M8 26 L8 34 L40 34 L40 26 L32 26 C32 28.2 30.2 30 28 30 L20 30 C17.8 30 16 28.2 16 26 Z"
            fill="rgba(99,102,241,0.22)" stroke="#818cf8" strokeWidth="1.6" strokeLinejoin="round"/>
          {/* Tray top rim highlight */}
          <line x1="8" y1="26" x2="40" y2="26" stroke="rgba(165,180,252,0.4)" strokeWidth="1"/>
          {/* Arrow shaft */}
          <line x1="24" y1="22" x2="24" y2="8" stroke="#a5b4fc" strokeWidth="2.4" strokeLinecap="round"/>
          {/* Arrow head */}
          <polyline points="17,15 24,8 31,15" fill="none" stroke="#a5b4fc" strokeWidth="2.4"
            strokeLinecap="round" strokeLinejoin="round"/>
          {/* Glow dot at arrow tip */}
          <circle cx="24" cy="8" r="2" fill="#c7d2fe" opacity="0.7"/>
        </svg>
      </div>

      <p className="dz-title">
        {isDragOver ? '↓ Відпустіть файли' : 'Перетягніть файли сюди'}
      </p>
      <p className="dz-or">або</p>

      <button
        type="button"
        className="dz-btn"
        onClick={(e) => { e.stopPropagation(); openPicker() }}
        disabled={disabled}
      >
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4"
          strokeLinecap="round" strokeLinejoin="round" style={{ marginRight: '8px', flexShrink: 0 }}>
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
          <polyline points="17 8 12 3 7 8"/>
          <line x1="12" y1="3" x2="12" y2="15"/>
        </svg>
        Вибрати файли
      </button>

      <div className="dz-tags">
        {tags.map((t, i) => <span key={i} className="dz-tag">{t}</span>)}
      </div>
    </div>
  )
})

export default FileDropZone
