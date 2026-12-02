# ─────────────────────────────────────────────────────────────────────────────
# PDFCraft — Backend
# Base image:  python:3.12-slim  (Debian Bookworm)
# Final size:  ~2.2 GB (LibreOffice 700 MB + Chromium 600 MB + Python deps)
# Build time:  ~10-15 min first build; fast on cache hit
# ─────────────────────────────────────────────────────────────────────────────
FROM python:3.12-slim

# ── System packages ───────────────────────────────────────────────────────────
# All in one layer to minimise image size.
# Keep alphabetically sorted within each group for easy diffing.
RUN apt-get update && apt-get install -y --no-install-recommends \
    \
    # ── Core utilities ──────────────────────────────────────────────────────
    ca-certificates \
    curl \
    \
    # ── LibreOffice (DOCX/XLSX/PPTX → PDF via soffice --headless) ──────────
    libreoffice \
    libreoffice-l10n-uk \
    \
    # ── Fonts so LibreOffice renders docs correctly ──────────────────────────
    fonts-dejavu-core \
    fonts-freefont-ttf \
    fonts-liberation \
    fonts-noto \
    \
    # ── WeasyPrint / cairosvg rendering stack ─────────────────────────────────
    libcairo2 \
    libfontconfig1 \
    libgdk-pixbuf-2.0-0 \
    libharfbuzz0b \
    libpango-1.0-0 \
    libpangoft2-1.0-0 \
    shared-mime-info \
    \
    # ── Pillow image codecs ──────────────────────────────────────────────────
    libjpeg62-turbo \
    libopenjp2-7 \
    libpng16-16 \
    libtiff6 \
    libwebp7 \
    \
    # ── OCR: Tesseract + Ukrainian + English language packs ──────────────────
    tesseract-ocr \
    tesseract-ocr-eng \
    tesseract-ocr-ukr \
    \
    # ── Ghostscript (required by ocrmypdf) ──────────────────────────────────
    ghostscript \
    \
    # ── Poppler (pdftohtml, pdfinfo; required by ocrmypdf and pdfplumber) ───
    poppler-utils \
    \
    # ── Build tools for compiled Python wheels (pymupdf, pikepdf, etc.) ─────
    gcc \
    g++ \
    \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# ── Python dependencies ───────────────────────────────────────────────────────
# requirements-docker.txt includes requirements-base.txt (the single source of
# truth for versions) and intentionally omits easyocr — see requirements.txt
# for the full local/dev set with easyocr (pulls PyTorch ~2.5 GB).
COPY requirements-base.txt requirements-docker.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements-docker.txt gunicorn

# ── Playwright + Chromium (HTML → PDF) ───────────────────────────────────────
# PLAYWRIGHT_BROWSERS_PATH must be set before install AND exported at runtime.
# Running as root here so --with-deps can install system libs; chmod for appuser.
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
RUN playwright install --with-deps chromium && \
    chmod -R 755 /opt/ms-playwright

# ── Non-root user + writable upload directory ─────────────────────────────────
RUN useradd -m -u 1000 -s /bin/bash appuser && \
    mkdir -p /app/tmp_uploads && \
    chown -R appuser:appuser /app

USER appuser

# ── Application source ────────────────────────────────────────────────────────
COPY --chown=appuser:appuser . .

EXPOSE 5000

# LibreOffice rebuilds its font cache on the very first run → allow 90 s start.
HEALTHCHECK \
    --interval=30s \
    --timeout=10s \
    --start-period=90s \
    --retries=3 \
    CMD curl -f http://localhost:5000/api/health || exit 1

# gthread: each worker handles up to 4 concurrent requests via threads.
# Recycle workers every 1000 requests to prevent gradual memory growth.
CMD ["gunicorn", \
     "--bind",               "0.0.0.0:5000", \
     "--workers",            "4", \
     "--worker-class",       "gthread", \
     "--threads",            "4", \
     "--timeout",            "3660", \
     "--graceful-timeout",   "30", \
     "--keep-alive",         "75", \
     "--max-requests",       "1000", \
     "--max-requests-jitter","100", \
     "--access-logfile",     "-", \
     "--error-logfile",      "-", \
     "app:app"]
