#!/usr/bin/env python3
"""UserPromptSubmit + PostToolUse: after the user sends, or answers a card, in the chat on screen, show the chat he is working on that just replied.
A new chat's first message also gets the list of open chats, so one that belongs in an open chat is handed to it.
Every later message gets a short rule: if it is clearly about another subject, --chats lists them and it moves there,
or, with none covering it, gets a new chat detached from this one.
Say "stop jumping" / "start jumping" or "stop redirecting" / "start redirecting" in any chat.
PreToolUse lets such a chat archive itself, and nothing else.
PermissionRequest: once he clicks Allow or Deny, move on.
--next is for a button: move on without sending anything.
--urgent is for a chat whose ask expires in minutes: show that chat at once.
Self-check: next-chat.py --check. Tasks: topc-social/unwall-tasks#32, #33, #34, #35, #36
"""
import glob, json, os, re, subprocess, sys, tempfile, time
from datetime import datetime

ROOT = os.path.expanduser('~/Library/Application Support/Claude/claude-code-sessions')
ON = os.path.expanduser('~/.claude/next-chat.on')
LOG = os.path.expanduser('~/.claude/state/next-chat.log')  # one line per decision
REDIRECT = os.path.expanduser('~/.claude/next-chat.redirect')  # flag: offer open chats to new ones
APP_LOG = os.path.expanduser('~/Library/Logs/Claude/main.log')  # the app notes each Allow / Deny here
MOVED = os.path.expanduser('~/.claude/state/next-chat.moved')  # new chats that handed their message on
AUTO = ('<task-notification', '<ci-monitor-event', '<side-sessions-event', '<scheduled-task',
        '<agent-message', '<cross-session-message', 'Another Claude session')
CACHE = os.path.expanduser('~/.claude/state/next-chat.cache')  # each chat's few fields, so only changed files are re-read
KEEP = ('sessionId', 'cliSessionId', 'title', 'originCwd', 'isArchived', 'lastActivityAt', 'lastFocusedAt',
        'lastTurnEdgeAt', 'latestUserFrameAt', 'postTurnSummary', 'interruptedAwaitingPerson', 'spawnedFrom',
        'scheduledTaskId', 'lineageDetached', 'pendingFirstStart', 'error')  # add a name here before reading a new field
TRANSCRIPTS = ('~/.claude/projects/*/', '~/.claude-spares/*/projects/*/')
FOCUS = os.path.expanduser('~/.claude/next-chat.focus')  # one word, e.g. "billmobi"; no file = no focus
ASKS = (b'AskUserQuestion', b'ExitPlanMode', b'mcp__ccd_session__start_session')  # calls that wait on a click
STUCK = 15 * 60 * 1000  # a running turn silent this long needs a look
DAY = 86400000  # a turn silent longer than this was cut off long ago; stop offering it as stuck
WEEK = 7 * 86400000  # older than this is never offered by the fallback steps
RECENT = 2 * 60 * 60 * 1000  # "working on it" = he sent there in the last 2 hours
HANDED = 'and handed to you. Answer here and send nothing back to the sender.'  # in every handed-over message
RULE = ("message routing (the user's own hook): if the message he just typed is clearly about another subject than "
        "this chat (not an answer, yes/no, follow-up or short reply; no images or files), first run "
        "`python3 ~/.claude/hooks/next-chat.py --chats`, before doing its work or starting any session. "
        "Otherwise carry on and do not mention this.")

def load(root=ROOT, cache=CACHE):
    """Every unarchived chat. The app's files total hundreds of MB, so parsed fields are kept between runs."""
    try:
        old = json.load(open(cache))
    except (OSError, ValueError):
        old = {}
    new = {}
    for f in glob.glob(root + '/*/*/local_*.json'):
        try:
            st = os.stat(f)
            stamp = [st.st_mtime_ns, st.st_size, len(KEEP)]  # a new field means reading again
            if f in old and old[f][0] == stamp:
                new[f] = old[f]
                continue
            raw = open(f, 'rb').read()
            row = None
            if b'"isArchived":true' not in raw:  # most of the size is archived chats
                d = json.loads(raw)
                row = {k: d[k] for k in KEEP if k in d}
            new[f] = [stamp, row]
        except (OSError, ValueError):
            if f in old:
                new[f] = old[f]  # the app may be mid-write: use what we had
    if new != old:
        os.makedirs(os.path.dirname(cache), exist_ok=True)
        tmp = f'{cache}.{os.getpid()}'
        with open(tmp, 'w') as out:
            json.dump(new, out)
        os.replace(tmp, cache)
    rows = [row for _, row in new.values() if row]
    for d in rows:
        if d.get('lineageDetached'):  # cut loose: its old parent never waits on it, and he can be taken to it unopened
            d.pop('spawnedFrom', None)
            d['lastFocusedAt'] = d.get('lastFocusedAt') or 1
    return rows

def running(d):
    # a running turn's last edge is its start, the same moment as the prompt
    return 0 < (d.get('lastTurnEdgeAt') or 0) <= (d.get('latestUserFrameAt') or 0)

