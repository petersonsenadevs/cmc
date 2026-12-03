// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// The hub's Sessions tab: every Claude Code session on the machine, each with its
// project's colour, and, for the one picked, its last exchange and what can be
// done with it (ADR 004). The data comes from `cmc sessions --format json` and
// `cmc transcript <id> --format json`; the panel passes what each button does.
//
// Engine code: no `node:` imports.

import type { Element, PanelElements } from './panel.ts';

/** A session as `cmc sessions --format json` lists it. */
export interface SessionEntry {
  id: string;
  cwd: string;
  project: { name: string; color: string };
  status: 'working' | 'idle' | 'ended';
  kind: 'interactive' | 'background' | null;
  attachId?: string;
  name?: string;
  /** On screen in a terminal that runs "cmc home". */
  shown?: true;
  held: number;
  agents: number;
  lastActiveAt: string;
  endedAt: string | null;
}

/** The end of a session's transcript, as `cmc transcript <id> --format json` gives it. */
export interface SessionTail {
  title: string | null;
  lines: { role: 'you' | 'claude'; text: string; at: string }[];
}

/** Colours of the states, the hub's own (panel.ts COLORS). */
const STATE_COLOR = { working: '#F5A524', idle: '#2BB673' } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads the sessions; anything that is not one is left out. */
export function parseSessions(text: string): SessionEntry[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is SessionEntry => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.cwd !== 'string' || !isRecord(entry.project)) return false;
    return typeof entry.project.name === 'string' && typeof entry.project.color === 'string' && ['working', 'idle', 'ended'].includes(String(entry.status));
  });
}

/** Reads the end of a transcript; nothing readable is an empty one. */
export function parseTail(text: string): SessionTail {
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value) || !Array.isArray(value.lines)) return { title: null, lines: [] };
    const lines = value.lines.filter(
      (line): line is SessionTail['lines'][number] => isRecord(line) && (line.role === 'you' || line.role === 'claude') && typeof line.text === 'string',
    );
    return { title: typeof value.title === 'string' ? value.title : null, lines };
  } catch {
    return { title: null, lines: [] };
  }
}

/** "now", "5m ago", "3h ago", "2d ago". */
export function ago(iso: string, now: number): string {
  const ms = now - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 60_000) return 'now';
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

/** How a session's state reads. */
export function stateLabel(session: SessionEntry): string {
  if (session.status === 'ended') return 'closed';
  const how = session.kind === 'background' ? 'in the background' : 'in its own terminal';
  return `${session.status === 'working' ? 'working' : 'idle'} · ${how}`;
}

/** The second line of a row: folder, what it holds, when it was last active. */
export function detailLine(session: SessionEntry, now: number): string {
  const parts = [session.cwd];
  if (session.held > 0) parts.push(`${session.held} held`);
  if (session.agents > 0) parts.push(`${session.agents} ${session.agents === 1 ? 'subagent' : 'subagents'}`);
  parts.push(ago(session.endedAt ?? session.lastActiveAt, now));
  return parts.join(' · ');
}

/** What the panel does for each button of the tab. */
export interface SessionActions {
  /** Opens a session's details. */
  pick(id: string): Promise<unknown>;
  back(): Promise<unknown>;
  /** Opens the folder browser for a new session. */
  browse(): Promise<unknown>;
  /** Continues a closed session in the background (and shows it here when this window can switch). */
  resume(id: string): Promise<unknown>;
  /** Shows a background session in this window; only when this window runs "cmc home". */
  switchTo?: (attachId: string) => Promise<unknown>;
  /** Opens a background session in a new terminal tab. */
  openTab(attachId: string): Promise<unknown>;
  /** Asks a session open in another terminal to move to the background, then shows it here. */
  bring(id: string): Promise<unknown>;
}

/** Where a session's row leads when clicked. */
export type SessionGo = 'here' | 'switch' | 'tab' | 'bring' | 'resume';

/**
 * What one click on a session does: the one on screen stays; a background one
 * is shown in this window (or a new tab, when this window cannot switch); one
 * in another terminal is brought here; a closed one continues.
 */
export function goOf(session: SessionEntry, own: string | null, canSwitch: boolean): SessionGo {
  if (session.id === own) return 'here';
  if (session.status === 'ended') return 'resume';
  if (session.kind === 'background' && session.attachId !== undefined) return canSwitch ? 'switch' : 'tab';
  return 'bring';
}

