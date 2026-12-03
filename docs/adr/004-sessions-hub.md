# ADR 004 — The hub controls every Claude Code session on the machine

- **Status:** proposed (2026-12-03)
- **Author:** Peterson Sena (r3v3rs3)
- **Builds on:** ADR 003 (the control panel)

## Context

People run two to four Claude Code sessions at once, one per project, each in its own terminal. They lose track of
which terminal is which project and type a prompt into the wrong one. The hub (ADR 003) only knows its own session:
its queue and its subagents.

What the plugin engine (Claude Code 2.1.335) allows, checked against its types:

- A session cannot show another session's conversation in its own terminal: a Claude Code process **is** one session.
  There is no call to switch the terminal to another session.
- `$.session.send({ to: { sessionId }, text })` delivers a message to another running session of the same person on the
  machine (its queue), and says when it could not.
- `$.process.run` can start programs (a terminal tab, a new `claude`), `$.fs.list` lists folders, `$.ui.status` and
  `$.theme.set` mark the session where the person looks.
- cmc already registers every session it runs in (`sessions/<id>/session.json`: id, folder, start, last activity, end,
  transcript), under one data directory shared by all of them, and knows whether each one is working (`state.json`).

## Decision

The hub becomes the control centre of **every** Claude Code session on the machine, not only its own.

1. **Each session is unmistakable.** A colour and a name per project, derived from its folder: the status line
   (`● cmc-web`), the hub's header, and the colour of the terminal tab cmc opens. The same project always gets the
   same colour.
2. **Sessions tab.** Every open session, from the shared registry: project, folder, working / idle / needs you, how
   much is held, its last exchange, how long ago. Ended sessions of the last days below, to resume.
3. **Act on another session without going to it.** Read its last messages (its transcript), send it a prompt
   (`$.session.send`, or held in its cmc queue to arrive when its turn ends, as everywhere else in cmc).
4. **Go to it in one click.** cmc opens sessions as tabs of one Windows Terminal window (`wt -w cmc new-tab --title
   <project> --tabColor <colour> -d <folder> claude`) and focuses a tab with `focus-tab`. On macOS and Linux the
   terminal is configurable; where focusing is not possible, the hub shows the command.
5. **Open a Claude from the hub.** A folder browser in the pane (recent projects first, then drives and folders, with
   `$.fs.list`): "Open Claude here" starts it in a new tab; an ended session can be resumed (`claude --resume <id>`).

Rejected: running the other sessions headless inside the hub. They could not ask for permissions, which every real
project needs; cmc subagents already cover headless work.

## Consequences

- The registry becomes machine-wide data the hub reads: it needs the process id of each session to tell an open one
  from a crashed one, and a cap on what it lists.
- Focusing a tab depends on the terminal. Windows Terminal first (the author's setup); others degrade to "open" and a
  shown command.
- Sending to another session is a write into someone else's conversation: the hub always shows which session it is
  sending to, with its colour and name, and the text, before it goes.

## Addendum (2026-12-03) — the hub as the author's control centre

The hub is meant to grow past cmc: other plugins of the `r3v3rs3` marketplace (Senzu, Corvusmem) add their own tabs, and a
usage tab tracks what Claude Code really consumes.

- **Tabs from other plugins.** The engine lets a plugin add a noun to `$` in `engine.create`, with a types contract
  (`types/index.d.ts`, named in `plugin.json`). cmc adds `$.cmc` (`tab({ id, title, draw })` and the session context);
  a plugin that lists cmc under `dependencies` in its `plugin.json` calls it and its tab appears in the hub. cmc draws
  the frame (tabs, header, footer), each plugin draws its own content. Without cmc installed, the plugin works alone.
- **Usage.** `$.session.usage()` gives each session's cost, context and the rate-limit windows the API reports
  (`five_hour`, …), and the transcripts carry the tokens of every turn. Logging them per turn and per day shows how much
  each session and project spends, and whether the same tokens start to use up more of a window: a change in the limits
  shows as a jump in "% of the window per million tokens".