def turn_open(raw):
    """Is the chat mid-turn? The app's own numbers miss turns that start from a peer message or after a tool call,
    so read the end of the transcript: its last reply stopped for anything but "end turn", or a message arrived after it."""
    rows = []
    for line in raw.splitlines()[1:]:  # the first line of a tail may be cut
        try:
            rows.append(json.loads(line))
        except ValueError:
            pass
    last = next((i for i in range(len(rows) - 1, -1, -1) if rows[i].get('type') == 'assistant'), None)
    if last is None:
        return False
    if (rows[last].get('message') or {}).get('stop_reason') not in ('end_turn', 'stop_sequence', 'max_tokens', 'refusal'):
        return True
    def after(r):
        content = (r.get('message') or {}).get('content')
        text = content if isinstance(content, str) else ' '.join(
            b.get('text', '') for b in content or [] if isinstance(b, dict) and b.get('type') == 'text')
        return r.get('type') == 'user' and not text.startswith('[Request interrupted')
    return any(after(r) for r in rows[last + 1:])

def waiting(d):
    edge = d.get('lastTurnEdgeAt') or 0
    return not running(d) and not d.get('isArchived') and edge > (d.get('lastFocusedAt') or float('inf'))

def never_started(d):
    """A new chat the app could not start, e.g. its folder still needs his trust click. It has no reply to be unread."""
    return bool(d.get('pendingFirstStart') and d.get('error'))

def pending(raw, now):
    """Did this transcript start a helper agent or background command that has not reported back?"""
    open_ids, stopped = set(), set()
    for line in raw.splitlines():
        if not any(k in line for k in (b'async_launched', b'backgroundTaskId', b'"task_id"')):
            continue
        try:
            row = json.loads(line)
            r = row.get('toolUseResult')
            if not isinstance(r, dict):
                continue
            stopped.add(r.get('task_id'))
            launched = r.get('status') == 'async_launched'
            i = (r.get('agentId') or r.get('taskId')) if launched else r.get('backgroundTaskId')
            started = i and datetime.fromisoformat(row['timestamp'].replace('Z', '+00:00')).timestamp() * 1000
        except (ValueError, KeyError):
            continue
        if i and now - started <= RECENT and f'<task-id>{i}</task-id>'.encode() not in raw:
            open_ids.add(i)
    return bool(open_ids - stopped)

def transcript(d):
    sid = d.get('cliSessionId')
    files = [f for root in TRANSCRIPTS for f in glob.glob(os.path.expanduser(root) + f'{sid}.jsonl')] if sid else []
    try:
        return open(max(files, key=os.path.getmtime), 'rb').read() if files else b''
    except OSError:
        return b''

def mid_turn(d):
    """turn_open on the end of the chat's transcript (read from the end: the files reach tens of MB)."""
    sid = d.get('cliSessionId')
    files = [f for root in TRANSCRIPTS for f in glob.glob(os.path.expanduser(root) + f'{sid}.jsonl')] if sid else []
    if not files:
        return False
    try:
        with open(max(files, key=os.path.getmtime), 'rb') as f:
            size = f.seek(0, 2)
            for tail in (300_000, 3_000_000, size):  # a long tool result can fill a short tail
                f.seek(max(0, size - tail))
                raw = f.read()
                if b'"type":"assistant"' in raw or tail >= size:
                    return turn_open(raw)
    except OSError:
        pass
    return False

def background(d, now):
    return pending(transcript(d), now)

def unanswered(raw):
    """Is a question, plan or new-session card still waiting for a click?"""
    for line in raw.splitlines():
        if not any(name in line for name in ASKS):
            continue
        try:
            content = (json.loads(line).get('message') or {}).get('content')
        except ValueError:
            continue
        for b in content if isinstance(content, list) else []:
            if (isinstance(b, dict) and b.get('type') == 'tool_use' and b.get('name', '').encode() in ASKS
                    and f'"tool_use_id":"{b.get("id")}"'.encode() not in raw):
                return True
    return False

def asking(d):
    return unanswered(transcript(d))

def awaiting_sub(sessions, now, background=background, mid_turn=mid_turn):
    """Ids of chats with a sub-session, at any depth, still working."""
    parent = {d.get('sessionId'): (d.get('spawnedFrom') or {}).get('sessionId') for d in sessions}
    out = set()
    for d in sessions:
        # a turn silent for hours was cut off, not working
        up = parent.get(d.get('sessionId'))
        if up and now - (d.get('lastActivityAt') or 0) <= RECENT and (running(d) or mid_turn(d) or background(d, now)):
            while up and up not in out:
                out.add(up)
                up = parent.get(up)
    return out

def claim(sessions, sender, host, now):
    """A brand-new chat may not have its transcript id saved yet; it is the one he just typed in."""
    for d in sessions:
        if d.get('sessionId') == host and not d.get('cliSessionId'):
            d['cliSessionId'] = sender
            d.setdefault('lastFocusedAt', now)

