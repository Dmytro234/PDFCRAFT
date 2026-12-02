.PHONY: help up down build rebuild logs ps \
        shell-backend shell-frontend \
        clean prune

# ── Default target ────────────────────────────────────────────────────────────
help:
	@echo ""
	@echo "PDFCraft — Docker commands"
	@echo ""
	@echo "  make build          Build images (uses cache)"
	@echo "  make rebuild        Build images from scratch (--no-cache)"
	@echo "  make up             Start all services in background"
	@echo "  make down           Stop and remove containers"
	@echo "  make logs           Follow logs of all services"
	@echo "  make ps             Show running containers"
	@echo "  make shell-backend  Open bash in the backend container"
	@echo "  make shell-frontend Open sh in the frontend container"
	@echo "  make clean          Remove containers + named volumes"
	@echo "  make prune          Remove unused Docker objects (images, volumes)"
	@echo ""

# ── Build / run ───────────────────────────────────────────────────────────────
build:
	docker compose build

rebuild:
	docker compose build --no-cache

up:
	docker compose up -d

down:
	docker compose down

# ── Observability ─────────────────────────────────────────────────────────────
logs:
	docker compose logs -f --tail=100

ps:
	docker compose ps

# ── Debug shells ──────────────────────────────────────────────────────────────
shell-backend:
	docker compose exec backend bash

shell-frontend:
	docker compose exec frontend sh

# ── Cleanup ───────────────────────────────────────────────────────────────────
clean:
	docker compose down -v

prune:
	docker system prune -f
