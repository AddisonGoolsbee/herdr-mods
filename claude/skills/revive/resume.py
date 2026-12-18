#!/usr/bin/env python3
import datetime
import glob
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import time
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

PROJECTS = os.path.expanduser("~/.claude/projects")
TITLE_RE = re.compile(r"^\S+\s+(.*) \(([^()]+)\)$")
CWD_RE = re.compile(r'"cwd":"([^"]*)"')
RESTORED_RE = re.compile(r"Session Contents Restored on (\w{3}\s\d+,\s\d{4}\sat\s\d+:\d\d\s[AP]M)")
SHELL_NOISE = ("Last login", "Session Contents Restored", "The directory")
PROMPT_RE = re.compile(r"^\S+:\S*[$%#] ")
FOOTER_RE = re.compile(r"for ((?:\d+h )?(?:\d+m )?\d+s) · done (\d{1,2}:\d\d [AP]M)")
LAUNCH_RE = re.compile(r"--resume\s*([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\s*$")
HERDR_CLAUDE = "$HOME/.local/bin/ai-claude"
HERDR_CODEX = "$HOME/.local/bin/ai-codex"
CODEX_SESSIONS = os.path.expanduser(os.path.join(os.environ.get("CODEX_HOME", "~/.codex"), "sessions"))
REQUESTED_RE = re.compile(r'"requestedModel":"([^"]+)"')
TURN_RE = re.compile(r'"subtype":"turn_duration","durationMs":(\d+),.*?"timestamp":"([^"]+)"')
STARTUP_WINDOW = 120
SETTLE_WINDOW = 30
DEATH_WINDOW = 300


def osa(script):
    return subprocess.run(["osascript", "-e", script], capture_output=True, text=True, check=True).stdout


def find_session(uid):
    return f'''repeat with w in windows
repeat with t in tabs of w
repeat with s in sessions of t
if unique id of s is "{uid}" then'''


END_FIND = "end if\nend repeat\nend repeat\nend repeat"


def list_panes():
    out = osa('''tell application "iTerm2"
set sep to (ASCII character 9)
set out to ""
repeat with w in windows
repeat with t in tabs of w
repeat with s in sessions of t
tell s to set out to out & (unique id of s) & sep & (variable named "creationTimeString") & sep & (name of s) & linefeed
end repeat
end repeat
end repeat
return out
end tell''')
    return [tuple(r.split("\t", 2)) for r in out.strip().splitlines()]


def pane_contents(uid):
    return osa(f'tell application "iTerm2"\n{find_session(uid)}\nreturn contents of s\n{END_FIND}\nend tell')


def launched(text):
    cut = text.rfind("Session Contents Restored")
    m = LAUNCH_RE.search(re.sub(r"\s*\n", "", text[:cut])) if cut > 0 else None
    return m and m.group(1)


def herdr_terminals():
    if not shutil.which("hc"):
        return []
    def hc(*args):
        return json.loads(subprocess.run(["hc", *args, "--json"], capture_output=True, text=True, check=True).stdout)
    # Right after herdr-core starts, a kept terminal is listed before its replacement shell is running.
    deadline = time.time() + SETTLE_WINDOW
    while True:
        with ThreadPoolExecutor() as ex:
            terms = list(ex.map(lambda t: hc("get", t["address"]), [t for t in hc("ls")["terminals"] if "/" not in t["address"]]))
        if all(t.get("foreground") for t in terms) or time.time() > deadline:
            return terms
        time.sleep(0.5)


def encode(path):
    return re.sub(r"[^A-Za-z0-9]", "-", path)


