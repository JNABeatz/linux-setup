# linux-setup

[![Test on Debian & Ubuntu](https://github.com/JNABeatz/linux-setup/actions/workflows/test.yml/badge.svg)](https://github.com/JNABeatz/linux-setup/actions/workflows/test.yml)

Repositorio personal para dejar configurado automáticamente cualquier sistema **Debian o derivado** (Debian, Ubuntu, Linux Mint, Pop!_OS, Kali, MX Linux, Raspberry Pi OS, etc.) nada más instalarlo.

## Estructura

```text
linux-setup/
├── bootstrap.sh               # Arranque en 1 comando (instala git/curl, clona y ejecuta)
├── install.sh                 # Script principal (--only-terminal / --only-desktop)
├── scripts/
│   ├── setup-kitty.sh         # Kitty + Zsh + OMZ + Powerlevel10k + terminal por defecto
│   └── setup-desktop.sh       # Teclado español (es/winkeys) + Super+Enter y Super+E
└── config/
    ├── kitty/
    │   └── kitty.conf         # Configuración visual y de shell de Kitty
    └── zsh/
        ├── .zshrc             # Aliases, plugins y variables de entorno
        └── .p10k.zsh          # Prompt de Powerlevel10k (incluye Git y root)
```

## Uso en un Linux recién instalado (sin `git`)

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/JNABeatz/linux-setup/main/bootstrap.sh)"
```

O clonando manualmente si ya tienes `git`:

```bash
git clone https://github.com/JNABeatz/linux-setup.git ~/linux-setup
cd ~/linux-setup
./install.sh
```

También puedes ejecutar partes sueltas:

```bash
./install.sh --only-terminal   # Útil para servidores o VMs sin escritorio
./install.sh --only-desktop    # Solo teclado español y atajos Super+Enter / Super+E
```

## Qué configura

### Terminal (`scripts/setup-kitty.sh`)
- **Kitty** como terminal por defecto en `x-terminal-emulator`, XDG (`xdg-terminals.list` / `xdg-mime`), GNOME, Cinnamon, MATE, XFCE, KDE Plasma, LXQt y variable `$TERMINAL`.
- **Zsh + Oh My Zsh + Powerlevel10k** para tu usuario **y para `root`** (`sudo su` / `su -`).
- **Plugins**: `git`, `sudo`, `zsh-autosuggestions`, `zsh-syntax-highlighting`.
- **Utilidades y aliases** (si están disponibles en APT): `bat`/`batcat`, `lsd`, `neovim`, `fonts-dejavu`, `fonts-powerline`, `fonts-font-awesome`, función `showip`.
- **Copias de seguridad** automáticas (`.bak.<fecha>`) antes de sobrescribir archivos existentes.

### Escritorio y teclado (`scripts/setup-desktop.sh`)
- **Distribución de teclado**: español (`es`, variante `winkeys`) en `/etc/default/keyboard`, `localectl`, `setxkbmap` y configuración específica de GNOME, Cinnamon, MATE, XFCE y KDE Plasma.
- **Atajos globales** (multi-escritorio: GNOME, XFCE, Cinnamon, MATE y KDE Plasma):
  - `Super + Enter`: abrir **Kitty**.
  - `Super + E`: abrir el **explorador de archivos** detectado automáticamente (`nautilus`, `thunar`, `dolphin`, `nemo`, `caja`, `pcmanfm-qt` o `pcmanfm`).
