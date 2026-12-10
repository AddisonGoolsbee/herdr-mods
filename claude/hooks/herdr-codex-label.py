#!/usr/bin/python3 -I
import json
import os
import subprocess
import sys

term = os.environ.get("HC_TERMINAL_ID")
if not term:
    sys.exit(0)
data = json.load(sys.stdin)
if data.get("agent_id"):
    sys.exit(0)


def parent(pid):
    try:
        stat = open(f"/proc/{pid}/stat").read()
    except OSError:
        return None
    return int(stat[stat.rindex(")") + 2:].split()[1]), stat[stat.index("(") + 1:stat.rindex(")")]


# Only the Codex that owns the terminal labels it, not one started by a Claude or another Codex in that terminal.
codexes, pid, prev, claude = 0, os.getppid(), "", False
while pid > 1:
    info = parent(pid)
    if not info:
        break
    pid, comm = info
    claude |= comm == "claude"
    codexes += comm == "codex" and prev != "codex"
    prev = comm
if claude or codexes != 1:
    sys.exit(0)
if data["hook_event_name"] == "SessionEnd":
    labels = ["codex.session="]
else:
    labels = [f"codex.session={data['session_id']}"]
subprocess.run(["hc", "label", term, *labels], stdout=subprocess.DEVNULL)
