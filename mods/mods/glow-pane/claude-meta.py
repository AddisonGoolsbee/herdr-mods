#!/usr/bin/env python3 -I
import fcntl
import glob
import json
import os
import re
import subprocess
import sys
import time

HOME = os.path.expanduser("~")
CACHE = f"{HOME}/.cache/herdr-claude-meta.json"
OUT = f"{HOME}/.cache/herdr-claude-meta.out.json"
COLOR = re.compile(rb'"type":"agent-color","agentColor":"([a-z]+)"')
CHUNK = 4 << 20
REMOTE = ["python3", "-I", "config/shared/herdr/mods/glow-pane/claude-meta.py", "--remote"]
REMOTE_TIMEOUT = 8


def last_color(data):
    found = COLOR.findall(data)
    return found[-1].decode() if found else None


def last_prompt(data):
    for line in reversed(data.splitlines()):
        if b'"type":"user"' not in line:
            continue
        try:
            d = json.loads(line)
        except ValueError:
            continue
        content = d.get("message", {}).get("content")
        typed = isinstance(content, str) or any(c.get("type") == "text" for c in content or [])
        if d.get("type") == "user" and typed and not d.get("isMeta"):
            return d.get("timestamp")
    return None


def scan_back(f, size):
    pos = size
    while pos > 0:
        start = max(0, pos - CHUNK)
        f.seek(start)
        color = last_color(f.read(pos - start + 200))
        if color:
            return color
        pos = start
    return None


def info_of(sid, cache):
    entry = cache.get(sid)
    path = entry["path"] if entry else next(iter(glob.glob(f"{HOME}/.claude*/projects/*/{sid}.jsonl")), None)
    if not path or not os.path.exists(path):
        return {}
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        if entry and entry["offset"] <= size and "prompt" in entry:
            f.seek(entry["offset"])
            data = f.read()
            color = last_color(data) or entry["color"]
            prompt = last_prompt(data) or entry["prompt"]
        else:
            color = scan_back(f, size)
            f.seek(max(0, size - CHUNK))
            prompt = last_prompt(f.read())
    cache[sid] = {"path": path, "offset": size, "color": color, "prompt": prompt}
    return cache[sid]


def terminal_of(pid):
    """The HC_TERMINAL_ID of a Claude process, or None."""
    if os.path.isdir("/proc"):
        try:
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                argv0 = f.read().split(b"\0")[0].decode()
            with open(f"/proc/{pid}/environ", "rb") as f:
                env = dict(v.split("=", 1) for v in f.read().decode(errors="replace").split("\0") if "=" in v)
        except OSError:
            return None
        return env.get("HC_TERMINAL_ID") if "claude" in argv0 else None
    return None


def local():
    sessions = {}
    for path in glob.glob(f"{HOME}/.claude*/sessions/*.json"):
        try:
            with open(path) as f:
                d = json.load(f)
            sessions[int(d["pid"])] = d
        except (OSError, ValueError, KeyError):
            continue
    out = {}
    if sessions:
        terminals = {}
        if os.path.isdir("/proc"):
            terminals = {pid: terminal_of(pid) for pid in sessions}
        else:
            ps = subprocess.run(["ps", "-E", "-ww", "-o", "pid=,command=", "-p", ",".join(map(str, sessions))], capture_output=True, text=True).stdout
            for line in ps.splitlines():
                pid, _, cmd = line.strip().partition(" ")
                found = re.findall(r"(?:^|\s)HC_TERMINAL_ID=(\S+)", cmd)
                if found and "claude" in cmd.split(" HC_TERMINAL_ID=")[0]:
                    terminals[int(pid)] = found[-1]
        try:
            with open(CACHE) as f:
                cache = json.load(f)
        except (OSError, ValueError):
            cache = {}
        for pid, terminal in terminals.items():
            if not terminal:
                continue
            s = sessions[pid]
            info = info_of(s["sessionId"], cache)
            color = info.get("color")
            out[terminal] = {
                "name": s.get("name") if s.get("nameSource") != "derived" else None,
                "color": None if color == "default" else color,
                "prompt": info.get("prompt"),
            }
        os.makedirs(os.path.dirname(CACHE), exist_ok=True)
        with open(CACHE + ".tmp", "w") as f:
            json.dump(cache, f)
        os.replace(CACHE + ".tmp", CACHE)
    return out


def main(machines):
    """Collects this machine's Claudes and, through hc, each named machine's, keyed machine/tNN.
    --remote prints this machine's alone, leaving its own Herdr's file alone."""
    if machines == ["--remote"]:
        print(json.dumps({"at": int(time.time() * 1000), "meta": local()}))
        return
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    lock = open(OUT + ".lock", "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        with open(OUT) as f:
            print(f.read())
        return
    runs = {m: subprocess.Popen(["hc", "exec", "--on", m, *REMOTE], stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True) for m in machines}
    out = local()
    deadline = time.time() + REMOTE_TIMEOUT
    for m, run in runs.items():
        try:
            stdout, _ = run.communicate(timeout=max(0, deadline - time.time()))
            meta = json.loads(stdout)["meta"]
        except (subprocess.TimeoutExpired, ValueError, KeyError):
            run.kill()
            continue
        out.update({f"{m}/{t}": v for t, v in meta.items()})
    result = json.dumps({"at": int(time.time() * 1000), "meta": out})
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT + ".tmp", "w") as f:
        f.write(result)
    os.replace(OUT + ".tmp", OUT)
    print(result)


main(sys.argv[1:])