/** What a session's row says after its name: its state, what it holds, and when it was last active. */
export function rowLine(session: SessionEntry, now: number): string {
  const parts = [session.status === 'ended' ? 'closed' : session.status];
  if (session.held > 0) parts.push(`${session.held} held`);
  if (session.agents > 0) parts.push(`${session.agents} ${session.agents === 1 ? 'subagent' : 'subagents'}`);
  parts.push(ago(session.endedAt ?? session.lastActiveAt, now));
  return parts.join(' · ');
}

/** The folders sessions worked in, most recent first, each once: what "New session" offers first. */
export function recentProjects(sessions: readonly SessionEntry[], limit = 8): { cwd: string; name: string; color: string }[] {
  const seen = new Set<string>();
  const recent: { cwd: string; name: string; color: string }[] = [];
  const byRecent = [...sessions].sort((a, b) => (b.endedAt ?? b.lastActiveAt).localeCompare(a.endedAt ?? a.lastActiveAt));
  for (const session of byRecent) {
    const key = session.cwd.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    recent.push({ cwd: session.cwd, name: session.project.name, color: session.project.color });
    if (recent.length === limit) break;
  }
  return recent;
}

/** The folder above, or null at the top (a drive or "/"). */
export function parentFolder(path: string): string | null {
  const slashed = path.replace(/\\/g, '/').replace(/\/+$/, '');
  if (slashed === '' || /^[A-Za-z]:$/.test(slashed)) return null;
  const cut = slashed.lastIndexOf('/');
  if (cut < 0) return null;
  const up = slashed.slice(0, cut);
  const windows = /^[A-Za-z]:/.test(path);
  if (up === '' ) return '/';
  if (windows && /^[A-Za-z]:$/.test(up)) return `${up}\\`;
  return windows ? up.replace(/\//g, '\\') : up;
}

/** A folder inside another, spelled the way the system spells it. */
export function childFolder(path: string, name: string): string {
  const windows = /^[A-Za-z]:/.test(path);
  const separator = windows ? '\\' : '/';
  return path.endsWith('/') || path.endsWith('\\') ? `${path}${name}` : `${path}${separator}${name}`;
}

/** What the folder browser shows. */
export interface BrowserModel {
  recent: { cwd: string; name: string; color: string }[];
  path: string;
  folders: string[];
  drives: string[];
  /** The last search: what was typed and the folders found; null before any. */
  search: { query: string; found: { path: string; name: string }[] } | null;
}

export interface BrowserActions {
  back(): Promise<unknown>;
  go(path: string): Promise<unknown>;
  start(path: string): Promise<unknown>;
  /** A folder name to look for under the folder shown, or a whole path to go to. */
  search(text: string): Promise<unknown>;
}

/** Whether what was typed in the search box is a whole path (to go to) rather than a name (to look for). */
export function isPath(text: string): boolean {
  return /^[A-Za-z]:[\\/]?/.test(text.trim()) || text.trim().startsWith('/') || text.trim().startsWith('~');
}

/** How many folders of one folder are listed. */
export const FOLDERS_SHOWN = 40;

/** "New session": recent projects first, then a folder to browse to. */
export function drawBrowser(el: PanelElements, model: BrowserModel, actions: BrowserActions): Element {
  const { Box, Text, Button, Input } = el;
  const up = parentFolder(model.path);
  const found = model.search;
  return Box({
    flexDirection: 'column',
    gap: 1,
    children: [
      Box({
        flexDirection: 'row',
        columnGap: 1,
        children: [Button({ key: 'browse-back', label: '← Sessions', dimColor: true, onPress: () => actions.back() }), Text({ bold: true, children: 'New session' })],
      }),
      Input({ key: 'browse-search', placeholder: `Find a folder by name (under ${model.path}), or paste a path`, submitLabel: 'Find', onSubmit: (text) => actions.search(text) }),
      found === null ? null : Text({ dimColor: true, children: `─ Found for "${found.query}"` }),
      found !== null && found.found.length === 0 ? Text({ dimColor: true, wrap: 'wrap', children: `No folder named like "${found.query}" under ${model.path}. Go up a folder or a drive and find again.` }) : null,
      ...(found?.found ?? []).map((folder, index) =>
        Box({
          key: `browse-found-${index}`,
          flexDirection: 'row',
          columnGap: 1,
          children: [
            Text({ bold: true, children: folder.name }),
            Text({ dimColor: true, wrap: 'truncate-end', children: folder.path }),
            Button({ key: `browse-start-found-${index}`, label: 'Start here', variant: 'primary', onPress: () => actions.start(folder.path) }),
            Button({ key: `browse-open-found-${index}`, label: 'Go', dimColor: true, onPress: () => actions.go(folder.path) }),
          ],
        }),
      ),
      model.recent.length === 0 ? null : Text({ dimColor: true, children: '─ Recent projects' }),
      ...model.recent.map((project, index) =>
        Box({
          key: `browse-recent-${index}`,
          flexDirection: 'row',
          columnGap: 1,
          children: [
            Text({ color: project.color, bold: true, children: `● ${project.name}` }),
            Text({ dimColor: true, wrap: 'truncate-end', children: project.cwd }),
            Button({ key: `browse-start-recent-${index}`, label: 'Start here', onPress: () => actions.start(project.cwd) }),
          ],
        }),
      ),
      Text({ dimColor: true, children: '─ Browse' }),
      model.drives.length === 0
        ? null
        : Box({
            key: 'browse-drives',
            flexDirection: 'row',
            columnGap: 1,
            flexWrap: 'wrap',
            children: model.drives.map((drive) => Button({ key: `browse-drive-${drive}`, label: drive, dimColor: true, onPress: () => actions.go(drive) })),
          }),
      Box({
        flexDirection: 'row',
        columnGap: 1,
        children: [
          up === null ? null : Button({ key: 'browse-up', label: '..', dimColor: true, onPress: () => actions.go(up) }),
          Text({ bold: true, wrap: 'truncate-end', children: model.path }),
        ],
      }),
      Box({
        key: 'browse-folders',
        flexDirection: 'row',
        columnGap: 1,
        flexWrap: 'wrap',
        children:
          model.folders.length === 0
            ? [Text({ dimColor: true, children: 'No folders here.' })]
            : model.folders.slice(0, FOLDERS_SHOWN).map((name) => Button({ key: `browse-go-${name}`, label: `${name}/`, dimColor: true, onPress: () => actions.go(childFolder(model.path, name)) })),
      }),
      model.folders.length > FOLDERS_SHOWN ? Text({ dimColor: true, children: `…and ${model.folders.length - FOLDERS_SHOWN} more` }) : null,
      Button({ key: 'browse-start-here', label: `Start a session in ${model.path}`, variant: 'primary', onPress: () => actions.start(model.path) }),
    ],
  });
}

/** How many closed sessions the list shows. */
export const CLOSED_SHOWN = 5;

/** What the list needs besides the sessions. */
export interface ListState {
  own: string | null;
  /** This window runs "cmc home": a background session can be shown in it. */
  canSwitch: boolean;
  /** The session being brought here, by id, while it moves. */
  bringing: string | null;
  /** The command that makes a window cmc's, for the hint when this one is not. */
  homeCommand: string;
  now: number;
}

/** The section headers of the list: what a click does in each. */
export const SECTION = Object.freeze({
  here: '─ In this window',
  switch: '─ In the background · click one to show it here',
  tab: '─ In the background · click one to open it in a new tab',
  bring: '─ In other terminals · click one to bring it here',
  resume: '─ Closed lately · click one to continue it',
});

/**
 * The list, one line a session, grouped by what a click on it does: the one
 * in this window, background ones, ones in other terminals, closed ones.
 */
export function drawSessionList(el: PanelElements, sessions: readonly SessionEntry[], state: ListState, actions: SessionActions): Element {
  const { Box, Text, Button } = el;
  const start = Button({ key: 'session-new', label: '+ New session', variant: 'primary', onPress: () => actions.browse() });
  if (sessions.length === 0) return Box({ flexDirection: 'column', gap: 1, children: [start, Text({ dimColor: true, wrap: 'wrap', children: 'No sessions yet.' })] });

  const press = (session: SessionEntry, go: SessionGo): Promise<unknown> => {
    const attachId = session.attachId ?? '';
    if (go === 'switch' && actions.switchTo !== undefined) return actions.switchTo(attachId);
    if (go === 'tab') return actions.openTab(attachId);
    if (go === 'bring') return actions.bring(session.id);
    if (go === 'resume') return actions.resume(session.id);
    return actions.pick(session.id);
  };
  const stateText = (session: SessionEntry) => Text({ ...(session.status === 'ended' ? { dimColor: true } : { color: STATE_COLOR[session.status] }), children: rowLine(session, state.now) });
  const row = (session: SessionEntry, go: SessionGo): Element =>
    Box({
      key: `session-${session.id}`,
      flexDirection: 'row',
      columnGap: 1,
      children: [
        go === 'here'
          ? Text({ color: session.project.color, bold: true, children: `● ${session.project.name}` })
          : Button({
              key: `session-go-${session.id}`,
              label: session.project.name,
              plain: true,
              onPress: () => press(session, go),
              children: [Text({ color: session.project.color, bold: true, children: `● ${session.project.name}` })],
            }),
        stateText(session),
        session.id === state.bringing ? Text({ color: STATE_COLOR.working, italic: true, children: 'coming here…' }) : null,
        Button({ key: `session-pick-${session.id}`, label: 'details', plain: true, dimColor: true, onPress: () => actions.pick(session.id) }),
      ],
    });

  const groups: Record<SessionGo, SessionEntry[]> = { here: [], switch: [], tab: [], bring: [], resume: [] };
  for (const session of sessions) groups[goOf(session, state.own, state.canSwitch)].push(session);
  const section = (go: SessionGo, list: readonly SessionEntry[]): Element[] =>
    list.length === 0 ? [] : [Box({ key: `section-${go}`, flexDirection: 'column', children: [Text({ dimColor: true, children: SECTION[go] }), ...list.map((session) => row(session, go))] })];
  const hidden = groups.resume.length - CLOSED_SHOWN;
  return Box({
    flexDirection: 'column',
    gap: 1,
    children: [
      start,
      ...section('here', groups.here),
      ...section('switch', groups.switch),
      ...section('tab', groups.tab),
      ...section('bring', groups.bring),
      ...section('resume', groups.resume.slice(0, CLOSED_SHOWN)),
      hidden > 0 ? Text({ dimColor: true, children: `…and ${hidden} more closed` }) : null,
      state.canSwitch
        ? null
        : Text({ dimColor: true, wrap: 'wrap', children: `To switch this window between sessions, open it as cmc's: ${state.homeCommand}` }),
    ],
  });
}

/** One session: its project, state, title and last messages, then what can be done with it. */
export function drawSessionDetail(
  el: PanelElements,
  session: SessionEntry,
  tail: SessionTail,
  own: string | null,
  actions: SessionActions,
  extra: readonly Element[],
  now: number,
): Element {
  const { Box, Text, Button } = el;
  const messages =
    tail.lines.length === 0
      ? [Text({ dimColor: true, children: 'No messages yet.' })]
      : tail.lines.map((line, index) =>
          Box({
            key: `session-line-${index}`,
            flexDirection: 'column',
            children: [
              Text({ bold: true, ...(line.role === 'you' ? { color: session.project.color } : {}), children: line.role === 'you' ? 'You' : 'Claude' }),
              Text({ wrap: 'wrap', maxLines: 6, children: line.text }),
            ],
          }),
        );
  return Box({
    flexDirection: 'column',
    gap: 1,
    children: [
      Box({
        flexDirection: 'row',
        columnGap: 1,
        children: [
          Button({ key: 'session-back', label: '← Sessions', dimColor: true, onPress: () => actions.back() }),
          Text({ color: session.project.color, bold: true, children: `● ${session.project.name}` }),
          Text({ ...(session.status === 'ended' ? { dimColor: true } : { color: STATE_COLOR[session.status] }), children: stateLabel(session) }),
          session.id === own ? Text({ dimColor: true, italic: true, children: '(this one)' }) : null,
        ],
      }),
      Text({ dimColor: true, wrap: 'truncate-end', children: detailLine(session, now) }),
      tail.title === null ? null : Text({ bold: true, wrap: 'wrap', children: tail.title }),
      ...messages,
      ...extra,
    ],
  });
}
