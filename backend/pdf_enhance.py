"""
PDF Enhancement — text clarity, denoise, binarize, upscale, OCR.

Pipelines:
  image_pipeline  — rasterize → text_enhance? → denoise? → repair/normalize? → binarize? → upscale? → image PDF
  ocr_pipeline    — image_pipeline? → ocrmypdf (Tesseract) → searchable PDF

text_enhance:    autocontrast + unsharp mask; makes faint text readable
denoise:         MedianFilter (edge-preserving); removes scan artifacts
repair_text:     OCR-driven — redraws damaged/illegible words with a matching font
normalize_text:  OCR-driven — recolors + re-weights every word's ink to one
                 consistent color/thickness across the whole document
binarize:        adaptive (per-region) threshold → black & white "document mode";
                 max text contrast for scans, at the cost of photo realism —
                 adaptive (not a single global cutoff) so uneven lighting/shadows
                 don't blow the text out to solid black/white
upscale:         LANCZOS resize; improves sharpness at zoom
ocr:             adds selectable/searchable text layer via Tesseract
auto:            per-page image-statistics analysis decides text_enhance/
                 denoise/binarize/upscale instead of the caller's flags;
                 repair_text, normalize_text and ocr are always forced on
"""

import io
import os
import uuid
import tempfile
import shutil
import threading
import time
import logging
from concurrent.futures import ThreadPoolExecutor

log = logging.getLogger(__name__)

MAX_PAGES   = 300
MAX_INPUT   = 500 * 1024 * 1024  # 500 MB
JOB_TIMEOUT = 1200               # 20 min

SUPPORTED_IMAGE_EXTS = {'.jpg', '.jpeg', '.png', '.tif', '.tiff', '.bmp', '.webp'}

try:
    import fitz
    _FITZ_OK = True
except ImportError:
    _FITZ_OK = False

try:
    from PIL import Image, ImageFilter, ImageEnhance, ImageOps, ImageDraw, ImageFont
    _PIL_OK = True
except ImportError:
    _PIL_OK = False

try:
    import ocrmypdf
    _OCR_OK = True
except ImportError:
    _OCR_OK = False

try:
    import cv2
    import numpy as np
    _CV2_OK = True
except ImportError:
    _CV2_OK = False

try:
    import pytesseract
    from pytesseract import Output as _TessOutput
    _TESSERACT_OK = True
except ImportError:
    _TESSERACT_OK = False

# ── Thread pool ────────────────────────────────────────────────────────────────
_enhance_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="enhance")

# ── Job store ──────────────────────────────────────────────────────────────────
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


# ── Image → PDF conversion ────────────────────────────────────────────────────

def image_to_pdf_bytes(raw_bytes):
    """Convert a raster image (any PIL-supported format) to a single-page PDF."""
    if not _PIL_OK:
        raise RuntimeError('Pillow не встановлено')
    img = Image.open(io.BytesIO(raw_bytes))
    if img.mode not in ('RGB', 'L'):
        img = img.convert('RGB')
    buf = io.BytesIO()
    img.save(buf, format='PDF')
    return buf.getvalue()


# ── Image processing helpers ───────────────────────────────────────────────────

_BLACK_BOOST_LUT_CACHE = {}


def _black_boost_lut(gamma):
    """
    256-entry gamma lookup table: O = 255 * (I/255)^gamma.
    gamma > 1 pushes mid-tones down while leaving 0 and 255 fixed points —
    exactly what faded/gray scan text needs: white paper stays white, but the
    gray "almost black" ink (128-200ish) that autocontrast/unsharp alone can't
    fix gets pulled down toward true black instead of staying a dim smudge.
    """
    if gamma not in _BLACK_BOOST_LUT_CACHE:
        _BLACK_BOOST_LUT_CACHE[gamma] = [int(255 * ((i / 255) ** gamma)) for i in range(256)]
    return _BLACK_BOOST_LUT_CACHE[gamma]


