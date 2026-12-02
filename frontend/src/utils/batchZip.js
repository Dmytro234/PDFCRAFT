import { Zip, ZipDeflate } from 'fflate'

export function planBatches(files, chunkSizeMB) {
  const chunkBytes = chunkSizeMB * 1024 * 1024
  const sorted = [...files].sort((a, b) => b.size - a.size)
  const bins = []
  const binSizes = []

  for (const file of sorted) {
    if (file.size >= chunkBytes) {
      bins.push([file])
      binSizes.push(file.size)
      continue
    }
    let placed = false
    let bestIdx = -1
    let bestFit = -1
    for (let i = 0; i < bins.length; i++) {
      if (binSizes[i] + file.size <= chunkBytes && binSizes[i] > bestFit) {
        bestFit = binSizes[i]
        bestIdx = i
      }
    }
    if (bestIdx !== -1) {
      bins[bestIdx].push(file)
      binSizes[bestIdx] += file.size
      placed = true
    }
    if (!placed) {
      bins.push([file])
      binSizes.push(file.size)
    }
  }

  return bins
}

export function hasFsAccess() {
  return 'showSaveFilePicker' in window
}

function uniquifyName(name, seen) {
  if (!seen[name]) {
    seen[name] = 1
    return name
  }
  seen[name]++
  return name.replace(/\.pdf$/i, ` (${seen[name]}).pdf`)
}

function buildManifestText(batchFileArrays, toolName, today) {
  const lines = [
    `PDFCraft — ${toolName}`,
    `Дата: ${today}`,
    `Всього архівів: ${batchFileArrays.length}`,
    '',
  ]
  let fileOffset = 1
  batchFileArrays.forEach((files, i) => {
    const sizeMB = (files.reduce((s, f) => s + f.size, 0) / 1024 / 1024).toFixed(1)
    const last   = fileOffset + files.length - 1
    lines.push(`Архів ${i + 1}: файли ${fileOffset}–${last} (${files.length} шт., ${sizeMB} МБ)`)
    fileOffset += files.length
  })
  return lines.join('\n')
}

async function writeZipStream(entries, writable, { onFileProgress, signal } = {}) {
  return new Promise((resolve, reject) => {
    const zip = new Zip((err, chunk, final) => {
      if (err) { writable.abort(err); return reject(err) }
      writable.write(chunk)
      if (final) { writable.close(); resolve() }
    })

    ;(async () => {
      try {
        let bytesProcessed = 0
        const CHUNK = 512 * 1024
        const YIELD_EVERY = 4 * 1024 * 1024

        for (let ei = 0; ei < entries.length; ei++) {
          if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
          const { name, data } = entries[ei]
          const deflate = new ZipDeflate(name, { level: 0 })
          zip.add(deflate)

          let offset = 0
          while (offset < data.length) {
            const end   = Math.min(offset + CHUNK, data.length)
            const slice = data.subarray(offset, end)
            const isLast = end >= data.length
            deflate.push(slice, isLast)
            offset = end
            bytesProcessed += slice.length

            if (bytesProcessed % YIELD_EVERY < CHUNK) {
              await new Promise(r => setTimeout(r, 0))
            }
          }
          onFileProgress?.(ei)
        }
        zip.end()
      } catch (err) {
        reject(err)
      }
    })()
  })
}

async function buildZipBlob(entries, { onFileProgress, signal } = {}) {
  const parts = []
  const zip = new Zip((err, chunk, final) => {
    if (!err) parts.push(chunk)
  })

  const CHUNK = 512 * 1024
  const YIELD_EVERY = 4 * 1024 * 1024
  let bytesProcessed = 0

  for (let ei = 0; ei < entries.length; ei++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const { name, data } = entries[ei]
    const deflate = new ZipDeflate(name, { level: 0 })
    zip.add(deflate)

    let offset = 0
    while (offset < data.length) {
      const end   = Math.min(offset + CHUNK, data.length)
      const slice = data.subarray(offset, end)
      const isLast = end >= data.length
      deflate.push(slice, isLast)
      offset = end
      bytesProcessed += slice.length

      if (bytesProcessed % YIELD_EVERY < CHUNK) {
        await new Promise(r => setTimeout(r, 0))
      }
    }
    onFileProgress?.(ei)
  }
  zip.end()

  const blob = new Blob(parts, { type: 'application/zip' })
  return blob
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob)
  const a   = document.createElement('a')
  a.href     = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}

export async function downloadBatches(batches, options = {}) {
  const {
    toolName = 'PDFCraft',
    baseName = 'files',
    onBatchStart,
    onBatchProgress,
    onBatchDone,
    onBatchError,
    onAllDone,
    signal,
    getZipName,
  } = options

  const today = new Date().toLocaleDateString('uk-UA')

  for (let bi = 0; bi < batches.length; bi++) {
    if (signal?.aborted) break

    const batch = batches[bi]
    onBatchStart?.(bi, batches.length)

    try {
      const seen    = {}
      const entries = []

      if (bi === 0 && batches.length > 1) {
        const manifestText = buildManifestText(
          batches.map(b => b.files),
          toolName,
          today,
        )
        const enc = new TextEncoder().encode(manifestText)
        entries.push({ name: '_manifest.txt', data: enc })
      }

      for (let fi = 0; fi < batch.files.length; fi++) {
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
        const file      = batch.files[fi]
        const rawName   = batch.names?.[fi] || file.name
        const uName     = uniquifyName(rawName, seen)
        const buf       = await file.arrayBuffer()
        entries.push({ name: uName, data: new Uint8Array(buf) })
        onBatchProgress?.(bi, batches.length, fi, batch.files.length, uName)
      }

      const zipName = getZipName
        ? getZipName(bi, batches.length)
        : batches.length === 1
          ? `${baseName}.zip`
          : `${baseName}_частина_${bi + 1}.zip`

      let downloaded = false

      if (hasFsAccess()) {
        try {
          const handle = await window.showSaveFilePicker({
            suggestedName: zipName,
            types: [{ description: 'ZIP archive', accept: { 'application/zip': ['.zip'] } }],
          })
          const writable = await handle.createWritable()
          await writeZipStream(entries, writable, {
            onFileProgress: (fi) => onBatchProgress?.(bi, batches.length, fi, batch.files.length, ''),
            signal,
          })
          downloaded = true
        } catch (err) {
          // Cancelling the native Save-As dialog also throws AbortError, same
          // as our own stop-button signal — only the signal means "stop
          // everything"; a dismissed picker should just fall back to a blob
          // download instead of silently killing the rest of the batch.
          if (signal?.aborted) throw err
        }
      }

      if (!downloaded) {
        const blob = await buildZipBlob(entries, {
          onFileProgress: (fi) => onBatchProgress?.(bi, batches.length, fi, batch.files.length, ''),
          signal,
        })
        triggerBlobDownload(blob, zipName)
      }

      onBatchDone?.(bi, batches.length)
    } catch (err) {
      if (err.name === 'AbortError') break
      onBatchError?.(bi, err)
    }

    if (bi < batches.length - 1 && !signal?.aborted) {
      await new Promise(r => setTimeout(r, 1500))
    }
  }

  onAllDone?.()
}
