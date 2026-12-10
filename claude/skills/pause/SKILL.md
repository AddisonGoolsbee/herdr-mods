---
name: pause
description: "On request: log the session to Paused Claudes.md and close its Herdr pane, or end the session if it runs outside Herdr."
---

# Pause

1. Write a summary of at most about 12 words saying what the session was about, e.g. `search for ideas of things to build, doc [here](file:///Users/adgoolsb/packages/notes/buildable-ideas.md)`. If the session produced a main doc or artifact, link it as `[here](file://<absolute path>)` with spaces as `%20`. No details, findings or next steps. No em dashes.
2. Run it, as the last tool call of the session:
   ```bash
   python3 -I $HOME/agent-config/skills/pause/pause.py "<summary>"
   ```
3. If the command succeeds, reply with one line: "Paused, noted in Paused Claudes.md." If it fails, report the error.

Before pausing, stop background jobs you started and any DevSpace you started, or say in the summary that they are still running.

## How it works

- `pause.py` finds the nearest `claude` or `codex` process above its shell, which decides the agent. Claude: session id from `$CLAUDE_CODE_SESSION_ID`, title and cwd from `<CLAUDE_CONFIG_DIR or ~/.claude>/sessions/<pid>.json`, and whether it ran with `--dangerously-skip-permissions`. Codex: id from `$CODEX_THREAD_ID`, cwd from its rollout's `session_meta`, title from `~/.codex/session_index.jsonl`. The machine is this host's `herdr` name in `hosts.json`; inside Herdr it also keeps the terminal's `herdr.space` and `herdr.tab` labels.
- It writes the record to `~/config/<layer>/paused/<id>-<epoch>.json`, where `<layer>` is this machine's non-shared layer from `~/config/layers`, so config-sync carries it only to machines of that layer. Then it runs `note.py`. Once that succeeds, it calls `herdr-close` to close the current pane after five seconds. Outside Herdr, it sends SIGTERM to the agent after three seconds.
- `note.py` runs only where `~/Documents/obsidian` exists. It appends `- <M/D> <title> [<short id>](hammerspoon://agent-resume?...), <agent> on <machine>` with the summary as a nested bullet, then deletes the record. Shared post-sync runs it on every Mac after each sync, so a pause on a remote machine shows up within about two minutes. A layer with no Mac that has the vault keeps its records unnoted in `paused/`.
- The link goes to Hammerspoon's `agent-resume` handler (`~/.hammerspoon/init.lua`, owned by the layer that ships Hammerspoon config), which runs `resume.py` with the query as JSON. It reopens the session on the machine it was paused on: as a new full-height pane on the right of its old tab when that space still exists (the space's active tab if the old tab is gone), otherwise as a new space on that machine named after the title. It then shows and focuses it. Failures show as a Hammerspoon alert.
