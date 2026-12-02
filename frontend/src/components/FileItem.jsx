import React from 'react'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import PageSelector from './PageSelector'
import { formatSize } from '../utils'
import { ValidationBadge } from './ToolSwitcherPanel'

function FileItem({
  id, file, index, total,
  onRemove, onMoveUp, onMoveDown,
  disabled, onPreview,
  isPageMode, isExpanded, onToggleExpand,
  selectedPages, onSelectionChange, onPageCountLoaded,
  validation, removing,
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id, disabled })

  const style = { transform: CSS.Transform.toString(transform), transition }

  const itemClass = [
    'file-item',
    isDragging  ? 'dragging'  : '',
    disabled    ? 'disabled'  : '',
    removing    ? 'removing'  : '',
    validation?.status === 'error' ? 'error' : '',
  ].filter(Boolean).join(' ')

  return (
    <div ref={setNodeRef} style={style} className={itemClass}>

      {/* ── Row ─────────────────────────────────────────────────────────── */}
      <div className="file-item-row">
        <span className="file-num">{index + 1}</span>

        <button
          {...attributes}
          {...listeners}
          disabled={disabled}
          title="Перетягніть для зміни порядку"
          className="file-drag-handle"
          aria-label="Drag handle"
        >
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
            <circle cx="5"  cy="4"  r="1.4" />
            <circle cx="11" cy="4"  r="1.4" />
            <circle cx="5"  cy="8"  r="1.4" />
            <circle cx="11" cy="8"  r="1.4" />
            <circle cx="5"  cy="12" r="1.4" />
            <circle cx="11" cy="12" r="1.4" />
          </svg>
        </button>

        <div className="file-icon-wrap">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <polyline points="14 2 14 8 20 8"/>
          </svg>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="file-name" title={file.filename} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.filename}</span>
            {validation && <ValidationBadge validation={validation} />}
          </div>
          {validation?.status === 'error' && validation.message && (
            <div className="fi-err-text">{validation.message}</div>
          )}
          {validation?.status === 'warning' && validation.message && (
            <div className="fi-warn-text">{validation.message}</div>
          )}
          <div className="file-size">{formatSize(file.size)}</div>
        </div>

        {isPageMode && (
          <button
            className={`file-btn-pages${isExpanded ? ' expanded' : ''}`}
            onClick={(e) => { e.stopPropagation(); onToggleExpand?.() }}
            disabled={disabled}
            title="Вибрати сторінки"
          >
            {selectedPages !== undefined ? `${selectedPages.length} стор.` : 'стор.'}
            <svg
              width="10" height="10"
              viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2.5"
              style={{
                marginLeft: '4px',
                transition: 'transform 0.2s',
                transform: isExpanded ? 'rotate(180deg)' : 'none',
              }}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        )}

        <div className="file-actions">
          <button
            className="file-btn-eye"
            onClick={(e) => { e.stopPropagation(); onPreview?.() }}
            disabled={disabled}
            title="Переглянути PDF"
          >
            <svg width="15" height="15" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"/>
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/>
            </svg>
          </button>
          <button
            className="file-btn"
            onClick={onMoveUp}
            disabled={disabled || index === 0}
            title="Перемістити вгору"
          >
            <svg width="11" height="11" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 15l7-7 7 7" />
            </svg>
          </button>
          <button
            className="file-btn"
            onClick={onMoveDown}
            disabled={disabled || index === total - 1}
            title="Перемістити вниз"
          >
            <svg width="11" height="11" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
            </svg>
          </button>
          <button
            className="file-btn remove"
            onClick={onRemove}
            disabled={disabled}
            title="Видалити файл"
          >
            <svg width="13" height="13" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      </div>

      {/* ── Page selector accordion ──────────────────────────────────────── */}
      {isPageMode && isExpanded && (
        <PageSelector
          file={file}
          selectedPages={selectedPages}
          onSelectionChange={onSelectionChange}
          onPageCountLoaded={onPageCountLoaded}
        />
      )}

    </div>
  )
}

export default React.memo(FileItem)
