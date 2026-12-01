# linux-setup

Repositorio personal para dejar configurado automáticamente cualquier sistema **Debian o derivado** (Debian, Ubuntu, Linux Mint, Pop!_OS, Kali, MX Linux, Raspberry Pi OS, etc.) nada más instalarlo.

## Estructura

```text
linux-setup/
├── install.sh                 # Script principal de instalación
├── scripts/
│   └── setup-kitty.sh         # Instala y configura Kitty + Zsh + OMZ + Powerlevel10k
└── config/
    ├── kitty/
    │   └── kitty.conf         # Configuración visual y de shell de Kitty
    └── zsh/
        ├── .zshrc             # Aliases, plugins y variables de entorno
        └── .p10k.zsh          # Prompt de Powerlevel10k (incluye Git y root)
```

## Uso en un Linux nuevo

```bash
git clone https://github.com/JNABeatz/linux-setup.git ~/linux-setup
cd ~/linux-setup
./install.sh
```

O copiando la carpeta por USB/SSH y ejecutando `./install.sh`.

## Qué configura actualmente

- **Kitty** como terminal por defecto en `x-terminal-emulator`, XDG (`xdg-terminals.list` / `xdg-mime`), GNOME (incluyendo atajo `Super + Enter`), Cinnamon, MATE, XFCE, KDE Plasma, LXQt y variable `$TERMINAL`.
- **Zsh + Oh My Zsh + Powerlevel10k** para tu usuario **y para `root`** (`sudo su` / `su -`).
- **Plugins**: `git`, `sudo`, `zsh-autosuggestions`, `zsh-syntax-highlighting`.
- **Utilidades y aliases** (si están disponibles en APT): `bat`/`batcat`, `lsd`, `neovim`, `fonts-dejavu`, `fonts-powerline`, `fonts-font-awesome`, función `showip`.
- **Copias de seguridad** automáticas (`.bak.<fecha>`) antes de sobrescribir archivos existentes.

## Cómo ampliarlo en el futuro

Puedes ir añadiendo nuevos módulos en `scripts/` (por ejemplo `setup-gnome.sh`, `setup-packages.sh`, `setup-git.sh`) y llamarlos desde `install.sh`, además de guardar sus dotfiles dentro de `config/`.
