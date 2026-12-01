#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Configura distribución de teclado (es + winkeys) y atajos básicos:
#   - Super + Enter -> Kitty
#   - Super + E     -> Explorador de archivos detectado automáticamente
# Compatible con Debian/derivados y múltiples entornos (GNOME, XFCE, KDE,
# Cinnamon, MATE, etc.).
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

XKB_LAYOUT="es"
XKB_VARIANT="winkeys"
XKB_OPTIONS="lv3:ralt_switch,terminate:ctrl_alt_bksp"
XKB_MODEL="pc105"

if [[ -f /etc/default/keyboard ]]; then
  CUR_MODEL="$(grep -E '^XKBMODEL=' /etc/default/keyboard | head -n1 | cut -d= -f2 | tr -d '"' || true)"
  [[ -n "$CUR_MODEL" ]] && XKB_MODEL="$CUR_MODEL"
fi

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

TARGET_GROUP="$(id -gn "$TARGET_USER")"

# ------------------------------------------------------------------------------
# 1. Detectar el explorador de archivos instalado
# ------------------------------------------------------------------------------
detect_file_manager() {
  local desktop=""
  if command -v xdg-mime &>/dev/null; then
    desktop="$(HOME="$TARGET_HOME" xdg-mime query default inode/directory 2>/dev/null || true)"
  fi

  case "$desktop" in
    *Nautilus*|*nautilus*) command -v nautilus &>/dev/null && { echo "nautilus"; return; } ;;
    *Thunar*|*thunar*)     command -v thunar &>/dev/null && { echo "thunar"; return; } ;;
    *dolphin*|*Dolphin*)   command -v dolphin &>/dev/null && { echo "dolphin"; return; } ;;
    *nemo*|*Nemo*)         command -v nemo &>/dev/null && { echo "nemo"; return; } ;;
    *caja*|*Caja*)         command -v caja &>/dev/null && { echo "caja"; return; } ;;
    *pcmanfm-qt*)          command -v pcmanfm-qt &>/dev/null && { echo "pcmanfm-qt"; return; } ;;
    *pcmanfm*)             command -v pcmanfm &>/dev/null && { echo "pcmanfm"; return; } ;;
  esac

  local fm
  for fm in nautilus thunar dolphin nemo caja pcmanfm-qt pcmanfm; do
    if command -v "$fm" &>/dev/null; then
      echo "$fm"
      return
    fi
  done

  if command -v xdg-open &>/dev/null; then
    echo "xdg-open $TARGET_HOME"
    return
  fi

  echo ""
}

FILE_MANAGER="$(detect_file_manager)"
if [[ -n "$FILE_MANAGER" ]]; then
  info "Explorador de archivos detectado: $FILE_MANAGER"
else
  warn "No se detectó ningún explorador de archivos instalado (se omite el atajo Super+E)."
fi

# ------------------------------------------------------------------------------
# 2. Distribución de teclado a nivel sistema (/etc/default/keyboard + localectl)
# ------------------------------------------------------------------------------
info "Configurando distribución de teclado del sistema ($XKB_LAYOUT / $XKB_VARIANT)..."
ROOT_KB_CMD="
cat > /etc/default/keyboard <<EOF
# KEYBOARD CONFIGURATION FILE
# Consult the keyboard(5) manual page.

XKBMODEL=\"$XKB_MODEL\"
XKBLAYOUT=\"$XKB_LAYOUT\"
XKBVARIANT=\"$XKB_VARIANT\"
BACKSPACE=\"guess\"
XKBOPTIONS=\"$XKB_OPTIONS\"
EOF
if command -v localectl &>/dev/null; then
  localectl set-x11-keymap '$XKB_LAYOUT' '$XKB_MODEL' '$XKB_VARIANT' '$XKB_OPTIONS' 2>/dev/null || true
fi
if command -v setupcon &>/dev/null; then
  setupcon --save-only 2>/dev/null || true
fi
"

if [[ "$EUID" -eq 0 ]]; then
  bash -c "$ROOT_KB_CMD"
elif command -v sudo &>/dev/null && { sudo -n true 2>/dev/null || id -nG "$TARGET_USER" | grep -qwE 'sudo|admin|wheel'; }; then
  sudo bash -c "$ROOT_KB_CMD"
