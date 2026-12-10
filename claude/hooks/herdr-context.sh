#!/bin/zsh
[[ -n "${HC_TERMINAL_ID:-}" ]] || exit 0
cat "$HOME/agent-config/HERDR.md"
