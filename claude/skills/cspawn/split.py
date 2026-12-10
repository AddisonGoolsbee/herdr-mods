import argparse
import json
import os
import shlex
import subprocess


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('ui', choices=('herdr', 'iterm'))
    parser.add_argument('parent')
    parser.add_argument('argv', type=json.loads)
    parser.add_argument('--window')
    args = parser.parse_args()
    if not args.parent or not isinstance(args.argv, list) or not args.argv or not all(isinstance(x, str) for x in args.argv):
        parser.error('expected a parent terminal and a JSON argument array')
    if args.ui == 'herdr':
        cli = [os.path.expanduser('~/agent-config/bin/herdr-ui')] + (['--window', args.window] if args.window else [])
        state = json.loads(subprocess.check_output(cli + ['ls']))
        panes = [item['pane'] for space in state['spaces'] for tab in space['tabs'] for item in tab['terminals'] if item['terminal'] == args.parent]
        if len(panes) != 1:
            parser.error('expected one matching parent pane, found %d' % len(panes))
        subprocess.run(cli + ['do', 'pane.split', json.dumps(dict(pane=panes[0], direction='right', argv=args.argv))], check=True)
    else:
        if args.window:
            parser.error('--window is for Herdr only')
        subprocess.run(['osascript', '-', args.parent.split(':')[-1], 'exec ' + shlex.join(args.argv)], input=APPLESCRIPT, text=True, check=True)


APPLESCRIPT = '''on run argv
    set parentID to item 1 of argv
    set cmd to item 2 of argv
    tell application "iTerm2"
        repeat with w in windows
            repeat with t in tabs of w
                repeat with s in sessions of t
                    if (unique id of s) is parentID then
                        tell s to set child to (split vertically with default profile)
                        delay 1.5
                        tell child to write text cmd
                        return unique id of child
                    end if
                end repeat
            end repeat
        end repeat
    end tell
    error "cspawn: parent session not found"
end run'''


if __name__ == '__main__':
    main()
