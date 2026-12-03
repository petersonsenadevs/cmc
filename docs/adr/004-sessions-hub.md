# ADR 004 — The hub controls every Claude Code session on the machine

- **Status:** accepted (2026-12-03), built in 1.2.0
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
4. **One terminal that switches, from the hub** (revised the same day: the author wants one terminal, not one tab per
   project, and everything from the cmc panel). Claude Code 2.1.335 runs sessions in the background natively
   (`claude --bg`, `claude attach <id>`, `claude agents --json` lists every session, interactive and background). The
   person's terminal runs `cmc` (a launcher) instead of `claude`: it attaches one background session. "Switch" in the
   hub asks the launcher to show another: it drops the attach client it runs (the session keeps working in the
   background) and attaches the other one, in the same terminal. Checked on 2026-12-03: two background sessions,
   one attach client left after the switch, the right one.
   **Open in new tab** is the option for two side by side: a Windows Terminal tab with the project's title and colour
   running `claude attach <id>`; elsewhere the hub shows the command.
5. **Open a Claude from the hub.** A folder browser in the pane (recent projects first, then drives and folders, with
   `$.fs.list`): "New session here" starts a background session in that folder (`claude --bg --name <project>`) and
   switches to it; an ended session is resumed in the background (`claude --bg --resume <id>`).

Sessions started as plain `claude` in a terminal of their own are listed too, but cannot be switched to: they belong
to their terminal. The hub says so and offers only what works for them (send, hold).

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

## Addendum (2026-12-03): one click, and terminals brought in

Tried by hand, the list read as a list of buttons to learn, and a session opened with plain `claude` could not reach
the window of `cmc home` at all. Revised:

- **The hub opens on Sessions**, and a session's row is itself the button: a click shows a background session in this
  window (or opens it in a new tab when this window is not `cmc home`'s), continues a closed one, and brings one from
  another terminal. Rows are grouped by what the click does; "details" keeps the last messages, the write box and the
  new tab.
- **Bring here.** Claude Code moves an interactive session to the background with `/background` (`/bg`), typed in that
  session; no other process can do it, and attaching to a session another terminal holds is refused. A plugin can run a
  slash command in its own session (`$.command.run`), so the hub asks the session's own cmc: `cmc bring <id>` writes
  `to-background` in that session's folder, its cmc (looking every 2 s) runs `/background`, which Claude Code queues
  until the session is idle, and the hub switches to it once `claude agents` lists it in the background, by id or, if
  the id changed, as the new background session in the same folder. A session without this cmc is told to type `/bg`.
