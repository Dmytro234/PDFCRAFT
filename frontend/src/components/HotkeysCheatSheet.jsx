import React, { useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'

const IS_MAC = typeof navigator !== 'undefined' &&
  (navigator.platform?.includes('Mac') || navigator.userAgent?.includes('Mac'))

const CTRL = IS_MAC ? '⌘' : 'Ctrl'

const SECTIONS = [
  {
    title: 'Навігація',
    rows: [
      { keys: ['Alt', '0–9'],   desc: 'Перейти до інструменту' },
      { keys: ['Alt', 'Shift', '1'], desc: 'Додати файл до кожного' },
      { keys: ['Alt', 'Shift', '2'], desc: 'EML → PDF' },
      { keys: ['Alt', 'Shift', '3'], desc: 'Класифікація PDF' },
      { keys: ['Alt', 'Shift', '4'], desc: 'Захист паролем' },
      { keys: ['Alt', 'Shift', '5'], desc: 'Покращення PDF' },
      { keys: ['Alt', '→'],     desc: 'Наступний інструмент' },
      { keys: ['Alt', '←'],     desc: 'Попередній інструмент' },
      { keys: [CTRL, 'F'],      desc: 'Відкрити пошук у PDF' },
      { keys: [CTRL, 'B'],      desc: 'Згорнути / розгорнути сайдбар' },
    ],
  },
  {
    title: 'Файли',
    rows: [
      { keys: [CTRL, 'O'],           desc: 'Відкрити діалог завантаження' },
      { keys: ['Del'],               desc: 'Видалити виділений файл' },
      { keys: [CTRL, 'Shift', 'Del'],desc: 'Очистити всі файли' },
      { keys: [CTRL, 'A'],           desc: 'Виділити всі файли' },
      { keys: ['F2'],                desc: 'Перейменувати виділений файл' },
    ],
  },
  {
    title: 'Дії та обробка',
    rows: [
      { keys: [CTRL, 'Enter'],       desc: 'Запустити обробку' },
      { keys: ['Esc'],               desc: 'Скасувати обробку' },
      { keys: [CTRL, 'S'],           desc: 'Завантажити результат' },
      { keys: [CTRL, 'Shift', 'S'],  desc: 'Завантажити все (ZIP)' },
      { keys: [CTRL, 'R'],           desc: 'Скинути / почати знову' },
      { keys: [CTRL, 'Z'],           desc: 'Скасувати останню дію' },
      { keys: [CTRL, 'Y'],           desc: 'Повторити скасовану дію' },
    ],
  },
  {
    title: 'Перегляд та редактор сторінок',
    rows: [
      { keys: ['Space'],             desc: "Відкрити прев'ю виділеного файлу" },
      { keys: ['Esc'],               desc: "Закрити модал / прев'ю" },
      { keys: ['R'],                 desc: 'Повернути сторінку за годинниковою' },
      { keys: ['Shift', 'R'],        desc: 'Повернути проти годинникової' },
      { keys: ['Del'],               desc: 'Видалити поточну сторінку' },
      { keys: [CTRL, '↑'],           desc: 'Перемістити сторінку вгору' },
      { keys: [CTRL, '↓'],           desc: 'Перемістити сторінку вниз' },
    ],
  },
  {
    title: 'Інтерфейс',
    rows: [
      { keys: [CTRL, 'Shift', 'T'],  desc: 'Перемкнути тему' },
      { keys: ['?'],                 desc: 'Показати цей список' },
      { keys: [CTRL, 'K'],           desc: 'Пошук інструментів' },
    ],
  },
]

function Keys({ keys }) {
  return (
    <span className="hcs-keys">
      {keys.map((k, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span className="hcs-plus">+</span>}
          <kbd className="hcs-kbd">{k}</kbd>
        </React.Fragment>
      ))}
    </span>
  )
}

export default function HotkeysCheatSheet({ open, onClose }) {
  const handleKey = useCallback((e) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose() }
  }, [onClose])

  useEffect(() => {
    if (!open) return
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, handleKey])

  if (!open) return null

  return createPortal(
    <div className="hcs-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label="Гарячі клавіші">
      <div className="hcs-modal" onClick={e => e.stopPropagation()}>
        <div className="hcs-header">
          <h2 className="hcs-title">Гарячі клавіші</h2>
          <button className="hcs-close" onClick={onClose} aria-label="Закрити">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="3" y1="3" x2="13" y2="13"/>
              <line x1="13" y1="3" x2="3" y2="13"/>
            </svg>
          </button>
        </div>

        <div className="hcs-body">
          {SECTIONS.map(section => (
            <section key={section.title} className="hcs-section">
              <h3 className="hcs-section-title">{section.title}</h3>
              <ul className="hcs-list">
                {section.rows.map((row, i) => (
                  <li key={i} className="hcs-row">
                    <Keys keys={row.keys} />
                    <span className="hcs-desc">{row.desc}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <div className="hcs-footer">
          <kbd className="hcs-kbd">Esc</kbd>
          <span> для закриття · </span>
          <kbd className="hcs-kbd">?</kbd>
          <span> щоб відкрити знову</span>
        </div>
      </div>
    </div>,
    document.body,
  )
}
