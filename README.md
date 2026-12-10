# herdr-mods

Addison's [Herdr](https://github.com/herdrdev/herdr-app) setup: mods, key bindings, settings and the flat layout. It runs on a personal build of Herdr from the [`addison` branch](https://github.com/AddisonGoolsbee/herdr-app/tree/addison) of the fork, so some mods use commands upstream doesn't have yet.

This repo is a mirror. The working copy lives in a private config repo that syncs these files both ways with Herdr's own config folder, and every change there is pushed here.

### Contents

- `mods/`: each folder is a Herdr mod (`mod.json` plus `main.js`). Copy one into `~/.config/herdr-app/mods/` to use it.
- `keys.json`, `settings.json`: go in `~/.config/herdr-app/`.
- `layouts/flat.json`: the flat layout; `seed/` holds its starting state.

- `bin/`: `herdr-*` helper scripts the mods and agents use: `herdr-ui` (window commands, locally or over ssh), `herdr-flag` (flag or dim a pane when an agent finishes or waits), `herdr-build` (build, sign and publish the app from the fork), `herdr-restart`, and others.
- `claude/`: the Claude Code integration.
  - `hooks/`: `herdr-answer.py` flags or dims the pane from a marker at the end of Claude's reply; `herdr-session-label.py` and `herdr-codex-label.py` label each terminal with its session so it can be revived after a reboot; `herdr-context.sh` loads `HERDR.md` into sessions running inside Herdr.
  - `skills/`: `revive` (resume dead sessions in their original panes), `pause` (log a session and close its pane), `separate` and `name-claudes` (sort and name sessions by task), `cspawn` (open a session beside the current pane).
  - `bin/`: a `claude` shim that runs Claude Code through `osc8-underline` inside Herdr, since Herdr doesn't underline OSC 8 links itself.

Some mods call helper scripts from Addison's own setup (`hc`, `herdr-flag`, `herdr-ui`), so they won't all work as they are elsewhere.
