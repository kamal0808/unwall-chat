# next-chat: you never choose which Claude chat to open next

A hook for the **Claude desktop app on a Mac** (Code tab). When you run many chats at once, it opens the one that needs you,
so you don't have to scan the sidebar. Made by Kamal Khatwani for his own desk and built in public on
[Ideato](https://www.ideato.social/projects/unwall) as part of Unwall. Tasks live in
[unwall-tasks](https://github.com/topc-social/unwall-tasks).

## What it does

- **Jumps on send.** After you send a message, answer a question card or click Allow, the app opens the next chat that needs you:
  your *focus* project first, then fresh replies, then chats from this week that asked you something, then any unread reply.
  It never opens a chat that is still working (a turn in progress, a helper agent, a sub-session, a background command).
- **Skip button.** `python3 ~/.claude/hooks/next-chat.py --next` moves on without sending anything. Bind it to a button or a key.
- **Pull.** A chat whose ask expires in minutes runs `next-chat.py --urgent` and the app opens it at once.
- **Redirect (off by default).** A new chat's first message, and later messages that are clearly about another subject, are handed
  to the open chat they belong in; the new chat then archives itself. Turn on with `start redirecting`.

## Install

```
sh install.sh        # needs macOS, the Claude desktop app and python3
sh install.sh --remove
```

It copies the script to `~/.claude/hooks/`, adds four hooks to `~/.claude/settings.json` (a backup is saved next to it) and turns
jumping on. New chats pick it up; restart open ones.

## Say these in any chat

| You type | Effect |
|---|---|
| `stop jumping` / `start jumping` | pause or resume the jump (also the pull) |
| `start redirecting` / `stop redirecting` | turn the redirect on or off |

Focus a project: `echo billmobi > ~/.claude/next-chat.focus` (one word matched against folder and title; delete the file to clear).

For the pull, add this to your own `~/.claude/CLAUDE.md` so chats know when to use it:

> When you need me within a few minutes or the chance is lost (a QR code, an OTP, a CAPTCHA or a tap that expires), write what I have
> to do, then run `python3 ~/.claude/hooks/next-chat.py --urgent` as the clock starts. Never for anything that can wait.

## Limits you should know

- It reads the app's own files (`~/Library/Application Support/Claude/claude-code-sessions`) and log (`~/Library/Logs/Claude/main.log`).
  They are not documented, so an app update can break it. `~/.claude/state/next-chat.log` has one line per decision, with the reason when it stays.
- A chat opens by `claude://` link, so the app comes to the front. A pull can land while you are typing or dictating.
- A message handed to another chat arrives as a message from a chat, not typed by you; an approval inside it may be asked again there.
- The self-archive rule lets a chat archive only itself, only if you typed one message in it and it delivered that message elsewhere.
- Self-check: `python3 ~/.claude/hooks/next-chat.py --check`.

Shared source: you can use and change this for your own Claude, not copy, resell or redistribute it.
