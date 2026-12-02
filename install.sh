#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# Punto de entrada principal para personalizar un sistema Debian o derivado.
# Uso:
#   ./install.sh                  # Terminal + teclado/atajos multi-escritorio
#   ./install.sh --rice           # Todo lo anterior + rice estético de GNOME
#   ./install.sh --only-terminal  # Solo Kitty + Zsh + OMZ + Powerlevel10k
#   ./install.sh --only-desktop   # Solo distribución de teclado y atajos
#   ./install.sh --only-rice      # Solo el rice estético de GNOME
# ==============================================================================

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

RUN_TERMINAL=true
RUN_DESKTOP=true
RUN_RICE=false

for arg in "$@"; do
  case "$arg" in
    --rice)
      RUN_RICE=true
      ;;
    --only-terminal)
      RUN_DESKTOP=false
      ;;
    --only-desktop)
      RUN_TERMINAL=false
      ;;
    --only-rice)
      RUN_TERMINAL=false
      RUN_DESKTOP=false
      RUN_RICE=true
      ;;
    -h|--help)
      echo "Uso: $0 [--rice | --only-terminal | --only-desktop | --only-rice]"
      exit 0
      ;;
    *)
      echo "Opción no reconocida: $arg" >&2
      echo "Uso: $0 [--rice | --only-terminal | --only-desktop | --only-rice]" >&2
      exit 1
      ;;
  esac
done

if [[ "$RUN_TERMINAL" == true ]]; then
  bash "$REPO_ROOT/scripts/setup-kitty.sh"
fi

if [[ "$RUN_DESKTOP" == true ]]; then
  bash "$REPO_ROOT/scripts/setup-desktop.sh"
fi

if [[ "$RUN_RICE" == true ]]; then
  bash "$REPO_ROOT/scripts/setup-gnome-rice.sh"
fi