def scan(f):
    project = os.path.basename(os.path.dirname(f))
    cwd = None
    cost = None
    found = set()
    turns = set()
    with open(f, errors="replace") as fh:
        for line in fh:
            if cwd is None:
                for c in CWD_RE.findall(line):
                    if encode(c) == project:
                        cwd = c
                        break
            if '"turn_duration"' in line:
                m = TURN_RE.search(line)
                if m:
                    t = datetime.datetime.fromisoformat(m.group(2).replace("Z", "+00:00")).astimezone()
                    turns.add((int(m.group(1)) // 1000, t.strftime("%-I:%M %p")))
            if line.startswith('{"type":"cost-state"'):
                cost = line
            if '-title"' in line:
                try:
                    d = json.loads(line)
                except ValueError:
                    continue
                t = d.get("customTitle") or d.get("aiTitle")
                if t:
                    found.add(t.strip())
    start = end = None
    if cost:
        d = json.loads(cost)
        if d.get("startTime") and d.get("totalDuration") is not None:
            start = d["startTime"] / 1000
            end = start + d["totalDuration"] / 1000
    return {"sid": os.path.basename(f)[:-6], "file": f, "cwd": cwd, "start": start, "end": end, "turns": turns}, found


def index():
    entries, titles = [], {}
    with ProcessPoolExecutor() as ex:
        for entry, found in ex.map(scan, glob.glob(f"{PROJECTS}/*/*.jsonl"), chunksize=8):
            entries.append(entry)
            for t in found:
                titles.setdefault(t, []).append(entry)
    return entries, titles


def segments(text):
    out = []
    for line in text.splitlines():
        if PROMPT_RE.match(line):
            continue
        for seg in re.split(r"\s{2,}|[─│▎⏺❯✻✔⎿]", line):
            seg = seg.strip()
            if len(seg) >= 20 and not seg.startswith(SHELL_NOISE):
                out.append(json.dumps(seg, ensure_ascii=False)[1:-1])
    return list(dict.fromkeys(out))


def score_file(args):
    f, pane_segs = args
    prim = {u: set() for u in pane_segs}
    every = {u: set() for u in pane_segs}
    with open(f, errors="replace") as fh:
        for line in fh:
            tool_result = '"tool_result"' in line
            for u, ss in pane_segs.items():
                for s in ss:
                    if s in line:
                        every[u].add(s)
                        if not tool_result:
                            prim[u].add(s)
    return f, {u: (len(prim[u]), len(every[u])) for u in pane_segs}


def text_scores(entries, pane_segs):
    scores = {u: {} for u in pane_segs}
    if not pane_segs:
        return scores
    with ProcessPoolExecutor() as ex:
        for f, sc in ex.map(score_file, [(e["file"], pane_segs) for e in entries], chunksize=4):
            for u, v in sc.items():
                if v[1]:
                    scores[u][f] = v
    return scores


def pick_by_text(cands, scores):
    ranked = sorted(((scores.get(c["file"], (0, 0)), c) for c in cands), key=lambda x: x[0], reverse=True)
    if not ranked or ranked[0][0][0] == 0:
        return None, None
    if len(ranked) > 1 and ranked[1][0] == ranked[0][0]:
        return None, "ambiguous: " + ", ".join(c["sid"] for s, c in ranked if s == ranked[0][0])
    return ranked[0][1], f"text {ranked[0][0][0]} segments"


def footer(text):
    hits = FOOTER_RE.findall(text)
    if not hits:
        return None
    dur, done = hits[-1]
    secs = sum(int(n) * {"h": 3600, "m": 60, "s": 1}[u] for n, u in re.findall(r"(\d+)([hms])", dur))
    return secs, done, f"{dur} done {done}"


def pick_by_footer(cands, foot):
    if not foot:
        return None
    secs, done, _ = foot
    hits = [c for c in cands if any(abs(s - secs) <= 1 and t == done for s, t in c["turns"])]
    return hits[0] if len(hits) == 1 else None


def pick_by_startup(cands, entries, created, restored):
    if not created or not restored:
        return None
    ends = [e["end"] for e in entries if e["end"] and e["end"] <= restored + 60]
    if not ends:
        return None
    death = max(ends)
    hits = [c for c in cands if c["start"] and created <= c["start"] <= created + STARTUP_WINDOW and c["end"] >= death - DEATH_WINDOW]
    return hits[0] if len(hits) == 1 else None


def running_sessions(herdr):
    procs = {}
    for row in subprocess.run(["ps", "-A", "-o", "pid=", "-o", "ppid=", "-o", "comm="], capture_output=True, text=True).stdout.splitlines():
        pid, ppid, comm = row.split(None, 2)
        procs[int(pid)] = (int(ppid), os.path.basename(comm))
    roots = {t.get("pid"): t["address"] for t in herdr}
    configs = {os.path.expanduser("~/.claude")} | {t["labels"]["claude.config"] for t in herdr if t["labels"].get("claude.config")}
    live = {}
    for f in [f for c in configs for f in glob.glob(f"{c}/sessions/*.json")]:
        try:
            d = json.load(open(f))
        except ValueError:
            continue
        pid = d["pid"]
        if procs.get(pid, (0, ""))[1] != "claude":
            continue
        home = None
        while pid in procs and home is None:
            home = roots.get(pid)
            pid = procs[pid][0]
        live.setdefault(d["sessionId"], []).append((d["pid"], home))
    return live


def codex_meta(sid):
    files = glob.glob(f"{CODEX_SESSIONS}/*/*/*/rollout-*-{sid}.jsonl")
    if len(files) != 1:
        return None, None
    with open(files[0]) as fh:
        meta = json.loads(fh.readline())["payload"]
    return meta["cwd"], meta.get("model_provider")


def session_model(t):
    last = None
    with open(t["file"], errors="replace") as fh:
        for line in fh:
            if '"requestedModel"' in line and '"isSidechain":true' not in line:
                m = REQUESTED_RE.search(line)
                if m:
                    last = m.group(1)
    try:
        default = json.load(open(os.path.join(t.get("config") or os.path.expanduser("~/.claude"), "settings.json"))).get("model", "")
    except FileNotFoundError:
        default = ""
    # Transcripts drop the [1m] suffix, so naming the default model explicitly would lose its 1M context.
    return None if last is None or last == default.removesuffix("[1m]") else last


def local_ts(s, fmt):
    try:
        return time.mktime(datetime.datetime.strptime(s, fmt).timetuple())
    except ValueError:
        return None


def plan(iterm):
    with ThreadPoolExecutor() as ex:
        (entries, titles), herdr, panes = [f.result() for f in [ex.submit(index), ex.submit(herdr_terminals), ex.submit(list_panes if iterm else list)]]
    live = running_sessions(herdr)
    by_sid = {e["sid"]: e for e in entries}
    targets, skipped, pending = [], [], []
    for uid, created, name in panes:
        if name.endswith("(claude)"):
            skipped.append((name, "already running claude"))
            continue
        m = TITLE_RE.match(name)
        if not m:
            e = by_sid.get(launched(pane_contents(uid)))
            if e:
                targets.append({"uid": uid, "name": name, "title": name, "via": "launch command", **e})
            else:
                skipped.append((name, "no Claude title"))
            continue
        title = m.group(1).strip()
        cands = titles.get(title)
        if cands and len(cands) == 1:
            targets.append({"uid": uid, "name": name, "title": title, "via": "title", **cands[0]})
            continue
        text = pane_contents(uid)
        r = RESTORED_RE.search(text)
        pending.append({"uid": uid, "name": name, "title": title, "cands": cands or entries, "segs": segments(text), "footer": footer(text),
                        "created": local_ts(created, "%Y%m%d_%H%M%S"),
                        "restored": r and local_ts(re.sub(r"\s", " ", r.group(1)), "%b %d, %Y at %I:%M %p")})
    scores = text_scores(entries, {p["uid"]: p["segs"] for p in pending})
    for p in pending:
        c = pick_by_footer(p["cands"], p["footer"])
        if c:
            targets.append({"uid": p["uid"], "name": p["name"], "title": p["title"], "via": f"turn footer {p['footer'][2]}", **c})
            continue
        c, why = pick_by_text(p["cands"], scores[p["uid"]])
        if c is None and why is None:
            c = pick_by_startup(p["cands"], entries, p["created"], p["restored"])
            why = "started with the pane and ran until it died" if c else "no transcript matches the title, turn footer, screen text, or pane start time"
        if c is None:
            skipped.append((p["name"], why))
            continue
        targets.append({"uid": p["uid"], "name": p["name"], "title": p["title"], "via": why, **c})
    claimed = {}
    for t in targets:
        claimed.setdefault(t["sid"], []).append(t)
    final = []
    for t in targets:
        outside = [pid for pid, home in live.get(t["sid"], []) if home is None]
        if len(claimed[t["sid"]]) > 1:
            skipped.append((t["name"], f"ambiguous: {len(claimed[t['sid']])} panes match session {t['sid']}"))
        elif outside:
            skipped.append((t["name"], f"session {t['sid']} already running elsewhere (pid {outside[0]})"))
        else:
            final.append(t)
    for t in herdr:
        addr, sid = t["address"], t["labels"].get("claude.session")
        name = f"herdr {addr} ({t['labels'].get('where')})"
        homes = [home for _, home in live.get(sid, []) if home]
        codex = t["labels"].get("codex.session")
        if codex and not sid:
            cwd, provider = codex_meta(codex)
            if not t.get("foreground"):
                skipped.append((name, f"codex session {codex} not resumed, the terminal has no program yet"))
            elif codex in t["foreground"].get("argv", []):
                skipped.append((name, "already running codex"))
            elif t["foreground"]["pid"] != t["pid"]:
                skipped.append((name, f"codex session {codex} not resumed, the terminal is running {t['foreground']['name']}"))
            elif cwd is None:
                skipped.append((name, f"codex session {codex} has no transcript"))
            else:
                # A session moved here from another machine records that machine's folder.
                here = cwd if os.path.isdir(cwd) else t.get("cwd")
                final.append({"herdr": addr, "codex": True, "name": name, "title": name, "via": "herdr label", "sid": codex, "cwd": here, "provider": provider})
            continue
        if not sid:
            skipped.append((name, "no session label"))
        elif addr in homes:
            skipped.append((name, "already running claude"))
        elif homes:
            skipped.append((name, f"session {sid} already running in herdr {homes[0]}"))
        elif not t.get("foreground"):
            skipped.append((name, f"session {sid} not resumed, the terminal has no program yet"))
        elif t["foreground"]["pid"] != t["pid"]:
            skipped.append((name, f"session {sid} not resumed, the terminal is running {t['foreground']['name']}"))
        elif sid not in by_sid:
            skipped.append((name, f"session {sid} has no transcript"))
        else:
            final.append({"herdr": addr, "config": t["labels"].get("claude.config"), "ai_provider": t["labels"].get("claude.provider"), "name": name, "title": name, "via": "herdr label", **by_sid[sid]})
    ready = []
    for t in final:
        if not t["cwd"] or not os.path.isdir(t["cwd"]):
            skipped.append((t["name"], f"session {t['sid']} cwd missing: {t['cwd']}"))
        else:
            ready.append(t)
    return ready, herdr, skipped


def apply(targets, herdr):
    # hc wraps text sent from inside a Herdr terminal in <hc from=...> tags, which a shell cannot run.
    env = {k: v for k, v in os.environ.items() if k not in ("HC_TERMINAL_ID", "HC_SCOPE")}
    blocked = []
    launcher = os.path.expanduser("~/packages/claude-stable/claude")
    if sys.platform == "darwin" and os.path.isfile(launcher) and any(not t.get("codex") for t in targets):
        try:
            subprocess.run([launcher, "--refresh-only"], check=True)
        except (OSError, subprocess.CalledProcessError) as exc:
            print(f"Claude launcher preparation failed: {exc}", file=sys.stderr)
            blocked = [t for t in targets if not t.get("codex")]
            targets = [t for t in targets if t.get("codex")]
            if not targets:
                return blocked
    procs = []
    with ThreadPoolExecutor() as ex:
        models = dict(zip([t["sid"] for t in targets], ex.map(lambda t: None if t.get("codex") else session_model(t), targets)))
    for t in targets:
        if "herdr" in t:
            result = subprocess.run(["hc", "get", t["herdr"], "--json"], capture_output=True, text=True)
            pane = json.loads(result.stdout) if result.returncode == 0 else {}
            label = "codex.session" if t.get("codex") else "claude.session"
            if (not pane.get("pid") or (pane.get("foreground") or {}).get("pid") != pane["pid"]
                    or pane.get("labels", {}).get(label) != t["sid"]):
                print(f"SKIP\t{t['title']}\tpane changed before resume")
                continue
        cd = f"cd {shlex.quote(t['cwd'])} && "
        model = f"--model {shlex.quote(models[t['sid']])} " if models[t["sid"]] else ""
        if t.get("codex"):
            # Codex refuses to resume a thread under a different model provider than it started with.
            provider = f"-c model_provider={shlex.quote(json.dumps(t['provider']))} " if t["provider"] else ""
            argv = ["hc", "send", t["herdr"], f"{cd}{HERDR_CODEX} {provider}resume {t['sid']}"]
        elif "herdr" in t:
            config = f"CLAUDE_CONFIG_DIR={shlex.quote(t['config'])} " if t["config"] else ""
            provider = f"AI_PROVIDER={shlex.quote(t['ai_provider'])} " if t["ai_provider"] else ""
            argv = ["hc", "send", t["herdr"], f"{cd}{config}{provider}{HERDR_CLAUDE} {model}--resume {t['sid']}"]
        else:
            cmd = f"{cd}c {model}--resume {t['sid']}".replace("\\", "\\\\").replace('"', '\\"')
            argv = ["osascript", "-e", f'tell application "iTerm2"\n{find_session(t["uid"])}\ntell s to write text "{cmd}"\n{END_FIND}\nend tell']
        procs.append((t, subprocess.Popen(argv, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)))
    for t, p in procs:
        if p.wait():
            print(f"SEND FAILED\t{t['title']}\t{p.stderr.read().strip()}")
    deadline = time.time() + 30
    while True:
        names = {uid: name for uid, _, name in list_panes()} if any("uid" in t for t in targets) else {}
        live = running_sessions(herdr)
        def up(t):
            if t.get("codex"):
                result = subprocess.run(["hc", "get", t["herdr"], "--json"], capture_output=True, text=True)
                fg = (json.loads(result.stdout).get("foreground") or {}) if result.returncode == 0 else {}
                return t["sid"] in fg.get("argv", [])
            if "herdr" in t:
                return any(home == t["herdr"] for _, home in live.get(t["sid"], []))
            return names.get(t["uid"], "").endswith("(claude)")
        failed = [t for t in targets if not up(t)]
        if not failed or time.time() > deadline:
            return blocked + failed
        time.sleep(1)


def main():
    targets, herdr, skipped = plan("--iterm" in sys.argv)
    for t in targets:
        print(f"RESUME\t{t['title']}\t{t['sid']}\t{t['cwd']}\t{t['via']}")
    for name, why in skipped:
        print(f"SKIP\t{name}\t{why}")
    if "--apply" in sys.argv and targets:
        failed = apply(targets, herdr)
        print(f"\nresumed {len(targets) - len(failed)}/{len(targets)}")
        for t in failed:
            print(f"NOT RUNNING\t{t['title']}\t{t['sid']}")


if __name__ == "__main__":
    main()
