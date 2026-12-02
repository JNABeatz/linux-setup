#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Personaliza la pantalla de inicio de sesión (GDM3) a juego con tu tema:
#   - Fondo actual suavemente desenfocado y oscurecido (glass)
#   - Barra superior transparente en login/bloqueo
#   - Caja de contraseña, usuario y botones en azul marino traslúcido (#122234 / #336393)
#   - Reversible al 100% con: sudo update-alternatives --auto gdm-theme.gresource
# ==============================================================================

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

info()    { echo -e "${BLUE}[INFO]${NC} $*"; }
success() { echo -e "${GREEN}[OK]${NC} $*"; }
warn()    { echo -e "${YELLOW}[AVISO]${NC} $*"; }
error()   { echo -e "${RED}[ERROR]${NC} $*" >&2; }

if [[ "$EUID" -eq 0 ]]; then
  if [[ -n "${SUDO_USER:-}" && "${SUDO_USER}" != "root" ]]; then
    TARGET_USER="$SUDO_USER"
    TARGET_HOME="$(getent passwd "$TARGET_USER" | cut -d: -f6)"
  else
    TARGET_USER="root"
    TARGET_HOME="/root"
  fi
else
  TARGET_USER="$(id -un)"
  TARGET_HOME="$HOME"
fi

# Localizar el .gresource base de GNOME Shell / Yaru
BASE_GRESOURCE=""
for candidate in \
  "/usr/share/gnome-shell/theme/Yaru/gnome-shell-theme.gresource" \
  "/usr/share/gnome-shell/gnome-shell-theme.gresource"; do
  if [[ -f "$candidate" ]]; then
    BASE_GRESOURCE="$candidate"
    break
  fi
done

if [[ -z "$BASE_GRESOURCE" ]]; then
  error "No se encontró el archivo gnome-shell-theme.gresource del sistema."
  exit 1
fi

if ! command -v gresource &>/dev/null || ! command -v glib-compile-resources &>/dev/null; then
  info "Instalando herramientas de recursos GLib (libglib2.0-dev-bin)..."
  sudo apt-get update -qq
  sudo apt-get install -y libglib2.0-dev-bin
fi

# Elegir imagen de fondo del usuario
BG_SRC=""
for bg in "$TARGET_HOME/.config/background" "$TARGET_HOME/Pictures/Fondo-brave.jpg"; do
  if [[ -f "$bg" ]]; then
    BG_SRC="$bg"
    break
  fi
done

BUILD_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$BUILD_DIR"
}
trap cleanup EXIT

info "Extrayendo tema base de GDM desde $BASE_GRESOURCE..."
RES_LIST="$(gresource list "$BASE_GRESOURCE")"

for res in $RES_LIST; do
  rel="${res#/org/gnome/shell/theme/}"
  mkdir -p "$BUILD_DIR/theme/$(dirname "$rel")"
  gresource extract "$BASE_GRESOURCE" "$res" > "$BUILD_DIR/theme/$rel"
done

# Preparar fondo desenfocado y sutilmente oscurecido para el login
HAS_BG=false
if [[ -n "$BG_SRC" ]] && command -v python3 &>/dev/null; then
  python3 - "$BG_SRC" "$BUILD_DIR/theme/login-background.jpg" <<'PYEOF' 2>/dev/null && HAS_BG=true || true
import sys
from PIL import Image, ImageEnhance, ImageFilter

src, dst = sys.argv[1], sys.argv[2]
img = Image.open(src).convert("RGB")
img = img.filter(ImageFilter.GaussianBlur(radius=10))
img = ImageEnhance.Brightness(img).enhance(0.72)
img.save(dst, quality=94)
PYEOF
  if [[ "$HAS_BG" != true ]]; then
    cp "$BG_SRC" "$BUILD_DIR/theme/login-background.jpg"
    HAS_BG=true
  fi
fi

