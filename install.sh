#!/usr/bin/env bash
set -euo pipefail

# Punto de entrada principal para personalizar un sistema Linux (Debian y derivados)
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

bash "$REPO_ROOT/scripts/setup-kitty.sh"
