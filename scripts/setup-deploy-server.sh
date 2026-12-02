#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# PDFCraft — Production Server Setup
# Run ONCE on the Linux server as root (or sudo user).
#
# Usage:
#   curl -fsSL https://raw.githubusercontent.com/Dmytro234/PDFCRAFT/main/scripts/setup-deploy-server.sh | sudo bash
#   # or copy the file and run:
#   sudo bash setup-deploy-server.sh
# ─────────────────────────────────────────────────────────────────────────────

set -euo pipefail

REPO_URL="https://github.com/Dmytro234/PDFCRAFT.git"
DEPLOY_DIR="/opt/pdfcraft"
DEPLOY_USER="deploy"

echo "=== PDFCraft Server Setup ==="

# ── 1. Install Docker & Docker Compose ───────────────────────────────────────
if ! command -v docker &>/dev/null; then
  echo "Installing Docker..."
  curl -fsSL https://get.docker.com | sh
  systemctl enable --now docker
else
  echo "Docker already installed: $(docker --version)"
fi

# ── 2. Create deploy user (no login shell, docker group) ─────────────────────
if ! id "$DEPLOY_USER" &>/dev/null; then
  echo "Creating user: $DEPLOY_USER"
  useradd -m -s /bin/bash "$DEPLOY_USER"
fi
usermod -aG docker "$DEPLOY_USER"

# ── 3. Setup SSH authorized_keys for CI runner ───────────────────────────────
DEPLOY_HOME=$(eval echo "~$DEPLOY_USER")
mkdir -p "${DEPLOY_HOME}/.ssh"
chmod 700 "${DEPLOY_HOME}/.ssh"

echo ""
echo ">>> Paste the PUBLIC key for CI/CD (the pair of DEPLOY_SSH_KEY variable):"
echo ">>> (Ctrl+D when done)"
cat >> "${DEPLOY_HOME}/.ssh/authorized_keys"
chmod 600 "${DEPLOY_HOME}/.ssh/authorized_keys"
chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "${DEPLOY_HOME}/.ssh"
echo "SSH key added."

# ── 4. Clone repository ───────────────────────────────────────────────────────
if [ ! -d "$DEPLOY_DIR/.git" ]; then
  echo "Cloning repository to $DEPLOY_DIR..."
  git clone "$REPO_URL" "$DEPLOY_DIR"
  chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "$DEPLOY_DIR"
else
  echo "Repository already exists at $DEPLOY_DIR"
fi

# Allow deploy user to run git pull in DEPLOY_DIR
chown -R "${DEPLOY_USER}:${DEPLOY_USER}" "$DEPLOY_DIR"

# ── 5. Copy .env ──────────────────────────────────────────────────────────────
if [ ! -f "$DEPLOY_DIR/.env" ]; then
  cp "$DEPLOY_DIR/.env.example" "$DEPLOY_DIR/.env"
  echo ""
  echo ">>> Edit $DEPLOY_DIR/.env with production values:"
  echo "    nano $DEPLOY_DIR/.env"
fi

# ── 6. Configure sudo for docker compose (optional — allows deploy user) ──────
cat > /etc/sudoers.d/deploy-docker << 'EOF'
deploy ALL=(ALL) NOPASSWD: /usr/bin/docker, /usr/bin/docker compose, /usr/local/bin/docker-compose
EOF
chmod 440 /etc/sudoers.d/deploy-docker

# ── 7. Summary ────────────────────────────────────────────────────────────────
echo ""
echo "=== Setup complete ==="
echo ""
echo "Next steps:"
echo "  1. Edit production .env:    nano $DEPLOY_DIR/.env"
echo "  2. First manual deploy:     cd $DEPLOY_DIR && docker compose up -d --build"
echo "  3. Configure GitLab CI/CD variables in:"
echo "     Settings > CI/CD > Variables:"
echo ""
echo "     DEPLOY_HOST     = $(hostname -I | awk '{print $1}')"
echo "     DEPLOY_USER     = $DEPLOY_USER"
echo "     DEPLOY_SSH_KEY  = <private key content — type: File, protected>"
echo "     DEPLOY_DIR      = $DEPLOY_DIR"
echo "     ENV_FILE        = <.env content — type: File, protected>"
echo ""
echo "  4. Generate SSH key pair on your machine:"
echo "     ssh-keygen -t ed25519 -C 'gitlab-ci-pdfcraft' -f ~/.ssh/gitlab_ci_pdfcraft"
echo "     # add public key to server:    cat ~/.ssh/gitlab_ci_pdfcraft.pub"
echo "     # add private key to GitLab:   cat ~/.ssh/gitlab_ci_pdfcraft"
