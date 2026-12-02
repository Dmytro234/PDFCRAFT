import os
import re
import sys
import tempfile
import logging
import uuid
import time
import shutil
import subprocess
import threading
import datetime
import base64
import json
import zipfile
from io import BytesIO
from pathlib import Path

from flask import Flask, request, jsonify, send_file, send_from_directory, Response
from flask_cors import CORS
from flask_limiter import Limiter
from flask_limiter.util import get_remote_address
from werkzeug.utils import secure_filename

from pdf_processor import merge_pdfs, split_pdf_into_parts
from converter import ConversionEngine, ConversionOptions
from pdf_to_html import PdfToHtmlConverter, HtmlConversionOptions

log = logging.getLogger(__name__)

# Load .env file so Flask sees VITE_* and other project vars at runtime
try:
    from dotenv import load_dotenv as _load_dotenv
    _env_path = os.path.join(os.path.dirname(__file__), '..', '.env')
    _load_dotenv(_env_path, override=False)  # override=False: system env wins
except Exception:
    pass

_engine = ConversionEngine()

# ---------------------------------------------------------------------------
# App setup
# ---------------------------------------------------------------------------

# Desktop mode: set by electron/main.js when spawning the bundled backend.
DESKTOP_MODE = os.environ.get('DESKTOP_MODE') == '1'
FROZEN = getattr(sys, 'frozen', False)

if FROZEN:
    DATA_DIR = os.path.join(os.environ.get('LOCALAPPDATA', tempfile.gettempdir()), 'PDFCraft')
    UPLOAD_DIR = os.path.join(DATA_DIR, 'tmp_uploads')
else:
    UPLOAD_DIR = os.path.join(os.path.dirname(__file__), 'tmp_uploads')
os.makedirs(UPLOAD_DIR, exist_ok=True)

# Resolved absolute path — used for path-traversal checks
UPLOAD_DIR_REAL = str(Path(UPLOAD_DIR).resolve())

if FROZEN:
    FRONTEND_DIST = os.path.join(os.path.dirname(sys.executable), '..', 'frontend-dist')
else:
    FRONTEND_DIST = os.path.join(os.path.dirname(__file__), '..', 'frontend', 'dist')
FRONTEND_DIST = os.path.normpath(FRONTEND_DIST)
FRONTEND_DIST_REAL = str(Path(FRONTEND_DIST).resolve()) if os.path.isdir(FRONTEND_DIST) else FRONTEND_DIST

app = Flask(__name__)

# CORS — restrict to localhost only; override with CORS_ORIGINS env var for staging
_cors_origins_env = os.environ.get('CORS_ORIGINS', '')
if _cors_origins_env:
    _allowed_origins = [o.strip() for o in _cors_origins_env.split(',') if o.strip()]
else:
    _allowed_origins = [
        'http://localhost:5173',
        'http://localhost:3000',
        'http://127.0.0.1:5173',
        'http://127.0.0.1:3000',
        'http://127.0.0.1:5000',
    ]
    # Ports / host from .env (FRONTEND_PORT, PDFCRAFT_PORT, PUBLIC_HOST)
    _fe_port = os.environ.get('FRONTEND_PORT', '3010')
    _be_port = os.environ.get('PDFCRAFT_PORT', '5010')
    for _h in {'localhost', '127.0.0.1', os.environ.get('PUBLIC_HOST', '').strip()} - {''}:
        _allowed_origins += [f'http://{_h}:{_fe_port}', f'http://{_h}:{_be_port}']
CORS(app, origins=_allowed_origins, supports_credentials=False,
     expose_headers=['X-Email-Count', 'X-Part-Count'])

# Rate limiting — Redis when available, memory fallback for local dev
_REDIS_URL = os.environ.get('REDIS_URL', '')
_storage_uri = _REDIS_URL if _REDIS_URL else 'memory://'
limiter = Limiter(
    get_remote_address,
    app=app,
    default_limits=[],
    storage_uri=_storage_uri,
)

MAX_FILE_SIZE = 512 * 1024 * 1024  # 512 MB

# EML→PDF merge accepts much larger batches than the general per-file cap.
# Flask's Request.max_content_length is a read-only proxy to this app-wide
# config in the installed Flask version (no per-route override available),
# so the global ceiling has to cover the biggest consumer (this route).
# Every other route still enforces its own tighter MAX_FILE_SIZE check on
# the parsed request, so this doesn't loosen what they actually accept —
# it only changes whether an oversized body is rejected before or after
# Flask parses it.
EML_MERGE_MAX_TOTAL_MB = 3000
# If the merged output PDF exceeds this, it's split into page-count parts
# and returned as a ZIP instead of one huge PDF.
EML_SPLIT_PART_MAX_MB = 150

app.config['MAX_CONTENT_LENGTH'] = EML_MERGE_MAX_TOTAL_MB * 1024 * 1024 + 5 * 1024 * 1024

# Text-field length guards
_MAX_TEXT_FIELD = 500
_MAX_FILTER_LEN = 200

# ---------------------------------------------------------------------------
# Security helpers
# ---------------------------------------------------------------------------

def _file_error(msg: str, code: int = 400):
    return jsonify({'error': msg}), code


def _safe_error(public_msg: str, exc: Exception, code: int = 500):
    """Log full exception server-side; return a generic message to the client."""
    log.exception(public_msg)
    return jsonify({'error': public_msg}), code


def _assert_inside(path: str, base_real: str):
    """Raise ValueError if resolved path escapes base directory."""
    resolved = str(Path(path).resolve())
    if not resolved.startswith(base_real + os.sep) and resolved != base_real:
        raise ValueError(f'Path escapes allowed directory: {path}')


def _validate_pdf_magic(data: bytes) -> bool:
    """
    Per the PDF spec (ISO 32000-1 §7.5.2), the %PDF- header isn't required at
    byte 0 — readers must tolerate up to 1024 bytes of leading junk (BOM,
    mail-gateway wrapper, export-tool preamble). Scan rather than requiring
    an exact offset, matching the frontend's validatePdf.js and real readers
    (Adobe/Chrome/pdf.js/pikepdf) — otherwise genuinely valid PDFs with such
    a preamble get rejected here after already passing client-side checks.
    """
    window = data[:1024]
    return window.find(b'%PDF-') != -1


def _clamp(val: str, max_len: int) -> str:
    return val.strip()[:max_len]


def _build_csp() -> str:
    """Build Content-Security-Policy from env config."""
    return (
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline' 'unsafe-eval'; "
        # Google Fonts stylesheet + inline styles needed by Vite SPA
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        # Google Fonts binary assets
        f"font-src 'self' data: https://fonts.gstatic.com; "
        # Same-origin API calls only
        "connect-src 'self'; "
        "img-src 'self' data: blob:; "
        # blob: frames host the browser's built-in PDF viewer (preview modals)
        "frame-src 'self' blob:; "
        "object-src 'self' blob:;"
    )


_CSP = _build_csp()


@app.after_request
def set_security_headers(response):
    response.headers['X-Content-Type-Options'] = 'nosniff'
    response.headers['X-Frame-Options'] = 'DENY'
    response.headers['X-XSS-Protection'] = '1; mode=block'
    response.headers['Referrer-Policy'] = 'strict-origin-when-cross-origin'
    response.headers['Content-Security-Policy'] = _CSP
    return response


# ---------------------------------------------------------------------------
# In-memory stores  { id/token -> metadata dict }
# ---------------------------------------------------------------------------

uploaded_files: dict = {}
processed_files: dict = {}
_store_lock = threading.Lock()

# ---------------------------------------------------------------------------
# Background cleanup (removes processed files older than 30 min)
# ---------------------------------------------------------------------------

def _cleanup_loop():
    while True:
        time.sleep(60)
        now = time.time()
        with _store_lock:
            expired = [t for t, v in processed_files.items() if v['expires'] < now]
            for token in expired:
                _delete_file(processed_files[token]['path'])
                _delete_file(_processed_meta_path(token))
                del processed_files[token]
            expired_up = [fid for fid, v in uploaded_files.items()
                          if v.get('expires', float('inf')) < now]
            for fid in expired_up:
                _delete_file(uploaded_files[fid]['path'])
                del uploaded_files[fid]


def _delete_file(path: str):
    try:
        if path and os.path.exists(path):
            os.remove(path)
    except OSError:
        pass


threading.Thread(target=_cleanup_loop, daemon=True).start()


# The stores above live in one process's memory, but production runs several
# gunicorn workers — /api/upload, /api/process and /api/download for the same
# merge routinely land on different workers. The files themselves sit on a
# shared disk, so a store miss falls back to finding them there by id.

def _lookup_upload(file_id: str):
    """Return the uploaded_files entry for file_id, recovering it from disk on a miss.
    Caller must hold _store_lock."""
    info = uploaded_files.get(file_id)
    if info:
        return info
    prefix = f'{file_id}_'
    try:
        with os.scandir(UPLOAD_DIR) as it:
            for entry in it:
                if entry.name.startswith(prefix) and entry.is_file():
                    st = entry.stat()
                    info = {
                        'filename': entry.name[len(prefix):],
                        'path': entry.path,
                        'size': st.st_size,
                        'expires': st.st_mtime + 14400,
                    }
                    if info['expires'] < time.time():
                        return None
                    uploaded_files[file_id] = info
                    return info
    except OSError:
        pass
    return None


