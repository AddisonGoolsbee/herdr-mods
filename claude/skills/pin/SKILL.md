---
name: pin
description: "Pin text or a link to the top of this Herdr pane, or unpin it. Use for 'pin this', 'pin the PR link', 'keep that at the top', 'unpin', /pin."
allowed-tools: Bash
---

Run `~/agent-config/bin/herdr-pin add "TEXT"`. It works from Claude and Codex, on any machine Herdr shows, and takes effect at once.

- `TEXT` is Markdown. Give links a short label: `[PR 412](https://github.com/o/r/pull/412)`. Bare URLs work too.
- With no text given, pin what the user means from the conversation: usually the link or answer you just gave. Keep it to a line or two and put each separate thing in its own pin.
- Newest goes on top. Pinning the same text again moves it up.
- `herdr-pin list` numbers the pins from the top, `herdr-pin rm N` unpins one, `herdr-pin clear` unpins all. To change a pin, `rm` it and `add` the new text.

The strip shows 5 lines and scrolls through the rest. Panes under 480 px tall hide it and keep the pins. Pins belong to the terminal: they survive a Herdr restart and a new conversation in the same pane. The user unpins with the × that shows on hover.

Say what you pinned in one short line. Don't pin anything the user didn't ask for.
