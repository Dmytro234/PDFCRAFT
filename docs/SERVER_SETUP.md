# PDFCraft — налаштування Linux-сервера

## Мінімальні вимоги до VM

| Ресурс | Мінімум | Рекомендовано |
|--------|---------|---------------|
| **CPU** | 4 vCPU | 6–8 vCPU |
| **RAM** | 10 GB | 16 GB |
| **Disk** | 50 GB SSD | 80 GB NVMe SSD |
| **Network** | 100 Mbps | 200–500 Mbps |
| **OS** | Ubuntu 22.04 LTS | Ubuntu 24.04 LTS |

> **Чому 10 GB RAM:**
> - Backend контейнер: `mem_limit: 6g`
> - `/tmp` tmpfs у контейнері: `4g` (це RAM, не диск!)
> - OS + Docker daemon: ~1 GB
> - Redis: 256 MB
> - Nginx: ~50 MB

---

## Підготовка сервера (один раз)

### 1. Оновлення та базові пакети

```bash
apt-get update && apt-get upgrade -y
apt-get install -y git curl ca-certificates gnupg ufw fail2ban
```

### 2. Docker Engine

```bash
curl -fsSL https://get.docker.com | sh
usermod -aG docker $USER   # або окремий deploy-user
```

### 3. Створення deploy-користувача

```bash
useradd -m -s /bin/bash deploy
usermod -aG docker deploy

# Додати SSH-ключ GitLab CI
mkdir -p /home/deploy/.ssh
# Вставте ПУБЛІЧНИЙ ключ (пару до DEPLOY_SSH_KEY у GitLab Variables):
echo "ssh-ed25519 AAAA... gitlab-ci" >> /home/deploy/.ssh/authorized_keys
chmod 700 /home/deploy/.ssh
chmod 600 /home/deploy/.ssh/authorized_keys
chown -R deploy:deploy /home/deploy/.ssh
```

### 4. Директорія проекту

```bash
mkdir -p /opt/pdfcraft
git clone https://gitlab.com/<namespace>/pdfcraft.git /opt/pdfcraft
chown -R deploy:deploy /opt/pdfcraft
```

### 5. Файл .env

```bash
cp /opt/pdfcraft/.env.example /opt/pdfcraft/.env
nano /opt/pdfcraft/.env   # заповніть реальні значення
chmod 600 /opt/pdfcraft/.env
```

### 6. Firewall

```bash
ufw allow 22/tcp    # SSH
ufw allow 80/tcp    # HTTP
ufw allow 443/tcp   # HTTPS (якщо буде SSL)
ufw enable
```

### 7. Swap (для пікових навантажень при малому RAM)

```bash
# Якщо RAM 10 GB — додайте 4 GB swap
fallocate -l 4G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

---

## GitLab CI/CD Variables

Перейдіть **Settings → CI/CD → Variables** і додайте:

| Змінна | Тип | Значення | Маски |
|--------|-----|----------|-------|
| `DEPLOY_HOST` | Variable | IP або hostname сервера | ні |
| `DEPLOY_USER` | Variable | `deploy` | ні |
| `DEPLOY_SSH_KEY` | File | Приватний SSH-ключ (RSA/Ed25519) | так |
| `DEPLOY_DIR` | Variable | `/opt/pdfcraft` | ні |
| `ENV_FILE` | File | Вміст `.env` для production | так |

### Генерація SSH-ключа для CI:

```bash
ssh-keygen -t ed25519 -C "gitlab-ci-pdfcraft" -f ~/.ssh/gitlab_deploy -N ""
# Приватний ключ → GitLab Variable DEPLOY_SSH_KEY (type: File)
# Публічний ключ → /home/deploy/.ssh/authorized_keys на сервері
```

---

## Перший запуск вручну (до CI)

```bash
su - deploy
cd /opt/pdfcraft

# Перший build займе 10–15 хвилин (LibreOffice + Chromium)
docker compose up -d --build

# Перевірка
docker compose ps
curl http://localhost/health
curl http://localhost:5001/api/health
```

---

## Моніторинг

```bash
# Стан контейнерів
docker compose ps

# Логи в реальному часі
docker compose logs -f backend

# Використання ресурсів
docker stats

# Дискова квота
df -h
docker system df
```

---

## Pipeline — схема

```
git push → main
    │
    ├─ test:backend  (python:3.12-slim)
    │   ├─ import check: app, converter, threat_scanner, pdf_enhance
    │   ├─ threat scanner unit tests
    │   └─ Flask smoke test /api/health
    │
    ├─ test:frontend  (node:20-alpine)
    │   └─ npm run build → artifact frontend/dist/
    │
    ├─ build:backend  (docker:26 + dind)
    │   └─ push registry/<project>/backend:sha + :latest
    │
    ├─ build:frontend  (docker:26 + dind)
    │   └─ push registry/<project>/frontend:sha + :latest
    │
    └─ deploy:production  (alpine:3.19 via SSH)
        ├─ docker pull backend:sha + frontend:sha
        ├─ rolling restart: backend → health check → frontend
        └─ docker image prune (видалення образів >72h)

deploy:rollback  (manual)
    └─ повертає попередні образи без rebuild
```