else
  warn "Se necesitan privilegios de root para actualizar /etc/default/keyboard."
  su -s /bin/bash root -c "$ROOT_KB_CMD"
fi

# Aplicar en la sesión X11 actual si está activa
if [[ -n "${DISPLAY:-}" ]] && command -v setxkbmap &>/dev/null; then
  setxkbmap -layout "$XKB_LAYOUT" -variant "$XKB_VARIANT" -option "$XKB_OPTIONS" 2>/dev/null || true
fi
success "Teclado del sistema configurado ($XKB_LAYOUT + $XKB_VARIANT)."

# ------------------------------------------------------------------------------
# 3. Teclado y atajos por entorno de escritorio
# ------------------------------------------------------------------------------
run_gsettings() {
  if [[ "$EUID" -eq 0 && "$TARGET_USER" != "root" ]]; then
    return 1
  fi
  gsettings "$@" 2>/dev/null
}

has_schema() {
  command -v gsettings &>/dev/null && gsettings list-schemas 2>/dev/null | grep -qxF "$1"
}

# 3a. GNOME / Ubuntu
if has_schema "org.gnome.desktop.input-sources"; then
  info "Aplicando teclado español ($XKB_VARIANT) en GNOME..."
  run_gsettings set org.gnome.desktop.input-sources sources "[('xkb', '${XKB_LAYOUT}+${XKB_VARIANT}')]" || true
  run_gsettings set org.gnome.desktop.input-sources xkb-options "['lv3:ralt_switch', 'terminate:ctrl_alt_bksp']" || true
fi

if has_schema "org.gnome.settings-daemon.plugins.media-keys" && command -v python3 &>/dev/null; then
  info "Configurando atajos Super+Enter y Super+E en GNOME..."
  FILE_MANAGER_ENV="$FILE_MANAGER" python3 - <<'PY_GNOME' 2>/dev/null || true
import ast, os, subprocess

def gget(schema, key):
    return subprocess.check_output(["gsettings", "get", schema, key], text=True).strip()

def gset(schema, key, val):
    subprocess.check_call(["gsettings", "set", schema, key, val])

schema_mk = "org.gnome.settings-daemon.plugins.media-keys"
raw = gget(schema_mk, "custom-keybindings")
paths = [] if raw.startswith("@as") else ast.literal_eval(raw)

desired = [
    ("Abrir Kitty", "kitty", "<Super>Return"),
]
fm = os.environ.get("FILE_MANAGER_ENV", "").strip()
if fm:
    desired.append(("Abrir Archivos", fm, "<Super>e"))

def upsert_shortcut(name, cmd, binding):
    for p in paths:
        s = f"org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:{p}"
        cur_bind = gget(s, "binding").strip("'")
        cur_name = gget(s, "name").strip("'")
        if cur_bind == binding or cur_name == name:
            gset(s, "name", repr(name))
            gset(s, "command", repr(cmd))
            gset(s, "binding", repr(binding))
            return
    idx = 0
    while f"/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom{idx}/" in paths:
        idx += 1
    new_path = f"/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom{idx}/"
    paths.append(new_path)
    s = f"org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:{new_path}"
    gset(s, "name", repr(name))
    gset(s, "command", repr(cmd))
    gset(s, "binding", repr(binding))

for item in desired:
    upsert_shortcut(*item)

gset(schema_mk, "custom-keybindings", str(paths))
PY_GNOME
fi

# 3b. Cinnamon (Linux Mint / Debian Cinnamon)
if has_schema "org.cinnamon.desktop.input-sources"; then
  info "Aplicando teclado español en Cinnamon..."
  run_gsettings set org.cinnamon.desktop.input-sources sources "[('xkb', '${XKB_LAYOUT}+${XKB_VARIANT}')]" || true
elif has_schema "org.gnome.libgnomekbd.keyboard"; then
  run_gsettings set org.gnome.libgnomekbd.keyboard layouts "['${XKB_LAYOUT}\t${XKB_VARIANT}']" || true
fi

