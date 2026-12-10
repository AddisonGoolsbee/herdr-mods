#!/usr/bin/python3 -I
"""Resume a paused session in Herdr from its agent-resume link (Hammerspoon passes the query as JSON).

The session reopens on the machine it was paused on: in a new pane on the right of its old tab
when its space still exists, otherwise in a new space on that machine.
"""
import json
import os
import socket
import subprocess
import sys

HOME = os.path.expanduser("~")
HERDR = os.path.join(HOME, ".local/bin/herdr-app")
CLAUDE = 'cd "$0" && exec "$HOME/.local/bin/ai-claude" {} "$@"'


def do(*args):
    out = subprocess.run([HERDR, *args], capture_output=True, text=True)
    reply = json.loads(out.stdout or "{}")
    if out.returncode or "error" in reply:
        sys.exit(f"herdr-app {args[0]} {args[1] if len(args) > 1 else ''}: {reply.get('error') or out.stderr.strip()}")
    return reply


def command(p):
    if p["agent"] == "codex":
        return ["zsh", "-c", 'cd "$0" && exec "$HOME/.local/bin/ai-codex" resume "$@"', p["cwd"], p["id"]]
    flag = "--dangerously-skip-permissions" if p.get("bypass") else "--allow-dangerously-skip-permissions"
    config = [f"CLAUDE_CONFIG_DIR={p['config']}"] if p.get("config") else []
    return ["/usr/bin/env", *config, "zsh", "-c", CLAUDE.format(flag), p["cwd"], "--resume", p["id"]]


def this_machine():
    me = socket.gethostname().split(".")[0]
    return next(h["herdr"] for h in json.load(open(os.path.join(HOME, "agent-config/hosts.json")))["hosts"] if h.get("hostname") == me)


def main():
    p = json.loads(sys.argv[1])
    remote = p["machine"] != this_machine()
    qualify = (lambda i: f"{p['machine']}/{i}") if remote else (lambda i: i)
    argv = command(p)
    spaces = do("ls")["spaces"]
    space = next((s for s in spaces if p.get("space") and s["id"] == qualify(p["space"])), None)
    if space is None:
        new = do("do", "space.new", json.dumps({"name": p.get("title") or "", "machine": p["machine"] if remote else "", "folder": p["cwd"], "argv": argv}))
    else:
        tab = next((t for t in space["tabs"] if p.get("tab") and t["id"] == qualify(p["tab"])), None) or next(t for t in space["tabs"] if t["active"])
        do("do", "space.select", json.dumps({"id": space["id"]}))
        do("do", "tab.select", json.dumps({"id": tab["id"]}))
        if tab["terminals"]:
            new = do("do", "pane.split", json.dumps({"direction": "right", "pane": tab["terminals"][-1]["pane"], "full": True, "argv": argv}))
        else:
            new = do("do", "tab.new", json.dumps({"space": space["id"], "folder": p["cwd"], "argv": argv}))
    do("do", "pane.focus", json.dumps({"terminal": new["terminal"]}))
    print(f"resumed {p['agent']} {p['id'][:8]} on {p['machine']} in {new['terminal']}")


main()
