---
name: separate
description: "Sort Herdr Claudes into project spaces, rest to main, and name unnamed ones"
---

# Separate

Only works inside Herdr (`HC_TERMINAL_ID` set). Moves are reversible, so apply the plan without asking, then report it.

1. Inventory:
   ```bash
   python3 -I $HOME/agent-config/skills/name-claudes/inventory.py > "$(mktemp -d)/inv.json"
   ```
   It lists this machine's spaces (`auto_named` true means Herdr named it after a folder or repo, so nobody chose it) and every Claude, this one included (`self` true), with its session name, whether the user named it, status, cwd, and its first and last prompts. Run `hc read <terminal> | tail -60` when the prompts don't make a session's work clear.

2. Classify every Claude into one space, this session too (usually main), so it never stays behind alone in a leftover space:
   - A **project space** is for a sustained multi-session effort (iOS migration, promo, a long running investigation). Use a space for it only when it already exists with a chosen name (`auto_named` false), or at least 2 Claudes share the project. Reuse an existing project space's exact name.
   - Everything else goes to the general space: one-off tasks, single CR reviews, personal and random stuff, and a lone Claude on a big topic until a second one joins it. On a computer registered in ~/agent-config/hosts.json, use its display name (the name field on the entry matching hostname -s). On an unregistered computer, the general space is main.
   - Leave alone any Claude with no prompts yet. It just opened, and the user will place it.
   - New space names are short and lowercase, one or two words like the user's session names (`ios`, `promo`, `fastbuild`).

3. Run the `name-claudes` skill and let it finish before moving anything. Use the names it reports in place of the inventory's.

4. Write the plan and apply it:
   ```json
   {"moves": [{"terminal": "t1q", "space": "ios"}],
    "space_renames": []}
   ```
   ```bash
   python3 -I $HOME/agent-config/skills/separate/apply.py <plan.json>
   ```
   A move whose space name matches an existing space goes into that space's biggest tab. Any other name creates the space. Moves park the pane and relabel the terminal, and the terminal keeps running. All moves park at once and land together, with stragglers re-nudged every 5 s, so a full sort takes about 20 s. Never retry moves one at a time. A move that still fails is printed as FAILED and the rest go ahead. `space_renames` (`{"id", "name"}`) names an existing `auto_named` space that turns out to be a project, or renames a space when the user asks. They run before moves, so moves can target the new name. Spaces left with only idle shells are reported, never closed. The script ends by focusing this session in the current window, so the user lands in the space it ended up in.

5. Report a short table of space, then Claude names, and list the renames name-claudes skipped. Mention spaces left with only shells, but don't close them.
