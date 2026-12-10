import json
import subprocess
import sys


OUTLINE = {"width": 3, "color": "#f59e0b"}


def walk(node):
    yield node
    for child in node.get("children", ()):
        yield from walk(child)


def toggle(document, tab_id, pane_id):
    tab = next((t for s in document["spaces"] for t in s["tabs"] if t["id"] == tab_id), None)
    panes = {n["id"]: n for n in walk(tab["root"]) if n["type"] == "block"} if tab else {}
    pane = panes.get(pane_id)
    if pane is None:
        raise ValueError("The pane is no longer in this tab.")
    marks = tab.setdefault("importantPaneBorders", {})
    for closed in marks.keys() - panes.keys():
        del marks[closed]
    focus = pane.get("focus", {})
    if pane_id in marks:
        previous = marks.pop(pane_id)
        if "border" in previous:
            pane["border"] = previous["border"]
        else:
            pane.pop("border", None)
        if "focusedBorder" in previous:
            pane.setdefault("focus", {})["border"] = previous["focusedBorder"]
        if not marks:
            del tab["importantPaneBorders"]
    else:
        previous = marks[pane_id] = {}
        if "border" in pane:
            previous["border"] = pane["border"]
        if "border" in focus:
            previous["focusedBorder"] = focus.pop("border")
        pane["border"] = OUTLINE


class Conflict(Exception):
    pass


def call(core, method, params):
    core.stdin.write(json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}) + "\n")
    core.stdin.flush()
    for line in core.stdout:
        reply = json.loads(line)
        if reply.get("id") != 1:
            continue
        if "error" in reply:
            error = reply["error"]
            if error.get("data", {}).get("kind") == "conflict":
                raise Conflict()
            raise ValueError(error["message"])
        return reply["result"]
    raise ValueError("Herdr core disconnected.")


def main(tab, pane):
    target = {"name": "herdr-app"}
    if "/" in tab:
        machine, tab = tab.split("/", 1)
        pane = pane.removeprefix(machine + "/")
        target["on"] = machine
    with subprocess.Popen(["hc", "connect"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as core:
        try:
            call(core, "hello", {})
            while True:
                doc = call(core, "doc.get", target)
                toggle(doc["value"], tab, pane)
                try:
                    call(core, "doc.set", dict(target, value=doc["value"], version=doc["version"]))
                    return
                except Conflict:
                    continue
        finally:
            core.stdin.close()


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except (ValueError, OSError) as error:
        sys.exit(str(error))
