#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Configura Kitty + Zsh + Oh My Zsh + Powerlevel10k en sistemas Debian/derivados
# (Debian 11/12/13+, Ubuntu, Linux Mint, Pop!_OS, Kali, MX, Raspberry Pi OS...)
# ==============================================================================

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

KITTY_CONF_SRC="$REPO_ROOT/config/kitty/kitty.conf"
ZSHRC_SRC="$REPO_ROOT/config/zsh/.zshrc"
P10K_SRC="$REPO_ROOT/config/zsh/.p10k.zsh"

GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
RED='\033[0;31m'
NC='\033[0m'

info()    { echo -e "${BLUE}[INFO]${NC} $*"; }
success() { echo -e "${GREEN}[OK]${NC} $*"; }
warn()    { echo -e "${YELLOW}[AVISO]${NC} $*"; }
error()   { echo -e "${RED}[ERROR]${NC} $*" >&2; }

for f in "$KITTY_CONF_SRC" "$ZSHRC_SRC" "$P10K_SRC"; do
  if [[ ! -f "$f" ]]; then
    error "No se encontró el archivo de configuración esperado: $f"
    exit 1
  fi
done

# ------------------------------------------------------------------------------
# 0. Verificar sistema Debian/derivado y usuario objetivo
# ------------------------------------------------------------------------------
if [[ ! -f /etc/debian_version ]] && ! command -v apt-get &>/dev/null; then
  error "Este script está diseñado para sistemas basados en Debian (apt-get)."
  exit 1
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

if [[ -z "$TARGET_HOME" || ! -d "$TARGET_HOME" ]]; then
  error "No se pudo determinar el directorio HOME de $TARGET_USER."
  exit 1
fi

TARGET_GROUP="$(id -gn "$TARGET_USER")"
TS="$(date +%Y%m%d%H%M%S)"

STAGING_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "$STAGING_DIR"
}
trap cleanup EXIT

cp "$ZSHRC_SRC" "$STAGING_DIR/zshrc"
cp "$P10K_SRC" "$STAGING_DIR/p10k.zsh"
chmod 644 "$STAGING_DIR/zshrc" "$STAGING_DIR/p10k.zsh"

install_omz_and_configs() {
  local target_home="$1"
  local ts="$2"
  local staging="$3"

  if [[ ! -d "$target_home/.oh-my-zsh" ]]; then
    HOME="$target_home" RUNZSH=no CHSH=no KEEP_ZSHRC=yes \
      sh -c "$(curl -fsSL https://raw.githubusercontent.com/ohmyzsh/ohmyzsh/master/tools/install.sh)" "" --unattended
  fi

  local zsh_custom="$target_home/.oh-my-zsh/custom"
  if [[ ! -d "$zsh_custom/themes/powerlevel10k" ]]; then
    git clone --depth=1 https://github.com/romkatv/powerlevel10k.git "$zsh_custom/themes/powerlevel10k"
  fi
  if [[ ! -d "$zsh_custom/plugins/zsh-autosuggestions" ]]; then
    git clone --depth=1 https://github.com/zsh-users/zsh-autosuggestions "$zsh_custom/plugins/zsh-autosuggestions"
  fi
  if [[ ! -d "$zsh_custom/plugins/zsh-syntax-highlighting" ]]; then
    git clone --depth=1 https://github.com/zsh-users/zsh-syntax-highlighting.git "$zsh_custom/plugins/zsh-syntax-highlighting"
  fi

  if [[ -f "$target_home/.zshrc" ]]; then
    cp "$target_home/.zshrc" "$target_home/.zshrc.bak.$ts"
  fi
  cp "$staging/zshrc" "$target_home/.zshrc"

  if [[ -f "$target_home/.p10k.zsh" ]]; then
    cp "$target_home/.p10k.zsh" "$target_home/.p10k.zsh.bak.$ts"
  fi
  cp "$staging/p10k.zsh" "$target_home/.p10k.zsh"
}

# ------------------------------------------------------------------------------
# 1. Fase con privilegios (paquetes APT, update-alternatives, chsh y entorno root)
#    Agrupada en un solo bloque para pedir contraseña una sola vez (sudo o su).
# ------------------------------------------------------------------------------
ROOT_SCRIPT="$STAGING_DIR/root_setup.sh"
cat > "$ROOT_SCRIPT" <<'ROOT_EOF'
#!/usr/bin/env bash
set -euo pipefail

