#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Punto de entrada principal para personalizar un sistema Debian o derivado.
# Uso:
#   ./install.sh                  # Instala terminal + escritorio (teclado/atajos)
#   ./install.sh --only-terminal  # Solo Kitty + Zsh + OMZ + Powerlevel10k
#   ./install.sh --only-desktop   # Solo distribución de teclado y atajos
# ==============================================================================

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

RUN_TERMINAL=true
RUN_DESKTOP=true

case "${1:-}" in
  "") ;;
  --only-terminal)
    RUN_DESKTOP=false
    ;;
  --only-desktop)
    RUN_TERMINAL=false
    ;;
  -h|--help)
    echo "Uso: $0 [--only-terminal | --only-desktop]"
    exit 0
    ;;
  *)
    echo "Opción no reconocida: $1" >&2
    echo "Uso: $0 [--only-terminal | --only-desktop]" >&2
    exit 1
    ;;
esac

if [[ "$RUN_TERMINAL" == true ]]; then
  bash "$REPO_ROOT/scripts/setup-kitty.sh"
fi

if [[ "$RUN_DESKTOP" == true ]]; then
  bash "$REPO_ROOT/scripts/setup-desktop.sh"
fi
