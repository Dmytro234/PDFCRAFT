# PDFCraft — Інструкція з розгортання

## Зміст

1. [Вимоги до сервера](#1-вимоги-до-сервера)
2. [Встановлення Docker](#2-встановлення-docker)
3. [Завантаження проекту](#3-завантаження-проекту)
4. [Налаштування](#4-налаштування)
5. [Перший запуск](#5-перший-запуск)
6. [Перевірка](#6-перевірка)
7. [HTTPS і домен (опційно)](#7-https-і-домен-опційно)
8. [Оновлення](#8-оновлення)
9. [Troubleshooting](#9-troubleshooting)

---

## 1. Вимоги до сервера

| Параметр | Мінімум | Рекомендовано |
|---|---|---|
| **ОС** | Ubuntu 22.04 LTS | Ubuntu 24.04 LTS |
| **CPU** | 2 ядра | 4 ядра |
| **RAM** | 4 GB | 8 GB |
| **Диск** | 20 GB | 40 GB |
| **Мережа** | відкритий порт 80 | 80 + 443 |

> LibreOffice (~700 MB) + Chromium (~600 MB) + Python-залежності = образ бекенду ~2.2 GB.
> Перший `docker build` займає ~15 хвилин і потребує ~4 GB місця.

---

## 2. Встановлення Docker

```bash
# Оновити індекс пакетів
sudo apt-get update

# Встановити Docker Engine і Compose plugin
sudo apt-get install -y docker.io docker-compose-plugin

# Додати поточного користувача в групу docker (щоб не потрібен sudo)
sudo usermod -aG docker $USER

# Застосувати зміни без перелогіну
newgrp docker

# Перевірити
docker --version          # Docker version 24+
docker compose version    # Docker Compose version v2+
```

---

## 3. Завантаження проекту

**Варіант A — через Git (рекомендовано)**

```bash
git clone <URL репозиторію> /opt/pdfcraft
cd /opt/pdfcraft
```

**Варіант B — через scp (з локальної машини)**

```bash
# На локальній машині
scp -r /шлях/до/PDF_WEB user@SERVER_IP:/opt/pdfcraft
```

**Варіант C — ZIP-архів**

```bash
# Завантажити і розпакувати на сервері
wget -O pdfcraft.zip <URL до архіву>
unzip pdfcraft.zip -d /opt/pdfcraft
```

---

## 4. Налаштування

```bash
cd /opt/pdfcraft

# Створити .env із шаблону
cp .env.example .env
```

Відредагувати `.env`:

```bash
nano .env
```

```env
# Порт на якому буде доступний застосунок (зовнішній)
PORT=80

# Flask
FLASK_ENV=production
FLASK_DEBUG=0
```

> Якщо порт 80 зайнятий або потрібен HTTPS — дивись розділ [7](#7-https-і-домен-опційно).

---

## 5. Перший запуск

```bash
cd /opt/pdfcraft

# Зібрати образи та запустити у фоновому режимі
docker compose up --build -d
```

Що відбувається під час першого `--build`:

| Крок | Час | Опис |
|---|---|---|
| Завантаження python:3.12-slim | ~30 с | базовий образ |
| apt-get (LibreOffice + Tesseract + ...) | ~5–8 хв | системні пакети |
| pip install | ~3–5 хв | Python-залежності |
| playwright install chromium | ~2 хв | headless Chromium |
| npm ci + vite build | ~1–2 хв | фронтенд |
| **Разом** | **~12–18 хв** | лише першого разу |

Подальші запуски — секунди, якщо `requirements-docker.txt` і `package.json` не змінювались.

---

## 6. Перевірка

### Статус контейнерів

```bash
docker compose ps
```

Очікуваний результат:

```
NAME                 STATUS          PORTS
pdfcraft-backend     healthy         0.0.0.0:5000->5000/tcp
pdfcraft-frontend    healthy         0.0.0.0:80->80/tcp
```

> `healthy` з'явиться через ~90 секунд після старту (LibreOffice будує кеш шрифтів).
> До цього буде `starting`.

### Health-endpoints

```bash
curl http://localhost/api/health
# {"status":"ok"}

curl http://localhost/health
# ok
```

### Логи

```bash
# Дивитись логи обох сервісів в реальному часі
docker compose logs -f

# Тільки бекенд
docker compose logs -f backend

# Тільки фронтенд
docker compose logs -f frontend

# Останні 100 рядків
docker compose logs --tail=100 backend
```

---

## 7. HTTPS і домен (опційно)

Якщо потрібен домен + SSL, встанови **Nginx** на хості як reverse proxy, а Docker-сервіси залиши на внутрішніх портах.

### 7.1 Зміни в `.env`

```env
PORT=8080       # перенести frontend на внутрішній порт
```

```bash
docker compose down
docker compose up -d
```

### 7.2 Встановити Certbot + Nginx на хості

```bash
sudo apt-get install -y nginx certbot python3-certbot-nginx
```

### 7.3 Налаштувати Nginx на хості

```bash
sudo nano /etc/nginx/sites-available/pdfcraft
```

```nginx
server {
    listen 80;
    server_name your-domain.com;

    client_max_body_size 500m;

    location / {
        proxy_pass         http://127.0.0.1:8080;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
        proxy_request_buffering off;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/pdfcraft /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
```

### 7.4 Отримати SSL-сертифікат

```bash
sudo certbot --nginx -d your-domain.com
```

Certbot автоматично змінить конфіг nginx і додасть `listen 443 ssl` + редирект з HTTP.

---

## 8. Оновлення

### Якщо змінився лише код (не `requirements-docker.txt`)

```bash
cd /opt/pdfcraft

# Отримати нову версію (якщо git)
git pull

# Перебілдити тільки змінені образи та перезапустити
docker compose up --build -d
```

### Якщо змінились Python-залежності (`requirements-docker.txt`)

```bash
# Повне перебілдування без кешу
docker compose build --no-cache
docker compose up -d
```

### Повний цикл оновлення з нульовим downtime

```bash
# 1. Зібрати нові образи (старі контейнери ще працюють)
docker compose build

# 2. Замінити контейнери (downtime ~2–5 секунд)
docker compose up -d

# 3. Прибрати старі невикористовувані образи
docker image prune -f
```

### Відкат до попередньої версії

```bash
# Якщо використовуєш git
git log --oneline -10         # подивись хеш попереднього коміту
git checkout <hash>
docker compose up --build -d
```

---

## 9. Troubleshooting

### Контейнер не переходить у `healthy`

```bash
# Подивитись що відбувається всередині
docker compose logs backend | tail -50

# Перевірити health вручну
docker compose exec backend curl -s http://localhost:5000/api/health
```

Якщо виводить помилку `connection refused` — Flask ще не запустився.
Зачекай 90 секунд (LibreOffice будує кеш шрифтів при першому старті).

---

### `Port 80 is already in use`

```bash
# Знайти що зайняло порт
sudo ss -tlnp | grep :80

# Або змінити порт у .env
PORT=8080
docker compose up -d
```

---

### Playwright / Chromium не запускається

```bash
# Перевірити змінну середовища
docker compose exec backend env | grep PLAYWRIGHT
# Очікується: PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright

# Перевірити чи є бінарник Chromium
docker compose exec backend ls /opt/ms-playwright/chromium*/chrome-linux/chrome

# Перевстановити (займе ~5 хв)
docker compose exec backend playwright install --with-deps chromium
```

---

### Помилка прав доступу до `tmp_uploads`

Бекенд працює під UID 1000 (appuser). Якщо використовуєш bind mount замість named volume:

```bash
# На хості
sudo chown -R 1000:1000 /opt/pdfcraft/tmp_uploads
```

---

### Мало місця на диску

```bash
# Перевірити розмір Docker-об'єктів
docker system df

# Прибрати невикористовувані образи, контейнери, мережі
docker system prune -f

# ОБЕРЕЖНО: це видаляє і named volumes (tmp_uploads)
docker system prune -f --volumes
```

---

### LibreOffice конвертація зависає

```bash
# Перевірити активні процеси всередині контейнера
docker compose exec backend ps aux | grep soffice

# Якщо є завислі — перезапустити бекенд
docker compose restart backend
```

---

### Перевірка розміру образів

```bash
docker images | grep pdfcraft
```

Очікувані розміри:

| Образ | Розмір |
|---|---|
| `pdfcraft/backend` | ~2.2–2.5 GB |
| `pdfcraft/frontend` | ~25–35 MB |

---

## Корисні команди (Makefile)

Якщо встановлено `make`:

```bash
make help           # список команд
make build          # зібрати образи
make rebuild        # зібрати без кешу
make up             # запустити
make down           # зупинити
make logs           # дивитись логи
make ps             # статус контейнерів
make shell-backend  # bash всередині бекенду
make clean          # зупинити + видалити volumes
```