TARGET_USER="$1"
STAGING_DIR="$2"
TS="$3"
export DEBIAN_FRONTEND=noninteractive

echo "[INFO] Actualizando índices de APT..."
apt-get update -qq

echo "[INFO] Instalando paquetes base (kitty, zsh, git, curl, ca-certificates)..."
apt-get install -y kitty zsh git curl ca-certificates

# Paquetes opcionales (pueden variar según versión de Debian o derivada)
OPTIONAL_PKGS=(bat lsd neovim fonts-powerline fonts-font-awesome)
if apt-cache show fonts-dejavu &>/dev/null; then
  OPTIONAL_PKGS+=(fonts-dejavu)
elif apt-cache show fonts-dejavu-core &>/dev/null; then
  OPTIONAL_PKGS+=(fonts-dejavu-core)
fi

for pkg in "${OPTIONAL_PKGS[@]}"; do
  if apt-cache show "$pkg" &>/dev/null; then
    apt-get install -y "$pkg" || echo "[AVISO] No se pudo instalar $pkg (se continúa sin él)."
  else
    echo "[AVISO] El paquete opcional '$pkg' no está disponible en los repositorios de esta distro."
  fi
done

KITTY_PATH="$(command -v kitty)"
ZSH_PATH="$(command -v zsh)"

# Configurar x-terminal-emulator (estándar en Debian y derivados)
if command -v update-alternatives &>/dev/null && [[ -x "$KITTY_PATH" ]]; then
  if ! update-alternatives --list x-terminal-emulator 2>/dev/null | grep -qxF "$KITTY_PATH"; then
    update-alternatives --install /usr/bin/x-terminal-emulator x-terminal-emulator "$KITTY_PATH" 50 || true
  fi
  update-alternatives --set x-terminal-emulator "$KITTY_PATH" || true
fi

# Asegurar que zsh esté en /etc/shells y cambiar shell para usuario y root
if [[ -n "$ZSH_PATH" ]]; then
  grep -qxF "$ZSH_PATH" /etc/shells || echo "$ZSH_PATH" >> /etc/shells
  for u in "$TARGET_USER" root; do
    if id "$u" &>/dev/null; then
      CURRENT_SHELL="$(getent passwd "$u" | cut -d: -f7 || true)"
      if [[ "$CURRENT_SHELL" != "$ZSH_PATH" ]]; then
        chsh -s "$ZSH_PATH" "$u"
      fi
    fi
  done
fi

# Configurar también Zsh + Oh My Zsh + Powerlevel10k para root (para sudo su / su -)
echo "[INFO] Configurando Zsh + Powerlevel10k para root..."
if [[ ! -d /root/.oh-my-zsh ]]; then
  HOME=/root RUNZSH=no CHSH=no KEEP_ZSHRC=yes \
    sh -c "$(curl -fsSL https://raw.githubusercontent.com/ohmyzsh/ohmyzsh/master/tools/install.sh)" "" --unattended
fi
ROOT_ZSH_CUSTOM="/root/.oh-my-zsh/custom"
if [[ ! -d "$ROOT_ZSH_CUSTOM/themes/powerlevel10k" ]]; then
  git clone --depth=1 https://github.com/romkatv/powerlevel10k.git "$ROOT_ZSH_CUSTOM/themes/powerlevel10k"
fi
if [[ ! -d "$ROOT_ZSH_CUSTOM/plugins/zsh-autosuggestions" ]]; then
  git clone --depth=1 https://github.com/zsh-users/zsh-autosuggestions "$ROOT_ZSH_CUSTOM/plugins/zsh-autosuggestions"
fi
if [[ ! -d "$ROOT_ZSH_CUSTOM/plugins/zsh-syntax-highlighting" ]]; then
  git clone --depth=1 https://github.com/zsh-users/zsh-syntax-highlighting.git "$ROOT_ZSH_CUSTOM/plugins/zsh-syntax-highlighting"
fi
if [[ -f /root/.zshrc ]]; then
  cp /root/.zshrc "/root/.zshrc.bak.$TS"
fi
cp "$STAGING_DIR/zshrc" /root/.zshrc
if [[ -f /root/.p10k.zsh ]]; then
  cp /root/.p10k.zsh "/root/.p10k.zsh.bak.$TS"
