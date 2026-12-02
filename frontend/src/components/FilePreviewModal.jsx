import NativePdfModal from './NativePdfModal'

// ─── File preview ─────────────────────────────────────────────────────────────
//
// Props (mutually exclusive data sources):
//   file — { file: File, filename, size, localId }   (individual file from list)
//   src  — { url?: string, bytes?: Uint8Array, name: string, size: number }
//
function FilePreviewModal({ file, src, subtitle, onClose }) {
  const filename = file ? file.filename : (src?.name ?? '')
  const fileSize = file ? file.size     : (src?.size ?? 0)
  const source   = file ? { blob: file.file } : { url: src?.url, bytes: src?.bytes }

  return (
    <NativePdfModal
      source={source}
      title={filename}
      subtitle={subtitle}
      size={fileSize}
      onClose={onClose}
    />
  )
}

export default FilePreviewModal
