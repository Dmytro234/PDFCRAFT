import { useState } from 'react'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  rectSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable'
import FileItem from './FileItem'
import FileCard from './FileCard'
import FilePreviewModal from './FilePreviewModal'
import { formatSize } from '../utils'

function FileList({
  files, onReorder, onRemove, disabled,
  isPageMode, pageSelection, onPageSelectionChange, onPageCountLoaded,
  validationMap, viewMode = 'list', onAddMore,
}) {
  const sensors = useSensors(
    useSensor(PointerSensor,  { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const handleDragEnd = ({ active, over }) => {
    if (!over || active.id === over.id) return
    const oldIndex = files.findIndex((f) => f.localId === active.id)
    const newIndex = files.findIndex((f) => f.localId === over.id)
    onReorder(arrayMove(files, oldIndex, newIndex))
  }

  const [previewFile,  setPreviewFile]  = useState(null)
  const [expandedIds,  setExpandedIds]  = useState(new Set())
  const [removingIds,  setRemovingIds]  = useState(new Set())

  const toggleExpand = (localId) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(localId)) next.delete(localId)
      else next.add(localId)
      return next
    })
  }

  // Animate out then remove
  const handleRemove = (localId) => {
    setRemovingIds((prev) => new Set([...prev, localId]))
    setTimeout(() => {
      onRemove(localId)
      setRemovingIds((prev) => {
        const next = new Set(prev)
        next.delete(localId)
        return next
      })
    }, 320)
  }

  const totalSize  = files.reduce((sum, f) => sum + f.size, 0)
  const errorCount = files.filter(f => validationMap?.[f.localId]?.status === 'error').length

  const fileWord = (n) =>
    n === 1 ? 'файл' : n < 5 ? 'файли' : 'файлів'

  // Page-selection accordion needs the row layout — grid has no room for it
  const effectiveViewMode = isPageMode ? 'list' : viewMode
  const isGrid = effectiveViewMode === 'grid'

  return (
    <div>
      {/* Error summary banner */}
      {errorCount > 0 && (
        <div className="fl-error-banner">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none"
               stroke="currentColor" strokeWidth="2" style={{ flexShrink: 0 }}>
            <circle cx="12" cy="12" r="10"/>
            <line x1="12" y1="8" x2="12" y2="12"/>
            <line x1="12" y1="16" x2="12.01" y2="16"/>
          </svg>
          <span>
            {errorCount} {fileWord(errorCount)}{' '}
            {errorCount === 1 ? 'пошкоджений або недійсний' : 'пошкоджені або недійсні'}
          </span>
        </div>
      )}

      {/* File count + total size */}
      <div style={{ marginBottom: '10px' }}>
        <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
          {files.length} {fileWord(files.length)} · {formatSize(totalSize)} загалом
        </span>
      </div>

      {isGrid && files.length > 1 && (
        <div className="fg-drag-hint">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
            <path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l3 3 3-3M19 9l3 3-3 3M2 12h20M12 2v20" />
          </svg>
          <span>Порядок файлів можна скорегувати шляхом перетягування</span>
        </div>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={files.map((f) => f.localId)}
          strategy={isGrid ? rectSortingStrategy : verticalListSortingStrategy}
        >
          <div className={isGrid ? 'fg-grid' : undefined}>
            {files.map((file, index) => (
              isGrid ? (
                <FileCard
                  key={file.localId}
                  id={file.localId}
                  file={file}
                  index={index}
                  disabled={disabled}
                  removing={removingIds.has(file.localId)}
                  onRemove={() => handleRemove(file.localId)}
                  onPreview={() => setPreviewFile(file)}
                  validation={validationMap?.[file.localId]}
                />
              ) : (
                <FileItem
                  key={file.localId}
                  id={file.localId}
                  file={file}
                  index={index}
                  total={files.length}
                  disabled={disabled}
                  removing={removingIds.has(file.localId)}
                  onRemove={() => handleRemove(file.localId)}
                  onMoveUp={() => index > 0 && onReorder(arrayMove(files, index, index - 1))}
                  onMoveDown={() =>
                    index < files.length - 1 && onReorder(arrayMove(files, index, index + 1))
                  }
                  onPreview={() => setPreviewFile(file)}
                  isPageMode={isPageMode}
                  isExpanded={expandedIds.has(file.localId)}
                  onToggleExpand={() => toggleExpand(file.localId)}
                  selectedPages={pageSelection[file.localId]}
                  onSelectionChange={(pages) => onPageSelectionChange(file.localId, pages)}
                  onPageCountLoaded={(n) => onPageCountLoaded(file.localId, n)}
                  validation={validationMap?.[file.localId]}
                />
              )
            ))}
            {isGrid && onAddMore && (
              <button
                type="button"
                className="fg-add-card"
                onClick={onAddMore}
                disabled={disabled}
                title="Додати файли"
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
                <span>Додати файли</span>
              </button>
            )}
          </div>
        </SortableContext>
      </DndContext>

      {previewFile && (
        <FilePreviewModal
          file={previewFile}
          onClose={() => setPreviewFile(null)}
        />
      )}
    </div>
  )
}

export default FileList