fi
cp "$STAGING_DIR/p10k.zsh" /root/.p10k.zsh
chown -R root:root /root/.oh-my-zsh /root/.zshrc /root/.p10k.zsh
ROOT_EOF
chmod 755 "$ROOT_SCRIPT"
chmod 755 "$STAGING_DIR"

info "Ejecutando instalación de paquetes y configuración del sistema (incluyendo root)..."
if [[ "$EUID" -eq 0 ]]; then
  bash "$ROOT_SCRIPT" "$TARGET_USER" "$STAGING_DIR" "$TS"
elif command -v sudo &>/dev/null && { sudo -n true 2>/dev/null || id -nG "$TARGET_USER" | grep -qwE 'sudo|admin|wheel'; }; then
  sudo bash "$ROOT_SCRIPT" "$TARGET_USER" "$STAGING_DIR" "$TS"
else
  warn "No se detectó sudo usable para $TARGET_USER; usando 'su' (introduce la contraseña de root)."
  su -s /bin/bash root -c "bash '$ROOT_SCRIPT' '$TARGET_USER' '$STAGING_DIR' '$TS'"
fi
success "Paquetes, x-terminal-emulator, shell (usuario y root) y Powerlevel10k de root configurados."

ZSH_PATH="$(command -v zsh)"

# ------------------------------------------------------------------------------
# 2. Configurar Kitty (~/.config/kitty/kitty.conf)
# ------------------------------------------------------------------------------
info "Aplicando configuración de Kitty en $TARGET_HOME/.config/kitty/kitty.conf..."
mkdir -p "$TARGET_HOME/.config/kitty"

if [[ -f "$TARGET_HOME/.config/kitty/kitty.conf" ]]; then
  cp "$TARGET_HOME/.config/kitty/kitty.conf" "$TARGET_HOME/.config/kitty/kitty.conf.bak.$TS"
  warn "Copia de seguridad guardada: kitty.conf.bak.$TS"
fi

cp "$KITTY_CONF_SRC" "$TARGET_HOME/.config/kitty/kitty.conf"
if grep -q '^shell ' "$TARGET_HOME/.config/kitty/kitty.conf"; then
  sed -i "s|^shell .*|shell ${ZSH_PATH}|" "$TARGET_HOME/.config/kitty/kitty.conf"
else
  printf '\nshell %s\n' "$ZSH_PATH" >> "$TARGET_HOME/.config/kitty/kitty.conf"
fi
success "Configuración de Kitty aplicada."

# ------------------------------------------------------------------------------
# 3. Configurar Oh My Zsh, Powerlevel10k, plugins, .zshrc y .p10k.zsh del usuario
# ------------------------------------------------------------------------------
if [[ "$TARGET_USER" != "root" ]]; then
  info "Instalando Oh My Zsh, Powerlevel10k y plugins para $TARGET_USER..."
  install_omz_and_configs "$TARGET_HOME" "$TS" "$STAGING_DIR"
  success "~/.zshrc y ~/.p10k.zsh de $TARGET_USER configurados."
fi

if [[ -f "$TARGET_HOME/.profile" ]]; then
  if ! grep -q 'export TERMINAL=' "$TARGET_HOME/.profile"; then
    printf '\n# Terminal por defecto\nexport TERMINAL="kitty"\n' >> "$TARGET_HOME/.profile"
  fi
else
  printf '# Terminal por defecto\nexport TERMINAL="kitty"\n' > "$TARGET_HOME/.profile"
fi

# ------------------------------------------------------------------------------
# 4. Establecer Kitty como terminal por defecto en cualquier entorno de escritorio
# ------------------------------------------------------------------------------
info "Configurando Kitty como terminal por defecto en el entorno gráfico..."
mkdir -p "$TARGET_HOME/.config"

# 4a. Estándar XDG (xdg-terminal-exec / xdg-mime)
echo "kitty.desktop" > "$TARGET_HOME/.config/xdg-terminals.list"
if [[ "${XDG_CURRENT_DESKTOP:-}" == *GNOME* || -f "$TARGET_HOME/.config/gnome-xdg-terminals.list" ]]; then
  echo "kitty.desktop" > "$TARGET_HOME/.config/gnome-xdg-terminals.list"
fi
if [[ "${XDG_CURRENT_DESKTOP:-}" == *ubuntu* || -f "$TARGET_HOME/.config/ubuntu-xdg-terminals.list" ]]; then
  echo "kitty.desktop" > "$TARGET_HOME/.config/ubuntu-xdg-terminals.list"