if has_schema "org.cinnamon.desktop.keybindings" && command -v python3 &>/dev/null; then
  info "Configurando atajos Super+Enter y Super+E en Cinnamon..."
  FILE_MANAGER_ENV="$FILE_MANAGER" python3 - <<'PY_CINNAMON' 2>/dev/null || true
import ast, os, subprocess

def gget(schema, key):
    return subprocess.check_output(["gsettings", "get", schema, key], text=True).strip()

def gset(schema, key, val):
    subprocess.check_call(["gsettings", "set", schema, key, val])

schema_kb = "org.cinnamon.desktop.keybindings"
raw = gget(schema_kb, "custom-list")
ids = [] if raw.startswith("@as") else ast.literal_eval(raw)

desired = [("Abrir Kitty", "kitty", ["<Super>Return"])]
fm = os.environ.get("FILE_MANAGER_ENV", "").strip()
if fm:
    desired.append(("Abrir Archivos", fm, ["<Super>e"]))

for name, cmd, binding in desired:
    found = False
    for cid in ids:
        s = f"org.cinnamon.desktop.keybindings.custom-keybinding:/org/cinnamon/desktop/keybindings/custom-keybindings/{cid}/"
        cur_bind = ast.literal_eval(gget(s, "binding"))
        cur_name = gget(s, "name").strip("'")
        if cur_bind == binding or cur_name == name:
            gset(s, "name", repr(name))
            gset(s, "command", repr(cmd))
            gset(s, "binding", str(binding))
            found = True
            break
    if not found:
        idx = 0
        while f"custom{idx}" in ids:
            idx += 1
        cid = f"custom{idx}"
        ids.append(cid)
        s = f"org.cinnamon.desktop.keybindings.custom-keybinding:/org/cinnamon/desktop/keybindings/custom-keybindings/{cid}/"
        gset(s, "name", repr(name))
        gset(s, "command", repr(cmd))
        gset(s, "binding", str(binding))

gset(schema_kb, "custom-list", str(ids))
PY_CINNAMON
fi

# 3c. MATE (Debian MATE / Ubuntu MATE)
if has_schema "org.mate.peripherals-keyboard-xkb.kbd"; then
  info "Aplicando teclado español en MATE..."
  run_gsettings set org.mate.peripherals-keyboard-xkb.kbd layouts "['${XKB_LAYOUT}\t${XKB_VARIANT}']" || true
  run_gsettings set org.mate.peripherals-keyboard-xkb.kbd options "['lv3\tlv3:ralt_switch', 'terminate\tterminate:ctrl_alt_bksp']" || true
fi

if has_schema "org.mate.Marco.global-keybindings" && has_schema "org.mate.Marco.keybinding-commands"; then
  info "Configurando atajos Super+Enter y Super+E en MATE..."
  python3 - <<'PY_MATE' "$FILE_MANAGER" 2>/dev/null || true
import subprocess, sys

fm = sys.argv[1].strip()
desired = [("<Super>Return", "kitty")]
if fm:
    desired.append(("<Super>e", fm))

def gget(schema, key):
    return subprocess.check_output(["gsettings", "get", schema, key], text=True).strip().strip("'")

def gset(schema, key, val):
    subprocess.check_call(["gsettings", "set", schema, key, repr(val)])

s_bind = "org.mate.Marco.global-keybindings"
s_cmd = "org.mate.Marco.keybinding-commands"

for bind, cmd in desired:
    assigned = False
    first_free = None
    for i in range(1, 13):
        cur_bind = gget(s_bind, f"run-command-{i}")
        cur_cmd = gget(s_cmd, f"command-{i}")
        if cur_bind == bind or cur_cmd == cmd:
            gset(s_bind, f"run-command-{i}", bind)
            gset(s_cmd, f"command-{i}", cmd)
            assigned = True
            break
        if first_free is None and (cur_bind in ("disabled", "") and cur_cmd == ""):
            first_free = i
    if not assigned and first_free is not None:
        gset(s_bind, f"run-command-{first_free}", bind)
        gset(s_cmd, f"command-{first_free}", cmd)
PY_MATE
fi

