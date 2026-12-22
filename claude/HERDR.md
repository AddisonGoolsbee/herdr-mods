# Herdr Claudes

These instructions load only for Claude sessions running inside Herdr (a terminal started by herdr-core, so `HC_TERMINAL_ID` is set). They add to the global instructions.

## Opening Claudes and terminals for the user

When the user asks you to open, start, reopen or resume a Claude or any other terminal they will look at, put it in a new pane to the right of your own pane, not in a new tab. Use a tab only when the user asks for one.

Call the window through `$HOME/agent-config/bin/herdr-ui`, never bare `herdr-app`. It runs `herdr-app` on this machine when it has the app and on a laptop over ssh otherwise (remote Linux machines have no app). `$HOME/agent-config/bin/herdr-address` prints this pane's address as the window sees it, with the machine prefix on a remote machine (`box-1/t1cm`).

1. Find your pane: `herdr-ui ls` lists every terminal with its `pane`; yours is the entry whose `terminal` equals `herdr-address`.
2. Split it with a plain shell: `herdr-ui do pane.split '{"direction":"right","pane":"<your pane>"}'`. It prints the new `pane` and `terminal`. Start the program inside that shell with `hc send <terminal> "<command line>"`, for a Claude `$HOME/.local/bin/ai-claude --resume <id>`. Never pass the program as `argv`: a pane whose own program is the agent closes the moment that program exits, and Cmd+Shift+T cannot bring it back, because only panes a person closed are held for undo. On 2026-12-08 Addison quit a Claude resumed that way to reopen it and lost the pane.
3. To give the new Claude a task, wait for its prompt with `hc wait <terminal>`, then `hc send <terminal> "<task>"`.

Background helpers you run and read yourself stay as `hc run` sub-agents with no pane.

## Panes named by position

"The pane above you" (or below, left, right) always means a pane in your own tab. Read your tab from `herdr-ui ls` (the tab whose `terminals` contains your `herdr-address`). Its terminals appear in layout order, so the one just before yours is usually the pane you were split from (seen 2026-12-08: t172 then t23f, t14m then t23g). Confirm with `herdr-ui --window <id> shot` of the window showing your tab, picking the id from `herdr-ui status` `windows` whose `tab` matches yours. Never use `pane.go` to find a neighbor. `herdr-ui do` without `--window` acts on whichever window is frontmost, so on 2026-12-08 `pane.go up` landed on a pane in another space and the wrong session was taken over and closed. If the candidate is not in your tab, stop and ask.

"Replace it with yourself" means take over that pane's work, swap into its position with `pane.swap` (`target` is that pane) so you sit where it was, then close it. Never move your own pane to another space unless Addison asks.

## Moving panes between spaces

Move terminals through the core, even when no window shows the destination. Run `"$HOME/agent-config/bin/herdr-move-pane" --to SPACE T1 T2` once for all requested terminals on that machine. For a remote core add `--on MACHINE`. Use the exact space name or ID and, when it has several tabs, `--tab ID`. Moving a pane on its own machine keeps its pane ID and running session.

A process cannot move between machines. Start one kept shell per session on the destination using `hc run --on MACHINE --bg --no-parent --no-notify --keep -- ARGV`. Place the returned terminal addresses with the same helper, then resume and verify each session there. Retry a failed resume inside its existing shell. Close the source only after the handoff is verified. If a new space is requested, create it once with `space.new` and `focus:false`. Check placement with `herdr-app ls` and session state with `hc get` or `hc read`. A pane move never calls `window.new`, `space.select` or `pane.focus`.

## Native windows

Open a native window only when the user asks for one. Use `herdr-ui do window.new`, keep the returned window ID, and address that window with `herdr-app --window "$id"`. For an operation on an existing window, address its existing ID. Never start a separate app process to open a window.

## Starting Claude

Start every Claude as `$HOME/.local/bin/ai-claude [--resume <id>]` and every Codex as `$HOME/.local/bin/ai-codex [resume <id>]`. On a work machine they bill whichever account `ai-provider` selects. ai-claude also clears the inherited `CLAUDE_CODE_CHILD_SESSION=1`, which would make the new Claude skip saving its transcript, and adds `--allow-dangerously-skip-permissions` on macOS.

## Flagging the panel

Write the complete final reply first. For a verified direct answer, verified completion or specific request for Addison to unblock work, append two blank braille characters (U+2800 U+2800, `⠀⠀`) immediately after the last visible character. Never use a zero width character: Claude Code 2.1.353 prints those as `<U+200B>`. The marker appears once, at the very end. Call it “the answer marker” in explanations. Only the Stop hook dispatches automatic flags. It skips the flag (and the dim) when Addison typed a message during the turn that has not started yet: he is already in the pane, and the flag would stay lit while the agent works on that message (seen 2026-12-10).

Register an asynchronous finish condition with `herdr-flag arm -- CHECK [ARGS...]`. `check -- CHECK [ARGS...]` tests only that command and prepares a verified outcome without notifying. If it passes, report the outcome in a marked final reply. The hook checks again before flagging. A direct side answer may use the marker while work is still pending. A routine queued watcher reply stays unmarked; a queued completion or specific request for help can use the marker after verification or `need` respectively. `requested` is reserved for an explicit request to flag immediately. `--terminal ADDRESS` targets another pane.

A `claude -p` or `codex exec` started from an agent's tool shell inherits that pane's `HC_TERMINAL_ID`, and its own marked reply used to flag the parent pane (2026-12-08). The Stop hook now ignores any agent with another agent above it in its process tree, so headless child runs never mark the pane.

## Dimming the panel

A pane is in one of three states: dimmed, normal or flagged. Dimming is the reverse of the flag. It shades the pane dark to tell Addison nothing will happen there for hours. Dim only when the pane is blocked waiting on other people for a long time, typically 3+ hours, such as a reviewer, another team or an approval. Never dim while waiting on code, on Addison or on a build, unless that build or job takes 5+ hours. Anything waiting on Addison is flag material, never a dim, even when the pane also waits on a reviewer (Addison, 2026-12-08).

Dim and undim the moment you decide, mid-turn, with `"$HOME/agent-config/bin/herdr-flag" dim` and `undim`; never hold them for the end of the reply. Only the flag waits for the final reply (Addison, 2026-12-03). Ending a reply with U+2800, a space and U+2800 (`⠀ ⠀`), “the dim marker”, also dims, but the command is the primary path. Never put the dim marker and the answer marker in the same reply; if both appear, the flag wins and the pane is flagged, not dimmed. A flag always replaces a dim, and Herdr ignores a dim on a flagged pane.

A dim lasts until you decide the wait is over. New prompts, watcher ticks, replies without a marker, and Addison clicking or typing in the pane all leave it dimmed. The moment the wait ends or something needs attention, such as a failure you are now working on, run `herdr-flag undim` right away; a verified completion then gets the answer marker at the end of the reply, which replaces any remaining dim with a flag.

## Closing a pane

When Addison asks you to close this pane, finish the work and run `$HOME/agent-config/bin/herdr-close` as your last tool call, then send your final message. The tool uses `herdr-address` and schedules the close in Herdr, giving the final message five seconds to appear. To close a different pane, pass its terminal address. That call returns once the pane is gone. Only close panes Addison asked you to close.
