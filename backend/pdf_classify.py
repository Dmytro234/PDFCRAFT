"""
PDF Document Classification — keyword-based type detection.

Categories:
  договір  — contract / agreement
  рахунок  — invoice / bill
  лист     — letter / correspondence
  скан     — image-only PDF (no selectable text)
  інше     — unclassified
"""

import io
import re
import uuid
import threading
import time
import logging
from concurrent.futures import ThreadPoolExecutor

log = logging.getLogger(__name__)

MAX_FILES   = 200
MAX_FILE_MB = 100
JOB_TIMEOUT = 300   # 5 min

try:
    import fitz
    _FITZ_OK = True
except ImportError:
    _FITZ_OK = False

_pool      = ThreadPoolExecutor(max_workers=4, thread_name_prefix="classify")
_jobs: dict = {}
_jobs_lock  = threading.Lock()


def _store_job(job_id, meta):
    with _jobs_lock:
        _jobs[job_id] = meta


def get_job(job_id):
    with _jobs_lock:
        return _jobs.get(job_id)


def _update_job(job_id, **kw):
    with _jobs_lock:
        if job_id in _jobs:
            _jobs[job_id].update(kw)


# ── Keyword rules ──────────────────────────────────────────────────────────────

_RULES = {
    'договір': [
        r'договір', r'контракт(?!ор)', r'\bугода\b', r'домовленість',
        r'предмет\s+договору', r'сторони\s+договору', r'зобов\'яз',
        r'виконавець', r'замовник', r'орендодавець', r'орендар',
        r'постачальник.*покупець|покупець.*постачальник',
        r'продавець.*покупець|покупець.*продавець',
        r'\bagreement\b', r'\bcontract\b', r'parties\s+agree',
        r'набирає\s+чинності', r'термін\s+дії',
    ],
    'рахунок': [
        r'рахунок(-фактура)?', r'\binvoice\b', r'до\s+оплати', r'до\s+сплати',
        r'сума\s+(до|всього)', r'разом\s+до\s+оплати', r'підсумок',
        r'ПДВ[\s:]*\d', r'\bvat[\s:]*\d', r'банківськ', r'\bр/р\b',
        r'\bМФО\b', r'\bIBAN\b', r'отримувач', r'платник',
        r'\bbill\b', r'total\s+due', r'amount\s+due', r'payment\s+terms',
        r'найменування\s+товару', r'одиниця\s+виміру', r'кількість.*ціна',
        r'накладна', r'видаткова', r'товарн',
    ],
    'лист': [
        r'шановн', r'вельмишановн', r'до\s+уваги',
        r'звертаємось', r'повідомляємо', r'інформуємо', r'просимо\s+вас',
        r'з\s+повагою', r'щиро\s+ваш', r'з\s+вдячністю',
        r'\bdear\b', r'\bsincerely\b', r'\bregards\b',
        r'вих\.\s*№', r'вхід\.\s*№', r'від\s+\d{2}\.\d{2}\.\d{4}',
        r'на\s+ваш\s+запит', r'у\s+відповідь\s+на',
        r'директор|керівник|начальник|голова',
    ],
}


def _score_text(text: str) -> dict:
    t = text.lower()
    scores = {k: 0 for k in _RULES}
    for doc_type, patterns in _RULES.items():
        for pat in patterns:
            if re.search(pat, t):
                scores[doc_type] += 1
    return scores


def _classify_one(pdf_bytes: bytes, filename: str = '') -> dict:
    """Extract text and classify a single PDF. Returns classification dict."""
    try:
        doc = fitz.open(stream=pdf_bytes, filetype='pdf')
        pages = len(doc)

        text_parts = []
        for page in list(doc)[:10]:   # scan first 10 pages max
            text_parts.append(page.get_text())
        doc.close()

        full_text = '\n'.join(text_parts)
        char_count = len(full_text.strip())

        if char_count < 60:
            return {
                'filename': filename,
                'type': 'скан',
                'confidence': 0.95,
                'pages': pages,
                'chars': char_count,
                'error': None,
            }

        scores = _score_text(full_text)
        best_type  = max(scores, key=scores.get)
        best_score = scores[best_type]
        total      = sum(scores.values()) or 1

        if best_score == 0:
            return {
                'filename': filename,
                'type': 'інше',
                'confidence': 0.50,
                'pages': pages,
                'chars': char_count,
                'error': None,
            }

        confidence = min(0.99, 0.50 + (best_score / total) * 0.49)

        # Lower confidence if second-best is close
        sorted_scores = sorted(scores.values(), reverse=True)
        if len(sorted_scores) > 1 and sorted_scores[1] > 0:
            ratio = sorted_scores[1] / sorted_scores[0]
            if ratio > 0.65:
                confidence = max(0.50, confidence - 0.15)

        # Preview — first 200 non-space chars
        preview = re.sub(r'\s+', ' ', full_text).strip()[:200]

        return {
            'filename': filename,
            'type': best_type,
            'confidence': round(confidence, 2),
            'pages': pages,
            'chars': char_count,
            'preview': preview,
            'error': None,
        }

    except Exception as exc:
        log.warning('classify error for %s: %s', filename, exc)
        return {
            'filename': filename,
            'type': 'інше',
            'confidence': 0.0,
            'pages': 0,
            'chars': 0,
            'error': str(exc),
        }


# ── Job runner ─────────────────────────────────────────────────────────────────

def start_classify_job(files_data: list[tuple[str, bytes]]) -> str:
    """
    files_data: list of (filename, pdf_bytes)
    Returns job_id.
    """
    job_id = str(uuid.uuid4())
    total  = len(files_data)
    _store_job(job_id, {
        'status':     'processing',
        'progress':   0,
        'total':      total,
        'results':    [],
        'started_at': time.time(),
        'error':      None,
    })

    def _run():
        results = []
        deadline = time.time() + JOB_TIMEOUT
        for i, (fname, data) in enumerate(files_data):
            if time.time() > deadline:
                _update_job(job_id, status='error', error='Перевищено ліміт часу обробки')
                return
            res = _classify_one(data, fname)
            results.append(res)
            _update_job(job_id, progress=i + 1, results=list(results))
        _update_job(job_id, status='done', results=results)

    _pool.submit(_run)
    return job_id