fi
if command -v xdg-mime &>/dev/null; then
  HOME="$TARGET_HOME" xdg-mime default kitty.desktop x-scheme-handler/terminal 2>/dev/null || true
fi

run_gsettings() {
  if [[ "$EUID" -eq 0 && "$TARGET_USER" != "root" ]]; then
    return 1
  fi
  gsettings "$@" 2>/dev/null
}

has_schema() {
  command -v gsettings &>/dev/null && gsettings list-schemas 2>/dev/null | grep -qxF "$1"
}

# 4b. GNOME / Ubuntu
if has_schema "org.gnome.desktop.default-applications.terminal"; then
  if command -v xdg-terminal-exec &>/dev/null; then
    run_gsettings set org.gnome.desktop.default-applications.terminal exec 'xdg-terminal-exec' || true
    run_gsettings set org.gnome.desktop.default-applications.terminal exec-arg '--' || true
  else
    run_gsettings set org.gnome.desktop.default-applications.terminal exec 'kitty' || true
    run_gsettings set org.gnome.desktop.default-applications.terminal exec-arg '--' || true
  fi

  if has_schema "org.gnome.settings-daemon.plugins.media-keys" && command -v python3 &>/dev/null; then
    python3 - <<'PY_SHORTCUT' 2>/dev/null || true
import ast, subprocess

def gget(schema, key):
    return subprocess.check_output(["gsettings", "get", schema, key], text=True).strip()

def gset(schema, key, val):
    subprocess.check_call(["gsettings", "set", schema, key, val])

schema_mk = "org.gnome.settings-daemon.plugins.media-keys"
raw = gget(schema_mk, "custom-keybindings")
paths = [] if raw.startswith("@as") else ast.literal_eval(raw)

for p in paths:
    s = f"org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:{p}"
    if gget(s, "command").strip("'") == "kitty" and gget(s, "binding").strip("'") == "<Super>Return":
        raise SystemExit(0)

idx = 0
while f"/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom{idx}/" in paths:
    idx += 1

new_path = f"/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/custom{idx}/"
paths.append(new_path)
s = f"org.gnome.settings-daemon.plugins.media-keys.custom-keybinding:{new_path}"
gset(s, "name", "'Abrir Kitty'")
gset(s, "command", "'kitty'")
gset(s, "binding", "'<Super>Return'")
gset(schema_mk, "custom-keybindings", str(paths))
PY_SHORTCUT
  fi
fi

# 4c. Cinnamon (Linux Mint / Debian Cinnamon)
if has_schema "org.cinnamon.desktop.default-applications.terminal"; then
  run_gsettings set org.cinnamon.desktop.default-applications.terminal exec 'kitty' || true
  run_gsettings set org.cinnamon.desktop.default-applications.terminal exec-arg '-e' || true
fi

# 4d. MATE (Debian MATE / Ubuntu MATE)
if has_schema "org.mate.applications-terminal"; then
  run_gsettings set org.mate.applications-terminal exec 'kitty' || true
  run_gsettings set org.mate.applications-terminal exec-arg '-e' || true
fi

# 4e. XFCE (Debian XFCE / Kali / MX Linux / Xubuntu)
if command -v xfce4-session &>/dev/null || [[ -d "$TARGET_HOME/.config/xfce4" ]] || [[ "${XDG_CURRENT_DESKTOP:-}" == *XFCE* ]]; then
  mkdir -p "$TARGET_HOME/.config/xfce4"
  HELPERS_RC="$TARGET_HOME/.config/xfce4/helpers.rc"
  if [[ -f "$HELPERS_RC" ]]; then
    if grep -q '^TerminalEmulator=' "$HELPERS_RC"; then
      sed -i 's/^TerminalEmulator=.*/TerminalEmulator=kitty/' "$HELPERS_RC"
    else
      printf '\nTerminalEmulator=kitty\n' >> "$HELPERS_RC"
    fi
  else
    printf 'TerminalEmulator=kitty\n' > "$HELPERS_RC"
  fi
  if [[ ! -f /usr/share/xfce4/helpers/kitty.desktop ]]; then
    mkdir -p "$TARGET_HOME/.local/share/xfce4/helpers"
    cat > "$TARGET_HOME/.local/share/xfce4/helpers/kitty.desktop" <<'XFCE_EOF'