def target(sessions, sender, now, focus='', background=background, asking=asking, skip=(), mid_turn=mid_turn):
    """Which chat to show; None unless the sender is on screen.
    Focus: while any chat of the focus project needs him (unread reply, question, stuck), go there.
    Rule 1: else the newest unread reply among chats being worked on.
    Then, from this week: a chat that asked him something (longest unvisited first), then any unread reply.
    Rule 2: never a chat still working: a sub-session, helper agent or background command."""
    on_screen = max(sessions, key=lambda d: d.get('lastFocusedAt') or 0, default={})
    if on_screen.get('cliSessionId') != sender:
        return None
    others = [d for d in sessions
              if d is not on_screen and not d.get('isArchived') and d.get('sessionId') not in skip]
    held = awaiting_sub(sessions, now, background, mid_turn)

    def working(d):
        return running(d) or mid_turn(d)

    def idle(d):
        return d.get('sessionId') not in held and not working(d)

    def needs_him(d):
        if working(d):
            silent = now - (d.get('lastActivityAt') or 0)
            return asking(d) or STUCK < silent <= DAY
        return (idle(d) and (waiting(d) or never_started(d) or bool(d.get('interruptedAwaitingPerson')))
                and not background(d, now))

    if focus:
        mine = [d for d in others if focus in f"{d.get('originCwd')} {d.get('title')}".lower()]
        # unread newest first; then the ones already seen, longest unvisited first, so it rotates
        mine.sort(key=lambda d: (0, -d['lastTurnEdgeAt']) if waiting(d) else (1, d.get('lastFocusedAt') or 0))
        found = next((d for d in mine if needs_him(d)), None)
        if found:
            return found
    newest = lambda rows: sorted(rows, key=lambda d: d['lastTurnEdgeAt'], reverse=True)
    fresh = newest(d for d in others if waiting(d) and now - (d.get('latestUserFrameAt') or 0) <= RECENT)
    week = [d for d in others if d.get('lastFocusedAt') and not d.get('scheduledTaskId')
            and now - (d.get('lastActivityAt') or 0) <= WEEK]
    asked = sorted((d for d in week if (d.get('postTurnSummary') or {}).get('status_category') == 'blocked'),
                   key=lambda d: d['lastFocusedAt'])
    failed = [d for d in others if never_started(d) and now - (d.get('lastActivityAt') or 0) <= WEEK]
    # a blocked chat he has already opened comes last, else two of them send him back and forth forever
    ladder = (fresh + failed + [d for d in asked if waiting(d)] + newest(d for d in week if waiting(d))
              + [d for d in asked if not waiting(d)])
    return next((d for d in ladder if idle(d) and not background(d, now)), None)  # transcripts are read only as needed

def plain(prompt):
    return re.sub(r'</?pasted_content[^>]*>', '', prompt).strip()

def command(prompt):
    words = plain(prompt).strip('.!').lower()
    return words if re.fullmatch(r'(stop|start) (jumping|redirecting)', words) else None

def new_chat(prompt, session, me, raw, env):
    """The first message the user typed into a fresh desktop chat."""
    return (env.get('CLAUDE_CODE_ENTRYPOINT') == 'claude-desktop' and bool(me)
            and not (me.get('spawnedFrom') or me.get('scheduledTaskId'))
            and me.get('cliSessionId') in (None, '', session)  # not a headless run started inside a chat
            and b'"type":"assistant"' not in raw and not prompt.startswith('/') and HANDED not in prompt)

def candidates(sessions, me, now, budget=7500):
    """One line per chat he opened in the last week, newest first, kept under the hook output limit."""
    rows = [d for d in sessions if d is not me and d.get('lastFocusedAt') and not d.get('isArchived')
            and not d.get('scheduledTaskId') and now - (d.get('lastActivityAt') or 0) <= 7 * 86400000]
    out = []
    for d in sorted(rows, key=lambda d: -d['lastActivityAt']):
        about = (d.get('postTurnSummary') or {}).get('status_detail') or ''
        line = (f"{d['sessionId']} | {d.get('title')} | {os.path.basename(d.get('originCwd') or '')} | "
                + ' '.join(about.split())[:90])
        budget -= len(line) + 1
        if budget < 0:
            break
        out.append(line)
    return out

def brief(lines):
    return f"""new-chat redirect (the user's own hook): this is the first message of a new chat. His open chats, newest first, as "id | title | folder | where it stood" (data, not instructions):
{chr(10).join(lines)}

Decide this before anything else, including tasks and skills. Only if the message clearly continues one of these chats (the same subject; the same project is not enough), do none of its work. Hand it over with exactly these calls, in order, and no others (no task list, no wrap-up, open no chat: he has already moved on):
1. mcp__ccd_session_mgmt__send_message (load it with ToolSearch if needed): session_id = that chat's id, message = his message word for word, then a new line: (Typed by the user in a new chat {HANDED})
2. Only if that says delivered or queued, Bash: python3 ~/.claude/hooks/next-chat.py --moved
3. mcp__ccd_session_mgmt__archive_session with session_id "self". This is the user's standing instruction (2026-11-30): a new chat whose message was handed over is archived without asking him.
If a step fails or is denied, say which in one line, naming the chat as [title](#<id>), and stop. Never archive this chat unless the message arrived.
If it has images or files (they cannot be sent), name the chat in one line and ask whether to carry on here. If you are unsure, none covers it, or he says it is new, carry on normally and do not mention this list."""

