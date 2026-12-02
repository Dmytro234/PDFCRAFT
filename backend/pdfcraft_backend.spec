# PyInstaller spec for the PDFCraft desktop backend (onedir build).
# Build with:  pyinstaller pdfcraft_backend.spec
# Output:      backend/dist/PDFCraftBackend/  (copied to backend-dist/ by build script)

import sys
from pathlib import Path

block_cipher = None
ROOT = Path(SPECPATH)

a = Analysis(
    ['app.py'],
    pathex=[str(ROOT)],
    binaries=[],
    datas=[],
    hiddenimports=[
        'pikepdf',
        'fitz',
        'pdf2docx',
        'reportlab',
        'reportlab.pdfbase.ttfonts',
        'reportlab.pdfbase.pdfmetrics',
        'reportlab.platypus',
        'reportlab.lib.styles',
        'reportlab.lib.enums',
        'reportlab.lib.pagesizes',
        'reportlab.lib.units',
        'reportlab.lib.colors',
        'openpyxl',
        'pdfplumber',
        'pdfminer',
        'pdfminer.high_level',
        'pdfminer.layout',
        'markdown',
        'requests',
        'email',
        'email.policy',
        'xml.sax.saxutils',
    ],
    hookspath=[],
    runtime_hooks=[],
    # Heavy / optional deps that are not bundled in Phase 1 — converter.py and
    # pdf_to_html.py already import these lazily inside try/except ImportError,
    # so excluding them keeps the bundle small without breaking core features.
    excludes=[
        'weasyprint',
        'cairosvg',
        'pytesseract',
        'ocrmypdf',
        'easyocr',
        'torch',
        'matplotlib',
    ],
    noarchive=False,
    cipher=block_cipher,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='PDFCraftBackend',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=True,
    disable_windowed_traceback=False,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=False,
    name='PDFCraftBackend',
)
