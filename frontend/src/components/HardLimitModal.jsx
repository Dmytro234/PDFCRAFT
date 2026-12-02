import { createPortal } from 'react-dom'

function AlertOctagonIcon() {
  return (
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#F87171" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2"/>
      <line x1="12" y1="8" x2="12" y2="12"/>
      <line x1="12" y1="16" x2="12.01" y2="16"/>
    </svg>
  )
}

export default function HardLimitModal({ stats, excess, batchPlan, onClose, onSelectFiles, onBatchProcess, onGoCompress }) {
  return createPortal(
    <div className="limit-overlay" onClick={onClose}>
      <div className="limit-modal" onClick={e => e.stopPropagation()}>

        <div className="limit-modal-hdr">
          <div className="limit-modal-icon">
            <AlertOctagonIcon />
          </div>
          <div>
            <div className="limit-modal-title">Перевищено ліміт обробки</div>
            <div className="limit-modal-sub">
              {Math.round(stats.totalMB)} МБ / {stats.limitMB} МБ · {stats.totalCount} файл.
              {' '}Оберіть спосіб продовжити:
            </div>
          </div>
        </div>

        <div
          className="limit-solution-card"
          onClick={onSelectFiles}
        >
          <div className="limit-sol-hdr">
            <span className="limit-sol-title">Видалити частину файлів</span>
          </div>
          <div className="limit-sol-desc">
            Видаліть приблизно {excess.removeCount} файлів (~{excess.removeMB} МБ), щоб вкластися в ліміт.
          </div>
        </div>

        <div
          className="limit-solution-card limit-solution-card--rec"
          onClick={onBatchProcess}
        >
          <div className="limit-sol-hdr">
            <span className="limit-sol-title">Обробити по частинах</span>
            <span className="limit-rec-badge">РЕКОМЕНДОВАНО</span>
          </div>
          <div className="limit-sol-desc">
            PDFCraft автоматично розіб'є файли на {batchPlan.length} ZIP-архіви та завантажить їх послідовно.
          </div>
          {batchPlan.length > 0 && (
            <div className="limit-plan-preview">
              {batchPlan.map((b, i) => (
                <div key={i}>
                  {i + 1}. результат_частина_{i + 1}.zip — {b.fileCount} файл. ({Math.round(b.sizeMB)} МБ)
                </div>
              ))}
            </div>
          )}
        </div>

        {onGoCompress && (
          <div
            className="limit-solution-card"
            onClick={onGoCompress}
          >
            <div className="limit-sol-hdr">
              <span className="limit-sol-title">Стиснути PDF перед обробкою</span>
            </div>
            <div className="limit-sol-desc">
              Перейдіть до інструменту стиснення, зменшіть розмір файлів, після чого поверніться назад.
            </div>
          </div>
        )}

        <div className="limit-modal-footer">
          <button className="btn-ghost" onClick={onClose}>Скасувати</button>
        </div>

      </div>
    </div>,
    document.body,
  )
}
