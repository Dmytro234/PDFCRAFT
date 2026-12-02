import { useState, useCallback, useEffect } from 'react'
import FileDropZone from './FileDropZone'
import PostActionBlock from './PostActionBlock'
import { formatSize } from '../utils'
import { historyService } from '../historyService'
import { usePdfFiles } from '../context/PdfFilesContext'

function EyeIcon({ open }) {
  return open ? (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor"
         strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M1 10s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6Z"/>
      <circle cx="10" cy="10" r="2.5"/>
    </svg>
  ) : (
    <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor"
         strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3l14 14M8.5 8.6A2.5 2.5 0 0011.4 11.5M6.1 6.2C3.8 7.5 2 10 2 10s3 5.5 8 5.5c1.5 0 2.8-.4 4-1M10 4.5C15 4.5 18 10 18 10s-.8 1.5-2.1 3"/>
    </svg>
  )
}

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor"
         strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8l3.5 3.5L13 4.5"/>
    </svg>
  )
}

function LockIcon({ open, color = '#FBBF24', inline = true }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
         strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"
         style={inline ? { display: 'inline', verticalAlign: '-3px', marginRight: 6, color } : { color }}>
      <rect x="3" y="9" width="14" height="10" rx="2"/>
      {open
        ? <path d="M7 9V6a3 3 0 015.83-1"/>
        : <path d="M7 9V6a3 3 0 016 0v3"/>}
      <circle cx="10" cy="14" r="1.5" fill="currentColor"/>
    </svg>
  )
}

function PermToggle({ checked, onChange, label, desc }) {
  return (
    <label className="prot-perm-row" style={{ cursor: 'pointer' }}>
      <span
        className={`prot-checkbox${checked ? ' checked' : ''}`}
        onClick={() => onChange(!checked)}
        role="checkbox"
        aria-checked={checked}
        tabIndex={0}
        onKeyDown={e => (e.key === ' ' || e.key === 'Enter') && onChange(!checked)}
      >
        {checked && <CheckIcon />}
      </span>
      <span className="prot-perm-info">
        <span className="prot-perm-name">{label}</span>
        {desc && <span className="prot-perm-desc">{desc}</span>}
      </span>
    </label>
  )
}

const FILE_EXT   = { pdf: '.pdf', docx: '.docx', xlsx: '.xlsx' }
const FILE_LABEL = { pdf: 'PDF', docx: 'Word (.docx)', xlsx: 'Excel (.xlsx)' }

