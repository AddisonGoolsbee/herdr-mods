#!/usr/bin/env python3
import fcntl, json, os, subprocess, sys, tempfile, time

os.environ.pop("HC_TERMINAL_ID", None)
HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
import sessions
from name import pick_name
from rename import rename


def get(term):
    return json.loads(subprocess.run(["hc", "get", term, "--json"], capture_output=True, text=True, check=True).stdout)


def idle(term):
    for _ in range(60):
        info = get(term)
        if (info.get("status") or {}).get("state") in ("idle", "done"):
            return info
        time.sleep(0.5)
    return None


def main(term, session_id):
    lock = open(os.path.join(tempfile.gettempdir(), f"name-one-{term}.lock"), "w")
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return
    info = idle(term)
    if not info or info["labels"].get("claude.session") != session_id:
        return
    sess = sessions.session_for(info["pid"], sessions.children())
    if not sess or sess.get("nameSource") == "user":
        return
    ps = sessions.prompts(sess["sessionId"])
    if not ps:
        return
    name, err = pick_name({"terminal": term, "cwd": info["cwd"], "prompts": ps})
    if err:
        print(err, file=sys.stderr)
        return
    if idle(term):
        print(rename({"terminal": term, "name": name}))


if __name__ == "__main__":
    main(*sys.argv[1:3])
