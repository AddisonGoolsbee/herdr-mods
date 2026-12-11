---
name: name-claudes
description: "Name unnamed Herdr Claudes by task in user's style; never rename user-named ones"
---

# Name Claudes

Claude Code auto titles a session (`nameSource: auto`), which sets the Herdr pane header but not the label on the prompt border; only a `/rename` name shows there. The Stop hook `hooks/claude-auto-name.py` runs `name-one.py` for the session that just finished a turn, so a Claude gets a `/rename` name seconds after its first reply. The hcron job `name-claudes` runs this every 30 minutes as a sweep, so it usually has nothing to do.

1. Run it:
   ```bash
   python3 -I $HOME/agent-config/skills/name-claudes/name.py
   ```
   It lists every Claude in a Herdr space on every machine Herdr shows (remote ones read through `hc exec --on` with `sessions.py`), keeps the ones that aren't `user_named` and have at least one prompt, and asks Haiku once per Claude, in parallel, for a one to three word name from its prompts and the end of its screen. Then it types `/rename <name>` into each (`rename.py`). A Claude named by `/rename` counts as user named, so it is never renamed again. This session is left out, since it can't rename itself while it runs. A rename is skipped when the Claude has unsent text in its prompt.

2. Report a short table (terminal, old name, new name) from its output, and list skipped renames and warnings with the reason.

`inventory.py` is the per machine listing `separate` uses; it shares its session lookup with `sessions.py`.
