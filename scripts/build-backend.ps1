# Builds the PDFCraft Flask backend into a standalone onedir executable via
# PyInstaller, then copies the result into backend-dist/ for electron-builder
# (see root package.json -> build.extraResources).

$ErrorActionPreference = "Stop"

$root    = Split-Path -Parent $PSScriptRoot
$backend = Join-Path $root "backend"
$python  = Join-Path $backend "venv\Scripts\python.exe"

if (-not (Test-Path $python)) {
    throw "Backend venv not found at $python. Create it first: cd backend; python -m venv venv; .\venv\Scripts\pip install -r requirements.txt"
}

Push-Location $backend
try {
    & $python -m PyInstaller pdfcraft_backend.spec --noconfirm
} finally {
    Pop-Location
}

$distSrc = Join-Path $backend "dist\PDFCraftBackend"
$distDst = Join-Path $root "backend-dist"

if (Test-Path $distDst) {
    Remove-Item $distDst -Recurse -Force
}
Copy-Item $distSrc $distDst -Recurse

Write-Host "Backend bundle ready at $distDst"
