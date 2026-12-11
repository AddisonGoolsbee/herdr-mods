#!/usr/bin/env python3
import json, os, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
from rename import rename

SELF = os.environ.get("HC_TERMINAL_ID")
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 ._\-]{0,29}$")
SYSTEM = """You name Claude Code sessions shown as panes in a terminal multiplexer. Reply with only the name: one to three words saying what the work is, the shorter the better. Lowercase, except acronyms and version numbers. No quotes and no punctuation other than . and -.
Examples of good names: ios CI, xcode 27.1, promo, nintendo switch, triple review, flaky tests, disk cleanup."""


def machine_of(address):
    return address.split("/", 1)[0] if "/" in address else None


def describe(machine, addresses):
    ids = [a.split("/", 1)[1] if machine else a for a in addresses]
    on = ["--on", machine] if machine else []
    script = 'PATH="$HOME/.local/bin:$PATH" exec /usr/bin/python3 -I "$HOME/agent-config/skills/name-claudes/sessions.py" "$@"'
    r = subprocess.run(["hc", "exec", *on, "sh", "-c", script, "_", *ids], capture_output=True, text=True, timeout=90)
    if r.returncode:
        return None, f"{machine or 'this machine'} unreachable: {(r.stderr or r.stdout).strip()[-200:]}"
    got = json.loads(r.stdout)
    return {a: got[i] for a, i in zip(addresses, ids)}, None


def candidates():
    world = json.loads(subprocess.run(["herdr-app", "ls"], capture_output=True, text=True, check=True).stdout)
    by_machine = {}
    for s in world["spaces"]:
        for tab in s["tabs"]:
            for t in tab["terminals"]:
                if t["app"] == "claude-code" and t["terminal"] != SELF:
                    by_machine.setdefault(machine_of(t["terminal"]), []).append(t["terminal"])
    found, errors = [], []
    with ThreadPoolExecutor(max_workers=8) as pool:
        for info, err in pool.map(lambda kv: describe(*kv), by_machine.items()):
            if err:
                errors.append(err)
                continue
            found += [{"terminal": a, **d} for a, d in info.items() if not d["user_named"] and d["prompts"]]
    return found, errors


def pick_name(c):
    screen = subprocess.run(["hc", "read", c["terminal"]], capture_output=True, text=True, timeout=60).stdout
    ps = c["prompts"][:3] + c["prompts"][3:][-3:]
    context = "Working directory: {}\n\nUser prompts:\n{}\n\nEnd of its screen:\n{}".format(
        c["cwd"], "\n---\n".join(ps), "\n".join(screen.splitlines()[-40:])[-4000:])
    r = subprocess.run(
        ["env", "-u", "CLAUDE_CODE_CHILD_SESSION", "claude", "-p", "--bare", "--model", "haiku", "--no-session-persistence",
         "--tools", "", "--system-prompt", SYSTEM, context],
        capture_output=True, text=True, timeout=120, cwd=tempfile.gettempdir())
    name = (r.stdout.strip().splitlines() or [""])[0].strip().strip("\"'`")
    if r.returncode or not NAME.match(name) or len(name.split()) > 3:
        return None, f"{c['terminal']}: no usable name from haiku ({(name or r.stderr.strip())[:80]!r})"
    return name, None


def main():
    found, warnings = candidates()
    renamed, skipped = [], []
    with ThreadPoolExecutor(max_workers=8) as pool:
        picks = list(pool.map(pick_name, found))
        plan = []
        for c, (name, err) in zip(found, picks):
            if err:
                warnings.append(err)
            else:
                plan.append({"terminal": c["terminal"], "name": name, "old": c["name"]})
        for p, line in zip(plan, pool.map(rename, plan)):
            if line.endswith(f"named {p['name']}"):
                renamed.append(f"{p['terminal']} {p['old']} -> {p['name']}")
            elif "unsent text" in line:
                skipped.append(line)
            else:
                warnings.append(line)
    for line in renamed + skipped + warnings:
        print(line)
    run = os.environ.get("HCRON_RUN")
    if not run:
        return
    for w in warnings:
        subprocess.run(["hcron", "warn", run, w])
    if renamed:
        status, summary = "ok", "named " + "; ".join(renamed)
    elif found and not skipped:
        status, summary = "fail", "named nothing"
    else:
        status, summary = "skip", "; ".join(skipped) or "no unnamed Claudes"
    subprocess.run(["hcron", "done", run, status, summary])


if __name__ == "__main__":
    main()
