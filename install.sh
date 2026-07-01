#!/usr/bin/env bash
set -euo pipefail

# ── Colors ──────────────────────────────────────────────────────────────
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; CYAN='\033[0;36m'; NC='\033[0m'

log()  { printf "${GREEN}[✓]${NC} %s\n" "$1"; }
warn() { printf "${YELLOW}[!]${NC} %s\n" "$1"; }
err()  { printf "${RED}[✗]${NC} %s\n" "$1" >&2; }

# ── Preliminaries ───────────────────────────────────────────────────────
WORKER_DIR="${HOME}/.ctp-worker"
CONFIG_FILE="${WORKER_DIR}/config.json"
SERVICE_NAME="ctp-community-worker"
API_URL_DEFAULT="https://checkthepulse.xyz"

# ── Node.js check ────────────────────────────────────────────────────────
check_node() {
  local node_version
  if command -v node &>/dev/null; then
    node_version="$(node --version | sed 's/v//' | cut -d. -f1)"
    if [ "$node_version" -ge 18 ] 2>/dev/null; then
      log "Node.js $(node --version) found"
      return 0
    fi
    warn "Node.js $(node --version) found, but v18+ required"
  fi

  err "Node.js >= 18 is required"
  echo ""
  echo "  Install it via nvm:"
  echo "    curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.0/install.sh | bash"
  echo "    nvm install 22"
  echo ""
  echo "  Or via package manager:"
  echo "    # macOS:  brew install node"
  echo "    # Ubuntu: curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs"
  echo "    # Arch:   sudo pacman -S nodejs npm"
  echo "    # Alpine: apk add nodejs npm"
  echo ""
  exit 1
}

# ── Install worker package ─────────────────────────────────────────────
install_worker() {
  mkdir -p "${WORKER_DIR}/logs"

  if [ -f "${WORKER_DIR}/package.json" ]; then
    log "Worker already installed at ${WORKER_DIR}, updating…"
    cd "${WORKER_DIR}"
    git pull --ff-only 2>/dev/null || npm update -g @checkthepulse/community-worker 2>/dev/null || true
    npm install --production
    return
  fi

  # Try npm global first, fall back to cloning
  if npm install -g @checkthepulse/community-worker 2>/dev/null; then
    log "Worker installed via npm global"
    return
  fi

  warn "npm package not published yet — cloning repository"
  local repo_url="https://github.com/checkthepulse/ctp-community-workers.git"
  if command -v git &>/dev/null; then
    git clone "${repo_url}" "${WORKER_DIR}" 2>/dev/null || true
  fi

  if [ ! -f "${WORKER_DIR}/package.json" ]; then
    # Copy from script's directory as fallback
    local script_dir
    script_dir="$(cd "$(dirname "$0")" && pwd)"
    if [ -f "${script_dir}/package.json" ]; then
      cp -r "${script_dir}/"* "${WORKER_DIR}/"
    fi
  fi

  if [ -f "${WORKER_DIR}/package.json" ]; then
    cd "${WORKER_DIR}"
    npm install --production
    log "Worker installed from local source"
  else
    err "Could not install worker package"
    exit 1
  fi
}

# ── Prompt for configuration ────────────────────────────────────────────
gather_config() {
  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo "  CheckThePulse Community Worker Setup"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""

  read -rp "Worker token (from checkthepulse.xyz/settings/workers): " TOKEN
  while [ -z "$TOKEN" ]; do
    err "Token cannot be empty"
    read -rp "Worker token: " TOKEN
  done

  read -rp "API URL [${API_URL_DEFAULT}]: " API_URL
  API_URL="${API_URL:-${API_URL_DEFAULT}}"

  read -rp "Public IP or Domain (e.g. 1.2.3.4 or worker1.example.com): " PUBLIC_ADDRESS
  while [ -z "$PUBLIC_ADDRESS" ]; do
    err "Public IP or domain cannot be empty"
    read -rp "Public IP or Domain: " PUBLIC_ADDRESS
  done

  # determine if it's an IP or domain
  if echo "$PUBLIC_ADDRESS" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$'; then
    PUBLIC_IP="$PUBLIC_ADDRESS"
    DOMAIN=""
  else
    PUBLIC_IP=""
    DOMAIN="$PUBLIC_ADDRESS"
  fi

  read -rp "Worker name [$(hostname)]: " NAME
  NAME="${NAME:-$(hostname)}"

  read -rp "Region [auto]: " REGION
  REGION="${REGION:-auto}"

  echo ""
  log "Validating token with CheckThePulse API…"

  local verify_response
  verify_response=$(curl -sSL -w "\n%{http_code}" \
    -H "Authorization: Bearer ${TOKEN}" \
    "${API_URL}/api/community-workers/verify" 2>/dev/null || true)

  local http_code
  http_code=$(echo "$verify_response" | tail -n1)
  local response_body
  response_body=$(echo "$verify_response" | head -n -1)

  if [ "$http_code" != "200" ]; then
    err "Token validation failed (HTTP ${http_code})"
    echo "  Response: ${response_body}"
    echo "  Generate a new token at ${API_URL}/settings/workers"
    exit 1
  fi

  log "Token validated successfully"

  cat > "${CONFIG_FILE}" <<-EOF
{
  "token": "${TOKEN}",
  "apiUrl": "${API_URL}",
  "publicIp": "${PUBLIC_IP}",
  "domain": "${DOMAIN}",
  "name": "${NAME}",
  "region": "${REGION}"
}
EOF

  chmod 600 "${CONFIG_FILE}"
  log "Configuration saved to ${CONFIG_FILE}"
}

# ── Systemd service ────────────────────────────────────────────────────
setup_systemd() {
  if ! command -v systemctl &>/dev/null; then
    warn "systemctl not found — skipping service setup. Run manually: node ${WORKER_DIR}/dist/index.js"
    return
  fi

  local service_file="/etc/systemd/system/${SERVICE_NAME}.service"

  if [ -f "$service_file" ]; then
    log "Systemd service already exists — restarting"
    sudo systemctl restart "${SERVICE_NAME}"
    return
  fi

  local node_path
  node_path="$(command -v node)"
  local worker_main="${WORKER_DIR}/dist/index.js"

  sudo tee "$service_file" > /dev/null <<-EOF
[Unit]
Description=CheckThePulse Community Worker
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$(whoami)
WorkingDirectory=${WORKER_DIR}
ExecStart=${node_path} ${worker_main}
Restart=always
RestartSec=10
Environment=NODE_ENV=production
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
EOF

  sudo systemctl daemon-reload
  sudo systemctl enable "${SERVICE_NAME}"
  sudo systemctl start "${SERVICE_NAME}"

  log "Systemd service installed and started"
}

# ── Main ────────────────────────────────────────────────────────────────
main() {
  echo ""
  echo "  ╔══════════════════════════════════════════╗"
  echo "  ║  CheckThePulse Community Worker Install  ║"
  echo "  ╚══════════════════════════════════════════╝"
  echo ""

  check_node
  install_worker
  gather_config
  setup_systemd

  echo ""
  log "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  log "Installation complete!"
  log ""
  log "  Status:  systemctl status ${SERVICE_NAME}"
  log "  Logs:    journalctl -u ${SERVICE_NAME} -f"
  log "  Config:  ${CONFIG_FILE}"
  log ""
  log "  Need help? https://checkthepulse.xyz/docs/community-workers"
  log "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""
}

main "$@"