def _enhance_text(img, strength='medium'):
    """
    Make faint/low-contrast text readable.
    autocontrast → contrast → black-point boost → unsharp mask → sharpness.
    No blur — every step preserves or sharpens text edges.
    """
    cutoff      = {'light': 2,   'medium': 1,   'strong': 0  }.get(strength, 1)
    contrast    = {'light': 1.3, 'medium': 1.6, 'strong': 2.0}.get(strength, 1.6)
    gamma       = {'light': 1.25,'medium': 1.55,'strong': 1.9}.get(strength, 1.55)
    um_radius   = {'light': 0.8, 'medium': 1.2, 'strong': 1.8}.get(strength, 1.2)
    um_percent  = {'light': 120, 'medium': 180, 'strong': 250}.get(strength, 180)
    sharp       = {'light': 1.4, 'medium': 1.8, 'strong': 2.4}.get(strength, 1.8)

    img = ImageOps.autocontrast(img, cutoff=cutoff)
    img = ImageEnhance.Contrast(img).enhance(contrast)
    lut = _black_boost_lut(gamma)
    img = img.point(lut * len(img.getbands()))
    img = img.filter(ImageFilter.UnsharpMask(radius=um_radius, percent=um_percent, threshold=2))
    img = ImageEnhance.Sharpness(img).enhance(sharp)
    return img


def _denoise(img, strength):
    """
    Remove scan noise using MedianFilter (edge-preserving, no text blur).
    """
    size  = {'light': 3, 'medium': 3, 'strong': 5}.get(strength, 3)
    sharp = {'light': 1.2, 'medium': 1.4, 'strong': 1.6}.get(strength, 1.4)

    img = img.filter(ImageFilter.MedianFilter(size=size))
    img = ImageEnhance.Sharpness(img).enhance(sharp)
    img = ImageEnhance.Contrast(img).enhance(1.1)
    return img


def _binarize(img, strength='medium'):
    """
    "Document mode" — black & white, maximum text contrast.

    Uses a per-region (adaptive) threshold rather than one global cutoff:
    a global threshold blows faint/shadowed areas of an unevenly-lit scan
    entirely to black or white, wiping out real text along with it. The
    adaptive Gaussian-weighted threshold recomputes the cutoff for each local
    neighbourhood, so a shadow on one side of the page doesn't nuke the text
    under it while the lit side stays readable.
    """
    if not _CV2_OK:
        # Fallback: plain autocontrast + a fixed threshold. Worse on uneven
        # lighting, but still usable, and keeps the feature working even
        # when opencv-python isn't installed.
        gray = ImageOps.autocontrast(img.convert('L'), cutoff=1)
        return gray.point(lambda p: 255 if p > 150 else 0).convert('RGB')

    block_size = {'light': 25, 'medium': 35, 'strong': 51}.get(strength, 35)
    c_value    = {'light': 10, 'medium': 15, 'strong': 20}.get(strength, 15)

    arr  = np.array(img.convert('L'))
    arr  = cv2.medianBlur(arr, 3)  # light pre-blur so the threshold isn't fooled by single-pixel noise
    bw   = cv2.adaptiveThreshold(
        arr, 255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY,
        blockSize=block_size, C=c_value,
    )
    return Image.fromarray(bw).convert('RGB')


def _safe_upscale(img, factor):
    factor  = max(1, min(4, int(factor)))
    w, h    = img.size
    max_dim = 6000
    while factor > 1 and (w * factor > max_dim or h * factor > max_dim):
        factor -= 1
    if factor <= 1:
        return img
    return img.resize((w * factor, h * factor), Image.LANCZOS)


# ── Automatic per-page analysis ──────────────────────────────────────────────
# Decides which fixes a page actually needs from basic image statistics,
# instead of requiring the user to guess and flip each toggle by hand.
# Deliberately conservative: never proposes binarize (which throws away
# color) unless the page already reads as close to black-and-white.

_AUTO_MIN_SIDE_FOR_UPSCALE = 1400  # px; below this, sharpness at zoom suffers


