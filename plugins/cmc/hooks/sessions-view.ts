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
  pick(id: string): Promise<unknown>;
  back(): Promise<unknown>;
  /** Shows a background session in this terminal; only when this terminal runs "cmc home". */
  switchTo?: (attachId: string) => Promise<unknown>;
}

/** "Switch" on a row: an open background session other than this one, when this terminal can switch. */
function switchButton(el: PanelElements, session: SessionEntry, own: string | null, actions: SessionActions): Element[] {
  const { switchTo } = actions;
  const id = session.attachId;
  if (switchTo === undefined || id === undefined || session.id === own || session.status === 'ended') return [];
  return [el.Button({ key: `session-switch-${id}`, label: 'Switch', variant: 'primary', onPress: () => switchTo(id) })];
}

/** The list: open sessions, then the closed ones of the last days. */
export function drawSessionList(el: PanelElements, sessions: readonly SessionEntry[], own: string | null, actions: SessionActions, now: number): Element {
  const { Box, Text, Button } = el;
  if (sessions.length === 0) return Text({ dimColor: true, wrap: 'wrap', children: 'No sessions yet. Start Claude Code somewhere and it shows here.' });
  const row = (session: SessionEntry): Element =>
    Box({
      key: `session-${session.id}`,
      flexDirection: 'column',
      children: [
        Box({
          flexDirection: 'row',
          columnGap: 1,
          children: [
            Text({ color: session.project.color, bold: true, children: `● ${session.project.name}` }),
            Text({ ...(session.status === 'ended' ? { dimColor: true } : { color: STATE_COLOR[session.status] }), children: stateLabel(session) }),
            session.id === own ? Text({ dimColor: true, italic: true, children: '(this one)' }) : null,
            ...switchButton(el, session, own, actions),
            Button({ key: `session-pick-${session.id}`, label: 'Open', dimColor: true, onPress: () => actions.pick(session.id) }),
          ],
        }),
        Text({ dimColor: true, wrap: 'truncate-end', children: `  ${detailLine(session, now)}` }),
      ],
    });
  const open = sessions.filter((session) => session.status !== 'ended');
  const closed = sessions.filter((session) => session.status === 'ended');
  return Box({
    flexDirection: 'column',
    gap: 1,
    children: [
      ...open.map(row),
      closed.length > 0 ? Text({ dimColor: true, children: '─ Closed lately' }) : null,
      ...closed.map(row),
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
