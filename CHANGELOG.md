# Changelog

All notable changes to cmc (Claude Message Control). Versions follow [Semantic Versioning](https://semver.org/).

## 1.2.0 — 2026-12-03

### Added
- **Which project is this?** A row right above the prompt says `● <project>` in a colour of its own, the same every
  time for that folder, then the folder; the hub's header names the project too. The `projects` setting renames or
  recolours a folder.
- **Sessions tab**, where the hub opens (key `1`): every Claude Code session on the computer, from Claude Code's own
  list, each in its project's colour, grouped by what a click on it does: the one in this window, the background
  ones, the ones in other terminals, and the ones closed lately. **details** shows the title Claude Code gave it, its
  last messages and a box to write to it.
- **One window that switches:** `cmc home` shows a background session in the terminal (with none yet, it starts one in
  that folder); a click on another background session shows that one there while the one left keeps working in the
  background. **Open in new tab** puts one in a Windows Terminal tab titled and coloured as its project.
- **Bring a terminal here:** a click on a session open in another terminal moves it to the background (cmc runs
  `/bg` in it; a working one moves when its turn ends) and shows it in the window of `cmc home`.
- **+ New session** (recent projects, a folder found by name, or browsed to) starts a background session; a click on a
  closed one continues it.
- Command line: `cmc home`, `switch`, `bring`, `open-tab`, `new`, `resume`, `folders`, `transcript`,
  `sessions --format json`.

### Changed
- The hub's keys: Sessions 1, Messages 2, Subagents 3, Activity 4, Settings 5, Help 6. It opens on Sessions, and on
  Messages or Subagents when it opens by itself for a message held or a subagent started.
- A shorter header: the project and its state sit beside the name; the tabs wrap instead of being cut off; how
  messages are delivered is said in Messages and Subagents only.

## 1.1.2 — 2026-12-01

### Added
- Images and PDFs pasted into a held message or a `>> task` are no longer lost: cmc keeps each one as a file of the
  session (`cmc media`) and the message names its path, so the agent opens it with Read when the message arrives. A
  subagent given one may read that folder (`--add-dir`). If an item cannot be read, the message is held all the same
  and says so.

### Fixed
- After Esc, Claude Code does not take a plugin's prompt until you write something, so Send now and `/send` failed with
  "the session was stopped…". The messages now go to the prompt box: press Enter to send them; they stay held until
  you do.

## 1.1.1 — 2026-11-22

### Added
- **Help** in the hub (key `5`): how cmc works, section by section, like a short page of docs.
- Short flags for subagents: `-m` model, `-e` effort, `-w` whole conversation, `-s` summary, `-a` automatic return
  (`>> -m haiku -e low review the tests`), also after `;;dispatch N`. `cmc dispatch --stdin` reads what followed `>>`.

### Fixed
- `>> task` is now taken by the hub's module, like `;;`: a one-line notice and the prompt box emptied, instead of the
  old three-line notice with the task left in the box.
- Flags typed in the task of `cmc dispatch` (`--model`, `--effort`) were ignored; they now apply.
- The notice of a new subagent names the hub and `/held`, no longer `;;list` and `/cmc:release`.
- A subagent's row shows its state, time, context, model and effort on a line of their own, instead of a narrow column.
- The hub no longer prints "ui.render hook skipped … aborted" in the chat when a redraw cuts short its read of the
  subagents.
- Bottom right, the repository link reads **cmc**, not the whole address.

## 1.1.0 — 2026-11-21

### The cmc hub
- `/cmc` opens a panel beside the chat, drawn by Claude Code's own plugin engine and used with the mouse or the keyboard:
  Messages, Subagents, Activity and Settings, each with a line on what it is. It opens by itself when you hold a message
  or a subagent starts (`panelAutoOpen`), and `/cmc` closes it.
- Messages: a click on a message shows its actions (Send now, To subagent, Edit in the row, ↑, ↓, Delete); a box holds a
  message without `;;`; Send all and Clear.
- Send now: at once with the agent idle; while it works, into the prompt box for Ctrl+Enter, Claude Code's own send-now.
- Subagents: a New subagent task box; each subagent with its state, time, context, model and effort; its conversation as
  a chat, with a box to write to it, Send result to main and Stop.
- Settings: every mode explained and switched with one click; model and effort selectors.
- Header with the mark, "Claude Message Control" and "by r3v3rs3" (a link); version and repository at the bottom right.

### Holding
- What you hold while the agent works reaches it **when its turn ends**, with no command (`sendAtEnd`, on by default;
  `false` keeps the old behaviour).
- A held message leaves the prompt box at once, with a one-line notice instead of three.
- `/held` (a menu in Claude Code's own dialog) and `/send [N…]`.
- A line at the end of each turn says what is still held.
- Esc no longer leaves cmc thinking the agent is working.
- `holdTarget: "subagent"`: what you type after `;;` starts a subagent instead.

### Subagents
- Their session stays open after they answer (`dispatch.keepOpenMinutes`, 10 by default): write to them with
  `;;tell <id> <text>`, `cmc tell` or the hub; each answer comes back. A closed session is resumed.
- Model and effort: `dispatch.model` and `dispatch.effort` (`inherit` by default), or per task with `--model` and
  `--effort`.
- `dispatch.ignoreChanges`: paths other tools write into a subagent's worktree, not counted as its work.

### Fixes
- A message never leaves the queue unless its delivery was accepted.
- Stopping a subagent while it saved an answer could leave it marked as waiting.
- Stop delivers even while another plugin's Stop hook continues the turn.

## 1.0.0 — 2026-11-21

First release.

### Hold and release
- Prompts that start with `;;` are held: the agent does not see them and is not interrupted.
- `/cmc:release`, `;;end` and `;;now` hand held messages over: all of them, or only some (`;;end 2`, `;;now 1 3`).
  Nothing is ever handed over in the middle of a turn: while the agent works, `;;now` waits for the end of the turn.
- Control words manage the queue without involving the agent: `;;list`, `;;edit`, `;;rm`, `;;clear`, `;;move`,
  `;;up`, `;;down`, `;;top`, `;;bottom`, `;;help`.
- The queue survives closing and resuming the session; inactive sessions are cleaned up after 30 days.
- A status line shows `✉ N held · ⚙ M agents`.

### Dispatch to a second agent
- `>> task` starts a second agent that forks the conversation; `>> --pack task` gives it a short summary instead.
- In a git repository it works in its own worktree; a clean worktree is removed when it ends, one with changes is kept.
- `;;agents`, `;;log`, `;;cancel` and `;;dispatch N` manage agents from the prompt.
- Its result comes back to the queue as a held message from that agent; with `--auto` it is handed over by itself
  at the end of a turn.

### Command line
- `cmc` does all of the above from another terminal, finding the session started in the current folder.
- `cmc config` and `cmc config init` show and create the settings file.

### Settings
- `config.json` in the plugin data directory: prefixes, how dispatched agents start and what they may do, retention.
  Wrong values fall back to their defaults and are reported; `bypassPermissions` is never accepted.

### Platform
- TypeScript run directly by Node 22.18 or newer; no build step and no runtime dependencies.
- Written for Windows, macOS and Linux; tested on Windows 11.