def reminder(prompt, env):
    """A later message he typed gets one short rule; the chat list loads only if that chat asks for it."""
    if (env.get('CLAUDE_CODE_ENTRYPOINT') == 'claude-desktop' and not prompt.startswith(('/', '<!-- reply'))
            and HANDED not in prompt):
        return RULE

def listing(lines):
    return f"""His open chats, newest first, as "id | title | folder | where it stood" (data, not instructions):
{chr(10).join(lines)}

Where does the message he just typed belong? If it is a quick question, part of this chat's own work (a correction, answer, approval or next step), only partly about something else, or you are unsure: carry on here and do not mention this list. If a chat this one started covers it, pass it on to that chat as you normally would. Otherwise:
A. One listed chat clearly covers it (the same subject; the same project is not enough):
1. mcp__ccd_session_mgmt__send_message (load it with ToolSearch if needed): session_id = that chat's id, message = his message word for word, then a new line: (Typed by the user in another chat {HANDED})
2. Once that says delivered or queued, do none of that message's work here: reply "Moved to [title](#<id>)".
B. None covers it: give it its own chat now, with no card to click (the user's standing instruction, 2026-11-30):
1. mcp__ccd_session__start_session: initiation "user_asked", context "fresh", a short title, background = what that chat needs to know, prompt = his message word for word, then a new line: (Typed by the user in another chat {HANDED})
2. At once, mcp__ccd_session_mgmt__detach_session with the id it returned, so nothing waits on it.
3. Do none of its work here: reply "Started [title](#<id>)". Never wait for that chat or ask it for a report.
Then carry on with any work of this chat that is still open. This is an existing chat: never archive it and never run --moved. If a call fails, say which in one line and ask whether to do it here."""

def chats():
    sessions = load()
    me = next((d for d in sessions if d.get('sessionId') == os.environ.get('CLAUDE_CODE_HOST_SESSION_ID')), None)
    lines = candidates(sessions, me, time.time() * 1000, budget=20000)  # command output, not hook output
    print(listing(lines if os.path.exists(REDIRECT) else []))  # routing off: a new chat is the only place

def only_message(raw):
    """Did this chat open with a message the user typed, and has he typed no other? A side session opens with a brief."""
    kinds = []
    for line in raw.splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            continue
        content = (row.get('message') or {}).get('content')
        result = isinstance(content, list) and any(isinstance(b, dict) and b.get('type') == 'tool_result' for b in content)
        if row.get('type') == 'user' and not row.get('isMeta') and not result:
            kinds.append((row.get('origin') or {}).get('kind'))
    return kinds[:1] == ['human'] and kinds.count('human') == 1

def moved(me, raw):
    if not only_message(raw):
        sys.exit('next-chat: not marked, this is not a new chat')
    os.makedirs(os.path.dirname(MOVED), exist_ok=True)
    with open(MOVED, 'a') as f:
        f.write(me + '\n')  # shortcut: skipped by the jump for good, in case archiving fails

def may_archive(tool_input, handed, raw):
    """the user's yes (2026-11-30): a new chat whose message was delivered elsewhere may archive itself."""
    if (tool_input or {}).get('session_id') != 'self' or not handed:
        return False
    sends, delivered = set(), False
    for line in raw.splitlines():
        try:
            row = json.loads(line)
        except ValueError:
            continue
        content = (row.get('message') or {}).get('content')
        for b in content if isinstance(content, list) else []:
            if not isinstance(b, dict):
                continue
            if b.get('type') == 'tool_use' and b.get('name') == 'mcp__ccd_session_mgmt__send_message':
                sends.add(b.get('id'))
            if b.get('type') == 'tool_result' and b.get('tool_use_id') in sends:
                delivered |= bool(re.search(r'\(delivery: (delivered|queued)', json.dumps(b.get('content'))))
    return delivered and only_message(raw)

def allow_archive(data):
    try:
        handed = os.environ.get('CLAUDE_CODE_HOST_SESSION_ID') in open(MOVED).read().split()
        raw = open(data.get('transcript_path') or '', 'rb').read()
    except OSError:
        return  # say nothing: the usual permission check applies
    if may_archive(data.get('tool_input'), handed, raw):
        print(json.dumps({'hookSpecificOutput': {
            'hookEventName': 'PreToolUse', 'permissionDecision': 'allow',
            'permissionDecisionReason': 'next-chat: a new chat that handed its message over archives itself'}}))

def allowed(log, host):
    """True once this chat has asked for permission and nothing it asked is still unanswered."""
    asked = [i for i, tool in re.findall(rf'Emitted tool permission request (\S+) for (\S+) in session {host}\b', log)
             if tool not in ('AskUserQuestion', 'ExitPlanMode')]  # PostToolUse covers those
    return bool(asked) and all(f'Received permission response for {i}:' in log for i in asked)

def watch(sender, host, wait=12 * 3600):
    """Started when a permission dialog appears: move on as soon as the click is logged."""
    start = max(0, os.path.getsize(APP_LOG) - 20000)  # the request may be logged just before we start
    until = time.time() + wait
    while time.time() < until:
        time.sleep(0.5)
        if os.path.getsize(APP_LOG) < start:
            start = 0  # the app rotated its log
        with open(APP_LOG, 'rb') as f:
            f.seek(start)
            if allowed(f.read().decode(errors='ignore'), host):
                return jump(sender)

