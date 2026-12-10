#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Telegram Channel Forwarder - Ubuntu/Debian VPS One-Click Setup Script
# Usage:
#   bash vps.setup.sh
# Or directly from GitHub:
#   curl -fsSL https://raw.githubusercontent.com/Iranforeverr/Telforward/main/vps.setup.sh | sudo bash
# Optional env overrides:
#   REPO_URL="https://github.com/Iranforeverr/Telforward.git"
#   INSTALL_DIR="/opt/telforward"
#   APP_PORT="3000"
#   SETUP_NGINX="auto"   # auto | yes | no
# ==============================================================================

REPO_URL="${REPO_URL:-https://github.com/Iranforeverr/Telforward.git}"
INSTALL_DIR="${INSTALL_DIR:-/opt/telforward}"
APP_PORT="${APP_PORT:-3000}"
SETUP_NGINX="${SETUP_NGINX:-auto}"
SERVICE_NAME="telforward"

if [[ "${EUID}" -ne 0 ]]; then
  if command -v sudo >/dev/null 2>&1; then
    echo ">>> Re-running with sudo..."
    exec sudo -E bash "$0" "$@"
  else
    echo "ERROR: Please run this script as root (sudo bash vps.setup.sh)."
    exit 1
  fi
fi

echo "============================================================"
echo "  Telegram Channel Forwarder - VPS Setup"
echo "============================================================"

# 1. Base system packages
echo "[1/6] Installing system prerequisites..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl git ca-certificates gnupg unzip

# 2. Install Node.js 22 LTS if missing or older than v20
NEED_NODE=0
if ! command -v node >/dev/null 2>&1; then
  NEED_NODE=1
else
  NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
  if [[ "${NODE_MAJOR}" -lt 20 ]]; then
    NEED_NODE=1
  fi
fi

if [[ "${NEED_NODE}" -eq 1 ]]; then
  echo "[2/6] Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
else
  echo "[2/6] Node.js $(node -v) already installed."
fi

# 3. Prepare application source directory
echo "[3/6] Preparing application files in ${INSTALL_DIR}..."
SCRIPT_DIR=""
if [[ -n "${BASH_SOURCE[0]:-}" && -f "${BASH_SOURCE[0]}" ]]; then
  SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fi

if [[ -n "${SCRIPT_DIR}" && -f "${SCRIPT_DIR}/package.json" && -f "${SCRIPT_DIR}/server.ts" ]]; then
  # Running from an already-cloned repo directory
  if [[ "${SCRIPT_DIR}" != "${INSTALL_DIR}" ]]; then
    mkdir -p "${INSTALL_DIR}"
    cp -a "${SCRIPT_DIR}/." "${INSTALL_DIR}/"
  fi
else
  # Clone or update from GitHub
  if [[ -d "${INSTALL_DIR}/.git" ]]; then
    echo "Updating existing repository in ${INSTALL_DIR}..."
    git -C "${INSTALL_DIR}" fetch --all --prune
    git -C "${INSTALL_DIR}" reset --hard origin/main 2>/dev/null || git -C "${INSTALL_DIR}" pull --ff-only
  else
    rm -rf "${INSTALL_DIR}"
    git clone "${REPO_URL}" "${INSTALL_DIR}"
  fi
fi

cd "${INSTALL_DIR}"

# 4. Install dependencies & build frontend
echo "[4/6] Installing dependencies and building frontend..."
if ! command -v bun >/dev/null 2>&1 && [[ ! -x "/root/.bun/bin/bun" ]]; then
  curl -fsSL https://bun.sh/install | bash || true
fi

export PATH="/root/.bun/bin:${PATH}"

if command -v bun >/dev/null 2>&1 && [[ -f "${INSTALL_DIR}/bun.lock" ]]; then
  bun install --frozen-lockfile || bun install
else
  npm install --legacy-peer-deps
fi

npm run build

# Verify tsx binary exists
TSX_BIN="${INSTALL_DIR}/node_modules/.bin/tsx"
if [[ ! -x "${TSX_BIN}" ]]; then
  echo "ERROR: tsx binary not found at ${TSX_BIN}"
  exit 1
fi

# 5. Create and start systemd service
echo "[5/6] Configuring systemd service (${SERVICE_NAME})..."
cat > "/etc/systemd/system/${SERVICE_NAME}.service" <<EOF
[Unit]
Description=Telegram Channel Forwarder Web Service
After=network.target

[Service]
Type=simple
WorkingDirectory=${INSTALL_DIR}
Environment=NODE_ENV=production
Environment=PORT=${APP_PORT}
ExecStart=${TSX_BIN} ${INSTALL_DIR}/server.ts
Restart=always
RestartSec=3
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable "${SERVICE_NAME}"
systemctl restart "${SERVICE_NAME}"

# Wait briefly and verify service health
sleep 2
if ! systemctl is-active --quiet "${SERVICE_NAME}"; then
  echo "ERROR: ${SERVICE_NAME} failed to start. Recent logs:"
  journalctl -u "${SERVICE_NAME}" -n 40 --no-pager
  exit 1
fi

# 6. Optional Nginx reverse proxy on port 80 + Firewall rules
echo "[6/6] Configuring firewall and optional port-80 reverse proxy..."
NGINX_ENABLED=0
PORT_80_BUSY=0
if ss -tuln 2>/dev/null | grep -qE '[:.]80[[:space:]]'; then
  PORT_80_BUSY=1
fi

if [[ "${SETUP_NGINX}" == "yes" ]] || [[ "${SETUP_NGINX}" == "auto" && "${PORT_80_BUSY}" -eq 0 ]]; then
  apt-get install -y nginx
  rm -f /etc/nginx/sites-enabled/default
  cat > "/etc/nginx/sites-available/${SERVICE_NAME}" <<EOF
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    client_max_body_size 10m;

    location / {
        proxy_pass http://127.0.0.1:${APP_PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Connection "";

        # Required for live SSE forwarding updates
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
EOF
  ln -sf "/etc/nginx/sites-available/${SERVICE_NAME}" "/etc/nginx/sites-enabled/${SERVICE_NAME}"
  nginx -t
  systemctl enable nginx
  systemctl restart nginx
  NGINX_ENABLED=1
elif [[ "${PORT_80_BUSY}" -eq 1 ]]; then
  echo "Notice: Port 80 is already in use by another service; skipping Nginx setup."
fi

# Open firewall ports if UFW is active
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow "${APP_PORT}/tcp" >/dev/null || true
  if [[ "${NGINX_ENABLED}" -eq 1 ]]; then
    ufw allow 80/tcp >/dev/null || true
  fi
fi

SERVER_IP="$(curl -4 -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"

echo ""
echo "============================================================"
echo "  Setup Complete!"
echo "============================================================"
if [[ "${NGINX_ENABLED}" -eq 1 ]]; then
  echo "  Open in browser: http://${SERVER_IP}"
  echo "  Direct port URL: http://${SERVER_IP}:${APP_PORT}"
else
  echo "  Open in browser: http://${SERVER_IP}:${APP_PORT}"
fi
echo ""
echo "  Useful commands:"
echo "    Status : systemctl status ${SERVICE_NAME}"
echo "    Logs   : journalctl -u ${SERVICE_NAME} -f"
echo "    Restart: systemctl restart ${SERVICE_NAME}"
echo "    Update : cd ${INSTALL_DIR} && git pull && npm run build && systemctl restart ${SERVICE_NAME}"
echo "============================================================"
