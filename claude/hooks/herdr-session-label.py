#!/usr/bin/python3 -I
import json
import os
import subprocess
import sys

term = os.environ.get("HC_TERMINAL_ID")
if not term:
    sys.exit(0)
data = json.load(sys.stdin)
if data["hook_event_name"] == "SessionEnd":
    if data.get("reason") not in ("prompt_input_exit", "logout"):
        sys.exit(0)
    labels = ["claude.session=", "claude.config=", "claude.provider="]
else:
    labels = [f"claude.session={data['session_id']}", f"claude.config={os.environ.get('CLAUDE_CONFIG_DIR', '')}",
              f"claude.provider={os.environ.get('AI_PROVIDER', '')}"]

# The AIM sandbox blocks exec of setuid binaries, and macOS /bin/ps is setuid root.
if sys.platform == "darwin":
    import ctypes

    libproc = ctypes.CDLL("/usr/lib/libproc.dylib")

    def parent(pid):
        buf = ctypes.create_string_buffer(136)
        if libproc.proc_pidinfo(pid, 3, 0, buf, 136) != 136:
            return None
        return int.from_bytes(buf.raw[16:20], "little"), buf.raw[48:64].split(b"\0")[0].decode()
else:
    def parent(pid):
        try:
            stat = open(f"/proc/{pid}/stat").read()
        except OSError:
            return None
        return int(stat[stat.rindex(")") + 2:].split()[1]), stat[stat.index("(") + 1:stat.rindex(")")]

claudes, pid, prev = 0, os.getppid(), ""
while pid > 1:
    info = parent(pid)
    if not info:
        break
    pid, comm = info
    if comm == "launcher":
        continue
    claudes += comm == "claude" and prev != "claude"
    prev = comm
# The claude-stable launcher runs the real claude as its child, with the AIM sandbox launcher between them,
# so each session is a run of claude processes.
# A claude started by another claude (claude -p in a Bash tool) shares the terminal but does not own it.
if claudes != 1:
    sys.exit(0)
subprocess.run(["hc", "label", term, *labels], stdout=subprocess.DEVNULL)