[Desktop Entry]
Version=1.0
Icon=kitty
Type=X-XFCE-Helper
Name=kitty
StartupNotify=true
X-XFCE-Binaries=kitty;
X-XFCE-Category=TerminalEmulator
X-XFCE-Commands=%B;
X-XFCE-CommandsWithParameter=%B -- %s;
XFCE_EOF
  fi
fi

# 4f. KDE Plasma (Debian KDE / Kubuntu)
if command -v plasmashell &>/dev/null || command -v kwriteconfig6 &>/dev/null || command -v kwriteconfig5 &>/dev/null || [[ -f "$TARGET_HOME/.config/kdeglobals" ]] || [[ "${XDG_CURRENT_DESKTOP:-}" == *KDE* ]]; then
  if command -v kwriteconfig6 &>/dev/null; then
    kwriteconfig6 --file "$TARGET_HOME/.config/kdeglobals" --group General --key TerminalApplication kitty || true
    kwriteconfig6 --file "$TARGET_HOME/.config/kdeglobals" --group General --key TerminalService kitty.desktop || true
  elif command -v kwriteconfig5 &>/dev/null; then
    kwriteconfig5 --file "$TARGET_HOME/.config/kdeglobals" --group General --key TerminalApplication kitty || true
    kwriteconfig5 --file "$TARGET_HOME/.config/kdeglobals" --group General --key TerminalService kitty.desktop || true
  else
    KDE_CONF="$TARGET_HOME/.config/kdeglobals"
    touch "$KDE_CONF"
    awk '
      BEGIN { in_gen=0; saw_gen=0; set_app=0; set_srv=0 }
      /^\[General\]/ { print; in_gen=1; saw_gen=1; next }
      /^\[/ {
        if (in_gen) {
          if (!set_app) { print "TerminalApplication=kitty"; set_app=1 }
          if (!set_srv) { print "TerminalService=kitty.desktop"; set_srv=1 }
        }
        in_gen=0; print; next
      }
      in_gen && /^TerminalApplication=/ { print "TerminalApplication=kitty"; set_app=1; next }
      in_gen && /^TerminalService=/ { print "TerminalService=kitty.desktop"; set_srv=1; next }
      { print }
      END {
        if (!saw_gen) {
          print "[General]"
          print "TerminalApplication=kitty"
          print "TerminalService=kitty.desktop"
        } else if (in_gen) {
          if (!set_app) print "TerminalApplication=kitty"
          if (!set_srv) print "TerminalService=kitty.desktop"
        }
      }
    ' "$KDE_CONF" > "$KDE_CONF.tmp" && mv "$KDE_CONF.tmp" "$KDE_CONF"
  fi
fi

# 4g. LXQt
if command -v lxqt-session &>/dev/null || [[ -f "$TARGET_HOME/.config/lxqt/session.conf" ]] || [[ "${XDG_CURRENT_DESKTOP:-}" == *LXQt* ]]; then
  mkdir -p "$TARGET_HOME/.config/lxqt"
  LXQT_CONF="$TARGET_HOME/.config/lxqt/session.conf"
  if [[ -f "$LXQT_CONF" ]]; then
    if grep -q '^terminal=' "$LXQT_CONF"; then
      sed -i 's/^terminal=.*/terminal=kitty/' "$LXQT_CONF"
    elif grep -q '^\[General\]' "$LXQT_CONF"; then
      sed -i '/^\[General\]/a terminal=kitty' "$LXQT_CONF"
    else
      printf '[General]\nterminal=kitty\n' >> "$LXQT_CONF"
    fi
  else
    printf '[General]\nterminal=kitty\n' > "$LXQT_CONF"
  fi
fi

# Ajustar propietario si el script se lanzó con sudo/root para un usuario normal
if [[ "$EUID" -eq 0 && "$TARGET_USER" != "root" ]]; then
  chown -R "$TARGET_USER:$TARGET_GROUP" \
    "$TARGET_HOME/.config" \
    "$TARGET_HOME/.oh-my-zsh" \
    "$TARGET_HOME/.zshrc" \
    "$TARGET_HOME/.p10k.zsh" \
    "$TARGET_HOME/.profile" 2>/dev/null || true
  if [[ -d "$TARGET_HOME/.local" ]]; then
    chown -R "$TARGET_USER:$TARGET_GROUP" "$TARGET_HOME/.local" 2>/dev/null || true
  fi
fi

echo ""
success "¡Todo listo para $TARGET_USER y root! Cierra sesión y vuelve a entrar (o abre 'kitty') para ver todos los cambios."
