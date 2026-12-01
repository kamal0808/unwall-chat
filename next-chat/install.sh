#!/bin/sh
# Installs the next-chat hook for the Claude desktop app on a Mac. Run again to update; `sh install.sh --remove` undoes it.
set -e
cd "$(dirname "$0")"
[ "$(uname)" = Darwin ] || { echo "next-chat needs macOS and the Claude desktop app."; exit 1; }
command -v python3 >/dev/null || { echo "python3 is needed (it ships with the Xcode command line tools)."; exit 1; }
CLAUDE="${CLAUDE_DIR:-$HOME/.claude}"
python3 - "$CLAUDE" "${1:-}" <<'PY'
import json, os, shutil, sys

claude, remove = sys.argv[1], sys.argv[2] == '--remove'
settings = os.path.realpath(os.path.join(claude, 'settings.json'))  # follows a symlink; never replaces it
hook = os.path.join(claude, 'hooks', 'next-chat.py')
cmd = 'python3 $HOME/.claude/hooks/next-chat.py' if claude == os.path.expanduser('~/.claude') else f'python3 {hook}'
WANTED = [  # event, matcher
    ('UserPromptSubmit', None),
    ('PostToolUse', 'AskUserQuestion|ExitPlanMode|mcp__ccd_session__start_session'),  # a click on a card
    ('PermissionRequest', None),  # a click on Allow or Deny
    ('PreToolUse', 'mcp__ccd_session_mgmt__archive_session'),  # a handed-over new chat may archive itself
]

data = {}
if os.path.exists(settings):
    data = json.load(open(settings))
    if not remove and not os.path.exists(settings + '.bak-next-chat'):
        shutil.copy(settings, settings + '.bak-next-chat')
hooks = data.setdefault('hooks', {})
for event, groups in list(hooks.items()):  # drop earlier copies, so installing twice is safe
    hooks[event] = [g for g in groups if not any('next-chat.py' in h.get('command', '') for h in g.get('hooks', []))]
    if not hooks[event]:
        del hooks[event]
if not remove:
    for event, matcher in WANTED:
        group = {'hooks': [{'type': 'command', 'command': cmd, 'timeout': 10}]}
        if matcher:
            group = {'matcher': matcher, **group}
        hooks.setdefault(event, []).append(group)
os.makedirs(os.path.dirname(settings), exist_ok=True)
json.dump(data, open(settings, 'w'), indent=2)

on = os.path.join(claude, 'next-chat.on')
if remove:
    for path in (hook, on, os.path.join(claude, 'next-chat.redirect'), os.path.join(claude, 'next-chat.focus')):
        if os.path.exists(path):
            os.remove(path)
    print('Removed next-chat. Your settings backup is settings.json.bak-next-chat.')
else:
    os.makedirs(os.path.dirname(hook), exist_ok=True)
    shutil.copy('next-chat.py', hook)
    os.chmod(hook, 0o755)
    open(on, 'a').close()
    print('Installed. Send a message in one chat and you move to the next one waiting. See README.md for the rest.')
PY
