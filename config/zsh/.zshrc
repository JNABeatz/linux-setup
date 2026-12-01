# Enable Powerlevel10k instant prompt. Should stay close to the top of ~/.zshrc.
# Initialization code that may require console input (password prompts, [y/n]
# confirmations, etc.) must go above this block; everything else may go below.
if [[ -r "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh" ]]; then
  source "${XDG_CACHE_HOME:-$HOME/.cache}/p10k-instant-prompt-${(%):-%n}.zsh"
fi

# Path a Oh My Zsh
export ZSH="$HOME/.oh-my-zsh"

# Terminal por defecto para herramientas CLI y gestores de ventanas
export TERMINAL="kitty"

# Tema Powerlevel10k
ZSH_THEME="powerlevel10k/powerlevel10k"

# Plugins
plugins=(git sudo zsh-autosuggestions zsh-syntax-highlighting)

source $ZSH/oh-my-zsh.sh

# Aliases
if command -v batcat &> /dev/null; then
    alias cat='batcat --paging=never'
elif command -v bat &> /dev/null; then
    alias cat='bat --paging=never'
fi

if command -v lsd &> /dev/null; then
    alias ls='lsd'
    alias l='lsd -l'
    alias tree='lsd --tree'
fi

if command -v nvim &> /dev/null; then
    alias vim='nvim'
    alias vi='nvim'
fi

# Forzar el asistente de Powerlevel10k si no existe configuracion previa
if [[ ! -f ~/.p10k.zsh ]]; then
  [[ ! -f ~/.oh-my-zsh/custom/themes/powerlevel10k/powerlevel10k.zsh-theme ]] || source ~/.oh-my-zsh/custom/themes/powerlevel10k/powerlevel10k.zsh-theme
fi

# To customize prompt, run `p10k configure` or edit ~/.p10k.zsh.
[[ ! -f ~/.p10k.zsh ]] || source ~/.p10k.zsh

function showip(){
	echo "Tu IP privada es: $(hostname -I)"
}

case ":${PATH}:" in *:"$HOME/.local/bin":*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac
