#!/usr/bin/env python3
import json, os, subprocess, sys

sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
from sessions import children, run, session_for, prompts

SELF = os.environ.get("HC_TERMINAL_ID")


def repo(cwd):
    r = subprocess.run(["git", "-C", cwd, "rev-parse", "--show-toplevel"], capture_output=True, text=True)
    return os.path.basename(r.stdout.strip()) if r.returncode == 0 else None


def main():
    world = json.loads(run("herdr-app", "ls"))
    kids = children()
    spaces, terminals = [], []
    for s in world["spaces"]:
        if s.get("machine"):
            continue
        cwds = [json.loads(run("hc", "get", x["terminal"], "--json"))["cwd"] for tab in s["tabs"] for x in tab["terminals"]]
        auto = {"~", os.path.basename(s["folder"] or "")} | {repo(c) for c in cwds} | {os.path.basename(c) for c in cwds}
        spaces.append({"id": s["id"], "name": s["name"], "auto_named": s["name"] in auto, "tabs": [{"id": t["id"], "name": t["name"], "count": len(t["terminals"])} for t in s["tabs"]]})
        for tab in s["tabs"]:
            for term in tab["terminals"]:
                if term["app"] != "claude-code":
                    continue
                info = json.loads(run("hc", "get", term["terminal"], "--json"))
                sess = session_for(info["pid"], kids)
                ps = prompts(sess["sessionId"]) if sess else []
                terminals.append({
                    "terminal": term["terminal"],
                    "self": term["terminal"] == SELF,
                    "pane": term["pane"],
                    "status": term["status"],
                    "space": s["name"],
                    "tab": tab["name"],
                    "space_id": s["id"],
                    "name": sess.get("name") if sess else None,
                    "user_named": bool(sess and sess.get("nameSource") == "user"),
                    "cwd": info["cwd"],
                    "first_prompts": ps[:3],
                    "last_prompts": ps[3:][-3:],
                })
    json.dump({"self": SELF, "spaces": spaces, "terminals": terminals}, sys.stdout, indent=1)


main()
