/**
 * Safely load a PDF with automatic owner-encryption bypass.
 *
 * Behaviour:
 *  - Normal PDF           → loads as usual
 *  - Owner-only encrypted → loads with ignoreEncryption: true, calls onEncrypted()
 *  - Other errors         → rethrows so callers can handle them
 *
 * @param {ArrayBuffer|Uint8Array} bytes
 * @param {{ onEncrypted?: () => void }} [options]
 * @returns {Promise<import('pdf-lib').PDFDocument>}
 */
export async function safeLoadPDF(bytes, { onEncrypted } = {}) {
  const { PDFDocument } = await import('pdf-lib')
  try {
    return await PDFDocument.load(bytes)
  } catch (err) {
    if (typeof err?.message === 'string' && err.message.includes('encrypted')) {
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true })
      onEncrypted?.()
      return doc
    }
    throw err
  }
}
