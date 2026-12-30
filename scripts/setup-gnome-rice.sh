#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Configura el rice estético de GNOME (sin tiling):
#   - Tema Shell Orchis-Hypr-Tokyo (barra transparente + menús azul oscuro)
#   - Space Bar (puntitos + píldora azul)
#   - Blur my Shell (blur dinámico en Kitty + overview + dock)
#   - Rounded Window Corners Reborn (esquinas redondeadas + borde sutil azul)
#   - Just Perfection (sin Actividades, animaciones ágiles 0.6x)
#   - Burn My Windows (Glide sutil 220ms) + Compiz windows effect (sutil)
#   - Dash to Dock traslúcido con indicadores de puntos azules
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

SHELL_CSS_SRC="$REPO_ROOT/config/gnome/gnome-shell.css"
BMW_CONF_SRC="$REPO_ROOT/config/gnome/burn-my-windows.conf"
SPACE_BAR_CSS_SRC="$REPO_ROOT/config/gnome/space-bar.css"

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

info()    { echo -e "${BLUE}[INFO]${NC} $*"; }
success() { echo -e "${GREEN}[OK]${NC} $*"; }
warn()    { echo -e "${YELLOW}[AVISO]${NC} $*"; }
error()   { echo -e "${RED}[ERROR]${NC} $*" >&2; }

if ! command -v gnome-shell &>/dev/null || ! command -v gsettings &>/dev/null; then
  warn "Este equipo no parece usar GNOME Shell; se omite el rice de GNOME."
  exit 0
fi

if [[ "$EUID" -eq 0 ]]; then
  error "Ejecuta setup-gnome-rice.sh con tu usuario normal (sin sudo)."
  exit 1
fi

SHELL_MAJOR="$(gnome-shell --version | awk '{print $3}' | cut -d. -f1)"
info "Detectado GNOME Shell $SHELL_MAJOR"

# ------------------------------------------------------------------------------
# 1. Asegurar tema base Orchis-Dark y crear tema derivado Orchis-Hypr-Tokyo
# ------------------------------------------------------------------------------
if [[ ! -d "$HOME/.themes/Orchis-Dark/gnome-shell" && ! -d "/usr/share/themes/Orchis-Dark/gnome-shell" ]]; then
  info "Instalando tema base Orchis-Dark en ~/.themes..."
  TMP_ORCHIS="$(mktemp -d)"
  if git clone --depth=1 https://github.com/vinceliuice/Orchis-theme.git "$TMP_ORCHIS/Orchis-theme"; then
    bash "$TMP_ORCHIS/Orchis-theme/install.sh" -d "$HOME/.themes" -t default -c dark >/dev/null 2>&1 || true
  else
    warn "No se pudo descargar Orchis-Dark; el CSS del panel puede requerir Orchis-Dark."
  fi
  rm -rf "$TMP_ORCHIS"
fi

ORCHIS_BASE="$HOME/.themes/Orchis-Dark/gnome-shell"
[[ -d "$ORCHIS_BASE" ]] || ORCHIS_BASE="/usr/share/themes/Orchis-Dark/gnome-shell"

THEME_DIR="$HOME/.themes/Orchis-Hypr-Tokyo/gnome-shell"
mkdir -p "$THEME_DIR"
if [[ -d "$ORCHIS_BASE" ]]; then
  for item in assets no-events.svg no-notifications.svg process-working.svg pad-osd.css; do
    if [[ -e "$ORCHIS_BASE/$item" ]]; then
      ln -sfn "$ORCHIS_BASE/$item" "$THEME_DIR/$item"
    fi
  done
fi
cp "$SHELL_CSS_SRC" "$THEME_DIR/gnome-shell.css"
if [[ "$ORCHIS_BASE" == "/usr/share/themes/Orchis-Dark/gnome-shell" ]]; then
  sed -i 's|../../Orchis-Dark/gnome-shell/gnome-shell.css|/usr/share/themes/Orchis-Dark/gnome-shell/gnome-shell.css|' "$THEME_DIR/gnome-shell.css"
fi

