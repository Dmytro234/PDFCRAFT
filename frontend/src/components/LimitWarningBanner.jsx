export default function LimitWarningBanner({ usedMB, limitMB, onDismiss }) {
  return (
    <div className="limit-soft-banner">
      <svg className="limit-soft-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/>
        <line x1="12" y1="9" x2="12" y2="13"/>
        <line x1="12" y1="17" x2="12.01" y2="17"/>
      </svg>
      <span className="limit-soft-text">
        Ви наближаєтесь до ліміту обробки:{' '}
        <strong>{Math.round(usedMB)} МБ</strong> з <strong>{limitMB} МБ</strong>.{' '}
        Рекомендуємо розбити операцію або стиснути файли.
      </span>
      <button className="limit-soft-close" onClick={onDismiss} title="Закрити">×</button>
    </div>
  )
}
