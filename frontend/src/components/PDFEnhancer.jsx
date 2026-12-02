import { useState, useRef, useCallback, useEffect } from 'react'
import FileDropZone from './FileDropZone'
import ProgressBar from './ProgressBar'
import PostActionBlock from './PostActionBlock'
import PDFViewerModal from './PDFViewerModal'
import { formatSize } from '../utils'
import { historyService } from '../historyService'
import { usePdfFiles } from '../context/PdfFilesContext'

const POLL_MS = 1500

function Toggle({ checked, onChange, id, label, desc }) {
  return (
    <div className="enh-toggle-row">
      <label className="enh-toggle-label" htmlFor={id}>
        <span className="enh-toggle-name">{label}</span>
        {desc && <span className="enh-toggle-desc">{desc}</span>}
      </label>
      <button
        id={id}
        role="switch"
        aria-checked={checked}
        className={`enh-sw${checked ? ' on' : ''}`}
        onClick={() => onChange(!checked)}
        type="button"
      >
        <span className="enh-sw-thumb" />
      </button>
    </div>
  )
}

function Seg({ options, value, onChange, disabled }) {
  return (
    <div className="enh-seg">
      {options.map(o => (
        <button
          key={o.value}
          className={`enh-seg-btn${value === o.value ? ' active' : ''}`}
          onClick={() => onChange(o.value)}
          disabled={disabled}
          type="button"
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export default function PDFEnhancer({ onSwitchTool }) {
  const { files: ctxFiles, addFiles: ctxAddFiles, reportToolState } = usePdfFiles() || {}
  const [file,       setFile]       = useState(null)
  const [uploadErr,  setUploadErr]  = useState(null)

  const [mode,             setMode]            = useState('auto') // 'auto' | 'manual'

  const [textEnhance,     setTextEnhance]     = useState(true)
  const [textStrength,    setTextStrength]    = useState('medium')
  const [repairText,      setRepairText]      = useState(false)
  const [normalizeText,   setNormalizeText]   = useState(false)
  const [denoise,         setDenoise]         = useState(false)
  const [denoiseStrength, setDenoiseStrength] = useState('medium')
  const [binarize,         setBinarize]         = useState(false)
  const [binarizeStrength, setBinarizeStrength] = useState('medium')
  const [upscale,         setUpscale]         = useState(false)
  const [upscaleFactor,   setUpscaleFactor]   = useState(2)
  const [ocr,             setOcr]             = useState(false)
  const [ocrLang,         setOcrLang]         = useState('ukr+eng')
  const [ocrDeskew,       setOcrDeskew]       = useState(true)

  const isAuto = mode === 'auto'

  const [jobId,       setJobId]       = useState(null)
  const [jobState,    setJobState]    = useState(null)
  const [processing,  setProcessing]  = useState(false)
  const [progress,    setProgress]    = useState(0)
  const [error,       setError]       = useState(null)
  const [resultUrl,   setResultUrl]   = useState(null)
  const [resultName,  setResultName]  = useState(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewBytes,setPreviewBytes]= useState(null)

  const pollRef = useRef(null)

  const ACCEPTED_EXTS = ['.pdf', '.jpg', '.jpeg', '.png', '.tif', '.tiff', '.bmp', '.webp']

  const handleFilesAdded = useCallback((rawFiles) => {
    const f = rawFiles[0]
    if (!f) return
    const ext = f.name.toLowerCase().match(/\.[^.]+$/)?.[0] ?? ''
    if (!ACCEPTED_EXTS.includes(ext)) {
      setUploadErr('Підтримуються PDF та зображення: JPG, PNG, TIFF, BMP, WebP')
      return
    }
    setUploadErr(null)
    if (ctxAddFiles) ctxAddFiles([f])
    setFile(f)
    setJobId(null); setJobState(null)
    setError(null); setResultUrl(null); setResultName(null); setProgress(0)
  }, [ctxAddFiles])

  // Auto-load a pipelined PDF from the shared context on mount
  useEffect(() => {
    if (file || !ctxFiles?.length) return
    handleFilesAdded([ctxFiles[0].file])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!jobId) return
    const poll = async () => {
      try {
        const res  = await fetch(`/api/enhance-pdf/status/${jobId}`)
        const data = await res.json()
        setJobState(data)
        const total = data.total || 1
        setProgress(Math.round(((data.progress || 0) / total) * 90))
        if (data.status === 'done') {
          clearInterval(pollRef.current); pollRef.current = null
          setProgress(100); setProcessing(false)
          const name = file ? file.name.replace(/\.pdf$/i, '_enhanced.pdf') : 'enhanced.pdf'
          setResultUrl(`/api/enhance-pdf/download/${jobId}`)
          setResultName(name)
          if (file) {
            historyService.addEntry({
              tool:  'enhance',
              files: [{ name: file.name, size: file.size }],
              result: { status: 'success', outputName: name },
              settings: isAuto
                ? { auto: true }
                : { textEnhance, repairText, normalizeText, denoise, binarize, upscale, ocr },
            })
          }
        }
        if (data.status === 'error') {
          clearInterval(pollRef.current); pollRef.current = null
          setProcessing(false); setError(data.error || 'Помилка обробки')
          if (file) {
            historyService.addEntry({
              tool:  'enhance',
              files: [{ name: file.name, size: file.size }],
              result: { status: 'error', errorMessage: data.error || 'Помилка обробки' },
            })
          }
        }
      } catch {}
    }
    poll()
    pollRef.current = setInterval(poll, POLL_MS)
    return () => { clearInterval(pollRef.current); pollRef.current = null }
  }, [jobId, file])

  const handleStart = async () => {
    if (!file) return
    if (!isAuto && !textEnhance && !repairText && !normalizeText && !denoise && !binarize && !upscale && !ocr) {
      setError('Увімкніть хоча б один параметр покращення')
      return
    }
    setProcessing(true); setError(null); setResultUrl(null); setResultName(null); setProgress(5)

    const fd = new FormData()
    fd.append('file', file)
    fd.append('auto', isAuto ? 'true' : 'false')
    fd.append('ocr_lang',   ocrLang)
    fd.append('ocr_deskew', ocrDeskew ? 'true' : 'false')
    if (!isAuto) {
      fd.append('text_enhance',     textEnhance ? 'true' : 'false')
      fd.append('text_strength',    textStrength)
      fd.append('repair_text',      repairText ? 'true' : 'false')
      fd.append('normalize_text',   normalizeText ? 'true' : 'false')
      fd.append('denoise',          denoise ? 'true' : 'false')
      fd.append('denoise_strength', denoiseStrength)
      fd.append('binarize',          binarize ? 'true' : 'false')
      fd.append('binarize_strength', binarizeStrength)
      fd.append('upscale',          upscale ? 'true' : 'false')
      fd.append('upscale_factor',   String(upscaleFactor))
      fd.append('ocr',              ocr ? 'true' : 'false')
    }

    try {
      const res  = await fetch('/api/enhance-pdf', { method: 'POST', body: fd })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `Помилка сервера (${res.status})`)
      setJobId(data.job_id)
    } catch (err) {
      setProcessing(false); setError(err.message)
    }
  }

  const handlePreview = async () => {
    if (!resultUrl) return
    try {
      const res = await fetch(resultUrl)
      const buf = await res.arrayBuffer()
      setPreviewBytes(new Uint8Array(buf))
      setPreviewOpen(true)
    } catch { setError('Не вдалося завантажити PDF для перегляду') }
  }

  const handleReset = () => {
    setFile(null); setJobId(null); setJobState(null)
    setProcessing(false); setProgress(0)
    setError(null); setResultUrl(null); setResultName(null)
    setPreviewOpen(false); setPreviewBytes(null); setUploadErr(null)
    setMode('auto')
    setTextEnhance(true); setTextStrength('medium')
    setRepairText(false); setNormalizeText(false)
    setDenoise(false); setDenoiseStrength('medium')
    setBinarize(false); setBinarizeStrength('medium')
    setUpscale(false); setUpscaleFactor(2)
    setOcr(false); setOcrLang('ukr+eng'); setOcrDeskew(true)
  }

  const isDone = jobState?.status === 'done'

  useEffect(() => {
    reportToolState?.('enhance', file ? 1 : 0, isDone)
  }, [file, isDone, reportToolState])
  const progressLabel = jobState?.phase === 'ocr'
    ? 'Розпізнавання тексту (OCR)…'
    : isAuto ? 'Автоматичний аналіз та покращення сторінок…'
    : textEnhance ? 'Покращення чіткості тексту…'
    : repairText ? 'Відновлення пошкодженого тексту…'
    : normalizeText ? 'Вирівнювання кольору та товщини тексту…'
    : denoise ? 'Зменшення шуму…'
    : binarize ? 'Ч/Б документ…'
    : upscale ? 'Upscale сторінок…'
    : 'Обробка…'

  return (
    <div className="card">
      <div className="card-header">
        <h1 className="card-h1">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
               strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
               style={{ display:'inline', verticalAlign:'-3px', marginRight:6, color:'#A78BFA' }}>
            <path d="M10 2L11.5 7.5H17L12.5 10.8L14 16.5L10 13.2L6 16.5L7.5 10.8L3 7.5H8.5Z"/>
          </svg>
          Покращення якості PDF
        </h1>
        <p className="card-subtitle">
          Покращення чіткості тексту у сканах, фото та PDF — видалення шуму, підвищення роздільності, OCR
        </p>
      </div>

      <div className="card-section">
        <FileDropZone onFilesAdded={handleFilesAdded} accept=".pdf,.jpg,.jpeg,.png,.tif,.tiff,.bmp,.webp" disabled={processing} maxFiles={1} />
        {uploadErr && (
          <div className="conv-upload-err">
            <span>⚠ {uploadErr}</span>
            <button onClick={() => setUploadErr(null)}>×</button>
          </div>
        )}
      </div>

      {file && (
        <div className="card-section">
          <div className="eml-result-card eml-result-card--neutral" style={{ marginBottom: 16 }}>
            <div className="eml-result-icon">
              {/\.(jpg|jpeg|png|tiff?|bmp|webp)$/i.test(file.name) ? (
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor"
                     strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="1" y="1" width="16" height="16" rx="2"/>
                  <circle cx="6" cy="6" r="1.5"/>
                  <path d="M1 12l4-4 3 3 3-3 6 6"/>
                </svg>
              ) : (
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor"
                     strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="2" y="1" width="11" height="15" rx="1.5"/>
                  <path d="M8 1L13 1L13 6Z"/>
                </svg>
              )}
            </div>
            <div className="eml-result-info">
              <div className="eml-result-name" title={file.name}>{file.name}</div>
              <div className="eml-result-meta">{formatSize(file.size)}</div>
            </div>
            {!processing && (
              <button className="eml-btn-reset" onClick={() => {
                setFile(null); setError(null); setResultUrl(null); setResultName(null)
                setJobId(null); setJobState(null); setProgress(0)
              }}>
                × Прибрати
              </button>
            )}
          </div>

          <div className="eml-options-card">
            <div className="eml-options-title">
              <span className="eml-options-title-dot" />
              Параметри покращення
            </div>

            <div className="split-mode-toggle" style={{ marginBottom: 16 }}>
              <button
                className={`split-mode-btn${isAuto ? ' active' : ''}`}
                onClick={() => setMode('auto')}
                disabled={processing}
                type="button"
              >
                🤖&nbsp;&nbsp;Автоматично
              </button>
              <button
                className={`split-mode-btn${!isAuto ? ' active' : ''}`}
                onClick={() => setMode('manual')}
                disabled={processing}
                type="button"
              >
                🔧&nbsp;&nbsp;Вручну
              </button>
            </div>

            {isAuto ? (
              <>
                <div className="merge-flow-hint" style={{ flexDirection: 'column', alignItems: 'flex-start', marginBottom: 16 }}>
                  <div className="mfh-step"><span className="mfh-num">1</span><span>Кожна сторінка аналізується окремо: контраст, різкість, шум, колірність</span></div>
                  <div className="mfh-step"><span className="mfh-num">2</span><span>Чіткість, шумозаглушення, Ч/Б-режим та збільшення роздільності вмикаються лише там, де потрібно</span></div>
                  <div className="mfh-step"><span className="mfh-num">3</span><span>Весь текст документа приводиться до одного кольору й однієї товщини, пошкоджені слова відновлюються</span></div>
                  <div className="mfh-step"><span className="mfh-num">4</span><span>Додається розпізнаний шар тексту (OCR), щоб результат був доступний для пошуку та копіювання</span></div>
                </div>
                <div className="enh-sub-row">
                  <span className="enh-sub-label">Мова OCR:</span>
                  <Seg value={ocrLang} onChange={setOcrLang} disabled={processing}
                    options={[
                      { value: 'ukr+eng', label: 'УКР + ENG' },
                      { value: 'ukr',     label: 'УКР' },
                      { value: 'eng',     label: 'ENG' },
                    ]} />
                </div>
                <div className="enh-sub-row">
                  <span className="enh-sub-label">Виправити нахил:</span>
                  <Seg value={ocrDeskew ? 'yes' : 'no'}
                    onChange={v => setOcrDeskew(v === 'yes')} disabled={processing}
                    options={[
                      { value: 'yes', label: 'Так' },
                      { value: 'no',  label: 'Ні' },
                    ]} />
                </div>
              </>
            ) : (
              <>
                <Toggle id="enh-text" label="Покращення тексту"
                  desc="Підсилює контраст та чіткість слабо видимого тексту"
                  checked={textEnhance} onChange={setTextEnhance} />
                {textEnhance && (
                  <div className="enh-sub-row">
                    <span className="enh-sub-label">Сила:</span>
                    <Seg value={textStrength} onChange={setTextStrength} disabled={processing}
                      options={[
                        { value: 'light',  label: 'Легка' },
                        { value: 'medium', label: 'Середня' },
                        { value: 'strong', label: 'Сильна' },
                      ]} />
                  </div>
                )}

                <Toggle id="enh-repair" label="Відновлення пошкодженого тексту"
                  desc="Автоматично знаходить нечіткі/пошкоджені слова та перемальовує їх шрифтом, що збігається з рештою документа"
                  checked={repairText} onChange={setRepairText} />

                <Toggle id="enh-normalize" label="Уніфікувати колір і товщину тексту"
                  desc="Приводить увесь текст документа до одного кольору та однієї товщини символів, зберігаючи форму літер"
                  checked={normalizeText} onChange={setNormalizeText} />

                <Toggle id="enh-denoise" label="Видалення шуму"
                  desc="Прибирає зернистість та артефакти сканування"
                  checked={denoise} onChange={setDenoise} />
                {denoise && (
                  <div className="enh-sub-row">
                    <span className="enh-sub-label">Сила:</span>
                    <Seg value={denoiseStrength} onChange={setDenoiseStrength} disabled={processing}
                      options={[
                        { value: 'light',  label: 'Легка' },
                        { value: 'medium', label: 'Середня' },
                        { value: 'strong', label: 'Сильна' },
                      ]} />
                  </div>
                )}

                <Toggle id="enh-binarize" label="Чорно-білий документ"
                  desc="Максимальна контрастність тексту (режим «документ») — колір і фотореалізм губляться"
                  checked={binarize} onChange={setBinarize} />
                {binarize && (
                  <div className="enh-sub-row">
                    <span className="enh-sub-label">Сила:</span>
                    <Seg value={binarizeStrength} onChange={setBinarizeStrength} disabled={processing}
                      options={[
                        { value: 'light',  label: 'Легка' },
                        { value: 'medium', label: 'Середня' },
                        { value: 'strong', label: 'Сильна' },
                      ]} />
                  </div>
                )}

                <Toggle id="enh-upscale" label="Збільшення роздільності"
                  desc="Upscale сторінок для чіткішого вигляду при зумі"
                  checked={upscale} onChange={setUpscale} />
                {upscale && (
                  <div className="enh-sub-row">
                    <span className="enh-sub-label">Коефіцієнт:</span>
                    <Seg value={upscaleFactor} onChange={setUpscaleFactor} disabled={processing}
                      options={[
                        { value: 2, label: '2×' },
                        { value: 3, label: '3×' },
                        { value: 4, label: '4×' },
                      ]} />
                  </div>
                )}

                <div style={{ borderTop: '1px solid var(--border)', margin: '8px 0' }} />

                <Toggle id="enh-ocr" label="OCR — розпізнавання тексту"
                  desc="Додає шар тексту: текст стає виділяємим і доступним для пошуку"
                  checked={ocr} onChange={setOcr} />
                {ocr && (
                  <>
                    <div className="enh-sub-row">
                      <span className="enh-sub-label">Мова:</span>
                      <Seg value={ocrLang} onChange={setOcrLang} disabled={processing}
                        options={[
                          { value: 'ukr+eng', label: 'УКР + ENG' },
                          { value: 'ukr',     label: 'УКР' },
                          { value: 'eng',     label: 'ENG' },
                        ]} />
                    </div>
                    <div className="enh-sub-row">
                      <span className="enh-sub-label">Виправити нахил:</span>
                      <Seg value={ocrDeskew ? 'yes' : 'no'}
                        onChange={v => setOcrDeskew(v === 'yes')} disabled={processing}
                        options={[
                          { value: 'yes', label: 'Так' },
                          { value: 'no',  label: 'Ні' },
                        ]} />
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-3, #64748b)', marginTop: 4, paddingLeft: 2 }}>
                      ⚠ OCR займає більше часу залежно від кількості сторінок
                    </div>
                  </>
                )}
              </>
            )}
          </div>

          {processing && (
            <div style={{ marginTop: 14 }}>
              <ProgressBar progress={progress} label={progressLabel} />
            </div>
          )}

          {error && <div className="conv-row-err-msg" style={{ marginTop: 10 }}>{error}</div>}

          <div className="eml-actions">
            <button className="btn-primary" onClick={handleStart}
              disabled={processing || (!isAuto && !textEnhance && !repairText && !normalizeText && !denoise && !binarize && !upscale && !ocr)}>
              {processing ? 'Обробка…' : isAuto ? '🤖 Покращити автоматично' : '✦ Покращити PDF'}
            </button>
            <button className="eml-btn-reset" onClick={handlePreview} disabled={!isDone}>
              👁 Переглянути
            </button>
            <a className={`eml-btn-download${!isDone ? ' disabled' : ''}`}
              href={isDone ? resultUrl : undefined} download={resultName}
              onClick={e => { if (!isDone) e.preventDefault() }}>
              ⬇ Завантажити PDF
            </a>
            {!processing && (
              <button className="eml-btn-reset" onClick={handleReset}>Почати спочатку</button>
            )}
          </div>

          {isDone && resultName && (
            <div className="eml-result-card" style={{ marginTop: 12 }}>
              <div className="eml-result-icon">📄</div>
              <div className="eml-result-info">
                <div className="eml-result-name">{resultName}</div>
                <div className="eml-result-meta">PDF успішно покращено — готовий до завантаження</div>
              </div>
              <button className="eml-btn-reset" onClick={handlePreview}>👁 Переглянути</button>
              <a className="eml-btn-download" href={resultUrl} download={resultName}>⬇ Завантажити</a>
            </div>
          )}

          {isDone && (
            <div className="eml-restart-banner">
              <span>Хочете покращити ще один файл?</span>
              <button className="eml-btn-restart" onClick={handleReset}>↻ Почати спочатку</button>
            </div>
          )}
        </div>
      )}

      {isDone && onSwitchTool && (
        <div className="card-section">
          <PostActionBlock
            onGoHome={() => onSwitchTool('home')}
            getResultFile={async () => {
              const res  = await fetch(resultUrl)
              const blob = await res.blob()
              return new File([blob], resultName, { type: 'application/pdf' })
            }}
            resultInfo={{ name: resultName, sourceLabel: 'Покращення', size: file?.size ?? 0 }}
          />
        </div>
      )}

      {previewOpen && previewBytes && (
        <PDFViewerModal pdfBytes={previewBytes} title={resultName || 'enhanced.pdf'}
          onClose={() => setPreviewOpen(false)} />
      )}
    </div>
  )
}