# CSS personalizado para login y pantalla de bloqueo
CSS_OVERRIDE="$BUILD_DIR/custom_gdm.css"
cat > "$CSS_OVERRIDE" <<'EOF'

/* === Personalización GDM3 a juego con tema azul oscuro === */
#panel.login-screen,
#panel.unlock-screen {
  background-color: transparent !important;
  border: none !important;
  box-shadow: none !important;
}

#panel.login-screen .panel-button,
#panel.unlock-screen .panel-button {
  color: #e6eef8 !important;
  text-shadow: 0 1px 3px rgba(0, 0, 0, 0.75);
}

.login-dialog .login-dialog-prompt-entry,
.unlock-dialog .login-dialog-prompt-entry {
  background-color: rgba(18, 34, 52, 0.78) !important;
  border: 1px solid rgba(74, 134, 194, 0.45) !important;
  border-radius: 9999px !important;
  color: #e6eef8 !important;
  padding: 10px 16px !important;
}

.login-dialog .login-dialog-prompt-entry:focus,
.unlock-dialog .login-dialog-prompt-entry:focus {
  background-color: rgba(18, 34, 52, 0.92) !important;
  border: 1px solid #5d99d6 !important;
  box-shadow: 0 0 0 2px rgba(93, 153, 214, 0.35) !important;
}

.login-dialog .login-dialog-user-list-item {
  border-radius: 18px !important;
  background-color: rgba(18, 34, 52, 0.45) !important;
  border: 1px solid rgba(74, 134, 194, 0.25) !important;
}

.login-dialog .login-dialog-user-list-item:hover,
.login-dialog .login-dialog-user-list-item:focus,
.login-dialog .login-dialog-user-list-item.selected {
  background-color: rgba(51, 99, 147, 0.45) !important;
  border: 1px solid rgba(93, 153, 214, 0.65) !important;
}

.login-dialog-button,
.unlock-dialog .cancel-button,
.unlock-dialog .switch-user-button,
.unlock-dialog .login-dialog-session-list-button {
  background-color: rgba(18, 34, 52, 0.72) !important;
  border: 1px solid rgba(74, 134, 194, 0.35) !important;
  border-radius: 9999px !important;
  color: #e6eef8 !important;
}

.login-dialog-button:hover,
.login-dialog-button:focus,
.unlock-dialog .cancel-button:hover,
.unlock-dialog .switch-user-button:hover,
.unlock-dialog .login-dialog-session-list-button:hover {
  background-color: rgba(51, 99, 147, 0.55) !important;
  border-color: #5d99d6 !important;
  color: #ffffff !important;
}

.unlock-dialog-clock .unlock-dialog-clock-time,
.unlock-dialog-clock .unlock-dialog-clock-date,
.unlock-dialog-clock .unlock-dialog-clock-hint {
  color: #e6eef8 !important;
  text-shadow: 0 2px 10px rgba(0, 0, 0, 0.55);
}
EOF

if [[ "$HAS_BG" == true ]]; then
  cat >> "$CSS_OVERRIDE" <<'EOF'

#lockDialogGroup {
  background: #122234 url("resource:///org/gnome/shell/theme/login-background.jpg") !important;
  background-size: cover !important;
  background-repeat: no-repeat !important;
  background-position: center !important;
}
EOF
else
  cat >> "$CSS_OVERRIDE" <<'EOF'

#lockDialogGroup {
  background-color: #122234 !important;
}
EOF
fi

for css in "$BUILD_DIR/theme/gdm.css" "$BUILD_DIR/theme/Yaru/gnome-shell.css" "$BUILD_DIR/theme/Yaru/gnome-shell-dark.css" "$BUILD_DIR/theme/gnome-shell.css"; do
  if [[ -f "$css" ]]; then
    cat "$CSS_OVERRIDE" >> "$css"
  fi
done