def _processed_meta_path(token: str) -> str:
    return os.path.join(UPLOAD_DIR, f'out_{token}.json')


def _lookup_processed(token: str):
    """Return the processed_files entry for token, recovering it from its on-disk
    sidecar on a miss. Caller must hold _store_lock."""
    info = processed_files.get(token)
    if info:
        return info
    try:
        with open(_processed_meta_path(token), encoding='utf-8') as fh:
            info = json.load(fh)
    except (OSError, ValueError):
        return None
    if not isinstance(info, dict) or info.get('expires', 0) < time.time():
        return None
    processed_files[token] = info
    return info

# ---------------------------------------------------------------------------
# Scheduled daily cleanup (wipes all of tmp_uploads every day at 20:00)
# ---------------------------------------------------------------------------

def _daily_cleanup_loop():
    while True:
        now = datetime.datetime.now()
        target = now.replace(hour=20, minute=0, second=0, microsecond=0)
        if target <= now:
            target += datetime.timedelta(days=1)
        time.sleep((target - now).total_seconds())

        with _store_lock:
            uploaded_files.clear()
            processed_files.clear()

        for entry in os.scandir(UPLOAD_DIR):
            try:
                if entry.is_file() or entry.is_symlink():
                    os.remove(entry.path)
                elif entry.is_dir():
                    shutil.rmtree(entry.path, ignore_errors=True)
            except OSError:
                pass


threading.Thread(target=_daily_cleanup_loop, daemon=True).start()



def _threat_response(scan_result):
    """Return a 422 JSON response describing found threats."""
    threats  = [t.to_dict() for t in scan_result.threats]
    severity = scan_result.max_severity.value if scan_result.max_severity else "unknown"
    log.warning(
        "THREAT DETECTED: severity=%s threats=%s",
        severity, [t['code'] for t in threats],
    )
    return jsonify({
        'error':     'Файл містить шкідливий код і не може бути оброблений',
        'malicious': True,
        'severity':  severity,
        'threats':   threats,
    }), 422


def _enhance_cleanup_loop():
    """Remove enhance job entries and output files older than JOB_TIMEOUT + 5 min."""
    while True:
        time.sleep(120)
        try:
            from pdf_enhance import _jobs, _jobs_lock, JOB_TIMEOUT
            now = time.time()
            grace = JOB_TIMEOUT + 300
            with _jobs_lock:
                expired = [
                    jid for jid, j in _jobs.items()
                    if now - j.get('started_at', now) > grace
                ]
                for jid in expired:
                    p = _jobs[jid].get('output_path')
                    if p:
                        _delete_file(p)
                    del _jobs[jid]
        except Exception:
            pass


threading.Thread(target=_enhance_cleanup_loop, daemon=True).start()

# ---------------------------------------------------------------------------
# LibreOffice helper
# ---------------------------------------------------------------------------

def _find_soffice() -> str | None:
    """Return path to LibreOffice soffice executable, or None if not found."""
    candidates = [
        r'C:\Program Files\LibreOffice\program\soffice.exe',
        r'C:\Program Files (x86)\LibreOffice\program\soffice.exe',
        '/usr/bin/soffice',
        '/usr/bin/libreoffice',
        '/snap/bin/libreoffice',
        'soffice',
        'libreoffice',
    ]
    for c in candidates:
        if os.path.isfile(c):
            return c
        found = shutil.which(c)
        if found:
            return found
    return None


# Determine the PDF filter name per input format
_PDF_FILTER = {
    'docx': 'writer_pdf_Export',
    'doc':  'writer_pdf_Export',
    'xlsx': 'calc_pdf_Export',
    'xls':  'calc_pdf_Export',
    'odt':  'writer_pdf_Export',
    'ods':  'calc_pdf_Export',
}

CONVERT_TIMEOUT = 3600  # seconds — a real-world 1000-page doc was already timing out at 120s here,
                        # so 40k-page documents need a much bigger margin than a simple multiple
_LIBREOFFICE_SEM = threading.Semaphore(2)  # max 2 LibreOffice processes at once
_MERGE_SEM = threading.Semaphore(2)  # max 2 concurrent pikepdf merges — bulk tools (e.g.
                                      # attach-to-each) fire several /api/process calls in
                                      # parallel; without this, large real-world files pile up
                                      # CPU/IO work on the single dev-server process and start
                                      # timing out instead of just queueing predictably

# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.route('/api/upload', methods=['POST'])
@limiter.limit('3000 per hour; 60 per minute')
def upload_files():
    """
    Accept one or more PDF files (multipart/form-data, field name "files").
    Returns: [ { id, filename, size }, ... ]  in upload order.
    """
    if 'files' not in request.files:
        return _file_error('No files field in request')

    files = request.files.getlist('files')
    if not files:
        return _file_error('No files provided')

    result = []
    saved_ids = []

    try:
        for file in files:
            if not file.filename:
                return _file_error('One of the files has no filename')

            fname = file.filename.lower()
            if not fname.endswith('.pdf'):
                return _file_error(f'"{file.filename}" is not a PDF file')

            file.seek(0, 2)
            size = file.tell()
            file.seek(0)

            if size > MAX_FILE_SIZE:
                mb = MAX_FILE_SIZE // (1024 * 1024)
                return _file_error(
                    f'"{file.filename}" перевищує ліміт {mb} МБ'
                )

            # Magic-byte validation — %PDF- may appear up to 1024 bytes in
            header = file.read(1024)
            file.seek(0)
            if not _validate_pdf_magic(header):
                return _file_error(f'"{file.filename}" не є коректним PDF файлом', 422)

            file_id = str(uuid.uuid4())
            safe_name = secure_filename(file.filename) or f'{file_id}.pdf'
            save_path = os.path.join(UPLOAD_DIR, f'{file_id}_{safe_name}')

            # Ensure path stays inside UPLOAD_DIR
            _assert_inside(save_path, UPLOAD_DIR_REAL)
            file.save(save_path)

            with _store_lock:
                uploaded_files[file_id] = {
                    'filename': file.filename,
                    'path': save_path,
                    'size': size,
                    'expires': time.time() + 14400,  # 4 h TTL — large batch tools (e.g. attach-to-each) can hold an uploaded file for a long sequential run
                }

            saved_ids.append(file_id)
            result.append({'id': file_id, 'filename': file.filename, 'size': size})

    except ValueError as exc:
        return _file_error(str(exc), 400)
    except Exception:
        for fid in saved_ids:
            with _store_lock:
                info = uploaded_files.pop(fid, None)
            if info:
                _delete_file(info['path'])
        return _safe_error('Помилка завантаження файлу', Exception(), 500)

    return jsonify(result)


@app.route('/api/process', methods=['POST'])
@limiter.limit('3000 per hour; 60 per minute')
def process_files():
    """
    Body JSON:
      { "file_ids": [...], "output_name": "my_doc" }
    Returns:
      { "download_token": "...", "output_size": N }
    """
    data = request.get_json(silent=True) or {}
    file_ids = data.get('file_ids', [])

    if not file_ids or not isinstance(file_ids, list):
        return _file_error('file_ids is required and must not be empty')
    if len(file_ids) > 40000:
        return _file_error('Занадто багато файлів (максимум 40000)', 422)

    # Validate each ID is a valid UUID to prevent enumeration/injection
    _uuid_re = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
    for fid in file_ids:
        if not isinstance(fid, str) or not _uuid_re.match(fid):
            return _file_error('Недійсний ідентифікатор файлу', 400)

    output_name = _clamp(data.get('output_name') or 'merged', 100)
    # Strip dangerous characters from output filename
    output_name = re.sub(r'[^\w\-. ]', '', output_name) or 'merged'

    with _store_lock:
        infos = [_lookup_upload(fid) for fid in file_ids]
    if not all(infos):
        return _file_error('Деякі файли не знайдено або термін їх зберігання минув', 404)

    file_paths = [info['path'] for info in infos]

    token = str(uuid.uuid4())
    output_path = os.path.join(UPLOAD_DIR, f'out_{token}.pdf')
    _assert_inside(output_path, UPLOAD_DIR_REAL)

    try:
        with _MERGE_SEM:
            merge_pdfs(file_paths, output_path)
    except ValueError as exc:
        return _file_error(str(exc), 422)
    except Exception:
        return _safe_error('Помилка обробки файлів', Exception(), 500)

    output_size = os.path.getsize(output_path)
    info = {
        'path': output_path,
        'output_size': output_size,
        'output_name': output_name,
        'expires': time.time() + 1800,
    }

    # Sidecar so another worker can serve /api/download for this token
    try:
        with open(_processed_meta_path(token), 'w', encoding='utf-8') as fh:
            json.dump(info, fh, ensure_ascii=False)
    except OSError:
        pass

    with _store_lock:
        processed_files[token] = info

    return jsonify({
        'download_token': token,
        'output_size': output_size,
    })


