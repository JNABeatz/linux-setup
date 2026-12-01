#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Bootstrap para sistemas Debian/derivados recién instalados (sin git previo).
# Uso:
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/JNABeatz/linux-setup/main/bootstrap.sh)"
# o:
#   curl -fsSL https://raw.githubusercontent.com/JNABeatz/linux-setup/main/bootstrap.sh | bash
# ==============================================================================

REPO_URL="https://github.com/JNABeatz/linux-setup.git"
TARGET_DIR="${LINUX_SETUP_DIR:-$HOME/linux-setup}"

if [[ ! -f /etc/debian_version ]] && ! command -v apt-get &>/dev/null; then
  echo "[ERROR] Este script está pensado para sistemas basados en Debian (apt-get)." >&2
  exit 1
fi

# Si viene de un pipe (curl | bash), reconectar entrada estándar al TTY para sudo/su
if [[ ! -t 0 && -r /dev/tty ]]; then
  exec < /dev/tty
fi

if ! command -v git &>/dev/null || ! command -v curl &>/dev/null; then
  echo "[INFO] Instalando git y curl..."
  INSTALL_CMD="apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y git curl ca-certificates"
  if [[ "$EUID" -eq 0 ]]; then
    bash -c "$INSTALL_CMD"
  elif command -v sudo &>/dev/null && { sudo -n true 2>/dev/null || id -nG "$(id -un)" | grep -qwE 'sudo|admin|wheel'; }; then
    sudo bash -c "$INSTALL_CMD"
  else
    echo "[INFO] Introduce la contraseña de root para instalar git y curl:"
    su -s /bin/bash root -c "$INSTALL_CMD"
  fi
fi

if [[ -d "$TARGET_DIR/.git" ]]; then
  echo "[INFO] Actualizando repositorio existente en $TARGET_DIR..."
  git -C "$TARGET_DIR" pull --ff-only
else
  echo "[INFO] Clonando $REPO_URL en $TARGET_DIR..."
  git clone "$REPO_URL" "$TARGET_DIR"
fi

exec bash "$TARGET_DIR/install.sh" "$@"
