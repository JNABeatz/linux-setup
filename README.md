# linux-setup

[![Test on Debian & Ubuntu](https://github.com/JNABeatz/linux-setup/actions/workflows/test.yml/badge.svg)](https://github.com/JNABeatz/linux-setup/actions/workflows/test.yml)

Repositorio personal para dejar configurado automáticamente cualquier sistema **Debian o derivado** (Debian, Ubuntu, Linux Mint, Pop!_OS, Kali, MX Linux, Raspberry Pi OS, etc.) nada más instalarlo.

## Estructura

```text
linux-setup/
├── bootstrap.sh               # Arranque en 1 comando (instala git/curl, clona y ejecuta)
├── install.sh                 # Script principal (--rice / --only-terminal / --only-desktop / --only-rice)
├── scripts/
│   ├── setup-kitty.sh         # Kitty + Zsh + OMZ + Powerlevel10k + terminal por defecto
│   ├── setup-desktop.sh       # Teclado español (es/winkeys) + Super+Enter y Super+E
│   ├── setup-gnome-rice.sh    # Rice visual en GNOME (opcional, --rice / --only-rice)
│   └── setup-gdm-rice.sh      # Pantalla de inicio de sesión GDM (opcional, --gdm / --only-gdm)
└── config/
    ├── kitty/
    │   └── kitty.conf         # Configuración visual de Kitty (sin barra de título)
    ├── zsh/
    │   ├── .zshrc             # Aliases, plugins y variables de entorno
    │   └── .p10k.zsh          # Prompt de Powerlevel10k (incluye Git y root)
    ├── gnome/
    │   ├── gnome-shell.css    # Barra superior transparente, menús y dock traslúcido
    │   ├── space-bar.css      # Puntitos y píldora azul de escritorios
    │   ├── burn-my-windows.conf # Efecto Glide sutil al abrir/cerrar ventanas
    │   └── extensions/        # Extensiones propias de barra superior
    │       ├── tray-drawer@jnabeatz.local/      # Desplegable de apps en segundo plano (derecha)
    │       ├── antelope-control@jnabeatz.local/ # Widget para Antelope Zen Go (vía antelope-ctl)
    │       └── wiz-control@jnabeatz.local/      # Widget para bombillas WiZ en red local
    └── udev/
        └── 70-antelope.rules  # Permisos hidraw para interfaces Antelope Audio (23e5)
```

## Uso en un Linux recién instalado (sin `git`)

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/JNABeatz/linux-setup/main/bootstrap.sh)"
```

Si quieres instalar también el aspecto visual de GNOME (`--rice`):

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/JNABeatz/linux-setup/main/bootstrap.sh)" -- --rice
```

O clonando manualmente si ya tienes `git`:

```bash
git clone https://github.com/JNABeatz/linux-setup.git ~/linux-setup
cd ~/linux-setup
./install.sh                # Solo terminal + teclado + atajos (cualquier escritorio)
./install.sh --rice         # Todo lo anterior + estética visual de GNOME
./install.sh --rice --gdm   # Incluye también el tema de inicio de sesión GDM
```

También puedes ejecutar partes sueltas:

```bash
./install.sh --only-terminal   # Útil para servidores o VMs sin escritorio
./install.sh --only-desktop    # Solo teclado español y atajos Super+Enter / Super+E
./install.sh --only-rice       # Solo la estética visual en GNOME
./install.sh --only-gdm        # Solo la pantalla de inicio de sesión (GDM)
```

## Qué configura

### Terminal (`scripts/setup-kitty.sh`)
- **Kitty** sin barra de título (`hide_window_decorations yes`), como terminal por defecto en `x-terminal-emulator`, XDG (`xdg-terminals.list` / `xdg-mime`), GNOME, Cinnamon, MATE, XFCE, KDE Plasma, LXQt y variable `$TERMINAL`.
- **Zsh + Oh My Zsh + Powerlevel10k** para tu usuario **y para `root`** (`sudo su` / `su -`).
- **Plugins**: `git`, `sudo`, `zsh-autosuggestions`, `zsh-syntax-highlighting`.
- **Utilidades y aliases** (si están disponibles en APT): `bat`/`batcat`, `lsd`, `neovim`, `fonts-dejavu`, `fonts-powerline`, `fonts-font-awesome`, función `showip`.
- **Copias de seguridad** automáticas (`.bak.<fecha>`) antes de sobrescribir archivos existentes.

### Escritorio y teclado (`scripts/setup-desktop.sh`)
- **Distribución de teclado**: español (`es`, variante `winkeys`) en `/etc/default/keyboard`, `localectl`, `setxkbmap` y configuración específica de GNOME, Cinnamon, MATE, XFCE y KDE Plasma.
- **Atajos globales** (multi-escritorio: GNOME, XFCE, Cinnamon, MATE y KDE Plasma):
  - `Super + Enter`: abrir **Kitty**.
  - `Super + E`: abrir el **explorador de archivos** detectado automáticamente (`nautilus`, `thunar`, `dolphin`, `nemo`, `caja`, `pcmanfm-qt` o `pcmanfm`).

### Rice visual de GNOME (`scripts/setup-gnome-rice.sh`, con `--rice`)
- Barra superior transparente con menús rápidos en azul oscuro (`Orchis-Hypr-Tokyo`).
- **Space Bar** con puntitos y píldora activa en azul `#5d99d6`.
- **Blur my Shell** con desenfoque dinámico detrás de Kitty.
- **Rounded Window Corners Reborn** con esquinas de `14 px` y borde sutil azul de `1 px`.
- **Just Perfection** (sin botón Actividades, animaciones a `0.6x`).
- **Burn My Windows** (`Glide` sutil de `220 ms`) y **Compiz windows effect** suave al mover ventanas.
- **Dash to Dock** traslúcido (`0.25`) con puntos indicadores en `#5d99d6`.
- **Extensiones propias de barra superior** (`config/gnome/extensions/`):
  - **Tray Drawer**: recoge los iconos `appindicator-*` de segundo plano en un desplegable vertical situado a la derecha del todo.
  - **Antelope Control**: control de salidas, previos y reloj de la Zen Go Synergy Core vía `antelope-ctl` (se activa automáticamente si existe `~/.config/antelope-ctl/webui.env`). Para dar permisos a `/dev/hidraw*`:
    ```bash
    sudo cp config/udev/70-antelope.rules /etc/udev/rules.d/ && sudo udevadm control --reload-rules && sudo udevadm trigger --action=add --subsystem-match=hidraw
    ```
  - **WiZ Control**: control rápido de bombillas WiZ en red local (se activa automáticamente si existe `~/.local/bin/wiz`).
- Desactiva `focus-timer@focustimerhq.github.io` (Pomodoro) si estuviera instalado.