# ------------------------------------------------------------------------------
# 2. Instalar extensiones necesarias desde extensions.gnome.org si faltan
# ------------------------------------------------------------------------------
install_gnome_ext() {
  local uuid="$1"
  if [[ -d "$HOME/.local/share/gnome-shell/extensions/$uuid" || -d "/usr/share/gnome-shell/extensions/$uuid" ]]; then
    return 0
  fi
  if ! command -v python3 &>/dev/null || ! command -v curl &>/dev/null; then
    warn "Falta python3 o curl para instalar $uuid."
    return 1
  fi

  local dl_path
  dl_path="$(python3 - "$uuid" "$SHELL_MAJOR" <<'PYEOF' 2>/dev/null || true
import json, sys, urllib.parse, urllib.request
uuid, ver = sys.argv[1], sys.argv[2]
url = f"https://extensions.gnome.org/extension-info/?uuid={urllib.parse.quote(uuid)}&shell_version={urllib.parse.quote(ver)}"
req = urllib.request.Request(url, headers={"User-Agent": "linux-setup"})
with urllib.request.urlopen(req, timeout=12) as r:
    data = json.loads(r.read().decode("utf-8"))
print(data.get("download_url") or "")
PYEOF
)"

  if [[ -z "$dl_path" ]]; then
    warn "La extensión $uuid no tiene versión compatible registrada para GNOME $SHELL_MAJOR."
    return 1
  fi

  local tmp_zip
  tmp_zip="$(mktemp --suffix=.zip)"
  info "Instalando extensión $uuid para GNOME $SHELL_MAJOR..."
  if curl -fsSL "https://extensions.gnome.org${dl_path}" -o "$tmp_zip"; then
    gnome-extensions install --force "$tmp_zip" >/dev/null 2>&1 || true
  fi
  rm -f "$tmp_zip"
}

EXTENSIONS=(
  "user-theme@gnome-shell-extensions.gcampax.github.com"
  "blur-my-shell@aunetx"
  "space-bar@luchrioh"
  "rounded-window-corners@fxgn"
  "just-perfection-desktop@just-perfection"
  "burn-my-windows@schneegans.github.com"
  "compiz-windows-effect@hermes83.github.com"
  "topbar-all-monitors@fa8i.github.io"
  "dash-to-dock@micxgx.gmail.com"
)

for ext in "${EXTENSIONS[@]}"; do
  install_gnome_ext "$ext" || true
done