export default function PDFProtect({ onSwitchTool }) {
  const { addFiles: ctxAddFiles, files: ctxFiles, reportToolState } = usePdfFiles() || {}

  const [fileType,      setFileType]      = useState('pdf')   // 'pdf' | 'docx' | 'xlsx'
  const [action,        setAction]        = useState('protect') // 'protect' | 'unprotect'

  const [file,          setFile]          = useState(null)
  const [uploadErr,     setUploadErr]     = useState(null)

  const [password,      setPassword]      = useState('')
  const [showPassword,  setShowPassword]  = useState(false)
  const [ownerPass,     setOwnerPass]     = useState('')
  const [showOwner,     setShowOwner]     = useState(false)
  const [showAdvanced,  setShowAdvanced]  = useState(false)

  const [allowPrint,    setAllowPrint]    = useState(true)
  const [allowCopy,     setAllowCopy]     = useState(false)
  const [allowModify,   setAllowModify]   = useState(false)

  const [processing,    setProcessing]    = useState(false)
  const [error,         setError]         = useState(null)
  const [isDone,        setIsDone]        = useState(false)
  const [resultUrl,     setResultUrl]     = useState(null)
  const [resultBlob,    setResultBlob]    = useState(null)
  const [resultName,    setResultName]    = useState(null)

  const isProtect  = action === 'protect'
  const ext        = FILE_EXT[fileType]
  const isPdfProtect = fileType === 'pdf' && isProtect

  const resetAll = () => {
    if (resultUrl) URL.revokeObjectURL(resultUrl)
    setFile(null); setUploadErr(null)
    setPassword(''); setOwnerPass(''); setShowPassword(false); setShowOwner(false)
    setShowAdvanced(false)
    setAllowPrint(true); setAllowCopy(false); setAllowModify(false)
    setProcessing(false); setError(null); setIsDone(false)
    setResultUrl(null); setResultBlob(null); setResultName(null)
  }

  const switchFileType = (next) => { if (next !== fileType) { resetAll(); setFileType(next) } }
  const switchAction   = (next) => { if (next !== action)   { resetAll(); setAction(next) } }

  const handleFilesAdded = useCallback((rawFiles) => {
    const f = rawFiles[0]
    if (!f) return
    if (!f.name.toLowerCase().endsWith(ext)) {
      setUploadErr(`Підтримується лише формат ${ext}`)
      return
    }
    setUploadErr(null)
    if (ctxAddFiles) ctxAddFiles([f])
    setFile(f)
    setError(null); setIsDone(false); setResultUrl(null); setResultBlob(null); setResultName(null)
  }, [ext, ctxAddFiles])

  // Auto-load a pipelined PDF from the shared context on mount
  useEffect(() => {
    if (file || fileType !== 'pdf' || !ctxFiles?.length) return
    handleFilesAdded([ctxFiles[0].file])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    reportToolState?.('protect', file ? 1 : 0, isDone)
  }, [file, isDone, reportToolState])

  const handleSubmit = async () => {
    if (!file || !password.trim()) return
    setProcessing(true); setError(null); setIsDone(false)
    setResultUrl(null); setResultName(null)

    const fd = new FormData()
    fd.append('file', file)
    if (isPdfProtect) {
      fd.append('user_password',  password.trim())
      fd.append('owner_password', ownerPass.trim())
      fd.append('allow_print',    allowPrint  ? 'true' : 'false')
      fd.append('allow_copy',     allowCopy   ? 'true' : 'false')
      fd.append('allow_modify',   allowModify ? 'true' : 'false')
    } else {
      fd.append('password', password.trim())
    }

    const endpoint = `/api/${action}-${fileType}`

    try {
      const res = await fetch(endpoint, { method: 'POST', body: fd })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || `Помилка сервера (${res.status})`)
      }
      const blob = await res.blob()
      const url  = URL.createObjectURL(blob)
      const suffix = isProtect ? '_protected' : '_unprotected'
      const name = file.name.replace(new RegExp(`\\${ext}$`, 'i'), `${suffix}${ext}`)
      setResultUrl(url)
      setResultBlob(blob)
      setResultName(name)
      setIsDone(true)
      historyService.addEntry({
        tool:  'protect',
        files: [{ name: file.name, size: file.size }],
        result: { status: 'success', outputName: name, outputSize: blob.size },
        settings: isPdfProtect
          ? { fileType, action, allowPrint, allowCopy, allowModify }
          : { fileType, action },
      })
    } catch (err) {
      setError(err.message)
      historyService.addEntry({
        tool:  'protect',
        files: [{ name: file.name, size: file.size }],
        result: { status: 'error', errorMessage: err.message },
      })
    } finally {
      setProcessing(false)
    }
  }

  const passStrength = (p) => {
    if (!p) return null
    if (p.length < 4) return { label: 'Слабкий', color: 'var(--pc-danger)' }
    if (p.length < 8 || !/[0-9]/.test(p)) return { label: 'Середній', color: 'var(--pc-warning)' }
    return { label: 'Надійний', color: 'var(--pc-success)' }
  }
  const strength = isProtect ? passStrength(password) : null

  const title = isProtect ? 'Захист паролем' : 'Зняття пароля'
  const subtitle = isProtect
    ? `Зашифруйте ${FILE_LABEL[fileType]} документ паролем${fileType === 'pdf' ? ' (AES-256)' : ''}. Без пароля — документ не відкрити.`
    : `Введіть поточний пароль ${FILE_LABEL[fileType]} документа, щоб зняти захист і відкривати його без пароля надалі.`
  const submitLabel = processing
    ? (isProtect ? 'Шифрування…' : 'Знімаємо захист…')
    : (isProtect ? `🔒 Захистити ${fileType === 'pdf' ? 'PDF' : 'документ'}` : `🔓 Зняти захист ${fileType === 'pdf' ? 'PDF' : 'документа'}`)

  return (
    <div className="card">
      <div className="card-header">
        <h1 className="card-h1">
          <LockIcon open={!isProtect} />
          {title}
        </h1>
        <p className="card-subtitle">{subtitle}</p>
      </div>

      {/* ── Mode selectors ── */}
      <div className="card-section">
        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 220px', minWidth: 220 }}>
            <div className="section-label">Тип файлу</div>
            <div className="merge-mode-toggle">
              <button className={`mode-btn${fileType === 'pdf' ? ' active' : ''}`}
                onClick={() => switchFileType('pdf')} disabled={processing}>
                PDF
              </button>
              <button className={`mode-btn${fileType === 'docx' ? ' active' : ''}`}
                onClick={() => switchFileType('docx')} disabled={processing}>
                Word (.docx)
              </button>
              <button className={`mode-btn${fileType === 'xlsx' ? ' active' : ''}`}
                onClick={() => switchFileType('xlsx')} disabled={processing}>
                Excel (.xlsx)
              </button>
            </div>
          </div>
          <div style={{ flex: '1 1 220px', minWidth: 220 }}>
            <div className="section-label">Дія</div>
            <div className="merge-mode-toggle">
              <button className={`mode-btn${isProtect ? ' active' : ''}`}
                onClick={() => switchAction('protect')} disabled={processing}>
                Захистити
              </button>
              <button className={`mode-btn${!isProtect ? ' active' : ''}`}
                onClick={() => switchAction('unprotect')} disabled={processing}>
                Зняти захист
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── Drop zone ── */}
      <div className="card-section">
        <FileDropZone onFilesAdded={handleFilesAdded} accept={ext}
          disabled={processing} maxFiles={1} />
        {uploadErr && (
          <div className="conv-upload-err">
            <span>⚠ {uploadErr}</span>
            <button onClick={() => setUploadErr(null)}>×</button>
          </div>
        )}
      </div>

      {file && (
        <div className="card-section">

          {/* ── File card — neutral tint: file is just uploaded, not yet
              processed, so it shouldn't wear the same green "success" look
              as the actual result card below. ── */}
          <div className="eml-result-card eml-result-card--neutral" style={{ marginBottom: 16 }}>
            <div className="eml-result-icon">
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor"
                   strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="1" width="11" height="15" rx="1.5"/>
                <path d="M8 1L13 1L13 6Z"/>
              </svg>
            </div>
            <div className="eml-result-info">
              <div className="eml-result-name" title={file.name}>{file.name}</div>
              <div className="eml-result-meta">{formatSize(file.size)}</div>
            </div>
            {!processing && !isDone && (
              <button className="eml-btn-reset" onClick={() => {
                setFile(null); setError(null); setIsDone(false); setResultUrl(null)
              }}>× Прибрати</button>
            )}
          </div>

          {/* ── Password fields ── */}
          {!isDone && (
            <div className="eml-options-card">
              <div className="eml-options-title">
                <span className="eml-options-title-dot" />
                {isProtect ? 'Пароль для відкриття' : 'Поточний пароль документа'}
              </div>

              <div className="prot-field-wrap">
                <div className="prot-input-row">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    className="prot-input"
                    placeholder="Введіть пароль…"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    disabled={processing}
                    autoComplete="new-password"
                    maxLength={127}
                  />
                  <button className="prot-eye-btn" type="button"
                    onClick={() => setShowPassword(v => !v)}
                    aria-label={showPassword ? 'Приховати пароль' : 'Показати пароль'}>
                    <EyeIcon open={showPassword} />
                  </button>
                </div>
                {strength && (
                  <div className="prot-strength">
                    <span className="prot-strength-bar">
                      <span className="prot-strength-fill"
                        style={{
                          width: strength.label === 'Слабкий' ? '30%' : strength.label === 'Середній' ? '60%' : '100%',
                          background: strength.color,
                        }}
                      />
                    </span>
                    <span className="prot-strength-label" style={{ color: strength.color }}>
                      {strength.label}
                    </span>
                  </div>
                )}
              </div>

              {/* Advanced options — only for PDF protect (owner password + reader permissions) */}
              {isPdfProtect && (
                <>
                  <button className="prot-advanced-toggle" type="button"
                    onClick={() => setShowAdvanced(v => !v)}>
                    {showAdvanced ? '▲' : '▼'} Розширені налаштування
                  </button>

                  {showAdvanced && (
                    <>
                      <div className="eml-options-title" style={{ marginTop: 12 }}>
                        <span className="eml-options-title-dot" />
                        Пароль власника (для повного доступу)
                      </div>
                      <div className="prot-field-wrap">
                        <div className="prot-input-row">
                          <input
                            type={showOwner ? 'text' : 'password'}
                            className="prot-input"
                            placeholder="Залиште порожнім — буде як пароль відкриття"
                            value={ownerPass}
                            onChange={e => setOwnerPass(e.target.value)}
                            disabled={processing}
                            autoComplete="new-password"
                            maxLength={127}
                          />
                          <button className="prot-eye-btn" type="button"
                            onClick={() => setShowOwner(v => !v)}
                            aria-label={showOwner ? 'Приховати пароль' : 'Показати пароль'}>
                            <EyeIcon open={showOwner} />
                          </button>
                        </div>
                      </div>

                      <div className="eml-options-title" style={{ marginTop: 12 }}>
                        <span className="eml-options-title-dot" />
                        Дозволи для читача
                      </div>
                      <div className="prot-perms">
                        <PermToggle
                          checked={allowPrint}
                          onChange={setAllowPrint}
                          label="Дозволити друк"
                          desc="Читач може роздрукувати документ"
                        />
                        <PermToggle
                          checked={allowCopy}
                          onChange={setAllowCopy}
                          label="Дозволити копіювання тексту"
                          desc="Читач може виділяти та копіювати вміст"
                        />
                        <PermToggle
                          checked={allowModify}
                          onChange={setAllowModify}
                          label="Дозволити редагування"
                          desc="Читач може змінювати та анотувати документ"
                        />
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {error && (
            <div className="conv-row-err-msg" style={{ marginTop: 10 }}>{error}</div>
          )}

          {/* ── Actions ── */}
          {!isDone ? (
            <div className="eml-actions">
              <button className="btn-primary" onClick={handleSubmit}
                disabled={processing || !password.trim()}>
                {submitLabel}
              </button>
              {!processing && (
                <button className="eml-btn-reset" onClick={resetAll}>
                  Скинути
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="eml-result-card" style={{ marginTop: 12 }}>
                <div className="eml-result-icon" style={{ color: 'var(--pc-success)' }}>
                  <LockIcon open={!isProtect} color="currentColor" inline={false} />
                </div>
                <div className="eml-result-info">
                  <div className="eml-result-name">{resultName}</div>
                  <div className="eml-result-meta">
                    {isProtect
                      ? `${fileType === 'pdf' ? 'PDF зашифровано (AES-256)' : 'Документ зашифровано'} — готовий до завантаження`
                      : 'Захист знято — готовий до завантаження'}
                  </div>
                </div>
                <a className="eml-btn-download" href={resultUrl} download={resultName}>
                  ⬇ Завантажити
                </a>
              </div>

              <div className="eml-restart-banner">
                <span>{isProtect ? 'Захистити ще один файл?' : 'Зняти захист з іншого файлу?'}</span>
                <button className="eml-btn-restart" onClick={resetAll}>↻ Почати спочатку</button>
              </div>
            </>
          )}
        </div>
      )}

      {isDone && onSwitchTool && (
        <div className="card-section">
          {/* Only the decrypted (unprotect) PDF output is safe to pipe forward —
              an encrypted "protect" result can't be opened by the next tool
              without the password, so it's a terminal download-only result. */}
          <PostActionBlock
            onGoHome={() => onSwitchTool('home')}
            getResultFile={fileType === 'pdf' && !isProtect && resultBlob
              ? async () => new File([resultBlob], resultName, { type: 'application/pdf' })
              : undefined}
            resultInfo={fileType === 'pdf' && !isProtect && resultBlob
              ? { name: resultName, size: resultBlob.size, sourceLabel: 'Захист' }
              : undefined}
          />
        </div>
      )}
    </div>
  )
}
