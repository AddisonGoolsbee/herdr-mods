#!/usr/bin/python3 -I
"""Move paused-session records from ~/config/<own layer>/paused into the Obsidian note.

Runs after every config-sync pass (shared post-sync) and right after a pause. It acts only
on the machine that has the vault; elsewhere records wait for that machine to sync them.
"""
import datetime
import glob
import json
import os
import urllib.parse

HOME = os.path.expanduser("~")
VAULT = os.path.join(HOME, "Documents/obsidian")
NOTE = os.path.join(VAULT, "Paused Claudes.md")
LINK_KEYS = ("agent", "id", "machine", "cwd", "title", "space", "tab", "terminal", "config", "bypass")


def line(r):
    from zoneinfo import ZoneInfo  # here, not at the top: the remote machines' python 3.7 has none and never gets this far
    day = datetime.datetime.fromtimestamp(r["at"], ZoneInfo("America/Los_Angeles"))
    query = urllib.parse.urlencode({k: r[k] for k in LINK_KEYS if r.get(k) not in (None, "", False)}, quote_via=urllib.parse.quote)
    return "- {}/{} {} [{}](hammerspoon://agent-resume?{}), {} on {}\n    - {}\n".format(
        day.month, day.day, r["title"] or "untitled", r["id"][:8], query, r["agent"], r["machine"], r["summary"])


def main():
    if not os.path.isdir(VAULT):
        return
    layer, = [l for l in open(os.path.join(HOME, "config/layers")).read().split() if l != "shared"]
    paths = glob.glob(os.path.join(HOME, "config", layer, "paused/*.json"))
    records = sorted(((json.load(open(p)), p) for p in paths), key=lambda rp: rp[0]["at"])
    for r, p in records:
        with open(NOTE, "a") as f:
            f.write(line(r))
        os.remove(p)
        print("noted {} in {}".format(r["id"][:8], NOTE))


main()