# Generar XML y compilar .gresource
XML_FILE="$BUILD_DIR/theme/custom-gdm-theme.gresource.xml"
{
  echo '<?xml version="1.0" encoding="UTF-8"?>'
  echo '<gresources>'
  echo '  <gresource prefix="/org/gnome/shell/theme">'
  for res in $RES_LIST; do
    rel="${res#/org/gnome/shell/theme/}"
    echo "    <file>$rel</file>"
  done
  if [[ "$HAS_BG" == true ]]; then
    echo '    <file>login-background.jpg</file>'
  fi
  echo '  </gresource>'
  echo '</gresources>'
} > "$XML_FILE"

OUT_GRESOURCE="$BUILD_DIR/custom-gdm-theme.gresource"
glib-compile-resources --sourcedir="$BUILD_DIR/theme" --target="$OUT_GRESOURCE" "$XML_FILE"
info "Recurso GDM compilado correctamente ($(du -h "$OUT_GRESOURCE" | cut -f1))."

# Instalar en el sistema usando update-alternatives (reversible)
DEST_GRESOURCE="/usr/share/gnome-shell/theme/custom-gdm-theme.gresource"

ROOT_GDM_CMD="
set -euo pipefail
install -m 644 '$OUT_GRESOURCE' '$DEST_GRESOURCE'

if update-alternatives --query gdm-theme.gresource &>/dev/null; then
  update-alternatives --install /usr/share/gnome-shell/gdm-theme.gresource gdm-theme.gresource '$DEST_GRESOURCE' 100
  update-alternatives --set gdm-theme.gresource '$DEST_GRESOURCE'
elif [[ -f /usr/share/gnome-shell/gdm-theme.gresource && ! -L /usr/share/gnome-shell/gdm-theme.gresource ]]; then
  cp -n /usr/share/gnome-shell/gdm-theme.gresource /usr/share/gnome-shell/gdm-theme.gresource.bak
  cp '$DEST_GRESOURCE' /usr/share/gnome-shell/gdm-theme.gresource
fi

if [[ -d '$TARGET_HOME/.icons/Nordic-cursors' && ! -d /usr/share/icons/Nordic-cursors ]]; then
  cp -a '$TARGET_HOME/.icons/Nordic-cursors' /usr/share/icons/Nordic-cursors
fi

if [[ -f /etc/gdm3/greeter.dconf-defaults ]]; then
  cp -n /etc/gdm3/greeter.dconf-defaults /etc/gdm3/greeter.dconf-defaults.bak || true
  if ! grep -q '# linux-setup GDM rice' /etc/gdm3/greeter.dconf-defaults; then
    cat >> /etc/gdm3/greeter.dconf-defaults <<'GREETER_EOF'

# linux-setup GDM rice
[org/gnome/desktop/interface]
color-scheme='prefer-dark'
accent-color='blue'
clock-show-weekday=true
GREETER_EOF
    if [[ -d /usr/share/icons/Nordic-cursors ]]; then
      echo \"cursor-theme='Nordic-cursors'\" >> /etc/gdm3/greeter.dconf-defaults
    fi
  fi
  command -v dconf &>/dev/null && dconf update || true
fi
"

info "Instalando tema de inicio de sesión en el sistema (requiere privilegios)..."
if [[ "$EUID" -eq 0 ]]; then
  bash -c "$ROOT_GDM_CMD"
elif command -v sudo &>/dev/null && { sudo -n true 2>/dev/null || id -nG "$TARGET_USER" | grep -qwE 'sudo|admin|wheel'; }; then
  sudo bash -c "$ROOT_GDM_CMD"
else
  su -s /bin/bash root -c "$ROOT_GDM_CMD"
fi

echo ""
success "¡Pantalla de inicio de sesión (GDM) configurada! Bloquea la pantalla (Super+L) o cierra sesión para verla."
info "Si algún día quieres volver al GDM original de Ubuntu: sudo update-alternatives --auto gdm-theme.gresource"