@app.route('/api/download/<token>', methods=['GET'])
@limiter.limit('3000 per hour; 60 per minute')
def download_file(token: str):
    """Stream the processed PDF to the client."""
    # Validate token format before hitting the store
    if not re.match(r'^[0-9a-f\-]{36}$', token):
        return _file_error('Недійсний токен', 400)

    with _store_lock:
        info = _lookup_processed(token)

    if not info:
        return _file_error('Токен не знайдено або термін дії минув', 404)

    path = info['path']
    # Ensure the stored path is still inside UPLOAD_DIR (symlink protection)
    try:
        _assert_inside(path, UPLOAD_DIR_REAL)
    except ValueError:
        return _file_error('Файл недоступний', 403)

    if not os.path.exists(path):
        return _file_error('Файл більше недоступний', 410)

    return send_file(
        path,
        as_attachment=True,
        download_name=f"{info['output_name']}.pdf",
        mimetype='application/pdf',
    )


@app.route('/api/cleanup/<token>', methods=['DELETE'])
def cleanup(token: str):
    """Delete processed file and remove token."""
    with _store_lock:
        info = _lookup_processed(token)
        processed_files.pop(token, None)

    if info:
        _delete_file(info['path'])
        _delete_file(_processed_meta_path(token))

    return jsonify({'status': 'ok'})


@app.route('/api/convert', methods=['POST'])
@limiter.limit('90 per hour; 20 per minute')
def convert_office_to_pdf():
    """
    Accept a single Office file (.docx, .doc, .xlsx, .xls).
    Convert to PDF via LibreOffice --headless and return the PDF bytes.

    Multipart field name: "file"
    Response: application/pdf bytes on success, JSON error on failure.
    """
    if 'file' not in request.files:
        return _file_error('Missing "file" field in request')

    file = request.files['file']
    if not file.filename:
        return _file_error('File has no filename')

    ext = file.filename.rsplit('.', 1)[-1].lower() if '.' in file.filename else ''
    if ext not in _PDF_FILTER:
        return _file_error(f'Unsupported format ".{ext}". Accepted: docx, doc, xlsx, xls')

    file.seek(0, 2)
    size = file.tell()
    file.seek(0)
    if size > MAX_FILE_SIZE:
        return _file_error(f'File too large (max {MAX_FILE_SIZE // 1_048_576} MB)')

    soffice = _find_soffice()
    if not soffice:
        return _file_error(
            'LibreOffice is not installed on the server. '
            'Install it from https://www.libreoffice.org/ and restart the server.',
            503,
        )

    if not _LIBREOFFICE_SEM.acquire(timeout=15):
        return _file_error('Сервер зайнятий конвертацією. Спробуйте за кілька секунд.', 503)

    # Isolated per-job temp directory so parallel conversions don't clash
    job_id  = str(uuid.uuid4())
    job_dir = os.path.join(UPLOAD_DIR, f'conv_{job_id}')
    os.makedirs(job_dir, exist_ok=True)

    # LibreOffice needs an isolated user-profile to allow concurrent runs
    lo_profile = os.path.join(job_dir, 'lo_profile')
    os.makedirs(lo_profile, exist_ok=True)

    safe_name  = secure_filename(file.filename)
    input_path = os.path.join(job_dir, safe_name)
    file.save(input_path)

    try:
        from threat_scanner import scan_file as _scan_file
        scan = _scan_file(input_path)
        if not scan.clean:
            shutil.rmtree(job_dir, ignore_errors=True)
            return _threat_response(scan)
    except ImportError:
        pass

    try:
        pdf_filter = _PDF_FILTER[ext]

        cmd = [
            soffice,
            f'-env:UserInstallation=file:///{lo_profile.replace(os.sep, "/")}',
            '--headless',
            '--norestore',
            '--nofirststartwizard',
            '--nologo',
            '--convert-to', f'pdf:{pdf_filter}',
            '--outdir', job_dir,
            input_path,
        ]

        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=CONVERT_TIMEOUT,
            cwd=job_dir,
        )

        if proc.returncode != 0:
            log.error('LibreOffice failed: %s', (proc.stderr or proc.stdout or '').strip())
            return _file_error('Помилка конвертації LibreOffice', 500)

        # LibreOffice names the output <basename>.pdf in --outdir
        base     = os.path.splitext(safe_name)[0]
        pdf_path = os.path.join(job_dir, f'{base}.pdf')

        if not os.path.exists(pdf_path):
            # Fallback: find any .pdf produced
            pdfs = [f for f in os.listdir(job_dir) if f.lower().endswith('.pdf')]
            if not pdfs:
                return _file_error('Conversion produced no output file', 500)
            pdf_path = os.path.join(job_dir, pdfs[0])

        # Read into memory so we can clean up the directory immediately
        with open(pdf_path, 'rb') as fh:
            pdf_bytes = fh.read()

    except subprocess.TimeoutExpired:
        return _file_error(f'Конвертація перевищила ліміт часу ({CONVERT_TIMEOUT}с)', 504)
    except Exception:
        return _safe_error('Помилка конвертації', Exception(), 500)
    finally:
        _LIBREOFFICE_SEM.release()
        shutil.rmtree(job_dir, ignore_errors=True)

    output_name = os.path.splitext(file.filename)[0] + '.pdf'
    return send_file(
        BytesIO(pdf_bytes),
        mimetype='application/pdf',
        as_attachment=False,
        download_name=output_name,
    )


@app.route('/api/convert-v2', methods=['POST'])
@limiter.limit('90 per hour; 20 per minute')
def convert_any_to_pdf():
    """
    Universal file-to-PDF converter using ConversionEngine.

    Accepts: multipart/form-data
      - file          : the source file (required)
      - page_size     : "A4" | "Letter" | "Legal"  (optional, default "A4")
      - orientation   : "portrait" | "landscape" | "auto"  (optional)
      - margin_top    : mm  (optional)
      - margin_bottom : mm  (optional)
      - margin_left   : mm  (optional)
      - margin_right  : mm  (optional)
      - image_quality : 72 | 150 | 300  (optional, dpi)
      - fit_mode      : "fit" | "stretch" | "original"  (images only)

    Supported formats: docx, doc, docm, odt, rtf, txt, xlsx, xls, xlsm, ods, csv,
                       pptx, ppt, pptm, odp, jpg, png, gif, bmp, tiff, webp,
                       svg, html, htm, md, eml

    Response: application/pdf bytes on success, JSON error on failure.
    """
    if 'file' not in request.files:
        return _file_error('Missing "file" field in request')

    file = request.files['file']
    if not file.filename:
        return _file_error('File has no filename')

    file.seek(0, 2)
    size = file.tell()
    file.seek(0)
    if size > MAX_FILE_SIZE:
        return _file_error(f'File too large (max {MAX_FILE_SIZE // 1_048_576} MB)')

    # ── Parse options from form fields ──────────────────────────────────────
    def _int_field(name: str, default: int) -> int:
        try:
            return int(request.form.get(name, default))
        except (ValueError, TypeError):
            return default

    opts = ConversionOptions(
        page_size     = request.form.get('page_size', 'A4'),
        orientation   = request.form.get('orientation', 'auto'),
        image_quality = _int_field('image_quality', 150),
        fit_mode      = request.form.get('fit_mode', 'fit'),
        margins       = {
            'top':    _int_field('margin_top',    20),
            'bottom': _int_field('margin_bottom', 20),
            'left':   _int_field('margin_left',   25),
            'right':  _int_field('margin_right',  25),
        },
        page_numbers  = request.form.get('page_numbers', '').lower() in ('1', 'true', 'yes'),
        header_text   = _clamp(request.form.get('header_text', ''), _MAX_TEXT_FIELD),
        footer_text   = _clamp(request.form.get('footer_text', ''), _MAX_TEXT_FIELD),
    )

    job_dir   = os.path.join(UPLOAD_DIR, f'conv2_{uuid.uuid4()}')
    os.makedirs(job_dir, exist_ok=True)
    safe_name = secure_filename(file.filename)
    src_path  = os.path.join(job_dir, safe_name)
    dst_path  = os.path.join(job_dir, 'output.pdf')

    try:
        file.save(src_path)

        try:
            from threat_scanner import scan_file as _scan_file
            scan = _scan_file(src_path)
            if not scan.clean:
                return _threat_response(scan)
        except ImportError:
            pass

        result = _engine.convert(src_path, dst_path, opts)

        if not result.success:
            log.error('convert-v2 failed: %s', result.errors)
            return _file_error('Помилка конвертації файлу', 500)

        with open(dst_path, 'rb') as fh:
            pdf_bytes = fh.read()

    except Exception:
        return _safe_error('Помилка конвертації', Exception(), 500)
    finally:
        shutil.rmtree(job_dir, ignore_errors=True)

    output_name = os.path.splitext(file.filename)[0] + '.pdf'
    response = send_file(
        BytesIO(pdf_bytes),
        mimetype='application/pdf',
        as_attachment=False,
        download_name=output_name,
    )
    if result.warnings:
        response.headers['X-Conversion-Warnings'] = ' | '.join(result.warnings)[:500]
    response.headers['X-Conversion-Method']   = result.method_used
    response.headers['X-Conversion-Time']     = str(result.conversion_time)
    return response


