import json
import mmap
import os
from pathlib import Path
import runpy
import subprocess
import sys


def codex_trigger(path, turn_id):
    with open(path, 'rb') as transcript:
        if not transcript.seek(0, os.SEEK_END):
            return None
        with mmap.mmap(transcript.fileno(), 0, access=mmap.ACCESS_READ) as records:
            end = len(records)
            while (pos := records.rfind(b'"task_started"', 0, end)) >= 0:
                start = records.rfind(b'\n', 0, pos) + 1
                stop = records.find(b'\n', pos, end)
                end = start
                if stop < 0:
                    continue
                record = json.loads(records[start:stop])
                event = record['payload']
                if record['type'] == 'event_msg' and event.get('type') == 'task_started' and event.get('turn_id') == turn_id:
                    return (event.get('turn_attribution') or {}).get('turn_trigger')
    return None


FLAG = '\u2800\u2800'
DIM = '\u2800 \u2800'


def markers(message):
    if not message.endswith('\u2800'):
        return False, False
    tail = message[len(message.rstrip('\u2800 ')):]
    return FLAG in tail, DIM in tail and FLAG not in tail


def marked_turn(event):
    if not markers(event.get('last_assistant_message') or '')[0]:
        return None
    if 'turn_id' in event:
        if event.get('transcript_path') and event['turn_id']:
            trigger = codex_trigger(event['transcript_path'], event['turn_id'])
            if trigger in ('user', 'queue', 'goal', 'exec'):
                return ['codex', event['turn_id']], trigger == 'user'
    elif event.get('prompt_id'):
        return ['claude', event['prompt_id']], True
    return None


def typed_while_working(path):
    # A message Addison typed during the turn and Claude Code has not started yet: he is in the pane and reads this reply next.
    with open(path, 'rb') as transcript:
        if not transcript.seek(0, os.SEEK_END):
            return False
        with mmap.mmap(transcript.fileno(), 0, access=mmap.ACCESS_READ) as records:
            pos = records.rfind(b'{"type":"queue-operation"')
            if pos < 0:
                return False
            stop = records.find(b'\n', pos)
            record = json.loads(records[pos:stop if stop >= 0 else len(records)])
    content = record.get('content')
    if record.get('operation') != 'enqueue' or not isinstance(content, str):
        return False
    content = content.lstrip()
    if content.startswith('<pasted_content'):
        content = content.split('>', 1)[-1].lstrip()
    return not content.startswith(('<task-notification>', '<hc from='))


def nested():
    # A claude -p or codex exec run from another agent's tool inherits that agent's HC_TERMINAL_ID; only the pane's own agent may mark it.
    procs = {}
    for line in subprocess.run(['ps', '-A', '-o', 'pid=', '-o', 'ppid=', '-o', 'comm='], capture_output=True, text=True).stdout.splitlines():
        pid, ppid, comm = line.split(None, 2)
        procs[int(pid)] = int(ppid), os.path.basename(comm.strip())
    pid, seen, left = os.getppid(), False, False
    while pid in procs and pid > 1:
        ppid, name = procs[pid]
        if name in ('claude', 'codex'):
            if left:
                return True
            seen = True
        elif seen:
            left = True
        pid = ppid
    return False


if __name__ == '__main__' and os.environ.get('HC_TERMINAL_ID') and not nested():
    event = json.load(sys.stdin)
    term = os.environ['HC_TERMINAL_ID']
    flag, dim = markers(event.get('last_assistant_message') or '')
    if (flag or dim) and 'prompt_id' in event and event.get('transcript_path') and typed_while_working(event['transcript_path']):
        flag = dim = False
    if flag or dim:
        helper = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'bin/herdr-flag'))
        helper['set_dim'](term, dim)
        if turn := marked_turn(event):
            helper['finish_reply'](term, *turn)