# Instalar extensiones propias incluidas en config/gnome/extensions
LOCAL_EXT_SRC="$REPO_ROOT/config/gnome/extensions"
LOCAL_EXT_DST="$HOME/.local/share/gnome-shell/extensions"
if [[ -d "$LOCAL_EXT_SRC" ]]; then
  mkdir -p "$LOCAL_EXT_DST"
  for ext_dir in "$LOCAL_EXT_SRC"/*/; do
    [[ -d "$ext_dir" ]] || continue
    ext_name="$(basename "$ext_dir")"
    info "Instalando extensión propia $ext_name..."
    rm -rf "$LOCAL_EXT_DST/$ext_name"
    cp -a "$ext_dir" "$LOCAL_EXT_DST/$ext_name"
  done
fi

# ------------------------------------------------------------------------------
# 3. Aplicar ajustes de apariencia y extensiones
# ------------------------------------------------------------------------------
gset_ext() {
  local uuid="$1"
  shift
  local sdir="$HOME/.local/share/gnome-shell/extensions/$uuid/schemas"
  if [[ -d "$sdir" ]]; then
    gsettings --schemadir "$sdir" set "$@" 2>/dev/null || true
  else
    gsettings set "$@" 2>/dev/null || true
  fi
}

info "Aplicando tema, cursor y acento..."
gsettings set org.gnome.desktop.interface color-scheme 'prefer-dark' || true
gsettings set org.gnome.desktop.interface accent-color 'blue' 2>/dev/null || true
if [[ -d "$HOME/.themes/Orchis-Dark" || -d "/usr/share/themes/Orchis-Dark" ]]; then
  gsettings set org.gnome.desktop.interface gtk-theme 'Orchis-Dark' || true
fi
if [[ -d "$HOME/.icons/Nordic-cursors" || -d "/usr/share/icons/Nordic-cursors" ]]; then
  gsettings set org.gnome.desktop.interface cursor-theme 'Nordic-cursors' || true
fi
gset_ext "user-theme@gnome-shell-extensions.gcampax.github.com" org.gnome.shell.extensions.user-theme name 'Orchis-Hypr-Tokyo'

info "Configurando Blur my Shell..."
gset_ext "blur-my-shell@aunetx" org.gnome.shell.extensions.blur-my-shell.panel blur false
gset_ext "blur-my-shell@aunetx" org.gnome.shell.extensions.blur-my-shell.dash-to-dock blur false
gset_ext "blur-my-shell@aunetx" org.gnome.shell.extensions.blur-my-shell.applications blur true
gset_ext "blur-my-shell@aunetx" org.gnome.shell.extensions.blur-my-shell.applications enable-all false
gset_ext "blur-my-shell@aunetx" org.gnome.shell.extensions.blur-my-shell.applications whitelist "['kitty']"
gset_ext "blur-my-shell@aunetx" org.gnome.shell.extensions.blur-my-shell.applications dynamic-opacity false
gset_ext "blur-my-shell@aunetx" org.gnome.shell.extensions.blur-my-shell.applications opacity 255
gset_ext "blur-my-shell@aunetx" org.gnome.shell.extensions.blur-my-shell.applications static-blur false
gset_ext "blur-my-shell@aunetx" org.gnome.shell.extensions.blur-my-shell.applications corner-radius 15

info "Configurando Space Bar (puntitos + píldora azul)..."
gset_ext "space-bar@luchrioh" org.gnome.shell.extensions.space-bar.behavior position 'left'
gset_ext "space-bar@luchrioh" org.gnome.shell.extensions.space-bar.behavior position-index 0
gset_ext "space-bar@luchrioh" org.gnome.shell.extensions.space-bar.behavior enable-custom-label true
gset_ext "space-bar@luchrioh" org.gnome.shell.extensions.space-bar.behavior custom-label-named ''
gset_ext "space-bar@luchrioh" org.gnome.shell.extensions.space-bar.behavior custom-label-unnamed ''
gset_ext "space-bar@luchrioh" org.gnome.shell.extensions.space-bar.behavior always-show-numbers false
gset_ext "space-bar@luchrioh" org.gnome.shell.extensions.space-bar.appearance custom-styles "$(cat "$SPACE_BAR_CSS_SRC")"
gset_ext "space-bar@luchrioh" org.gnome.shell.extensions.space-bar.appearance custom-styles-enabled true

info "Configurando Rounded Window Corners Reborn..."
gset_ext "rounded-window-corners@fxgn" org.gnome.shell.extensions.rounded-window-corners-reborn tweak-kitty-terminal false
gset_ext "rounded-window-corners@fxgn" org.gnome.shell.extensions.rounded-window-corners-reborn skip-libadwaita-app false
gset_ext "rounded-window-corners@fxgn" org.gnome.shell.extensions.rounded-window-corners-reborn border-width 1
gset_ext "rounded-window-corners@fxgn" org.gnome.shell.extensions.rounded-window-corners-reborn global-rounded-corner-settings "{'padding': <{'left': <uint32 1>, 'right': <uint32 1>, 'top': <uint32 1>, 'bottom': <uint32 1>}>, 'keepRoundedCorners': <{'maximized': <false>, 'fullscreen': <false>}>, 'borderRadius': <uint32 14>, 'smoothing': <0>, 'borderColor': <[0.290, 0.525, 0.761, 0.75]>, 'enabled': <true>}"

info "Configurando Just Perfection..."
gset_ext "just-perfection-desktop@just-perfection" org.gnome.shell.extensions.just-perfection activities-button false
gset_ext "just-perfection-desktop@just-perfection" org.gnome.shell.extensions.just-perfection accessibility-menu false
gset_ext "just-perfection-desktop@just-perfection" org.gnome.shell.extensions.just-perfection animation 4
gset_ext "just-perfection-desktop@just-perfection" org.gnome.shell.extensions.just-perfection workspace-wrap-around true
gset_ext "just-perfection-desktop@just-perfection" org.gnome.shell.extensions.just-perfection support-notifier-type 0

info "Configurando Burn My Windows (Glide sutil) y Compiz..."
BMW_PROFILE_DIR="$HOME/.config/burn-my-windows/profiles"
mkdir -p "$BMW_PROFILE_DIR"
cp "$BMW_CONF_SRC" "$BMW_PROFILE_DIR/default.conf"
gset_ext "burn-my-windows@schneegans.github.com" org.gnome.shell.extensions.burn-my-windows active-profile "$BMW_PROFILE_DIR/default.conf"
gset_ext "burn-my-windows@schneegans.github.com" org.gnome.shell.extensions.burn-my-windows show-support-dialog false

gset_ext "compiz-windows-effect@hermes83.github.com" org.gnome.shell.extensions.com.github.hermes83.compiz-windows-effect friction 7.0
gset_ext "compiz-windows-effect@hermes83.github.com" org.gnome.shell.extensions.com.github.hermes83.compiz-windows-effect spring-k 7.5
gset_ext "compiz-windows-effect@hermes83.github.com" org.gnome.shell.extensions.com.github.hermes83.compiz-windows-effect mass 45.0
gset_ext "compiz-windows-effect@hermes83.github.com" org.gnome.shell.extensions.com.github.hermes83.compiz-windows-effect speedup-factor-divider 8.0
gset_ext "compiz-windows-effect@hermes83.github.com" org.gnome.shell.extensions.com.github.hermes83.compiz-windows-effect maximize-effect false
gset_ext "compiz-windows-effect@hermes83.github.com" org.gnome.shell.extensions.com.github.hermes83.compiz-windows-effect resize-effect false

info "Configurando Dash to Dock y sincronización en todas las pantallas..."
gsettings set org.gnome.mutter workspaces-only-on-primary false || true
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock multi-monitor true
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock isolate-monitors false
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock dock-position 'BOTTOM'
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock extend-height false
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock dock-fixed false
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock autohide true
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock transparency-mode 'FIXED'
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock custom-background-color false
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock background-opacity 0.0
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock running-indicator-style 'DOTS'
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock custom-theme-customize-running-dots true
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock custom-theme-running-dots-color '#5d99d6'
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock hot-keys false
gset_ext "dash-to-dock@micxgx.gmail.com" org.gnome.shell.extensions.dash-to-dock shortcut "[]"

# Activar extensiones en dconf preservando utilidades que ya tuviera el usuario
python3 - <<'PY_EXT' 2>/dev/null || true
import ast, os, subprocess

home = os.path.expanduser("~")
wanted_enable = [
    "user-theme@gnome-shell-extensions.gcampax.github.com",
    "blur-my-shell@aunetx",
    "space-bar@luchrioh",
    "rounded-window-corners@fxgn",
    "just-perfection-desktop@just-perfection",
    "burn-my-windows@schneegans.github.com",
    "compiz-windows-effect@hermes83.github.com",
    "topbar-all-monitors@fa8i.github.io",
    "dash-to-dock@micxgx.gmail.com",
    "tray-drawer@jnabeatz.local",
]
if os.path.isfile(os.path.join(home, ".config", "antelope-ctl", "webui.env")):
    wanted_enable.append("antelope-control@jnabeatz.local")
if os.path.isfile(os.path.join(home, ".local", "bin", "wiz")):
    wanted_enable.append("wiz-control@jnabeatz.local")
wanted_disable = [
    "dash-to-panel@jderose9.github.com",
    "arcmenu@arcmenu.com",
    "ubuntu-dock@ubuntu.com",
    "ding@rastersoft.com",
    "focus-timer@focustimerhq.github.io",
]

def read_list(path):
    raw = subprocess.check_output(["dconf", "read", path], text=True).strip()
    if not raw or raw.startswith("@as"):
        return []
    return ast.literal_eval(raw)

enabled = [e for e in read_list("/org/gnome/shell/enabled-extensions") if e not in wanted_disable]
for e in wanted_enable:
    if e not in enabled:
        enabled.append(e)

disabled = [e for e in read_list("/org/gnome/shell/disabled-extensions") if e not in wanted_enable]
for e in wanted_disable:
    if e not in disabled:
        disabled.append(e)

subprocess.check_call(["dconf", "write", "/org/gnome/shell/enabled-extensions", str(enabled)])
subprocess.check_call(["dconf", "write", "/org/gnome/shell/disabled-extensions", str(disabled)])
PY_EXT

success "Rice de GNOME aplicado. Cierra sesión y vuelve a entrar si acabas de instalar extensiones nuevas."