@app.route('/api/eml-merge-to-pdf', methods=['POST'])
@limiter.limit('20 per hour; 5 per minute')
def eml_merge_to_pdf():
    """
    Combine multiple .eml files into a single PDF — mirrors the reference
    EML_to_PDF tool's pipeline: parse → dedupe → [thread] → filter → sort → render.

    Accepts: multipart/form-data
      - files          : one or more .eml files (required)
      - sort           : "date" | "received" | "subject" | "sender" | "none" (default "date")
      - dedupe         : "1"/"true" to remove duplicate Message-IDs (default on)
      - thread_latest  : "1"/"true" to keep only the latest message per thread (default off)
      - filter_subject : keep only emails whose subject contains this text
      - filter_sender  : keep only emails whose From address contains this text

    Response: application/pdf bytes on success (or application/zip of parts
    when the merged PDF exceeds EML_SPLIT_PART_MAX_MB), JSON error on failure.
    """
    try:
        from .eml_to_pdf import merge_eml_files_to_pdf_verbose as merge_eml_files_to_pdf
    except ImportError:
        from eml_to_pdf import merge_eml_files_to_pdf_verbose as merge_eml_files_to_pdf

    files = request.files.getlist('files') or request.files.getlist('file')
    files = [f for f in files if f and f.filename]
    if not files:
        return _file_error('Missing "files" field in request')

    total_size = 0
    for f in files:
        f.seek(0, 2)
        total_size += f.tell()
        f.seek(0)
    if total_size > EML_MERGE_MAX_TOTAL_MB * 1024 * 1024:
        return _file_error(f'Files too large (max {EML_MERGE_MAX_TOTAL_MB} MB total)')

    sort_by        = request.form.get('sort', 'date')
    if sort_by not in ('date', 'received', 'subject', 'sender', 'none'):
        sort_by = 'date'
    dedupe         = request.form.get('dedupe', '1').lower() in ('1', 'true', 'yes')
    thread_latest  = request.form.get('thread_latest', '').lower() in ('1', 'true', 'yes')
    filter_subject = _clamp(request.form.get('filter_subject', ''), _MAX_FILTER_LEN)
    filter_sender  = _clamp(request.form.get('filter_sender', ''), _MAX_FILTER_LEN)

    job_dir  = os.path.join(UPLOAD_DIR, f'emlmerge_{uuid.uuid4()}')
    os.makedirs(job_dir, exist_ok=True)
    dst_path = os.path.join(job_dir, 'output.pdf')

    try:
        src_paths = []
        for f in files:
            safe_name = secure_filename(f.filename) or f'{uuid.uuid4()}.eml'
            src_path  = os.path.join(job_dir, f'{uuid.uuid4().hex[:8]}_{safe_name}')
            f.save(src_path)
            src_paths.append(src_path)

        try:
            from threat_scanner import scan_file as _scan_file
            for sp in src_paths:
                scan = _scan_file(sp)
                if not scan.clean:
                    return _threat_response(scan)
        except ImportError:
            pass

        ok, count, err_msg = merge_eml_files_to_pdf(
            src_paths, dst_path,
            sort_by=sort_by,
            dedupe=dedupe,
            thread_latest=thread_latest,
            filter_subject=filter_subject,
            filter_sender=filter_sender,
        )
        if not ok:
            log.error('eml-merge failed: %s', err_msg)
            return _file_error('Не вдалося сформувати PDF із наданих .eml файлів', 500)

        output_size = os.path.getsize(dst_path)
        is_zip = output_size > EML_SPLIT_PART_MAX_MB * 1024 * 1024

        if is_zip:
            parts = split_pdf_into_parts(dst_path, EML_SPLIT_PART_MAX_MB, job_dir)
            zip_buf = BytesIO()
            with zipfile.ZipFile(zip_buf, 'w', zipfile.ZIP_DEFLATED) as zf:
                for i, part_path in enumerate(parts):
                    zi = zipfile.ZipInfo(f'emails_merged_частина_{i + 1}.pdf')
                    zi.compress_type = zipfile.ZIP_DEFLATED
                    zi.flag_bits |= 0x800  # explicit UTF-8 filename flag
                    with open(part_path, 'rb') as pf:
                        zf.writestr(zi, pf.read())
            zip_buf.seek(0)
            out_bytes = zip_buf.read()
            part_count = len(parts)
        else:
            with open(dst_path, 'rb') as fh:
                out_bytes = fh.read()
            part_count = None

    except Exception:
        return _safe_error('Помилка обробки EML файлів', Exception(), 500)
    finally:
        shutil.rmtree(job_dir, ignore_errors=True)

    if is_zip:
        response = send_file(
            BytesIO(out_bytes),
            mimetype='application/zip',
            as_attachment=False,
            download_name='emails_merged.zip',
        )
        response.headers['X-Part-Count'] = str(part_count)
    else:
        response = send_file(
            BytesIO(out_bytes),
            mimetype='application/pdf',
            as_attachment=False,
            download_name='emails_merged.pdf',
        )
    response.headers['X-Email-Count'] = str(count)
    return response


@app.route('/api/pdf-to-docx', methods=['POST'])
@limiter.limit('20 per hour; 5 per minute')
def convert_pdf_to_docx():
    """
    Accept a single PDF file.
    Convert to DOCX via ConversionEngine.convert_pdf_to_docx() which auto-detects
    text vs scanned PDF and routes to pdf2docx or Ollama OCR accordingly.

    Multipart field name: "file"
    Optional form field: "engine"  — "auto" (default) | "pdf2docx" | "ocr"
    Response: application/vnd.openxmlformats-officedocument.wordprocessingml.document bytes.
    """
    if 'file' not in request.files:
        return _file_error('Missing "file" field in request')

    file = request.files['file']
    if not file.filename:
        return _file_error('File has no filename')

    ext = file.filename.rsplit('.', 1)[-1].lower() if '.' in file.filename else ''
    if ext != 'pdf':
        return _file_error('Only PDF files are accepted')

    file.seek(0, 2)
    size = file.tell()
    file.seek(0)
    if size > MAX_FILE_SIZE:
        return _file_error(f'File too large (max {MAX_FILE_SIZE // 1_048_576} MB)')

    job_id  = str(uuid.uuid4())
    job_dir = os.path.join(UPLOAD_DIR, f'pdf2docx_{job_id}')
    os.makedirs(job_dir, exist_ok=True)

    safe_name   = secure_filename(file.filename)
    input_path  = os.path.join(job_dir, safe_name)
    output_path = os.path.join(job_dir, os.path.splitext(safe_name)[0] + '.docx')
    file.save(input_path)

    try:
        result = _engine.convert_pdf_to_docx(
            input_path=input_path,
            output_path=output_path,
        )

        if not result.success:
            log.error('pdf-to-docx failed: %s', result.errors)
            return _file_error('Помилка конвертації PDF у DOCX', 500)

        if not os.path.exists(output_path):
            return _file_error('Conversion produced no output file', 500)

        with open(output_path, 'rb') as fh:
            docx_bytes = fh.read()

    except Exception:
        return _safe_error('Помилка конвертації', Exception(), 500)
    finally:
        shutil.rmtree(job_dir, ignore_errors=True)

    output_name = os.path.splitext(file.filename)[0] + '.docx'
    return send_file(
        BytesIO(docx_bytes),
        mimetype='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        as_attachment=False,
        download_name=output_name,
    )


@app.route('/api/pdf-to-html', methods=['POST'])
@limiter.limit('20 per hour; 5 per minute')
def convert_pdf_to_html():
    """
    Convert a PDF file to HTML.

    Multipart fields:
      file            : PDF file (required)
      mode            : "precise" | "adaptive" | "semantic"  (default adaptive)
      embed_images    : "true" / "false"  (default true)
      embed_fonts     : "true" / "false"  (default false)
      image_quality   : 50–100            (default 85)
      ocr             : "true" / "false"  (default false)
      ocr_langs       : e.g. "ukr+eng"   (default "ukr+eng")
      preserve_links  : "true" / "false"  (default true)
      preserve_tables : "true" / "false"  (default true)

    Response: text/html on success, JSON error on failure.
    Headers:
      X-Conversion-Warnings : pipe-separated warnings
      X-Conversion-Stats    : JSON-like stats string
    """
    if 'file' not in request.files:
        return _file_error('Missing "file" field in request')

    file = request.files['file']
    if not file.filename:
        return _file_error('File has no filename')

    ext = file.filename.rsplit('.', 1)[-1].lower() if '.' in file.filename else ''
    if ext != 'pdf':
        return _file_error('Only PDF files are accepted')

    file.seek(0, 2); size = file.tell(); file.seek(0)
    if size > MAX_FILE_SIZE:
        return _file_error(f'File too large (max {MAX_FILE_SIZE // 1_048_576} MB)')

    def _bool(name: str, default: bool) -> bool:
        v = request.form.get(name, '').lower()
        if not v:
            return default
        return v in ('1', 'true', 'yes')

    def _int(name: str, default: int) -> int:
        try:
            return int(request.form.get(name, default))
        except (ValueError, TypeError):
            return default

    opts = HtmlConversionOptions(
        mode            = request.form.get('mode', 'adaptive'),
        embed_images    = _bool('embed_images', True),
        embed_fonts     = _bool('embed_fonts', False),
        image_quality   = _int('image_quality', 85),
        dpi             = min(max(_int('dpi', 144), 72), 300),  # clamp 72–300
        bg_format       = request.form.get('bg_format', 'png'),
        ocr             = _bool('ocr', False),
        ocr_langs       = request.form.get('ocr_langs', 'ukr+eng'),
        preserve_links  = _bool('preserve_links', True),
        preserve_tables = _bool('preserve_tables', True),
    )

    job_dir    = os.path.join(UPLOAD_DIR, f'pdf2html_{uuid.uuid4()}')
    os.makedirs(job_dir, exist_ok=True)
    safe_name  = secure_filename(file.filename)
    input_path = os.path.join(job_dir, safe_name)

    try:
        file.save(input_path)
        converter = PdfToHtmlConverter()
        result    = converter.convert(input_path, opts)

        if not result.success:
            log.error('pdf-to-html failed: %s', result.errors)
            return _file_error('Помилка конвертації PDF у HTML', 500)

        if not result.html or not result.html.strip().startswith('<'):
            return _file_error('Converter produced empty or invalid HTML output', 500)

        html_bytes  = result.html.encode('utf-8')
        output_name = os.path.splitext(file.filename)[0] + '.html'
        response    = send_file(
            BytesIO(html_bytes),
            mimetype='text/html',    # Flask adds charset=utf-8 automatically
            as_attachment=True,      # force download, never render inline
            download_name=output_name,
        )
        if result.warnings:
            response.headers['X-Conversion-Warnings'] = ' | '.join(result.warnings)[:500]
        response.headers['X-Conversion-Stats'] = str(result.stats)
        return response

    except Exception:
        return _safe_error('Помилка конвертації', Exception(), 500)
    finally:
        shutil.rmtree(job_dir, ignore_errors=True)



