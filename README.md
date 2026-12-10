# herdr-setup

Addison's [Herdr](https://github.com/herdrdev/herdr-app) setup: mods, key bindings, settings and the flat layout. It runs on a personal build of Herdr from the [`addison` branch](https://github.com/AddisonGoolsbee/herdr-app/tree/addison) of the fork, so some mods use commands upstream doesn't have yet.

This repo is a mirror. The working copy lives in a private config repo that syncs these files both ways with Herdr's own config folder, and every change there is pushed here.

### Contents

- `mods/`: each folder is a Herdr mod (`mod.json` plus `main.js`). Copy one into `~/.config/herdr-app/mods/` to use it.
- `keys.json`, `settings.json`: go in `~/.config/herdr-app/`.
- `layouts/flat.json`: the flat layout; `seed/` holds its starting state.

Some mods call helper scripts from Addison's own setup (`hc`, `herdr-flag`, `herdr-ui`), so they won't all work as they are elsewhere.