def _auto_analyze(img):
    decisions = {
        'enhance': True, 'enhance_strength': 'light',
        'denoise': False, 'denoise_strength': 'medium',
        'binarize': False, 'binarize_strength': 'medium',
        'upscale': False, 'upscale_factor': 2,
    }
    if not _CV2_OK:
        return decisions  # safe fallback: light text-enhance only, no analysis available

    gray = np.array(img.convert('L'))
    contrast  = float(gray.std())
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    probe     = cv2.medianBlur(gray, 3)
    noise     = float(np.mean(np.abs(gray.astype(np.int16) - probe.astype(np.int16))))
    rgb       = np.array(img.convert('RGB')).reshape(-1, 3)
    colorfulness = float(rgb.std(axis=0).mean())

    if contrast < 35:
        decisions['enhance_strength'] = 'strong'
    elif contrast < 55 or sharpness < 150:
        decisions['enhance_strength'] = 'medium'
    # else stays 'light' — page is already reasonably sharp/contrasty

    if noise > 12:
        decisions['denoise'] = True
        decisions['denoise_strength'] = 'strong'
    elif noise > 6:
        decisions['denoise'] = True
        decisions['denoise_strength'] = 'medium'

    if colorfulness < 8 and contrast < 75:
        decisions['binarize'] = True
        decisions['binarize_strength'] = 'medium'

    small_side = min(img.size)
    if small_side < _AUTO_MIN_SIDE_FOR_UPSCALE:
        decisions['upscale'] = True
        decisions['upscale_factor'] = 3 if small_side < 900 else 2

    return decisions


# ── Damaged-text repair & document-wide text normalization ─────────────────────
# No font-recognition model lives in this stack, so "matching the document's
# font" is approximated: size + weight (bold/regular) + ink color are read off
# the page's own confidently-recognized text, and the damaged word is redrawn
# with the matching Liberation Sans variant (Cyrillic-capable).
#
# Normalization is a separate, gentler pass: it keeps every glyph's original
# shape and only recolors its ink pixels to one target color, nudging stroke
# thickness toward a target density via bounded dilate/erode — so text reads
# with the same color and weight throughout the document regardless of the
# original scan/print/source variation, without risking OCR-repair mistakes
# on text that wasn't actually damaged.

_FONTS_DIR         = os.path.join(os.path.dirname(__file__), 'assets', 'fonts')
_FONT_REGULAR_PATH = os.path.join(_FONTS_DIR, 'LiberationSans-Regular.ttf')
_FONT_BOLD_PATH    = os.path.join(_FONTS_DIR, 'LiberationSans-Bold.ttf')
_FONT_CACHE: dict  = {}

_REPAIR_ANCHOR_CONF     = 70  # confidently-recognized words → reference profile
_REPAIR_DAMAGED_CONF_HI = 45  # words below this confidence are "damaged"
_REPAIR_MIN_ANCHORS     = 5   # too few anchors → no reliable reference, skip page

_NORMALIZE_TARGET_COLOR   = (0, 0, 0)  # every word's ink is recolored to this
_NORMALIZE_TARGET_DENSITY = 0.30       # target ink-pixel fraction within a word's box ("weight")
_NORMALIZE_MIN_CONF       = 20         # ignore near-random OCR guesses (noise, not text)


def _get_font(size, bold=False):
    path = _FONT_BOLD_PATH if bold else _FONT_REGULAR_PATH
    key  = (path, size)
    if key not in _FONT_CACHE:
        _FONT_CACHE[key] = ImageFont.truetype(path, size)
    return _FONT_CACHE[key]