# ---------------------------------------------------------------------------
# PDF Enhancement
# ---------------------------------------------------------------------------

@app.route('/api/enhance-pdf/capabilities', methods=['GET'])
def enhance_pdf_capabilities():
    try:
        from pdf_enhance import _FITZ_OK, _PIL_OK, _OCR_OK, _CV2_OK, _TESSERACT_OK
        ok = _FITZ_OK and _PIL_OK
        text_ocr_ok = ok and _TESSERACT_OK and _CV2_OK
        return jsonify({'denoise': ok, 'binarize': ok, 'upscale': ok, 'ocr': _OCR_OK, 'binarize_adaptive': _CV2_OK, 'repair_text': text_ocr_ok, 'normalize_text': text_ocr_ok, 'auto': ok}), 200
    except Exception:
        return jsonify({'denoise': True, 'binarize': True, 'upscale': True, 'ocr': False, 'binarize_adaptive': False, 'repair_text': False, 'normalize_text': False, 'auto': True}), 200


@app.route('/api/enhance-pdf', methods=['POST'])
@limiter.limit('10 per hour; 3 per minute')
def enhance_pdf_start():
    try:
        from pdf_enhance import start_enhance_job, validate_enhance_input
    except Exception:
        return _safe_error('Модуль покращення недоступний', Exception(), 500)

    try:
        if 'file' not in request.files:
            return _file_error('Missing "file" field')

        file = request.files['file']
        fname = (file.filename or '').lower()
        _allowed_exts = ('.pdf', '.jpg', '.jpeg', '.png', '.tif', '.tiff', '.bmp', '.webp')
        if not fname or not any(fname.endswith(e) for e in _allowed_exts):
            return _file_error('Підтримуються PDF та зображення (JPG, PNG, TIFF, BMP, WebP)')

        pdf_bytes = file.read()

        # Magic-byte check only for PDF
        if fname.endswith('.pdf') and not _validate_pdf_magic(pdf_bytes[:1024]):
            return _file_error('Файл не є коректним PDF', 422)

        ok, err = validate_enhance_input(pdf_bytes)
        if not ok:
            return _file_error(err, 422)

        auto             = request.form.get('auto', 'false').lower() == 'true'
        do_text_enhance  = request.form.get('text_enhance', 'false').lower() == 'true'
        text_strength    = request.form.get('text_strength', 'medium')
        do_denoise       = request.form.get('denoise',  'false').lower() == 'true'
        denoise_strength = request.form.get('denoise_strength', 'medium')
        do_repair_text   = request.form.get('repair_text', 'false').lower() == 'true'
        do_normalize_text = request.form.get('normalize_text', 'false').lower() == 'true'
        do_binarize      = request.form.get('binarize', 'false').lower() == 'true'
        binarize_strength = request.form.get('binarize_strength', 'medium')
        do_upscale       = request.form.get('upscale',  'false').lower() == 'true'
        upscale_factor   = int(request.form.get('upscale_factor', '2') or '2')
        do_ocr           = request.form.get('ocr',      'false').lower() == 'true'
        ocr_lang         = request.form.get('ocr_lang', 'ukr+eng')
        ocr_deskew       = request.form.get('ocr_deskew', 'true').lower() == 'true'

        _ALLOWED_STRENGTHS = ('light', 'medium', 'strong')
        _ALLOWED_LANGS     = ('ukr+eng', 'ukr', 'eng', 'ukr+eng+rus')
        if text_strength     not in _ALLOWED_STRENGTHS: text_strength     = 'medium'
        if denoise_strength  not in _ALLOWED_STRENGTHS: denoise_strength  = 'medium'
        if binarize_strength not in _ALLOWED_STRENGTHS: binarize_strength = 'medium'
        if ocr_lang          not in _ALLOWED_LANGS:     ocr_lang          = 'ukr+eng'

        if not auto and not do_text_enhance and not do_denoise and not do_repair_text and not do_normalize_text and not do_binarize and not do_upscale and not do_ocr:
            return _file_error('Увімкніть хоча б один режим обробки', 400)

        job_id = start_enhance_job(
            pdf_bytes=pdf_bytes,
            original_name=file.filename,
            do_text_enhance=do_text_enhance,
            text_strength=text_strength,
            do_denoise=do_denoise,
            denoise_strength=denoise_strength,
            do_repair_text=do_repair_text,
            do_normalize_text=do_normalize_text,
            do_binarize=do_binarize,
            binarize_strength=binarize_strength,
            do_upscale=do_upscale,
            upscale_factor=upscale_factor,
            auto=auto,
            do_ocr=do_ocr,
            ocr_lang=ocr_lang,
            ocr_deskew=ocr_deskew,
            upload_dir=UPLOAD_DIR,
        )
        return jsonify({'job_id': job_id}), 202

    except Exception:
        return _safe_error('Помилка запуску обробки', Exception(), 500)


_JOB_ID_RE = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')


@app.route('/api/enhance-pdf/status/<job_id>', methods=['GET'])
@limiter.limit('120 per minute')
def enhance_pdf_status(job_id):
    if not _JOB_ID_RE.match(job_id):
        return _file_error('Недійсний ідентифікатор завдання', 400)
    try:
        from pdf_enhance import get_job
        job = get_job(job_id)
        if not job:
            return _file_error('Завдання не знайдено', 404)
        return jsonify({
            'status':   job['status'],
            'progress': job.get('progress', 0),
            'total':    job.get('total', 0),
            'phase':    job.get('_phase', 'image'),
            'error':    job.get('error'),
        }), 200
    except Exception:
        return _safe_error('Помилка отримання статусу', Exception(), 500)


@app.route('/api/enhance-pdf/download/<job_id>', methods=['GET'])
@limiter.limit('20 per hour; 10 per minute')
def enhance_pdf_download(job_id):
    if not _JOB_ID_RE.match(job_id):
        return _file_error('Недійсний ідентифікатор завдання', 400)
    try:
        from pdf_enhance import get_job
        job = get_job(job_id)
        if not job:
            return _file_error('Завдання не знайдено', 404)
        if job['status'] != 'done':
            return _file_error('Завдання ще не завершено', 400)
        out_path = job.get('output_path')
        out_name = job.get('output_name', 'enhanced.pdf')
        if not out_path or not os.path.exists(out_path):
            return _file_error('Вихідний файл відсутній', 404)
        # Path-traversal guard
        try:
            _assert_inside(out_path, UPLOAD_DIR_REAL)
        except ValueError:
            return _file_error('Файл недоступний', 403)
        return send_file(out_path, as_attachment=False, download_name=out_name,
                         mimetype='application/pdf')
    except Exception:
        return _safe_error('Помилка завантаження результату', Exception(), 500)


# ---------------------------------------------------------------------------
# PDF Classify — document type detection
# ---------------------------------------------------------------------------

@app.route('/api/classify-pdf', methods=['POST'])
@limiter.limit('60 per hour; 10 per minute')
def classify_pdf_start():
    try:
        from pdf_classify import start_classify_job, MAX_FILES, MAX_FILE_MB
    except Exception:
        return _safe_error('Модуль класифікації недоступний', Exception(), 500)

    try:
        if 'files' not in request.files:
            return _file_error('Missing "files" field')

        uploaded = request.files.getlist('files')
        if not uploaded:
            return _file_error('Файли не знайдено', 400)
        if len(uploaded) > MAX_FILES:
            return _file_error(f'Максимум {MAX_FILES} файлів за раз', 400)

        files_data = []
        for f in uploaded:
            if not f.filename or not f.filename.lower().endswith('.pdf'):
                return _file_error(f'Файл "{f.filename}" не є PDF')
            data = f.read()
            if len(data) > MAX_FILE_MB * 1024 * 1024:
                return _file_error(f'Файл "{f.filename}" перевищує {MAX_FILE_MB} МБ')
            if not _validate_pdf_magic(data[:1024]):
                return _file_error(f'"{f.filename}" не є коректним PDF', 422)
            files_data.append((secure_filename(f.filename), data))

        job_id = start_classify_job(files_data)
        return jsonify({'job_id': job_id}), 202
    except Exception as exc:
        return _safe_error('Помилка класифікації', exc, 500)


