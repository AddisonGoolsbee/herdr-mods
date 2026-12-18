---
name: revive
description: "Resume dead Claude Code sessions in original Herdr panes; iTerm2 only if asked"
allowed-tools:
  - Bash(python3 -I $HOME/agent-config/skills/revive/resume.py*)
when_to_use: Use when the user's Claude sessions stopped and they want them back in the same panes. Examples: 'computer restarted, resume all my claudes', 'bring my claude panes back', 'restart the sessions', '/revive'. Add iTerm only for 'revive iterm', 'my iterm panes too'.
---

# Revive

Herdr is the default and the only target unless the user names iTerm. It also runs by itself at login (see Automatic), so a manual `/revive` is for what that run skipped, or for a Claude that died without a reboot.

## Herdr terminals

herdr-core keeps a terminal across a reboot but replaces its lost program with a shell (`keep`), and the screen and history are gone, so nothing on the terminal itself names the session. The hook `~/agent-config/hooks/herdr-session-label.py` records it instead:
- On SessionStart it sets the labels `claude.session=<session id>` and `claude.config=<CLAUDE_CONFIG_DIR>` on `$HC_TERMINAL_ID`. Labels survive in herdr-core. `claude.config` is absent for the default account and is `~/.claude-main` for a session started with `claude-main`. It also sets `claude.provider=<AI_PROVIDER>`, the billing a session was pinned to (`claude-team`, `ctf`, `claude-amzn` and `claude-personal` set it on work machines); it is absent for a session that follows the global `ai-provider`.
- On SessionEnd it removes all three when the user quit Claude (`/exit`, ctrl+c twice, ctrl+d twice, logout) and leaves them for every other end, including a signal at shutdown.
- A Claude started by another Claude in the same terminal (`claude -p` from a Bash tool) does not touch the labels.

The script reads every live terminal with `hc ls` and `hc get`. Any `hc` call starts herdr-core when it is down, and a kept terminal is listed for about a second before its replacement shell runs, so the script waits up to 30s until every terminal has a foreground program. A terminal with a label, no `claude` on that session under its pid, and its own shell in the foreground (`foreground.pid == pid`) gets `cd <cwd> && [CLAUDE_CONFIG_DIR=<config>] [AI_PROVIDER=<provider>] $HOME/.local/bin/ai-claude [--model <model>] --resume <id>` through `hc send`. `--model` is the last main-thread `requestedModel` in the transcript, left out when it equals the default `model` in that config's `settings.json`: transcripts drop the `[1m]` suffix, so naming the default would cut its 1M context (an explicitly chosen 200K Opus therefore revives as the 1M default). Without it, `--resume` starts on the default model, which turned revived Fable sessions into Opus (seen on Cloud 1, December 12, 2026). The cwd is a recorded cwd in the transcript that encodes to its project folder. The script drops `HC_TERMINAL_ID` and `HC_SCOPE` from the environment for that call, because `hc send` from inside a Herdr terminal can wrap the text in `<hc from="...">` tags, which a shell can't run.

Codex terminals carry `codex.session` from `~/agent-config/hooks/herdr-codex-label.py` (set on SessionStart, cleared on SessionEnd, which Codex skips when killed). A labeled terminal whose own shell is in the foreground gets `cd <cwd> && $HOME/.local/bin/ai-codex -c model_provider="<provider>" resume <id>`, with the cwd and provider from the rollout's first `session_meta` line under `~/.codex/sessions`. Codex refuses to resume a thread under another provider.

## Automatic

On a Mac with the stable Claude launcher, revive prepares it once before sending any pending Claude resumes. Its 30 second verification starts after preparation, so a slow repair gets time to finish. A preparation failure leaves Claude panes at the shell and still lets Codex sessions resume. Immediately before sending, revive checks that the terminal still has its own shell in front and the same session label.

LaunchAgent `com.adgoolsb.herdr-revive` (template in `~/config/shared/launchd`, log `~/Library/Logs/herdr-revive.log`) runs `resume.py --apply` once at login. Neither it nor the `herdr-boot` cron entry below runs when herdr-core restarts without a login or reboot.

The script only handles terminals on the machine it runs on (addresses without a `machine/` prefix), because it judges liveness from local `sessions/<pid>.json` files and local transcripts. On a dev desktop the `@reboot` crontab entry `~/agent-config/bin/herdr-boot` starts herdr-core and then revives that box's terminals (log `~/.local/state/herdr-boot.log`). To revive a remote machine by hand, run the script there: `ssh <host> python3 -I ~/agent-config/skills/revive/resume.py --apply`.

## iTerm (only with `--iterm`)

iTerm2 restores pane titles after a restart, and Claude sets each pane's title to the session title (for example "✳ ftms email (-zsh)"). The script matches that title to the `custom-title` / `ai-title` records in `~/.claude/projects/*/*.jsonl` and types `cd <cwd> && c --resume <id>` (`c` is the zshrc alias for `claude --allow-dangerously-skip-permissions`) into each pane with AppleScript `write text`.

