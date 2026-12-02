import NativePdfModal from './NativePdfModal'

// Preview of an in-memory PDF (tool results). Thin adapter over NativePdfModal.
function PDFViewerModal({ pdfBytes, title, subtitle, fileName, onClose, onDownload, downloadLabel = 'Завантажити PDF' }) {
  return (
    <NativePdfModal
      source={{ bytes: pdfBytes }}
      title={title}
      fileName={fileName}
      subtitle={subtitle}
      size={pdfBytes?.byteLength}
      onClose={onClose}
      onDownload={onDownload}
      downloadLabel={downloadLabel}
    />
  )
}

export default PDFViewerModal