@app.route('/api/classify-pdf/status/<job_id>', methods=['GET'])
@limiter.limit('120 per minute')
def classify_pdf_status(job_id):
    if not _JOB_ID_RE.match(job_id):
        return _file_error('Недійсний ідентифікатор завдання', 400)
    try:
        from pdf_classify import get_job
        job = get_job(job_id)
        if not job:
            return _file_error('Завдання не знайдено', 404)
        return jsonify({
            'status':   job['status'],
            'progress': job.get('progress', 0),
            'total':    job.get('total', 0),
            'results':  job.get('results', []),
            'error':    job.get('error'),
        }), 200
    except Exception:
        return _safe_error('Помилка отримання статусу', Exception(), 500)


# ---------------------------------------------------------------------------
# PDF Auto-rename — suggest filename from bold black title on page 1
# ---------------------------------------------------------------------------

@app.route('/api/suggest-filenames', methods=['POST'])
@limiter.limit('60 per hour; 20 per minute')
def suggest_filenames():
    try:
        from pdf_autoname import suggest_filename, MAX_FILES, MAX_FILE_MB
    except Exception:
        return _safe_error('Модуль перейменування недоступний', Exception(), 500)

    try:
        if 'files' not in request.files:
            return _file_error('Missing "files" field')

        uploaded = request.files.getlist('files')
        if not uploaded:
            return _file_error('Файли не знайдено', 400)
        if len(uploaded) > MAX_FILES:
            return _file_error(f'Максимум {MAX_FILES} файлів за раз', 400)

        results = []
        for f in uploaded:
            if not f.filename or not f.filename.lower().endswith('.pdf'):
                return _file_error(f'Файл "{f.filename}" не є PDF')
            data = f.read()
            if len(data) > MAX_FILE_MB * 1024 * 1024:
                return _file_error(f'Файл "{f.filename}" перевищує {MAX_FILE_MB} МБ')
            if not _validate_pdf_magic(data[:1024]):
                return _file_error(f'"{f.filename}" не є коректним PDF', 422)
            results.append({
                'filename':        f.filename,
                'suggested_name':  suggest_filename(data),
            })

        return jsonify({'results': results})
    except Exception as exc:
        return _safe_error('Помилка аналізу файлів', exc, 500)


# ---------------------------------------------------------------------------
# Credit-agreement number — name split parts by their content
# ---------------------------------------------------------------------------

@app.route('/api/contract-numbers', methods=['POST'])
@limiter.limit('1200 per hour; 120 per minute')
def contract_numbers():
    try:
        from pdf_contract_number import extract_contract_number, MAX_FILES, MAX_FILE_MB
    except Exception:
        return _safe_error('Модуль розпізнавання номера договору недоступний', Exception(), 500)

    try:
        uploaded = request.files.getlist('files')
        if not uploaded:
            return _file_error('Файли не знайдено', 400)
        if len(uploaded) > MAX_FILES:
            return _file_error(f'Максимум {MAX_FILES} файлів за раз', 400)

        results = []
        for f in uploaded:
            data = f.read()
            if len(data) > MAX_FILE_MB * 1024 * 1024:
                return _file_error(f'Файл "{f.filename}" перевищує {MAX_FILE_MB} МБ')
            if not _validate_pdf_magic(data[:1024]):
                return _file_error(f'"{f.filename}" не є коректним PDF', 422)
            results.append({'filename': f.filename, **extract_contract_number(data)})

        return jsonify({'results': results})
    except Exception as exc:
        return _safe_error('Помилка розпізнавання номера договору', exc, 500)


# ---------------------------------------------------------------------------
# PDF Protect — password encryption
# ---------------------------------------------------------------------------

@app.route('/api/protect-pdf', methods=['POST'])
@limiter.limit('30 per hour; 5 per minute')
def protect_pdf_endpoint():
    try:
        from pdf_protect import protect_pdf, validate_protect_input
    except Exception:
        return _safe_error('Модуль захисту недоступний', Exception(), 500)

    try:
        if 'file' not in request.files:
            return _file_error('Missing "file" field')

        file = request.files['file']
        if not file.filename or not file.filename.lower().endswith('.pdf'):
            return _file_error('Підтримується лише формат .pdf')

        pdf_bytes = file.read()
        if not _validate_pdf_magic(pdf_bytes[:1024]):
            return _file_error('Файл не є коректним PDF', 422)

        ok, err = validate_protect_input(pdf_bytes)
        if not ok:
            return _file_error(err, 422)

        user_password  = request.form.get('user_password', '').strip()
        owner_password = request.form.get('owner_password', '').strip() or None
        allow_print    = request.form.get('allow_print',  'true').lower()  == 'true'
        allow_copy     = request.form.get('allow_copy',   'false').lower() == 'true'
        allow_modify   = request.form.get('allow_modify', 'false').lower() == 'true'

        if not user_password:
            return _file_error('Введіть пароль для відкриття документа', 400)
        if len(user_password) > 127:
            return _file_error('Пароль занадто довгий (макс. 127 символів)', 400)
        if owner_password and len(owner_password) > 127:
            return _file_error('Пароль власника занадто довгий (макс. 127 символів)', 400)

        result_bytes = protect_pdf(pdf_bytes, user_password, owner_password,
                                   allow_print, allow_copy, allow_modify)

        original_name = secure_filename(file.filename)
        stem = original_name.rsplit('.', 1)[0]
        out_name = stem + '_protected.pdf'

        return send_file(
            BytesIO(result_bytes),
            mimetype='application/pdf',
            as_attachment=True,
            download_name=out_name,
        )
    except Exception as exc:
        return _safe_error('Помилка захисту PDF', exc, 500)


@app.route('/api/unprotect-pdf', methods=['POST'])
@limiter.limit('30 per hour; 5 per minute')
def unprotect_pdf_endpoint():
    try:
        import pikepdf
        from pdf_protect import unprotect_pdf, validate_unprotect_input
    except Exception:
        return _safe_error('Модуль захисту недоступний', Exception(), 500)

    try:
        if 'file' not in request.files:
            return _file_error('Missing "file" field')

        file = request.files['file']
        if not file.filename or not file.filename.lower().endswith('.pdf'):
            return _file_error('Підтримується лише формат .pdf')

        pdf_bytes = file.read()
        if not _validate_pdf_magic(pdf_bytes[:1024]):
            return _file_error('Файл не є коректним PDF', 422)

        ok, err = validate_unprotect_input(pdf_bytes)
        if not ok:
            return _file_error(err, 422)

        password = request.form.get('password', '').strip()
        if not password:
            return _file_error('Введіть пароль документа', 400)
        if len(password) > 127:
            return _file_error('Пароль занадто довгий (макс. 127 символів)', 400)

        try:
            result_bytes = unprotect_pdf(pdf_bytes, password)
        except pikepdf.PasswordError:
            return _file_error('Невірний пароль', 401)

        original_name = secure_filename(file.filename)
        stem = original_name.rsplit('.', 1)[0]
        out_name = stem + '_unprotected.pdf'

        return send_file(
            BytesIO(result_bytes),
            mimetype='application/pdf',
            as_attachment=True,
            download_name=out_name,
        )
    except Exception as exc:
        return _safe_error('Помилка зняття захисту PDF', exc, 500)


# ---------------------------------------------------------------------------
# Word (.docx) Protect — password encryption / decryption
# ---------------------------------------------------------------------------

@app.route('/api/protect-docx', methods=['POST'])
@limiter.limit('30 per hour; 5 per minute')
def protect_docx_endpoint():
    try:
        from docx_protect import protect_docx, validate_protect_input
    except Exception:
        return _safe_error('Модуль захисту недоступний', Exception(), 500)

    try:
        if 'file' not in request.files:
            return _file_error('Missing "file" field')

        file = request.files['file']
        if not file.filename or not file.filename.lower().endswith('.docx'):
            return _file_error('Підтримується лише формат .docx')

        docx_bytes = file.read()

        ok, err = validate_protect_input(docx_bytes)
        if not ok:
            return _file_error(err, 422)

        password = request.form.get('password', '').strip()
        if not password:
            return _file_error('Введіть пароль для відкриття документа', 400)
        if len(password) > 127:
            return _file_error('Пароль занадто довгий (макс. 127 символів)', 400)

        result_bytes = protect_docx(docx_bytes, password)

        original_name = secure_filename(file.filename)
        stem = original_name.rsplit('.', 1)[0]
        out_name = stem + '_protected.docx'

        return send_file(
            BytesIO(result_bytes),
            mimetype='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            as_attachment=True,
            download_name=out_name,
        )
    except Exception as exc:
        return _safe_error('Помилка захисту документа', exc, 500)