def _stroke_density(gray_arr, left, top, width, height):
    """Fraction of dark (ink) pixels in the box — a boldness proxy."""
    crop = gray_arr[top:top + height, left:left + width]
    if crop.size == 0:
        return 0.0
    _, bw = cv2.threshold(crop, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    return float(np.count_nonzero(bw)) / bw.size


_SIZE_PROBE = 100  # reference size (px) used to measure how wide a string renders


def _implied_font_size(text, measured_width, bold=False):
    """
    Font size at which *text* would render to *measured_width* px.

    Bounding-box height is a poor proxy for font size in Cyrillic text — most
    lowercase letters have no ascenders/descenders, so height swings wildly
    between words at the same font size. Rendered width of the exact
    recognized string, compared against the OCR-measured width, isn't
    affected by that and gives a much steadier size estimate.
    """
    if measured_width <= 0 or not text:
        return None
    probe_width = _get_font(_SIZE_PROBE, bold=bold).getlength(text)
    if probe_width <= 0:
        return None
    return _SIZE_PROBE * measured_width / probe_width


def _ocr_words(img, lang):
    """One Tesseract pass → list of word dicts (text, conf, box, line key). None on failure."""
    try:
        data = pytesseract.image_to_data(img, lang=lang, output_type=_TessOutput.DICT)
    except Exception:
        log.warning('OCR pass failed, skipping page', exc_info=True)
        return None

    words = []
    for i in range(len(data['text'])):
        text = data['text'][i].strip()
        if not text:
            continue
        try:
            conf = int(float(data['conf'][i]))
        except (ValueError, TypeError):
            continue
        left, top  = data['left'][i], data['top'][i]
        w, h       = data['width'][i], data['height'][i]
        if w <= 0 or h < 8 or h > img.height * 0.2:
            continue
        line_key = (data['block_num'][i], data['par_num'][i], data['line_num'][i])
        words.append({'text': text, 'conf': conf, 'left': left, 'top': top,
                       'width': w, 'height': h, 'line': line_key})
    return words


def _apply_repair(img, words):
    """
    Find low-OCR-confidence words (likely damaged/illegible ink) among
    `words` and repaint them with a Liberation Sans variant sized/weighted/
    colored to match the page's own confidently-recognized text.

    Best-effort and automatic: no manual review, no visual marker on redrawn
    words. Silently no-ops if the page doesn't have enough reliably-recognized
    text to build a reference profile (e.g. a photo or a blank page) — never
    touches pixels it can't ground a guess in.
    """
    anchors = [w for w in words if w['conf'] >= _REPAIR_ANCHOR_CONF]
    if len(anchors) < _REPAIR_MIN_ANCHORS:
        return img

    damaged = [w for w in words if 0 <= w['conf'] < _REPAIR_DAMAGED_CONF_HI]
    if not damaged:
        return img

    gray = np.array(img.convert('L'))
    anchor_sizes = sorted(
        s for s in (_implied_font_size(w['text'], w['width']) for w in anchors) if s
    )
    if len(anchor_sizes) < _REPAIR_MIN_ANCHORS:
        return img  # can't calibrate a reliable page font size
    page_font_size = anchor_sizes[len(anchor_sizes) // 2]

    anchor_densities = sorted(_stroke_density(gray, w['left'], w['top'], w['width'], w['height']) for w in anchors)
    ref_density = anchor_densities[len(anchor_densities) // 2]

    # Per-line baseline (bottom edge) from anchors sharing that line — a
    # damaged word's own box can be short/offset when only a sliver of it
    # survived, so anchoring to line neighbours beats trusting its own top/height.
    line_bottoms: dict = {}
    for w in anchors:
        line_bottoms.setdefault(w['line'], []).append(w['top'] + w['height'])
    line_bottom = {line: sorted(vals)[len(vals) // 2] for line, vals in line_bottoms.items()}

    img  = img.convert('RGB')
    draw = ImageDraw.Draw(img)

    for w in damaged:
        left, top, ww, hh = w['left'], w['top'], w['width'], w['height']

        density = _stroke_density(gray, left, top, ww, hh)
        is_bold = density > ref_density * 1.35

        crop = np.array(img.crop((left, top, left + ww, top + hh)))
        crop_gray = crop.mean(axis=2)
        dark_mask = crop_gray < np.percentile(crop_gray, 25) if crop_gray.size else None
        if dark_mask is not None and dark_mask.any():
            ink_color = tuple(int(c) for c in crop[dark_mask].mean(axis=0))
        else:
            ink_color = (0, 0, 0)

        pad = max(2, hh // 4)
        bx0, by0 = max(0, left - pad), max(0, top - pad)
        bx1, by1 = min(img.width, left + ww + pad), min(img.height, top + hh + pad)
        ring = np.array(img.crop((bx0, by0, bx1, by1)))
        bg_color = tuple(int(c) for c in np.median(ring.reshape(-1, 3), axis=0)) if ring.size else (255, 255, 255)

        draw.rectangle([left, top, left + ww, top + hh], fill=bg_color)

        size = max(6, round(page_font_size))
        font = _get_font(size, bold=is_bold)
        try:
            tb = draw.textbbox((0, 0), w['text'], font=font)
            text_top, text_h = tb[1], tb[3] - tb[1]
        except Exception:
            text_top, text_h = 0, size

        bottom = line_bottom.get(w['line'])
        y = (bottom - text_h - text_top) if bottom is not None else (top + max(0, (hh - text_h) // 2) - text_top)
        draw.text((left, y), w['text'], font=font, fill=ink_color)

    return img


def _normalize_word_ink(arr, gray, left, top, w, h):
    """
    Recolor one word's ink pixels (in place, on `arr`) to a single uniform
    color and nudge stroke thickness toward a common target density via
    bounded dilate/erode. Glyph shapes are left alone — only color and
    weight move — so this is safe to apply even to text that OCR reads
    perfectly, unlike `_apply_repair` which replaces the glyphs outright.
    """
    y0, y1 = max(0, top), min(gray.shape[0], top + h)
    x0, x1 = max(0, left), min(gray.shape[1], left + w)
    if y1 <= y0 or x1 <= x0:
        return

    crop_gray = gray[y0:y1, x0:x1]
    _, mask = cv2.threshold(crop_gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    density = float(np.count_nonzero(mask)) / mask.size
    if density <= 0 or density > 0.85:  # empty box, or thresholding grabbed the background instead of ink
        return

    kernel = np.ones((2, 2), np.uint8)
    tries = 0
    while density < _NORMALIZE_TARGET_DENSITY * 0.85 and tries < 3:
        mask = cv2.dilate(mask, kernel, iterations=1)
        density = float(np.count_nonzero(mask)) / mask.size
        tries += 1
    tries = 0
    while density > _NORMALIZE_TARGET_DENSITY * 1.15 and tries < 3:
        mask = cv2.erode(mask, kernel, iterations=1)
        density = float(np.count_nonzero(mask)) / mask.size
        tries += 1

    region = arr[y0:y1, x0:x1]
    region[mask > 0] = _NORMALIZE_TARGET_COLOR


def _repair_and_normalize_text(img, lang='ukr+eng', do_repair=True, do_normalize=False):
    """
    Single OCR pass driving two independent, optional fixes:
      - repair:    redraw damaged/illegible words with a matching font
      - normalize: recolor + re-weight every recognized word's ink so text
                   reads with one consistent color and thickness throughout
                   the document

    Best-effort and automatic. Silently no-ops (page by page) if Tesseract
    isn't installed or there isn't enough recognizable text to work from.
    """
    if not do_repair and not do_normalize:
        return img
    if not _TESSERACT_OK or not _CV2_OK:
        return img

    words = _ocr_words(img, lang)
    if not words:
        return img

    img = img.convert('RGB')
    if do_repair:
        img = _apply_repair(img, words)

    if do_normalize:
        arr  = np.array(img)
        gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
        for w in words:
            if w['conf'] < _NORMALIZE_MIN_CONF:
                continue
            _normalize_word_ink(arr, gray, w['left'], w['top'], w['width'], w['height'])
        img = Image.fromarray(arr)

    return img


# ── Image pipeline ─────────────────────────────────────────────────────────────

def _image_pipeline(pdf_bytes,
                    do_text_enhance, text_strength,
                    do_denoise, denoise_strength,
                    do_repair_text,
                    do_normalize_text,
                    do_binarize, binarize_strength,
                    do_upscale, upscale_factor,
                    auto, ocr_lang,
                    out_path, job_id, deadline,
                    progress_start=0, progress_end=80):
    """
    Rasterize each page, apply visual enhancements, write image-based PDF.
    progress updates go from progress_start → progress_end.

    When `auto` is True, per-page enhance/denoise/binarize/upscale choices
    are decided from the page's own image statistics (see `_auto_analyze`)
    instead of the fixed flags passed in — repair and normalize still run
    according to `do_repair_text`/`do_normalize_text` regardless, since both
    are safe no-ops on pages they don't apply to.
    """
    doc   = fitz.open(stream=pdf_bytes, filetype='pdf')
    total = len(doc)

    if total > MAX_PAGES:
        doc.close()
        raise RuntimeError(
            f'PDF містить {total} сторінок — максимум {MAX_PAGES}. '
            'Розбийте файл на менші частини інструментом "Розбити PDF".'
        )

    _update_job(job_id, total=total)

    dpi  = 200 if (auto or do_text_enhance or do_binarize or do_repair_text or do_normalize_text) else 150
    zoom = dpi / 72.0
    mat  = fitz.Matrix(zoom, zoom)

    first_img      = None
    append_imgs    = []
    prog_range     = progress_end - progress_start
    max_upscale_used = 1

    for i, page in enumerate(doc):
        if time.time() > deadline:
            doc.close()
            raise RuntimeError('Перевищено ліміт часу обробки (20 хв)')

        try:
            pix = page.get_pixmap(matrix=mat, alpha=False)
            img = Image.frombytes('RGB', [pix.width, pix.height], pix.samples)
            del pix

            if auto:
                d = _auto_analyze(img)
                page_enhance, page_enhance_strength   = True, d['enhance_strength']
                page_denoise, page_denoise_strength   = d['denoise'], d['denoise_strength']
                page_binarize, page_binarize_strength = d['binarize'], d['binarize_strength']
                page_upscale, page_upscale_factor     = d['upscale'], d['upscale_factor']
            else:
                page_enhance, page_enhance_strength   = do_text_enhance, text_strength
                page_denoise, page_denoise_strength   = do_denoise, denoise_strength
                page_binarize, page_binarize_strength = do_binarize, binarize_strength
                page_upscale, page_upscale_factor     = do_upscale, upscale_factor

            if page_enhance:
                img = _enhance_text(img, page_enhance_strength)
            if page_denoise:
                img = _denoise(img, page_denoise_strength)
            if do_repair_text or do_normalize_text:
                img = _repair_and_normalize_text(img, lang=ocr_lang, do_repair=do_repair_text, do_normalize=do_normalize_text)
            if page_binarize:
                img = _binarize(img, page_binarize_strength)
            if page_upscale:
                img = _safe_upscale(img, page_upscale_factor)
                max_upscale_used = max(max_upscale_used, page_upscale_factor)

        except MemoryError:
            log.warning('OOM on page %d — using placeholder', i + 1)
            img = Image.new('RGB', (595, 842), color=(240, 240, 240))

        if first_img is None:
            first_img = img
        else:
            append_imgs.append(img)

        pct = progress_start + int((i + 1) / total * prog_range)
        _update_job(job_id, progress=i + 1, _progress_pct=pct)

    doc.close()

    if first_img is None:
        raise RuntimeError('PDF не містить сторінок')

    save_dpi = min(dpi * max_upscale_used, 300)

    if append_imgs:
        first_img.save(out_path, format='PDF', resolution=save_dpi,
                       save_all=True, append_images=append_imgs)
    else:
        first_img.save(out_path, format='PDF', resolution=save_dpi)

    del first_img, append_imgs


# ── OCR pipeline ───────────────────────────────────────────────────────────────

def _run_ocr(input_path, output_path, lang, deskew, job_id):
    """
    Run ocrmypdf on input_path → output_path.
    Adds a searchable/selectable text layer via Tesseract.
    force_ocr=True: process all pages even if they already have some text.
    deskew=True:    correct tilted scans.
    """
    if not _OCR_OK:
        raise RuntimeError('ocrmypdf не встановлено. Запустіть: pip install ocrmypdf')

    _update_job(job_id, _ocr_running=True)
    log.info('OCR: lang=%s deskew=%s input=%s', lang, deskew, input_path)

    ocrmypdf.ocr(
        input_path,
        output_path,
        language=lang,
        deskew=deskew,
        force_ocr=True,          # always re-OCR; handles mixed/image-only pages
        skip_big=True,           # skip oversized images that would OOM Tesseract
        optimize=1,              # lossless PDF optimisation
        progress_bar=False,
        jobs=1,
    )

    _update_job(job_id, _ocr_running=False)


# ── Master pipeline ────────────────────────────────────────────────────────────

def _process_and_build_pdf(pdf_bytes,
                            do_text_enhance, text_strength,
                            do_denoise, denoise_strength,
                            do_repair_text,
                            do_normalize_text,
                            do_binarize, binarize_strength,
                            do_upscale, upscale_factor,
                            auto,
                            do_ocr, ocr_lang, ocr_deskew,
                            upload_dir, job_id, deadline):
    """
    Orchestrate image + OCR pipelines.

    Order: image_pipeline (visual) → ocr_pipeline (text layer)
    If only OCR requested: skip image pipeline, feed original to ocrmypdf.

    In auto mode, rasterization always runs a repair+normalize pass and is
    always followed by OCR, since the rasterized output has no text layer
    of its own to preserve.
    """
    if auto:
        do_repair_text    = True
        do_normalize_text = True
        do_ocr             = True

    needs_image = auto or do_text_enhance or do_denoise or do_repair_text or do_normalize_text or do_binarize or do_upscale
    out_path    = os.path.join(upload_dir, f'enhance_{job_id}.pdf')

    if needs_image and do_ocr:
        # Phase 1: image enhancement → temp image PDF (0–75%)
        img_pdf = os.path.join(upload_dir, f'enhance_{job_id}_img.pdf')
        _image_pipeline(pdf_bytes,
                        do_text_enhance, text_strength,
                        do_denoise, denoise_strength,
                        do_repair_text,
                        do_normalize_text,
                        do_binarize, binarize_strength,
                        do_upscale, upscale_factor,
                        auto, ocr_lang,
                        img_pdf, job_id, deadline,
                        progress_start=0, progress_end=75)
        # Phase 2: OCR on the enhanced image PDF (75–100%)
        _update_job(job_id, _phase='ocr')
        try:
            _run_ocr(img_pdf, out_path, ocr_lang, ocr_deskew, job_id)
        finally:
            try:
                os.remove(img_pdf)
            except OSError:
                pass

    elif needs_image:
        # Image-only pipeline (0–100%)
        _image_pipeline(pdf_bytes,
                        do_text_enhance, text_strength,
                        do_denoise, denoise_strength,
                        do_repair_text,
                        do_normalize_text,
                        do_binarize, binarize_strength,
                        do_upscale, upscale_factor,
                        auto, ocr_lang,
                        out_path, job_id, deadline,
                        progress_start=0, progress_end=100)

    elif do_ocr:
        # OCR-only: write original bytes to temp file, then run ocrmypdf
        tmp_in = os.path.join(upload_dir, f'enhance_{job_id}_src.pdf')
        with open(tmp_in, 'wb') as f:
            f.write(pdf_bytes)
        _update_job(job_id, _phase='ocr')
        try:
            _run_ocr(tmp_in, out_path, ocr_lang, ocr_deskew, job_id)
        finally:
            try:
                os.remove(tmp_in)
            except OSError:
                pass

    else:
        raise RuntimeError('Не вибрано жодного режиму обробки')

    return out_path


# ── Validation ────────────────────────────────────────────────────────────────

def validate_enhance_input(pdf_bytes):
    if len(pdf_bytes) > MAX_INPUT:
        mb = MAX_INPUT // (1024 * 1024)
        return False, f'Файл занадто великий для покращення (макс. {mb} МБ)'
    if not _FITZ_OK or not _PIL_OK:
        return False, 'Бібліотеки обробки зображень недоступні'
    return True, None


# ── Job runner ─────────────────────────────────────────────────────────────────

def start_enhance_job(pdf_bytes, original_name,
                       do_text_enhance, text_strength,
                       do_denoise, denoise_strength,
                       do_repair_text,
                       do_normalize_text,
                       do_binarize, binarize_strength,
                       do_upscale, upscale_factor,
                       auto,
                       do_ocr, ocr_lang, ocr_deskew,
                       upload_dir):
    ext = os.path.splitext(original_name)[1].lower()
    if ext in SUPPORTED_IMAGE_EXTS:
        try:
            pdf_bytes = image_to_pdf_bytes(pdf_bytes)
        except Exception as e:
            raise RuntimeError(f'Не вдалося конвертувати зображення: {e}')

    job_id   = str(uuid.uuid4())
    deadline = time.time() + JOB_TIMEOUT
    _store_job(job_id, {
        'status':      'processing',
        'progress':    0,
        'total':       0,
        'started_at':  time.time(),
        'output_path': None,
        'output_name': None,
        'error':       None,
        '_phase':      'image',
        '_ocr_running': False,
    })

    def _run():
        try:
            out_path = _process_and_build_pdf(
                pdf_bytes,
                do_text_enhance, text_strength,
                do_denoise, denoise_strength,
                do_repair_text,
                do_normalize_text,
                do_binarize, binarize_strength,
                do_upscale, upscale_factor,
                auto,
                do_ocr, ocr_lang, ocr_deskew,
                upload_dir, job_id, deadline,
            )
            out_name = os.path.splitext(original_name)[0] + '_enhanced.pdf'
            _update_job(job_id, status='done', output_path=out_path, output_name=out_name)
        except Exception as exc:
            log.exception('Enhancement job %s failed', job_id)
            _update_job(job_id, status='error', error=str(exc))

    _enhance_pool.submit(_run)
    return job_id
