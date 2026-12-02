import JSZip from 'jszip'

// Archive extensions this module can open. .zip goes through jszip (fast,
// no WASM); everything else is handled by 7z-wasm, lazy-loaded only when
// one of these is actually encountered so ordinary users never pay for it.
export const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz'])

let sevenZipModulePromise = null

// Lazy-load the 7z-wasm engine (~1.6 MB wasm) only on first use.
function loadSevenZip() {
  if (!sevenZipModulePromise) {
    sevenZipModulePromise = (async () => {
      const [{ default: SevenZip }, wasmUrl] = await Promise.all([
        import('7z-wasm'),
        import('7z-wasm/7zz.wasm?url').then(m => m.default),
      ])
      const wasmBinary = await fetch(wasmUrl).then(r => r.arrayBuffer())
      return SevenZip({ wasmBinary })
    })()
  }
  return sevenZipModulePromise
}

// Group flat "path" entries into { file, folderPath } pairs. folderPath
// preserves the FULL nested directory path (e.g. "ClientCases/ClientA") so
// multi-level subfolders inside one archive stay distinguishable — a flat
// archive (no subfolders at all) is grouped under the archive's own name.
function groupExtractedFiles(rawEntries, baseName) {
  const hasSubfolder = rawEntries.some(e => e.path.split('/').filter(Boolean).length > 1)
  return rawEntries.map(({ path, bytes }) => {
    const parts    = path.split('/').filter(Boolean)
    const filename = parts[parts.length - 1]
    const dirParts = parts.slice(0, -1)
    const folderPath = hasSubfolder
      ? (dirParts.length > 0 ? dirParts.join('/') : null)
      : baseName
    return { file: new File([bytes], filename), folderPath }
  })
}

function stripArchiveExt(name) {
  return name.replace(/\.(zip|rar|7z|tar\.gz|tgz|tar\.bz2|tar|gz|bz2|xz)$/i, '')
}

// ── .zip via jszip ──────────────────────────────────────────────────────────

async function extractZip(archiveFile) {
  const zip = await JSZip.loadAsync(await archiveFile.arrayBuffer())
  const baseName = stripArchiveExt(archiveFile.name) || 'архів'

  const paths = Object.keys(zip.files).filter(p => {
    const entry = zip.files[p]
    if (!entry || entry.dir) return false
    if (p.startsWith('__MACOSX/')) return false
    const base = p.split('/').pop()
    return base && !base.startsWith('.')
  })

  const rawEntries = []
  for (const path of paths) {
    const blob = await zip.files[path].async('blob')
    rawEntries.push({ path, bytes: new Uint8Array(await blob.arrayBuffer()) })
  }
  return groupExtractedFiles(rawEntries, baseName)
}

// ── Everything else (.rar, .7z, .tar, .tar.gz/.tgz, .tar.bz2, .gz, .bz2, .xz) via 7z-wasm ──

let jobCounter = 0

function walkFs(sevenZip, dir, prefix, out) {
  for (const item of sevenZip.FS.readdir(dir)) {
    if (item === '.' || item === '..') continue
    const full = `${dir}/${item}`
    const st = sevenZip.FS.stat(full)
    if (sevenZip.FS.isDir(st.mode)) {
      walkFs(sevenZip, full, prefix ? `${prefix}/${item}` : item, out)
    } else if (!item.startsWith('.')) {
      out.push({ path: prefix ? `${prefix}/${item}` : item, bytes: sevenZip.FS.readFile(full) })
    }
  }
}

// Recursively remove a directory from the WASM virtual FS — the module is a
// cached singleton (reused across archive uploads in the same session), so
// every job must clean up after itself or later jobs would collide on paths.
function rmrf(sevenZip, dir) {
  let entries
  try {
    entries = sevenZip.FS.readdir(dir)
  } catch {
    return
  }
  for (const item of entries) {
    if (item === '.' || item === '..') continue
    const full = `${dir}/${item}`
    const st = sevenZip.FS.stat(full)
    if (sevenZip.FS.isDir(st.mode)) rmrf(sevenZip, full)
    else sevenZip.FS.unlink(full)
  }
  sevenZip.FS.rmdir(dir)
}

async function extractGeneric(archiveFile) {
  const sevenZip = await loadSevenZip()
  const data = new Uint8Array(await archiveFile.arrayBuffer())

  // Unique per-call job directory — avoids path collisions when several
  // archives are extracted through the same cached WASM instance. The
  // source file keeps its real name/extension inside it: 7z derives the
  // intermediate ".tar" name (for .tar.gz etc) from the input filename,
  // so an extensionless name would break that derivation.
  const jobDir = `/job${++jobCounter}_${Date.now()}`
  sevenZip.FS.mkdir(jobDir)

  const writeAndExtract = (fpath, bytes, outDir) => {
    const stream = sevenZip.FS.open(fpath, 'w+')
    sevenZip.FS.write(stream, bytes, 0, bytes.length)
    sevenZip.FS.close(stream)
    sevenZip.FS.mkdir(outDir)
    sevenZip.callMain(['x', fpath, '-o' + outDir, '-y', '-bd'])
    sevenZip.FS.unlink(fpath)
  }

  let outDir = `${jobDir}/out1`
  try {
    writeAndExtract(`${jobDir}/${archiveFile.name}`, data, outDir)
    let listing = sevenZip.FS.readdir(outDir).filter(n => n !== '.' && n !== '..')

    // A compressed tar (.tar.gz, .tgz, .tar.bz2, ...) unwraps to a single
    // intermediate .tar in one pass — run a second pass to get the real files.
    if (listing.length === 1 && /\.tar$/i.test(listing[0])) {
      const innerName  = listing[0]
      const innerBytes = sevenZip.FS.readFile(`${outDir}/${innerName}`)
      rmrf(sevenZip, outDir)
      outDir = `${jobDir}/out2`
      writeAndExtract(`${jobDir}/${innerName}`, innerBytes, outDir)
    }

    const rawEntries = []
    walkFs(sevenZip, outDir, '', rawEntries)

    const baseName = stripArchiveExt(archiveFile.name) || 'архів'
    return groupExtractedFiles(rawEntries, baseName)
  } finally {
    rmrf(sevenZip, jobDir)
  }
}

/**
 * Extract an archive File into [{ file: File, folderPath: string }, ...].
 * folderPath groups entries by their top-level folder inside the archive,
 * or by the archive's own name when it has no subfolders.
 */
export async function extractArchive(archiveFile) {
  const ext = archiveFile.name.split('.').pop()?.toLowerCase() || ''
  if (ext === 'zip') return extractZip(archiveFile)
  return extractGeneric(archiveFile)
}
