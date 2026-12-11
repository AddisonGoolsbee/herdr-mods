#!/usr/bin/env python3
import glob, json, os, re, subprocess, sys

HOME = os.path.expanduser("~")
HC_SEND = re.compile(r"^<hc from=\"[^\"]*\">(.*)</hc>$", re.S)


def run(*cmd):
    return subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True, check=True).stdout


def children():
    kids = {}
    for line in run("ps", "-A", "-o", "pid=", "-o", "ppid=").splitlines():
        pid, ppid = map(int, line.split())
        kids.setdefault(ppid, []).append(pid)
    return kids


def session_for(pid, kids):
    queue = [pid]
    while queue:
        p = queue.pop(0)
        f = "{}/.claude/sessions/{}.json".format(HOME, p)
        if os.path.exists(f):
            return json.load(open(f))
        queue += kids.get(p, [])
    return None


def text_of(content):
    if isinstance(content, str):
        return content
    return " ".join(c.get("text", "") for c in content if isinstance(c, dict) and c.get("type") == "text")


def prompts(session_id):
    paths = glob.glob("{}/.claude/projects/*/{}.jsonl".format(HOME, session_id))
    if not paths:
        return []
    out = []
    for line in open(paths[0]):
        try:
            e = json.loads(line)
        except ValueError:
            continue
        if e.get("type") != "user" or e.get("isMeta") or e.get("isSidechain"):
            continue
        t = text_of(e.get("message", {}).get("content", "")).strip()
        m = HC_SEND.match(t)
        if m:
            t = m.group(1).strip()
        if not t or t.startswith(("<", "This session is being continued", "IMPORTANT:")) or "tool_use_id" in t:
            continue
        out.append(t[:400])
    return out


def describe(terminal, kids):
    info = json.loads(run("hc", "get", terminal, "--json"))
    sess = session_for(info["pid"], kids)
    return {
        "cwd": info["cwd"],
        "name": sess.get("name") if sess else None,
        "user_named": bool(sess and sess.get("nameSource") == "user"),
        "prompts": prompts(sess["sessionId"]) if sess else [],
    }


if __name__ == "__main__":
    kids = children()
    json.dump({t: describe(t, kids) for t in sys.argv[1:]}, sys.stdout)