# 3d. XFCE (Debian XFCE / Kali / MX Linux / Xubuntu)
if command -v xfce4-session &>/dev/null || [[ -d "$TARGET_HOME/.config/xfce4" ]] || [[ "${XDG_CURRENT_DESKTOP:-}" == *XFCE* ]]; then
  info "Configurando teclado y atajos Super+Enter / Super+E en XFCE..."
  if command -v xfconf-query &>/dev/null; then
    xfconf-query -c keyboard-layout -p /Default/XkbDisable -n -t bool -s false 2>/dev/null || \
      xfconf-query -c keyboard-layout -p /Default/XkbDisable -s false 2>/dev/null || true
    xfconf-query -c keyboard-layout -p /Default/XkbLayout -n -t string -s "$XKB_LAYOUT" 2>/dev/null || \
      xfconf-query -c keyboard-layout -p /Default/XkbLayout -s "$XKB_LAYOUT" 2>/dev/null || true
    xfconf-query -c keyboard-layout -p /Default/XkbVariant -n -t string -s "$XKB_VARIANT" 2>/dev/null || \
      xfconf-query -c keyboard-layout -p /Default/XkbVariant -s "$XKB_VARIANT" 2>/dev/null || true

    xfconf-query -c xfce4-keyboard-shortcuts -p "/commands/custom/<Super>Return" -n -t string -s "kitty" 2>/dev/null || \
      xfconf-query -c xfce4-keyboard-shortcuts -p "/commands/custom/<Super>Return" -s "kitty" 2>/dev/null || true
    if [[ -n "$FILE_MANAGER" ]]; then
      xfconf-query -c xfce4-keyboard-shortcuts -p "/commands/custom/<Super>e" -n -t string -s "$FILE_MANAGER" 2>/dev/null || \
        xfconf-query -c xfce4-keyboard-shortcuts -p "/commands/custom/<Super>e" -s "$FILE_MANAGER" 2>/dev/null || true
    fi
  fi
fi

# 3e. KDE Plasma (Debian KDE / Kubuntu)
if command -v plasmashell &>/dev/null || command -v kwriteconfig6 &>/dev/null || command -v kwriteconfig5 &>/dev/null || [[ -f "$TARGET_HOME/.config/kdeglobals" ]] || [[ "${XDG_CURRENT_DESKTOP:-}" == *KDE* ]]; then
  info "Configurando teclado español y atajos en KDE Plasma..."
  KXKB_CONF="$TARGET_HOME/.config/kxkbrc"
  KGLOBAL_CONF="$TARGET_HOME/.config/kglobalshortcutsrc"

  if command -v kwriteconfig6 &>/dev/null; then
    kwriteconfig6 --file "$KXKB_CONF" --group Layout --key Use true || true
    kwriteconfig6 --file "$KXKB_CONF" --group Layout --key LayoutList "$XKB_LAYOUT" || true
    kwriteconfig6 --file "$KXKB_CONF" --group Layout --key VariantList "$XKB_VARIANT" || true
    kwriteconfig6 --file "$KXKB_CONF" --group Layout --key Options "$XKB_OPTIONS" || true
    kwriteconfig6 --file "$KXKB_CONF" --group Layout --key ResetOldOptions true || true
    kwriteconfig6 --file "$KGLOBAL_CONF" --group services --group kitty.desktop --key _launch "Meta+Return,none,Abrir Kitty" || true
  elif command -v kwriteconfig5 &>/dev/null; then
    kwriteconfig5 --file "$KXKB_CONF" --group Layout --key Use true || true
    kwriteconfig5 --file "$KXKB_CONF" --group Layout --key LayoutList "$XKB_LAYOUT" || true
    kwriteconfig5 --file "$KXKB_CONF" --group Layout --key VariantList "$XKB_VARIANT" || true
    kwriteconfig5 --file "$KXKB_CONF" --group Layout --key Options "$XKB_OPTIONS" || true
    kwriteconfig5 --file "$KXKB_CONF" --group Layout --key ResetOldOptions true || true
  fi
fi

if [[ "$EUID" -eq 0 && "$TARGET_USER" != "root" ]]; then
  chown -R "$TARGET_USER:$TARGET_GROUP" "$TARGET_HOME/.config" 2>/dev/null || true
fi

success "Configuración de escritorio (teclado español y atajos) aplicada."