@app.route('/api/unprotect-docx', methods=['POST'])
@limiter.limit('30 per hour; 5 per minute')
def unprotect_docx_endpoint():
    try:
        from msoffcrypto.exceptions import InvalidKeyError
        from docx_protect import unprotect_docx, validate_unprotect_input
    except Exception:
        return _safe_error('Модуль захисту недоступний', Exception(), 500)

    try:
        if 'file' not in request.files:
            return _file_error('Missing "file" field')

        file = request.files['file']
        if not file.filename or not file.filename.lower().endswith('.docx'):
            return _file_error('Підтримується лише формат .docx')

        docx_bytes = file.read()

        ok, err = validate_unprotect_input(docx_bytes)
        if not ok:
            return _file_error(err, 422)

        password = request.form.get('password', '').strip()
        if not password:
            return _file_error('Введіть пароль документа', 400)
        if len(password) > 127:
            return _file_error('Пароль занадто довгий (макс. 127 символів)', 400)

        try:
            result_bytes = unprotect_docx(docx_bytes, password)
        except InvalidKeyError:
            return _file_error('Невірний пароль', 401)

        original_name = secure_filename(file.filename)
        stem = original_name.rsplit('.', 1)[0]
        out_name = stem + '_unprotected.docx'

        return send_file(
            BytesIO(result_bytes),
            mimetype='application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            as_attachment=True,
            download_name=out_name,
        )
    except Exception as exc:
        return _safe_error('Помилка зняття захисту документа', exc, 500)


# ---------------------------------------------------------------------------
# Excel (.xlsx) Protect — password encryption / decryption
# ---------------------------------------------------------------------------

@app.route('/api/protect-xlsx', methods=['POST'])
@limiter.limit('30 per hour; 5 per minute')
def protect_xlsx_endpoint():
    try:
        from xlsx_protect import protect_xlsx, validate_protect_input
    except Exception:
        return _safe_error('Модуль захисту недоступний', Exception(), 500)

    try:
        if 'file' not in request.files:
            return _file_error('Missing "file" field')

        file = request.files['file']
        if not file.filename or not file.filename.lower().endswith('.xlsx'):
            return _file_error('Підтримується лише формат .xlsx')

        xlsx_bytes = file.read()

        ok, err = validate_protect_input(xlsx_bytes)
        if not ok:
            return _file_error(err, 422)

        password = request.form.get('password', '').strip()
        if not password:
            return _file_error('Введіть пароль для відкриття документа', 400)
        if len(password) > 127:
            return _file_error('Пароль занадто довгий (макс. 127 символів)', 400)

        result_bytes = protect_xlsx(xlsx_bytes, password)

        original_name = secure_filename(file.filename)
        stem = original_name.rsplit('.', 1)[0]
        out_name = stem + '_protected.xlsx'

        return send_file(
            BytesIO(result_bytes),
            mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            as_attachment=True,
            download_name=out_name,
        )
    except Exception as exc:
        return _safe_error('Помилка захисту документа', exc, 500)


@app.route('/api/unprotect-xlsx', methods=['POST'])
@limiter.limit('30 per hour; 5 per minute')
def unprotect_xlsx_endpoint():
    try:
        from msoffcrypto.exceptions import InvalidKeyError
        from xlsx_protect import unprotect_xlsx, validate_unprotect_input
    except Exception:
        return _safe_error('Модуль захисту недоступний', Exception(), 500)

    try:
        if 'file' not in request.files:
            return _file_error('Missing "file" field')

        file = request.files['file']
        if not file.filename or not file.filename.lower().endswith('.xlsx'):
            return _file_error('Підтримується лише формат .xlsx')

        xlsx_bytes = file.read()

        ok, err = validate_unprotect_input(xlsx_bytes)
        if not ok:
            return _file_error(err, 422)

        password = request.form.get('password', '').strip()
        if not password:
            return _file_error('Введіть пароль документа', 400)
        if len(password) > 127:
            return _file_error('Пароль занадто довгий (макс. 127 символів)', 400)

        try:
            result_bytes = unprotect_xlsx(xlsx_bytes, password)
        except InvalidKeyError:
            return _file_error('Невірний пароль', 401)

        original_name = secure_filename(file.filename)
        stem = original_name.rsplit('.', 1)[0]
        out_name = stem + '_unprotected.xlsx'

        return send_file(
            BytesIO(result_bytes),
            mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            as_attachment=True,
            download_name=out_name,
        )
    except Exception as exc:
        return _safe_error('Помилка зняття захисту документа', exc, 500)


# ---------------------------------------------------------------------------
# Error handlers
# ---------------------------------------------------------------------------

@app.route('/api/health', methods=['GET'])
def health():
    return jsonify({'status': 'ok'}), 200


# ---------------------------------------------------------------------------
# Converter AI pipeline
# ---------------------------------------------------------------------------

_CONV_ANALYSIS_SYSTEM = (
    "Analyze this PDF page image and return ONLY a valid JSON object. "
    "Detect document structure, content types, and visual complexity. "
    "complexityScore: 1=plain text, 10=complex scanned form with tables and stamps. "
    "No explanations, no markdown, return raw JSON only. "
    "Return exactly this structure: "
    '{"documentType":"contract|form|report|letter|table|invoice|mixed",'
    '"hasScannedContent":false,"hasTables":false,"hasColumns":false,'
    '"hasEmptyFields":false,"hasSignatures":false,"hasStamps":false,'
    '"language":"uk|en|mixed","complexityScore":5,'
    '"recommendedMode":"standard|ai-assisted|full-ai"}'
)

_CONV_CLEAN_TEXT_SYSTEM = (
    "You receive raw extracted text from a PDF document. "
    "Clean and restructure it into proper markdown: "
    "- Restore correct heading hierarchy (# ## ###) "
    "- Fix broken tables using markdown table syntax "
    "- Restore bullet and numbered lists "
    "- Mark form blanks as [___________] "
    "- Preserve all Ukrainian characters exactly "
    "- Remove PDF artifacts (random line breaks, page numbers mid-sentence) "
    "Output ONLY clean markdown, nothing else."
)

_CONV_PAGE_RECON_SYSTEM = (
    "You see one page of a PDF document as an image. "
    "Reconstruct ALL content as clean structured markdown. "
    "Rules: "
    "- Preserve full text content and heading hierarchy "
    "- Tables → proper markdown table syntax "
    "- Lists → markdown lists "
    "- Empty form fields → [___________] "
    "- Signature blocks → [Підпис: ___________] "
    "- Stamps or seals → [Печатка] "
    "- Page headers/footers → ignore them "
    "- Ukrainian text → preserve all diacritics exactly "
    "Output ONLY the markdown for this page, nothing else."
)

_CONV_TABLE_EXTRACT_SYSTEM = (
    "Extract all tables from this document. "
    "Return ONLY a JSON array of tables: "
    '[{"title":"table title or null","headers":["col1","col2"],"rows":[["val1","val2"]]}] '
    "Return raw JSON only, no explanations. If no tables found, return []."
)

_OLLAMA_BASE = os.getenv("OLLAMA_BASE_URL", "http://localhost:11435")
_OLLAMA_TIMEOUT = int(os.getenv("OLLAMA_TIMEOUT", "90"))


def _ollama_vision(system: str, user_text: str, images_b64: list[str], model: str = "llama3.2") -> str:
    """Call Ollama with images (multimodal). Returns the assistant reply text."""
    import requests as _req
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user",   "content": user_text, "images": images_b64},
        ],
        "stream": False,
        "options": {"temperature": 0.1, "num_predict": 800},
    }
    r = _req.post(f"{_OLLAMA_BASE}/api/chat", json=payload, timeout=_OLLAMA_TIMEOUT)
    r.raise_for_status()
    return r.json()["message"]["content"].strip()


def _ollama_text(system: str, user_text: str, model: str = "llama3.2",
                 num_predict: int = 1500) -> str:
    """Call Ollama text-only. Returns the assistant reply."""
    import requests as _req
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user",   "content": user_text},
        ],
        "stream": False,
        "options": {"temperature": 0.2, "num_predict": num_predict},
    }
    r = _req.post(f"{_OLLAMA_BASE}/api/chat", json=payload, timeout=_OLLAMA_TIMEOUT)
    r.raise_for_status()
    return r.json()["message"]["content"].strip()


def _pdf_page_to_b64(raw_pdf: bytes, page_index: int, scale: float = 1.5) -> str | None:
    """Render a single PDF page to PNG and return base64 string."""
    try:
        import fitz
        doc = fitz.open(stream=raw_pdf, filetype="pdf")
        if page_index >= len(doc):
            return None
        page = doc[page_index]
        pix  = page.get_pixmap(matrix=fitz.Matrix(scale, scale))
        b64  = base64.b64encode(pix.tobytes("png")).decode()
        doc.close()
        return b64
    except Exception:
        return None


