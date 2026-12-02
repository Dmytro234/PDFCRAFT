# PDFCraft

Веб-застосунок (і desktop-версія на Electron) для роботи з PDF-файлами:
об'єднання, розділення, стиснення, конвертація, нумерація сторінок, редагування,
пошук, захист паролем, OCR, класифікація та автоперейменування документів.

## Можливості

- **Об'єднання / розділення / сторінки** — порядок, поворот, видалення, шаблони розділення
- **Стиснення** — pikepdf + опційно Ghostscript
- **Конвертація** — Office / зображення / HTML / Markdown / EML → PDF, PDF → DOCX / HTML
- **Нумерація сторінок, водяні знаки, редактор PDF**
- **Пошук тексту** (у т.ч. через OCR для сканів)
- **Захист паролем** PDF / DOCX / XLSX і зняття захисту
- **Покращення якості сканів**, класифікація та автоперейменування файлів

## Технології

| Частина   | Стек |
|-----------|------|
| Frontend  | React 18, Vite, PDF.js, pdf-lib, JSZip |
| Backend   | Python 3, Flask, pikepdf, PyMuPDF, pypdf, ReportLab, Playwright, Tesseract/OCRmyPDF |
| Desktop   | Electron + PyInstaller-збірка бекенду |
| Деплой    | Docker Compose (Nginx + Gunicorn + Redis) |

## Структура

```
backend/      Flask API та модулі обробки PDF
frontend/     React SPA (Vite)
electron/     обгортка для desktop-версії
docs/         документація по інструментах і серверу
scripts/      допоміжні скрипти (збірка, скріншоти, деплой)
```

## Швидкий старт (локально)

1. Скопіюйте файл оточення та за потреби відредагуйте його:

   ```bash
   cp .env.example .env
   ```

2. Backend:

   ```bash
   cd backend
   python -m venv venv
   venv/Scripts/activate        # Windows  (Linux/macOS: source venv/bin/activate)
   pip install -r requirements.txt
   playwright install chromium
   python app.py                # http://127.0.0.1:5010
   ```

3. Frontend:

   ```bash
   cd frontend
   npm install
   npm run dev                  # http://localhost:3010
   ```

Опційні системні залежності: [Ghostscript](https://www.ghostscript.com/),
[LibreOffice](https://www.libreoffice.org/), [Tesseract OCR](https://github.com/tesseract-ocr/tesseract).

## Docker

```bash
cp .env.example .env
docker compose up -d --build
```

Детальніше — у [DEPLOYMENT.md](DEPLOYMENT.md) та [docs/SERVER_SETUP.md](docs/SERVER_SETUP.md).

## Desktop (Electron)

```bash
npm install
npm run dist        # збірка інсталятора для Windows
```

## Конфігурація

Усі налаштування (порти, CORS, адреса Ollama, URL чат-віджета тощо) задаються
змінними оточення — див. [.env.example](.env.example). Файл `.env` з реальними
значеннями **не комітиться** в репозиторій.
