#!/usr/bin/python3 -I
"""Record this session, then close its Herdr pane or stop the standalone agent.

The record goes to ~/config/<this machine's own layer>/paused/, which config-sync carries to that layer's machines.
note.py turns records into lines in the Obsidian note on the Mac that has the vault.
"""
import glob
import json
import os
import socket
import subprocess
import sys
import time

HOME = os.path.expanduser("~")
LAYER, = [l for l in open(os.path.join(HOME, "config/layers")).read().split() if l != "shared"]
RECORDS = os.path.join(HOME, "config", LAYER, "paused")
HERE = os.path.dirname(os.path.realpath(__file__))


def ps(field, pid):
    return subprocess.run(["ps", "-ww", "-o", field + "=", "-p", str(pid)], stdout=subprocess.PIPE, universal_newlines=True).stdout.strip()


def agent_process():
    pid = os.getppid()
    while pid > 1:
        name = os.path.basename(ps("comm", pid))
        if name in ("claude", "codex"):
            return name, pid
        pid = int(ps("ppid", pid) or 0)
    sys.exit("pause: no claude or codex process above this shell")


def machine():
    me = socket.gethostname().split(".")[0]
    for h in json.load(open(os.path.join(HOME, "agent-config/hosts.json")))["hosts"]:
        if h.get("hostname") == me and h.get("herdr"):
            return h["herdr"]
    sys.exit("pause: hosts.json has no herdr machine with hostname " + me)


def claude(pid):
    sid = os.environ["CLAUDE_CODE_SESSION_ID"]
    if int(os.environ["CLAUDE_PID"]) != pid:
        sys.exit("pause: CLAUDE_PID {} is not the nearest claude {}".format(os.environ["CLAUDE_PID"], pid))
    config = os.environ.get("CLAUDE_CONFIG_DIR", "")
    meta = json.load(open(os.path.join(config or os.path.join(HOME, ".claude"), "sessions", "{}.json".format(pid))))
    bypass = "--dangerously-skip-permissions" in ps("args", pid).split()
    return sid, meta.get("name") or "", meta["cwd"], {"config": config, "bypass": bypass}


def codex():
    sid = os.environ["CODEX_THREAD_ID"]
    rollout = glob.glob(os.path.join(HOME, ".codex/sessions/*/*/*/rollout-*-{}.jsonl".format(sid)))
    if len(rollout) != 1:
        sys.exit("pause: expected one codex rollout for {}, found {}".format(sid, len(rollout)))
    with open(rollout[0]) as f:
        cwd = json.loads(f.readline())["payload"]["cwd"]
    title = ""
    with open(os.path.join(HOME, ".codex/session_index.jsonl")) as f:
        for line in f:
            row = json.loads(line)
            if row.get("id") == sid:
                title = row.get("thread_name") or title
    return sid, title, cwd, {}


def herdr():
    term = os.environ.get("HC_TERMINAL_ID")
    if not term:
        return {}
    t = json.loads(subprocess.run(["hc", "get", term, "--json"], stdout=subprocess.PIPE, universal_newlines=True, check=True).stdout)
    labels = t.get("labels", {})
    return {"terminal": term, "space": labels.get("herdr.space", ""), "tab": labels.get("herdr.tab", ""), "where": labels.get("where", "")}


def main():
    summary = sys.argv[1]
    agent, pid = agent_process()
    sid, title, cwd, extra = claude(pid) if agent == "claude" else codex()
    at = int(time.time())
    record = {"agent": agent, "id": sid, "title": title, "cwd": cwd, "machine": machine(), "at": at, "summary": summary, **extra, **herdr()}
    os.makedirs(RECORDS, exist_ok=True)
    path = os.path.join(RECORDS, "{}-{}.json".format(sid, at))
    tmp = os.path.join(HOME, ".local/state", os.path.basename(path) + ".tmp")
    os.makedirs(os.path.dirname(tmp), exist_ok=True)
    with open(tmp, "w") as f:
        json.dump(record, f, indent=1)
    os.replace(tmp, path)
    print("recorded {}".format(path))
    subprocess.run([sys.executable, "-I", os.path.join(HERE, "note.py")], check=True)
    if "terminal" in record:
        subprocess.run([os.path.join(HOME, "agent-config/bin/herdr-close")], check=True)
        return
    print("stopping {} pid {} in 3s".format(agent, pid))
    subprocess.Popen(["sh", "-c", "sleep 3; kill -TERM {}".format(pid)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)


main()
