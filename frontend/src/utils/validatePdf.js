import { pdfjsLib } from '../pdfCache'

/**
 * Validate a PDF File object.
 * Returns { status: 'ok' | 'warning' | 'error', message: string | null }
 */
export async function validatePdf(file) {
  try {
    const buffer = await file.arrayBuffer()

    // Check magic bytes: %PDF-. Per the PDF spec (ISO 32000-1 §7.5.2), the
    // header isn't required at byte 0 — readers must tolerate up to 1024
    // bytes of leading junk (BOM, mail-gateway wrapper, export-tool
    // preamble) before it. Adobe/Chrome/pdf.js all scan for it rather than
    // requiring an exact offset, so checking only bytes 0-4 here rejected
    // real, normally-openable PDFs that happen to have such a preamble.
    const SCAN_WINDOW = 1024
    const scanLen = Math.min(SCAN_WINDOW, buffer.byteLength)
    const head = new Uint8Array(buffer, 0, scanLen)
    const SIG = [0x25, 0x50, 0x44, 0x46, 0x2D] // %PDF-
    let hasHeader = false
    for (let i = 0; i <= scanLen - SIG.length; i++) {
      if (SIG.every((b, j) => head[i + j] === b)) { hasHeader = true; break }
    }
    if (!hasHeader) {
      return { status: 'error', message: 'Файл не є PDF (невірний заголовок)' }
    }

    const task = pdfjsLib.getDocument({ data: new Uint8Array(buffer) })

    let doc
    try {
      doc = await task.promise
    } catch (err) {
      const name = err?.name  || ''
      const msg  = (err?.message || '').toLowerCase()
      if (name === 'PasswordException' || msg.includes('password') || msg.includes('encrypt')) {
        return { status: 'warning', message: 'Файл захищений паролем' }
      }
      return { status: 'error', message: 'Файл пошкоджений або не читабельний' }
    }

    // Verify at least one page can be accessed
    await doc.getPage(1)
    doc.destroy()

    return { status: 'ok', message: null }
  } catch {
    return { status: 'error', message: 'Файл пошкоджений або не читабельний' }
  }
}
