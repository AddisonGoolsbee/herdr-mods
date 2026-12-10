#!/usr/bin/env python3
import json, os, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor


def run(*cmd):
    return subprocess.run(cmd, capture_output=True, text=True, check=True).stdout


def rename(r):
    term, name = r["terminal"], r["name"]
    if term == os.environ.get("HC_TERMINAL_ID"):
        return f"{term} not renamed: it is this session"
    prompt = [l for l in run("hc", "read", term).splitlines() if l.startswith("❯")]
    if not prompt or prompt[-1].strip() != "❯":
        return f"{term} not renamed: unsent text in its prompt"
    keys = ["space" if c == " " else f"shift+{c.lower()}" if c.isupper() else c for c in f"/rename {name}"]
    run("hc", "keys", term, *keys, "enter")
    for _ in range(120):
        if json.loads(run("hc", "get", term, "--json"))["title"] == name:
            return f"{term} named {name}"
        time.sleep(0.25)
    return f"{term} rename sent, title not confirmed"


if __name__ == "__main__":
    renames = json.load(open(sys.argv[1]))["renames"]
    with ThreadPoolExecutor(max_workers=16) as pool:
        for line in pool.map(rename, renames):
            print(line)