@app.route('/api/converter/analyze', methods=['POST'])
@limiter.limit('15 per hour; 5 per minute')
def converter_analyze():
    """
    Stage 1: Analyze document structure by sending first 2 page images to
    Ollama vision model. Returns a structured JSON analysis.
    """
    if 'file' not in request.files:
        return jsonify({'error': 'Файл не передано'}), 400

    raw = request.files['file'].read()

    # Render first 2 pages
    images_b64 = []
    for i in range(2):
        b64 = _pdf_page_to_b64(raw, i, scale=1.2)
        if b64:
            images_b64.append(b64)

    if not images_b64:
        return jsonify({'error': 'Не вдалося обробити сторінки PDF'}), 400

    try:
        reply = _ollama_vision(
            system=_CONV_ANALYSIS_SYSTEM,
            user_text="Analyze this PDF page and return JSON analysis:",
            images_b64=images_b64,
        )
        # Extract JSON from reply (model may wrap in ```json ... ```)
        text = reply
        if "```" in text:
            import re
            m = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
            text = m.group(1).strip() if m else text
        # Find first { ... } block
        start = text.find('{')
        end   = text.rfind('}')
        if start != -1 and end != -1:
            text = text[start:end+1]
        analysis = json.loads(text)
        # Ensure required fields with safe defaults
        analysis.setdefault('documentType', 'mixed')
        analysis.setdefault('complexityScore', 5)
        analysis.setdefault('language', 'uk')
        analysis.setdefault('recommendedMode', 'standard')
        analysis.setdefault('hasTables', False)
        analysis.setdefault('hasScannedContent', False)
        return jsonify(analysis), 200
    except Exception as exc:
        # Fallback: return a safe default analysis so conversion still works
        return jsonify({
            'documentType': 'mixed',
            'hasScannedContent': False,
            'hasTables': False,
            'hasColumns': False,
            'hasEmptyFields': False,
            'hasSignatures': False,
            'hasStamps': False,
            'language': 'uk',
            'complexityScore': 3,
            'recommendedMode': 'standard',
            '_fallback': True,
            '_error': str(exc),
        }), 200


@app.route('/api/converter/ai-clean', methods=['POST'])
@limiter.limit('15 per hour; 5 per minute')
def converter_ai_clean():
    """
    Stage 2 (medium complexity 5-7): receive raw extracted text, return
    AI-cleaned markdown using llama3.2.
    """
    data = request.get_json(silent=True) or {}
    raw_text = (data.get('text') or '').strip()
    if not raw_text:
        return jsonify({'error': 'Текст не передано'}), 400

    # Cap input to avoid token overflow
    capped = raw_text[:12000]
    try:
        cleaned = _ollama_text(
            system=_CONV_CLEAN_TEXT_SYSTEM,
            user_text=f"Clean this raw PDF text:\n\n{capped}",
            num_predict=2000,
        )
        return jsonify({'cleaned': cleaned}), 200
    except Exception as exc:
        return jsonify({'error': str(exc)}), 503


@app.route('/api/converter/ai-pages', methods=['POST'])
@limiter.limit('10 per hour; 3 per minute')
def converter_ai_pages():
    """
    Stage 2 (high complexity 8-10): reconstruct each PDF page from image.
    Processes up to 10 pages; returns list of markdown strings per page.
    """
    if 'file' not in request.files:
        return jsonify({'error': 'Файл не передано'}), 400

    raw = request.files['file'].read()
    max_pages = min(int(request.form.get('max_pages', 10)), 20)

    try:
        import fitz
        doc = fitz.open(stream=raw, filetype='pdf')
        total = min(len(doc), max_pages)
        doc.close()
    except Exception as e:
        return jsonify({'error': f'Не вдалося відкрити PDF: {e}'}), 400

    results = []
    errors  = []
    for i in range(total):
        b64 = _pdf_page_to_b64(raw, i, scale=1.5)
        if not b64:
            results.append('')
            errors.append(f'page {i+1}: render failed')
            continue
        try:
            md = _ollama_vision(
                system=_CONV_PAGE_RECON_SYSTEM,
                user_text=f"Reconstruct page {i+1} as markdown:",
                images_b64=[b64],
            )
            results.append(md)
        except Exception as exc:
            results.append('')
            errors.append(f'page {i+1}: {exc}')

    return jsonify({'pages': results, 'total': total, 'errors': errors}), 200


@app.route('/api/converter/ai-tables', methods=['POST'])
@limiter.limit('15 per hour; 5 per minute')
def converter_ai_tables():
    """
    Extract tables from PDF text or pages and return JSON + optional XLSX.
    """
    if 'file' not in request.files:
        return jsonify({'error': 'Файл не передано'}), 400

    raw = request.files['file'].read()

    # Extract text with PyMuPDF
    try:
        import fitz
        doc = fitz.open(stream=raw, filetype='pdf')
        page_texts = []
        for page in doc:
            t = page.get_text('text', sort=True).strip()
            if t:
                page_texts.append(t)
        doc.close()
        full_text = '\n\n'.join(page_texts)[:10000]
    except Exception as e:
        return jsonify({'error': f'Не вдалося витягти текст: {e}'}), 400

    try:
        reply = _ollama_text(
            system=_CONV_TABLE_EXTRACT_SYSTEM,
            user_text=f"Extract all tables from this document text:\n\n{full_text}",
            num_predict=2000,
        )
        text = reply
        if '```' in text:
            import re
            m = re.search(r'```(?:json)?\s*([\s\S]*?)```', text)
            text = m.group(1).strip() if m else text
        start = text.find('[')
        end   = text.rfind(']')
        tables = json.loads(text[start:end+1]) if start != -1 else []
    except Exception:
        tables = []

    if not tables:
        return jsonify({'tables': [], 'warning': 'Таблиць не знайдено в документі'}), 200

    # Build XLSX
    try:
        from openpyxl import Workbook
        wb = Workbook()
        wb.remove(wb.active)
        for idx, tbl in enumerate(tables):
            sheet_name = tbl.get('title') or f'Таблиця {idx+1}'
            sheet_name = sheet_name[:31]   # Excel sheet name limit
            ws = wb.create_sheet(title=sheet_name)
            headers = tbl.get('headers', [])
            if headers:
                ws.append(headers)
            for row in tbl.get('rows', []):
                ws.append(row)
        buf = BytesIO()
        wb.save(buf)
        buf.seek(0)
        return send_file(
            buf, mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            as_attachment=True, download_name='tables.xlsx'
        )
    except Exception as e:
        # Return JSON if XLSX generation fails
        return jsonify({'tables': tables, 'error': str(e)}), 200


import re as _re

_INDEX_HTML_CACHE = None

def _get_index_html():
    """Return index.html bytes. In desktop mode strips external font/analytics
    requests that would block rendering on machines without internet access."""
    global _INDEX_HTML_CACHE
    if _INDEX_HTML_CACHE is not None:
        return _INDEX_HTML_CACHE
    index_path = os.path.join(FRONTEND_DIST, 'index.html')
    with open(index_path, 'rb') as f:
        html = f.read().decode('utf-8')
    if DESKTOP_MODE:
        # Remove Google Fonts preconnects and stylesheet — blocks startup on
        # offline machines; system/embedded fonts are used as fallback.
        html = _re.sub(
            r'<link[^>]+(fonts\.googleapis\.com|fonts\.gstatic\.com)[^>]*>',
            '', html, flags=_re.IGNORECASE,
        )
        # Remove external CDN script tags
        html = _re.sub(
            r'<script[^>]+src=["\']https?://[^"\']+["\'][^>]*>(</script>)?',
            '', html, flags=_re.IGNORECASE,
        )
    _INDEX_HTML_CACHE = html.encode('utf-8')
    return _INDEX_HTML_CACHE


@app.route('/', defaults={'path': ''})
@app.route('/<path:path>')
def serve_frontend(path):
    """Serve the built frontend (frontend/dist) for the desktop/Electron build."""
    if not os.path.isdir(FRONTEND_DIST):
        return _file_error('Frontend build not found', 404)

    if path:
        # Resolve and verify the requested path stays inside FRONTEND_DIST
        candidate = Path(FRONTEND_DIST).resolve() / path
        try:
            candidate.resolve().relative_to(Path(FRONTEND_DIST_REAL))
        except ValueError:
            return _file_error('Access denied', 403)

        if candidate.is_file():
            return send_from_directory(FRONTEND_DIST, path)

    if DESKTOP_MODE:
        return Response(_get_index_html(), mimetype='text/html')
    return send_from_directory(FRONTEND_DIST, 'index.html')


@app.errorhandler(413)
def too_large(_):
    mb = MAX_FILE_SIZE // (1024 * 1024)
    return _file_error(f'Файл занадто великий. Максимальний розмір: {mb} МБ.', 413)


@app.errorhandler(429)
def rate_limited(_):
    return _file_error('Занадто багато запитів. Будь ласка, зачекайте.', 429)


@app.errorhandler(Exception)
def handle_unexpected(exc):
    """Catch-all: ensures any unhandled exception returns JSON, never an HTML 500 page."""
    log.exception('Unhandled exception in request %s %s', request.method, request.path)
    return jsonify({'error': 'Внутрішня помилка сервера. Спробуйте ще раз.'}), 500



if __name__ == '__main__':
    port = int(os.environ.get('PDFCRAFT_PORT', 5010))
    debug = os.environ.get('FLASK_DEBUG', '0') == '1'
    # Desktop: bind only to localhost (no network exposure).
    # Web: bind to all interfaces so the server is reachable remotely.
    # PUBLIC_HOST in .env pins the web server to one IP (e.g. 192.168.1.10).
    host = '127.0.0.1' if DESKTOP_MODE else (os.environ.get('PUBLIC_HOST', '').strip() or '0.0.0.0')
    # threaded=True: production runs under gunicorn (4 workers x 4 threads,
    # see backend/Dockerfile), which already handles concurrent requests in
    # parallel. This dev server defaults to Werkzeug's threaded=False (fully
    # serial — every request queues behind the last), which doesn't reflect
    # that and makes local concurrent/stress testing misleading.
    app.run(host=host, debug=debug, port=port, threaded=True)