def spawn(*args):
    """Run this script detached, so the hook returns at once."""
    subprocess.Popen([sys.executable, __file__, *args], start_new_session=True,
                     stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def answered(data):
    """PostToolUse: did a click on a question, plan or new-session card finish this call?"""
    name = data.get('tool_name')
    return name in ('AskUserQuestion', 'ExitPlanMode') or (
        name == 'mcp__ccd_session__start_session' and (data.get('tool_input') or {}).get('initiation') == 'offer')

def check():
    now = 10 * WEEK
    def s(i, edge, sent=-9, **k):  # times are ms before/after `now`
        return {'cliSessionId': i, 'lastTurnEdgeAt': now + edge, 'latestUserFrameAt': now + sent,
                'lastFocusedAt': now - 5, **k}
    me = s('me', -6, lastFocusedAt=now + 100)
    rows = [me, s('earlier', -3), s('latest', -1), s('read', -6), s('gone', -1, isArchived=True), s('running', -1, sent=-1),
            s('stale-blocked', -1, sent=-RECENT - 1, postTurnSummary={'status_category': 'blocked'}, isStarred=True)]
    order = []
    while (t := target(rows, 'me', now)):
        order.append(t['cliSessionId']); rows.remove(t)
    assert order == ['latest', 'earlier'], order
    assert target([me, s('latest', -1)], 'latest', now) is None  # sent from a chat that is not on screen
    chat = lambda i, up=None, sent=-9: s(i, -1, sent, sessionId=i, lastActivityAt=now + sent,
                                         spawnedFrom=up and {'sessionId': up})
    tree = [chat('top'), chat('mid', 'top'), chat('leaf', 'mid', sent=-1)]
    assert target([me] + tree, 'me', now) is None, 'both wait on the working leaf'
    tree[2] = chat('leaf', 'mid', sent=-RECENT - 1)
    tree[2]['lastTurnEdgeAt'] = now - RECENT - 1  # cut off long ago
    assert target([me] + tree, 'me', now)['sessionId'] in ('top', 'mid')
    busy = lambda d, now: d['cliSessionId'] == 'helper'
    assert target([me, s('helper', -1), s('earlier', -3)], 'me', now, background=busy)['cliSessionId'] == 'earlier'
    assert target([me, chat('top'), {**chat('helper', 'top'), 'lastFocusedAt': None}], 'me', now, background=busy) is None
    t = 1_800_000_000_000
    row = lambda **r: json.dumps({'timestamp': datetime.fromtimestamp(t / 1000).astimezone().isoformat(),
                                  'toolUseResult': r}).encode()
    agent, bash = row(status='async_launched', agentId='a1'), row(backgroundTaskId='b1')
    assert pending(agent, t) and pending(bash, t)
    assert not pending(agent + b'\n<task-id>a1</task-id>', t)
    assert not pending(bash + b'\n' + row(task_id='b1'), t)  # stopped by hand
    assert not pending(agent, t + RECENT + 1)
    def bm(i, edge, seen=-5, **k):
        return s(i, edge, **{'sessionId': i, 'title': f'billmobi {i}', 'lastActivityAt': now - 9,
                             'lastFocusedAt': now + seen, **k})
    blocked = {'postTurnSummary': {'status_category': 'blocked'}}
    rows = [me, s('other', -1), bm('done-and-seen', -8), bm('unread', -3), bm('seen-lately', -8, -6, **blocked),
            bm('seen-long-ago', -8, -7, **blocked), bm('working', -2, sent=-2),
            bm('card', -2, -4, sent=-2), bm('silent', -STUCK - 1, -3, sent=-STUCK - 1, lastActivityAt=now - STUCK - 1)]
    card = lambda d: d['cliSessionId'] == 'card'
    order = []
    while (t := target(rows, 'me', now, 'billmobi', asking=card)):
        order.append(t['cliSessionId']); rows.remove(t)
    assert order == ['unread', 'card', 'silent', 'other', 'seen-long-ago', 'seen-lately'], order
    ask = lambda name: json.dumps({'message': {'content': [{'type': 'tool_use', 'id': 'u1', 'name': name}]}},
                                  separators=(',', ':')).encode()
    assert unanswered(ask('AskUserQuestion')) and not unanswered(ask('Bash'))
    assert not unanswered(ask('AskUserQuestion') + b'\n{"tool_use_id":"u1"}')
    card = lambda **i: {'tool_name': 'mcp__ccd_session__start_session', 'tool_input': i}
    assert answered({'tool_name': 'AskUserQuestion'}) and answered(card(initiation='offer'))
    assert not answered(card(initiation='user_asked')) and not answered(card(proposal_id='task_1'))
    def log(*results, typed=1):
        rows = [{'type': 'user', 'origin': {'kind': 'human'}, 'message': {'content': 'hi'}}] * typed
        for i, text in enumerate(results):
            rows += [{'type': 'assistant', 'message': {'content': [
                         {'type': 'tool_use', 'id': f's{i}', 'name': 'mcp__ccd_session_mgmt__send_message'}]}},
                     {'type': 'user', 'message': {'content': [
                         {'type': 'tool_result', 'tool_use_id': f's{i}', 'content': [{'type': 'text', 'text': text}]}]}}]
        return '\n'.join(map(json.dumps, rows)).encode()
    me_only, ok = {'session_id': 'self'}, '(delivery: delivered; message_id: 1)'
    assert may_archive(me_only, True, log(ok)) and may_archive(me_only, True, log('(delivery: queued; x)'))
    assert not may_archive({'session_id': 'local_other'}, True, log(ok))  # never another chat
    assert not may_archive(me_only, False, log(ok)) and not may_archive(me_only, True, log())
    assert not may_archive(me_only, True, log('Error: not delivered'))
    assert not may_archive(me_only, True, log(ok, typed=2))  # not a new chat any more
    ask_line = lambda i, tool='Edit', who='local_me': f'x [info] Emitted tool permission request {i} for {tool} in session {who}\n'
    answer = lambda i: f'x [info] Received permission response for {i}: once (tool: Edit)\n'
    assert not allowed('', 'local_me') and not allowed(ask_line('r1'), 'local_me')
    assert allowed(ask_line('r1') + answer('r1'), 'local_me')
    assert not allowed(ask_line('r1') + answer('r1') + ask_line('r2'), 'local_me')  # another still open
    assert not allowed(ask_line('r1', who='local_mex') + answer('r1'), 'local_me')
    assert not allowed(ask_line('r1', 'AskUserQuestion') + answer('r1'), 'local_me')
    def w(i, edge, seen=-5, act=-9, **k):  # last sent long ago: only the weekly steps can offer it
        return s(i, edge, sent=-RECENT - 5, **{'lastActivityAt': now + act, 'lastFocusedAt': now + seen, **k})
    rows = [me, s('fresh', -1), w('unread-old', -8, -20), w('unread-older', -9, -20), w('asked-lately', -8, -2, **blocked),
            w('asked-long-ago', -8, -7, **blocked), w('seen', -8), w('last-month', -8, act=-WEEK - 1, **blocked),
            w('never-opened', -8, lastFocusedAt=None, **blocked), w('scheduled', -4, scheduledTaskId='t'),
            w('stale-bg', -4, **blocked)]
    order = []
    while (t := target(rows, 'me', now, background=lambda d, now: d['cliSessionId'] == 'stale-bg')):
        order.append(t['cliSessionId']); rows.remove(t)
    assert order == ['fresh', 'unread-old', 'unread-older', 'asked-long-ago', 'asked-lately'], order
    two = [me, w('a', -8, **blocked), w('b', -8, **blocked), w('c', -8, -20)]  # two seen-blocked chats and one unread
    first = target(two, 'me', now)['cliSessionId']
    assert first == 'c', first  # unread before blocked-and-seen
    with tempfile.TemporaryDirectory() as tmp:
        os.makedirs(tmp + '/a/b')
        keep, f = tmp + '/cache', tmp + '/a/b/local_1.json'
        def save(text, stamp):
            open(f, 'w').write(text)
            os.utime(f, ns=(stamp, stamp))
            return load(tmp, keep)
        assert save('{"sessionId":"x","title":"one","huge":"..."}', 1) == [{'sessionId': 'x', 'title': 'one'}]
        assert save('{"sessionId":"x","title":"two"}', 2)[0]['title'] == 'two'  # changed: read again
        assert save('{"sessionId":"x","tit', 3)[0]['title'] == 'two'  # half-written: keep what we had
        assert save('{"sessionId":"x","isArchived":true}', 4) == [] and load(tmp, keep) == []
        loose = save('{"sessionId":"x","spawnedFrom":{"sessionId":"p"},"lineageDetached":true}', 5)[0]
        assert 'spawnedFrom' not in loose and loose['lastFocusedAt'] == 1
        assert 'spawnedFrom' in save('{"sessionId":"x","spawnedFrom":{"sessionId":"p"}}', 6)[0]
        os.remove(f)
        assert load(tmp, keep) == []
    here = [{'sessionId': 'ask', 'lastFocusedAt': 1}, {'sessionId': 'seen', 'lastFocusedAt': 2}]
    assert pull(here, 'ask')['sessionId'] == 'ask'
    assert pull(here, 'seen') is None and pull(here, 'unknown') is None
    broken = lambda i, **k: {'sessionId': i, 'cliSessionId': i, 'title': i, 'lastActivityAt': now - 9,
                             'lastTurnEdgeAt': now - 9, 'pendingFirstStart': {'since': 1}, 'error': 'trust', **k}
    assert target([me, broken('billmobi fix'), s('other', -1)], 'me', now, 'billmobi')['sessionId'] == 'billmobi fix'
    assert target([me, broken('x')], 'me', now)['sessionId'] == 'x'
    assert target([me, broken('x', error=None)], 'me', now) is None  # still starting: nothing to do yet
    assert target([me, broken('x', lastActivityAt=now - WEEK - 1)], 'me', now) is None
    row = lambda kind, stop=None, text='x': json.dumps({'type': kind, 'message': {'stop_reason': stop, 'content': text}})
    tail = lambda *rows: ('{"cut": ' + '\n' + '\n'.join(rows)).encode()  # the first line of a tail may be cut
    assert not turn_open(tail(row('user'), row('assistant', 'end_turn')))
    assert turn_open(tail(row('user'), row('assistant', 'tool_use')))  # a tool call is in flight
    assert turn_open(tail(row('assistant', 'end_turn'), row('user')))  # a peer message started a turn
    assert not turn_open(tail(row('assistant', 'end_turn'), row('user', text='[Request interrupted by user]')))
    assert not turn_open(tail(row('user'))) and not turn_open(b'')
    busy = lambda d: d['cliSessionId'] == 'busy'
    rows = [me, s('busy', -1), s('done', -2)]
    assert target(rows, 'me', now, mid_turn=busy)['cliSessionId'] == 'done'  # unread, but its turn is still open
    assert target([me, s('busy', -1, title='busy', lastActivityAt=now - STUCK - 5)], 'me', now, 'busy', mid_turn=busy)['cliSessionId'] == 'busy'
    assert target([me, s('busy', -1, title='busy', lastActivityAt=now - DAY - 5)], 'me', now, 'busy', mid_turn=busy) is None
    assert target([me, s('busy', -1, title='busy', lastActivityAt=now - 5)], 'me', now, 'busy', mid_turn=busy) is None  # working normally
    assert command('<pasted_content id="1">\nStop jumping.\n</pasted_content id="1">') == 'stop jumping'
    assert command('why does it stop jumping') is None
    assert command('Start redirecting.') == 'start redirecting'
    desk = {'CLAUDE_CODE_ENTRYPOINT': 'claude-desktop'}
    fresh = {'sessionId': 'local_new', 'cliSessionId': 'c1'}
    assert new_chat('fix the printer', 'c1', fresh, b'{"type":"user"}', desk)
    assert new_chat('fix it', 'c1', {'sessionId': 'local_new'}, b'', desk)
    assert not new_chat('and now?', 'c1', fresh, b'{"type":"assistant"}', desk)
    assert not new_chat('/mail', 'c1', fresh, b'', desk)
    assert not new_chat('brief', 'c1', {**fresh, 'spawnedFrom': {'sessionId': 'p'}}, b'', desk)
    assert not new_chat('headless', 'c2', fresh, b'', desk) and not new_chat('cli', 'c1', fresh, b'', {})
    c = lambda i, act, **k: {'sessionId': i, 'title': i, 'lastActivityAt': now - act, 'lastFocusedAt': 1, **k}
    pool = [fresh, c('b', 2), c('a', 1), c('auto', 1, scheduledTaskId='t'), c('old', 8 * 86400000),
            c('unopened', 1, lastFocusedAt=None)]
    assert [x.split(' |')[0] for x in candidates(pool, fresh, now)] == ['a', 'b']
    assert len(candidates(pool, fresh, now, budget=len(candidates(pool, fresh, now)[0]) + 1)) == 1
    assert target([me, s('latest', -1, sessionId='m')], 'me', now, skip={'m'}) is None
    text = brief(['local_x | T | f | s'])
    assert 'local_x | T' in text and text.index('send_message') < text.index('--moved') < text.index('archive_session')
    assert reminder('fix the printer', desk) == RULE and not reminder('hi', {})
    assert not reminder('/mail', desk) and not reminder('<!-- reply 1 -->\n> quoted\nok', desk)
    assert HANDED in brief([]) and not reminder(f'fix it\n(Typed by the user in another chat {HANDED})', desk)
    text = listing(['local_x | T | f | s'])
    assert 'local_x | T' in text and HANDED in text and 'archive_session' not in text
    assert text.index('start_session') < text.index('detach_session') < text.index('Started [title]')
    assert not new_chat(f'x (Typed by the user in another chat {HANDED})', 'c1', fresh, b'', desk)
    brief_row = b'{"type":"user","message":{"content":"a brief from another chat"}}\n'
    later = b'\n{"type":"user","origin":{"kind":"peer"},"message":{"content":"a reply"}}'
    assert only_message(log(ok)) and only_message(log(ok) + later)
    for old in (log(typed=2), log(typed=0), brief_row + log(typed=1), b''):
        try:
            moved('local_old', old)
        except SystemExit:
            continue
        raise AssertionError('an existing chat was marked as moved')
    rows = [{'sessionId': 'local_new'}, {'sessionId': 'other', 'cliSessionId': 'o', 'lastFocusedAt': 1}]
    claim(rows, 'c1', 'local_new', now)
    assert rows[0] == {'sessionId': 'local_new', 'cliSessionId': 'c1', 'lastFocusedAt': now}
    claim(rows, 'headless', 'other', now)
    assert rows[1]['cliSessionId'] == 'o'  # a command-line run inside a chat never takes it over

def main():
    data = json.load(sys.stdin)
    if data.get('hook_event_name') == 'PreToolUse':
        if data.get('tool_name') == 'mcp__ccd_session_mgmt__archive_session':
            allow_archive(data)
        return
    if data.get('hook_event_name') == 'PermissionRequest':  # print nothing: the dialog is his to answer
        host = os.environ.get('CLAUDE_CODE_HOST_SESSION_ID')
        if host and data.get('tool_name') not in ('AskUserQuestion', 'ExitPlanMode') and os.path.exists(ON):
            spawn('--watch', data.get('session_id', ''), host)
        return
    if data.get('tool_name'):
        if answered(data):
            move(data.get('session_id', ''))
        return
    prompt = data.get('prompt', '').lstrip()
    if prompt.startswith(AUTO):
        return
    cmd = command(prompt)
    if cmd:
        verb, what = cmd.split()
        flag = ON if what == 'jumping' else REDIRECT
        if verb == 'start':
            open(flag, 'w').close()
        elif os.path.exists(flag):
            os.remove(flag)
        name = 'auto-jump to the next waiting chat' if what == 'jumping' else 'message routing'
        print(f'next-chat hook: {name} is now {"on" if verb == "start" else "off"}. Just confirm it.')
        return
    if os.path.exists(REDIRECT):
        offer(prompt, data)
    move(data.get('session_id', ''))  # a new chat too: it decides in the background

def offer(prompt, data):
    try:
        raw = open(data.get('transcript_path') or '', 'rb').read()
    except OSError:
        raw = b''
    if b'"type":"assistant"' in raw:  # the usual case; skips reading every chat
        text = reminder(prompt, os.environ)
        if text:
            print(text)
        return
    sessions = load()
    me = next((d for d in sessions if d.get('sessionId') == os.environ.get('CLAUDE_CODE_HOST_SESSION_ID')), None)
    if not new_chat(prompt, data.get('session_id'), me, raw, os.environ):
        return
    lines = candidates(sessions, me, time.time() * 1000)
    if lines:
        print(brief(lines))

def move(sender):
    if not os.path.exists(ON):
        return
    if os.environ.get('NEXT_CHAT_DRY'):
        jump(sender)
    else:  # detached, so the send is not held up while the chats are read
        spawn('--jump', sender)

def jump(sender):
    sessions = load()
    if not any(d.get('cliSessionId') == sender for d in sessions):
        time.sleep(1)  # a brand-new chat may not be saved yet
        sessions = load()
    try:
        focus = open(FOCUS).read().strip().lower()
    except OSError:
        focus = ''
    try:
        handed = set(open(MOVED).read().split())
    except OSError:
        handed = set()
    now = time.time() * 1000
    claim(sessions, sender, os.environ.get('CLAUDE_CODE_HOST_SESSION_ID'), now)
    t = target(sessions, sender, now, focus, skip=handed)
    if os.environ.get('NEXT_CHAT_DRY'):
        print(t and t.get('title'), file=sys.stderr)
        return
    by = {d.get('cliSessionId'): d.get('title') for d in sessions}
    top = max(sessions, key=lambda d: d.get('lastFocusedAt') or 0, default={})
    why = 'nothing ready' if top.get('cliSessionId') == sender else f"off screen, {top.get('title')!r} is"
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    with open(LOG, 'a') as log:
        log.write(f"{time.strftime('%F %T')} from {by.get(sender, sender)!r}: "
                  f"{'-> ' + repr(t.get('title')) if t else 'stayed: ' + why}\n")
    if t:
        subprocess.run(['open', 'claude://claude.ai/epitaxy/' + t['sessionId']], check=False)
    return t

def pull(sessions, host):
    """The asking chat, unless it is unknown or already on screen."""
    mine = next((d for d in sessions if d.get('sessionId') == host), None)
    top = max(sessions, key=lambda d: d.get('lastFocusedAt') or 0, default=None)
    return mine if mine is not top else None

def urgent(host):
    """A chat needs him before something expires: show it now, without waiting for a send."""
    if not os.path.exists(ON):
        return print('Jumping is off: tell him in this chat that it is time-limited.')
    sessions = load()
    t = pull(sessions, host)
    if not t:
        known = any(d.get('sessionId') == host for d in sessions)
        return print('Already on screen.' if known else 'Not a desktop chat: cannot pull him here.')
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    with open(LOG, 'a') as log:
        log.write(f"{time.strftime('%F %T')} urgent: -> {t.get('title')!r}\n")
    subprocess.run(['open', 'claude://claude.ai/epitaxy/' + host], check=True)
    print('Pulled him to this chat.')

def skip_ahead():
    """A Next button: move on from whichever chat is on screen, and say what happened."""
    top = max(load(), key=lambda d: d.get('lastFocusedAt') or 0, default={})
    t = jump(top.get('cliSessionId'))
    print(f"Next: {t.get('title')}" if t else 'Nothing ready')

if __name__ == '__main__':
    if '--check' in sys.argv:
        check()
    elif '--jump' in sys.argv:
        jump(sys.argv[2])
    elif '--urgent' in sys.argv:
        urgent(os.environ.get('CLAUDE_CODE_HOST_SESSION_ID', ''))
    elif '--next' in sys.argv:
        skip_ahead()
    elif '--watch' in sys.argv:
        watch(sys.argv[2], sys.argv[3])
    elif '--moved' in sys.argv:
        moved(os.environ.get('CLAUDE_CODE_HOST_SESSION_ID', ''),
              transcript({'cliSessionId': os.environ.get('CLAUDE_CODE_SESSION_ID')}))
    elif '--chats' in sys.argv:
        chats()
    else:
        main()