Panes titled just "✳ Claude Code" usually ran `/clear`, which starts a new transcript with no title, so the title can't identify them. When a Claude-titled pane has no single title match, the script falls through three matchers and takes the first that answers:
0. **Turn footer.** The screen's last "✻ <verb> for 7m 40s · done 1:57 PM" line names a finished turn. The match is the one candidate transcript (the title's candidates when the title is shared, else all) with a `turn_duration` record whose `durationMs` is within 1s of that duration and whose timestamp, in local time, is that clock time. This resolves panes whose title is shared by several transcripts.
1. **Screen text.** iTerm restores only the visible screen (no scrollback). The script cuts it into segments of 20+ characters, JSON-escapes each one, and counts how many distinct segments each transcript contains. Assistant and user lines count first and lines with `"tool_result"` only break ties, because a later session that read another transcript holds its text in tool results. The winner must strictly beat the runner-up and have at least one primary hit.
2. **Pane start time.** This is for a screen that shows only the startup banner. A transcript's last `cost-state` record has `startTime` and `totalDuration`, written when the process exits, including at shutdown. The match is the one transcript that started within 120s of the pane's `creationTimeString` variable and ended within 300s of the latest `cost-state` end before the screen's "Session Contents Restored on ..." time (that is, it was still running when the panes died). `creationTimeString` resets on every iTerm restore, so this only works for panes created since the last restore.

A pane whose title is not Claude's (the user named the iTerm session, for example "seo (-zsh)") gets one matcher, **launch command**. Its screen must end, right before the last "Session Contents Restored" banner, with a shell line `... --resume <session id>`. A Claude that exited would have left a prompt after that line, so the command being last means the session was still in the foreground when the pane died.

If two iTerm panes pick the same session, both are skipped as ambiguous. A session may live in one iTerm pane and one Herdr terminal at once (the user has cloned iTerm tabs into Herdr). So a Claude running under a Herdr terminal does not block the iTerm pane, and one running outside Herdr does not block the Herdr terminal.

The `RESUME` line's last column says which matcher was used (`herdr label`, `title`, `turn footer ...`, `text N segments`, the start-time one, or `launch command`).

## Goal
Every Herdr terminal that was running a Claude session is running `claude` again on the right session and account, and every one it could not resume is listed with the reason. With `--iterm`, the same for iTerm panes.

## Steps

### 1. Resume
```bash
python3 -I $HOME/agent-config/skills/revive/resume.py --apply
```

Add `--iterm` only when the user asked for iTerm. Without `--apply` it only prints the plan. Run `--apply` directly, no confirmation needed. It skips terminals already running `claude` on their session (from `<config dir>/sessions/<pid>.json` with a live `claude` pid under the terminal's pid), so it only revives what is actually dead. It sends every command in parallel (one `hc send` or osascript each, so one failure prints `SEND FAILED` without blocking the rest), then polls each second, up to 30s, until every target Herdr terminal has a live `claude` on its session under its pid and every target iTerm pane's title ends in "(claude)".

**Success criteria**: output ends with `resumed N/N` and no `NOT RUNNING` lines, or there are no `RESUME` lines because nothing was dead.

### 2. Handle skips
Report `SKIP` lines that need the user, grouped:
- `no session label`: a shell, or a Claude that was quit on purpose, ignore it. The exception is a terminal whose Claude started before the label hook existed (2026-11-15) and has not restarted since. For those, the transcript's first timestamp falls shortly after the terminal's `created_ms`, and for sessions started later the `SessionStart` attachment whose stdout starts "# Herdr Claudes" does.
- `not resumed, the terminal is running <program>`: the label is there but something else holds the terminal. Say so.
- `not resumed, the terminal has no program yet`: herdr-core had not started its shell within 30s. Run it again.
- `has no transcript`: the session ran with transcript saving off (inherited `CLAUDE_CODE_CHILD_SESSION`). Say so.
- `cwd missing`: the directory is gone or not mounted (for example /Volumes/workspace). Say so. A Codex session whose recorded folder doesn't exist on this machine (one moved from a Mac with move-space) resumes in its terminal's own folder instead.
- Codex sessions started before the codex label hook (2026-12-08) have no `codex.session` label and show as `no session label`. Tie one to its terminal from evidence (an earlier `hc send <t> ... resume <id>`, the terminal's herdr-flag state text found in a rollout, matching creation times), resume it, and set the label with `hc label <t> codex.session=<id>`. On December 9, 2026 Cloud 1's t17j and t18j needed this.
- `ambiguous: <ids>` (iTerm): several transcripts tied on screen text, or several panes matched one session. Show the candidates with their transcript mtime, line count and last prompt (the `last-prompt` record), and ask which one. Do not guess.
- `no transcript matches the title, screen text, or pane start time` (iTerm): a "✳ Claude Code" pane no matcher placed. Investigate before reporting it. Dump the pane (`contents of s`), look at transcripts in its directory active after its `creationTimeString`, and if you find a new reliable signal, add it to `resume.py` and to this doc.
- `no Claude title` (iTerm): a plain shell, ignore it.

Ignore `already running claude`, `already running elsewhere` and `already running in herdr <t>`.

**Success criteria**: the user has the resumed count and every non-trivial skip with its reason.

## Rules
- Never resume a pane on a guessed session. Ambiguous stays skipped until the user picks.
- Target Herdr terminals by address and iTerm panes by `unique id`, never by window or tab index.
- Never call the iTerm path without `--iterm`: `tell application "iTerm2"` launches iTerm.
