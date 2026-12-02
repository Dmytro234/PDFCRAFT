const { app, BrowserWindow } = require('electron')
const path = require('path')
const http = require('http')
const net = require('net')
const { spawn } = require('child_process')

const IS_DEV = process.env.ELECTRON_DEV === '1'

let PORT = null
let HEALTH_URL = null
let backendProcess = null
let mainWindow = null

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })
}

function startBackend() {
  let exe
  let args
  let cwd

  if (IS_DEV) {
    const backendDir = path.join(__dirname, '..', 'backend')
    exe = path.join(backendDir, 'venv', 'Scripts', 'python.exe')
    args = ['app.py']
    cwd = backendDir
  } else {
    const backendDir = path.join(process.resourcesPath, 'backend')
    exe = path.join(backendDir, 'PDFCraftBackend.exe')
    args = []
    cwd = backendDir
  }

  backendProcess = spawn(exe, args, {
    cwd,
    env: {
      ...process.env,
      PDFCRAFT_PORT: PORT,
      DESKTOP_MODE: '1',
    },
    windowsHide: true,
  })

  backendProcess.stdout?.on('data', (d) => console.log(`[backend] ${d}`.trimEnd()))
  backendProcess.stderr?.on('data', (d) => console.error(`[backend] ${d}`.trimEnd()))
  backendProcess.on('error', (err) => console.error('[backend] failed to start:', err))
  backendProcess.on('exit', (code) => console.log(`[backend] exited with code ${code}`))
}

function waitForBackend(timeoutMs = 30000) {
  const start = Date.now()
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const req = http.get(HEALTH_URL, (res) => {
        res.resume()
        if (res.statusCode === 200) {
          resolve()
        } else {
          retry()
        }
      })
      req.on('error', retry)
    }
    const retry = () => {
      if (Date.now() - start > timeoutMs) {
        reject(new Error('Backend did not become ready in time'))
        return
      }
      setTimeout(tryOnce, 300)
    }
    tryOnce()
  })
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    autoHideMenuBar: true,
    backgroundColor: '#0F1117',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
    },
  })

  mainWindow.loadFile(path.join(__dirname, 'loading.html'))

  mainWindow.on('closed', () => {
    mainWindow = null
  })
}

function killBackend() {
  if (backendProcess && !backendProcess.killed) {
    backendProcess.kill()
    backendProcess = null
  }
}

app.whenReady().then(async () => {
  PORT = await getFreePort().catch(() => process.env.PDFCRAFT_PORT || '5000')
  HEALTH_URL = `http://127.0.0.1:${PORT}/api/health`

  createWindow()
  startBackend()

  try {
    await waitForBackend()
  } catch (err) {
    console.error(err)
  }

  if (mainWindow) mainWindow.loadURL(`http://127.0.0.1:${PORT}`)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  killBackend()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', killBackend)
