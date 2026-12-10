---
name: cspawn
description: "Explicit cspawn only: open Codex/Claude session right of Herdr or iTerm2 pane"
allowed-tools: Bash
---

Use the caller’s client unless the user names another. For “cspawn yourself” in Codex, fork the exact `$CODEX_THREAD_ID` in the same working directory on the same machine. For a fresh Codex task use `~/.local/bin/ai-codex` without `fork`. For Claude use `~/.local/bin/ai-claude`. A fork inherits conversation history; it does not transfer running workers, scheduled jobs, or ownership of another session. Put the child’s assignment and any handoff paths in its opening message. When the user also assigns work to the parent, continue that part here.

In Herdr, run `python3 split.py herdr "$($HOME/agent-config/bin/herdr-address)" ARGV_JSON` from this skill on the calling pane's own machine, remote ones included. Add `--window ID` when applicable. The helper calls the window through `herdr-ui`, which reaches a laptop over ssh when this machine has no Herdr app, matches the terminal in `ls` and splits that pane to the right. The new program executes on the calling pane’s machine. Resolve executable paths, working directory and session IDs on the machine that will run the client. Keep arguments separate with JSON, never shell interpolation. For example, the argv for a Codex fork is `["/home/dir/.local/bin/ai-codex", "fork", "-C", "/caller/cwd", "caller-thread-uuid", "assignment"]`. For a Claude pane use `["/home/dir/.local/bin/ai-claude"]`, wait for the new prompt with `hc wait` and deliver the assignment with `hc send` to the returned terminal.

In iTerm2 use `python3 split.py iterm "$ITERM_SESSION_ID" ARGV_JSON` on that Mac. Include the opening message in the client argv. The helper starts the command in a vertical split of the matching session. Supply the working directory explicitly when the profile does not inherit it.

Verify the returned pane contains the requested client and assignment. If a title is requested, set it in the child conversation and check it. Never repeat a split merely because startup is slow. If the parent pane cannot be identified, stop before creating anything.
