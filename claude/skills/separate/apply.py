#!/usr/bin/env python3
import json, os, secrets, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor


def run(*cmd):
    return subprocess.run(cmd, capture_output=True, text=True, check=True).stdout


def herdr(cmd, **args):
    out = json.loads(run("herdr-app", "do", cmd, json.dumps(args)))
    if "error" in out:
        raise RuntimeError(f"{cmd} {args}: {out['error']}")
    return out


def world():
    return [s for s in json.loads(run("herdr-app", "ls"))["spaces"] if not s.get("machine")]


def locations():
    return {x["terminal"]: (s["id"], tab["id"]) for s in world() for tab in s["tabs"] for x in tab["terminals"]}


def pmap(fn, items):
    with ThreadPoolExecutor(max_workers=16) as pool:
        return list(pool.map(fn, items))


def poll(pending, done, nudge, limit=90):
    start = last = time.time()
    while pending and time.time() - start < limit:
        time.sleep(0.25)
        locs = locations()
        pending = {t for t in pending if not done(t, locs)}
        if pending and time.time() - last > 5:
            pmap(nudge, sorted(pending))
            last = time.time()
    return pending


def move_all(moves):
    spaces = world()
    targets, new = {}, set()
    for name in {m["space"] for m in moves}:
        match = [s for s in spaces if s["name"] == name]
        if match:
            tab = max(match[0]["tabs"], key=lambda t: len(t["terminals"]))
            targets[name] = (match[0]["id"], tab["id"])
        else:
            targets[name] = ("sp" + secrets.token_hex(16), "tb" + secrets.token_hex(16))
            new.add(name)
    locs = locations()
    dest = {m["terminal"]: targets[m["space"]] for m in moves if locs.get(m["terminal"]) != targets[m["space"]]}
    space_of = {m["terminal"]: m["space"] for m in moves}
    sources = {locs[t][0] for t in dest if t in locs}
    for t in set(space_of) - set(dest):
        print(f"{t} already in {space_of[t]}")

    park = lambda t: herdr("terminal.park", terminal=t)
    pmap(park, sorted(dest))
    stuck = poll(set(dest), lambda t, l: t not in l, park)

    label = lambda t: run("hc", "label", t, f"herdr.space={dest[t][0]}", f"herdr.tab={dest[t][1]}")
    ready = set(dest) - stuck
    pmap(label, sorted(ready))
    named = set()

    def landed(t, l):
        if l.get(t) != dest[t]:
            return False
        name = space_of[t]
        if name in new and name not in named:
            herdr("space.rename", id=dest[t][0], name=name)
            named.add(name)
        return True

    lost = poll(ready, landed, label)
    for t in sorted(dest):
        if t in stuck:
            print(f"{t} FAILED to park, still in place")
        elif t in lost:
            print(f"{t} FAILED to land in {space_of[t]}, parked with labels set")
        else:
            print(f"{t} -> {space_of[t]}")
    return sources, set(space_of.values())


def idle_shell(term):
    info = json.loads(run("hc", "get", term, "--json"))
    fg = info.get("foreground") or {}
    return info.get("status") is None and fg.get("pid") == info["pid"] and fg.get("name") in ("zsh", "bash", "sh", "fish")


def report_emptied(sources, targets):
    for s in world():
        if s["id"] in sources and s["name"] not in targets:
            terms = [x["terminal"] for tab in s["tabs"] for x in tab["terminals"]]
            if all(pmap(idle_shell, terms)):
                print(f"space {s['name']} left with only idle shells {terms}")


plan = json.load(open(sys.argv[1]))
for r in plan.get("space_renames", []):
    herdr("space.rename", id=r["id"], name=r["name"])
    print(f"space {r['id']} named {r['name']}")
if plan.get("moves"):
    report_emptied(*move_all(plan["moves"]))
herdr("agent.focus", terminal=os.environ["HC_TERMINAL_ID"])
print("focused this session")
