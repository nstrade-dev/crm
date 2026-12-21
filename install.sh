#!/usr/bin/env bash
# NS Trade engine installer. Run it from the project folder on the machine that will do the work:
#   bash install.sh             the engine
#   bash install.sh --reactor   the engine and, on this same machine, the Reactor (Bot → Reaction / Security)
# The Reactor usually runs on the Windows VPS instead (npm run pack:reactor builds its installer). Run only one.
# Safe to run again at any time: it only fills in what is missing.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$ROOT/apps/engine/.env"
SERVICE=alto-engine
REACTOR=nst-reactor
WITH_REACTOR=""
for arg in "$@"; do if [ "$arg" = "--reactor" ]; then WITH_REACTOR=1; fi; done
OS="$(uname -s)"

say()  { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
die()  { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }

SUDO=""
if [ "$(id -u)" -ne 0 ]; then
  if have sudo; then SUDO="sudo"; fi
fi
RUN_USER="${SUDO_USER:-$(id -un)}"

can_root() { [ "$(id -u)" -eq 0 ] || [ -n "$SUDO" ]; }

APT_READY=""
apt_install() {
  can_root || return 1
  if [ -z "$APT_READY" ]; then $SUDO apt-get update -qq >/dev/null 2>&1 || true; APT_READY=1; fi
  $SUDO env DEBIAN_FRONTEND=noninteractive apt-get install -y "$@" >/dev/null
}

node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }

# ── 1. Tools ────────────────────────────────────────────────────────────────
say "1/5  Checking tools"

if [ "$(node_major)" -lt 22 ]; then
  if [ "$OS" = "Linux" ] && have apt-get && can_root; then
    warn "Installing Node.js 22"
    have curl || apt_install curl ca-certificates
    curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO bash - >/dev/null
    apt_install nodejs
  elif [ "$OS" = "Darwin" ] && have brew; then
    warn "Installing Node.js 22"
    brew install node@22 >/dev/null && brew link --overwrite --force node@22 >/dev/null
  fi
fi
[ "$(node_major)" -ge 22 ] || die "Node.js 22 or newer is required. Install it from https://nodejs.org and run this again."
ok "Node.js $(node -v)"

if ! have ffmpeg; then
  if [ "$OS" = "Linux" ] && have apt-get; then apt_install ffmpeg || true
  elif [ "$OS" = "Darwin" ] && have brew; then brew install ffmpeg >/dev/null || true
  fi
fi
if have ffmpeg; then ok "ffmpeg"; else warn "ffmpeg is missing: videos cannot be rendered until it is installed"; fi

find_chrome() {
  local c
  for c in google-chrome google-chrome-stable chromium chromium-browser; do
    if have "$c"; then command -v "$c"; return 0; fi
  done
  c="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  if [ -x "$c" ]; then echo "$c"; return 0; fi
  return 1
}

CHROME="$(find_chrome || true)"
if [ -z "$CHROME" ] && [ "$OS" = "Linux" ] && have apt-get && can_root; then
  warn "Installing Chrome (used to render images and videos)"
  if [ "$(dpkg --print-architecture)" = "amd64" ]; then
    TMP_DEB="$(mktemp --suffix=.deb)"
    if curl -fsSL -o "$TMP_DEB" https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb; then
      apt_install "$TMP_DEB" || true
    fi
    rm -f "$TMP_DEB"
  else
    apt_install chromium || apt_install chromium-browser || true
  fi
  CHROME="$(find_chrome || true)"
fi
if [ -n "$CHROME" ]; then ok "Chrome ($CHROME)"; else warn "Chrome is missing: images and videos cannot be rendered until it is installed"; fi

# ── 2. App ──────────────────────────────────────────────────────────────────
say "2/5  Installing the app"
(cd "$ROOT" && npm install --no-audit --no-fund >/dev/null)
ok "Dependencies installed"

# ── 3. Connection ───────────────────────────────────────────────────────────
say "3/5  Connecting to your database"
if [ -f "$ENV_FILE" ]; then
  ok "Using existing settings in apps/engine/.env"
else
  [ -t 0 ] || die "No apps/engine/.env yet. Run this in a terminal so it can ask for your Supabase details, or copy apps/engine/.env.example to .env and fill it in."
  echo "  Find these in Supabase → Project Settings → API."
  SUPABASE_URL=""
  while ! printf '%s' "$SUPABASE_URL" | grep -Eq '^https?://[^[:space:]]+$'; do
    read -r -p "  Project URL: " SUPABASE_URL
  done
  SUPABASE_SERVICE_KEY=""
  while [ -z "$SUPABASE_SERVICE_KEY" ]; do
    read -r -s -p "  Service role key (hidden): " SUPABASE_SERVICE_KEY; echo
  done
  read -r -s -p "  OpenRouter API key (optional, Enter to skip): " OPENROUTER_API_KEY; echo

  ( umask 077
    {
      printf 'SUPABASE_URL=%s\n' "${SUPABASE_URL%/}"
      printf 'SUPABASE_SERVICE_KEY=%s\n' "$SUPABASE_SERVICE_KEY"
      printf 'OPENROUTER_API_KEY=%s\n' "$OPENROUTER_API_KEY"
      if [ -n "$CHROME" ] && [ "$OS" = "Darwin" ]; then printf 'CHROME_PATH=%s\n' "$CHROME"; fi
    } > "$ENV_FILE"
  )
  chmod 600 "$ENV_FILE"
  ok "Saved to apps/engine/.env (readable only by you)"
fi

# ── 4. AI tools ─────────────────────────────────────────────────────────────
say "4/5  AI tools on this machine"
ai_tool() { # name, command, how to install, how to sign in
  if have "$2"; then ok "$1 found. Sign in once if you have not: $4"
  else warn "$1 not found. Install: $3   then sign in: $4"
  fi
}
ai_tool "Claude Code" claude   "curl -fsSL https://claude.ai/install.sh | bash" "claude"
ai_tool "OpenCode"    opencode "curl -fsSL https://opencode.ai/install | bash"  "opencode auth login"
ai_tool "Antigravity" agy      "see https://antigravity.google/docs/cli/"       "agy"
echo "  Sign in as the user \"$RUN_USER\": the engine runs as that user and reuses those logins."

# ── 5. Keep it running ──────────────────────────────────────────────────────
say "5/5  Running the engine${WITH_REACTOR:+ and the Reactor}"
NPM_BIN="$(command -v npm)"
# Two background services: the engine (CRM, content, workflows) and the Reactor (Bot → Reaction accounts).
# They run apart so a Telegram hiccup in one never stops the other.
service() { # name, description, npm script
  $SUDO tee "/etc/systemd/system/$1.service" >/dev/null <<UNIT
[Unit]
Description=$2
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$RUN_USER
WorkingDirectory=$ROOT
Environment=HOME=$RUN_HOME
Environment=PATH=$RUN_HOME/.local/bin:$RUN_HOME/.opencode/bin:$(dirname "$NPM_BIN"):/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
ExecStart=$NPM_BIN run $3
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT
}
if [ "$OS" = "Linux" ] && have systemctl && [ -d /run/systemd/system ] && can_root; then
  RUN_HOME="$(getent passwd "$RUN_USER" | cut -d: -f6)"
  service "$SERVICE" "NS Trade engine" start:engine
  units="$SERVICE"
  if [ -n "$WITH_REACTOR" ]; then
    service "$REACTOR" "NS Trade Reactor (reaction accounts)" start:reactor
    units="$SERVICE $REACTOR"
  fi
  $SUDO systemctl daemon-reload
  for unit in $units; do
    $SUDO systemctl enable "$unit" >/dev/null 2>&1
    $SUDO systemctl restart "$unit"
  done
  ok "Running in the background ($units), starts again after a reboot"
  echo "  Live log:  ${SUDO:+sudo }journalctl -u $SERVICE -f"
  echo "  Restart:   ${SUDO:+sudo }systemctl restart $SERVICE"
  if [ -n "$WITH_REACTOR" ]; then echo "  Reactor:   ${SUDO:+sudo }journalctl -u $REACTOR -f"; fi
else
  warn "No background service set up on this system. Start the engine yourself with:"
  echo "  cd \"$ROOT\" && npm run start:engine"
  if [ -n "$WITH_REACTOR" ]; then echo "  and the Reactor, in another terminal: cd \"$ROOT\" && npm run start:reactor"; fi
fi

say "Done. Open the dashboard → Settings: the engine should show as online within a few seconds."
