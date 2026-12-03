// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// Every Claude Code session on the machine, for the hub's Sessions tab (ADR 004).
// Which ones are open comes from Claude Code itself (`claude agents --json`: every
// interactive and background session, busy or idle, and the id that attaches a
// background one); cmc adds the project and its colour, what each one holds, and
// the sessions that ended lately, to resume. If Claude Code cannot be asked, the
// heartbeat each session writes (hooks/heartbeat.ts) tells open from closed.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { identityFor } from '../hooks/identity.ts';
import { CONFIG_FILE } from './config.ts';
import { liveLaunchers } from './launcher.ts';
import { listSessions, type SessionRecord } from './sessions.ts';

/** Written by each open session's hooks module (hooks/heartbeat.ts). */
export const HEARTBEAT_FILE = 'alive.json';
/** How often an open session writes it. */
export const HEARTBEAT_MS = 30_000;
/** Without Claude Code's list: a session silent for longer is no longer counted as open. */
export const ALIVE_WITHIN_MS = 3 * HEARTBEAT_MS;
/** Ended sessions are listed from the last days only, and not more than this many. */
export const ENDED_DAYS = 7;
export const ENDED_LIMIT = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/** `working`: open, a turn is running. `idle`: open, waiting. `ended`: closed; resumable. */
export type SessionStatus = 'working' | 'idle' | 'ended';

/** One entry of `claude agents --json`, as far as cmc reads it. */
export interface LiveSession {
  sessionId: string;
  cwd: string;
  kind: 'interactive' | 'background';
  /** Background sessions only: the short id `claude attach` takes. */
  id?: string;
  name?: string;
  pid?: number;
  /** When it started, in milliseconds. */
  startedAt?: number;
  busy: boolean;
}

export interface SessionOverview {
  id: string;
  cwd: string;
  project: { name: string; color: string };
  status: SessionStatus;
  /** How it runs, while open: in a terminal of its own, or in the background (switchable). */
  kind: 'interactive' | 'background' | null;
  /** The id `claude attach` takes: background sessions only. */
  attachId?: string;
  /** The name Claude Code shows for it. */
  name?: string;
  /** On screen in a terminal that runs "cmc home": the hub can switch that terminal to another session. */
  shown?: true;
  /** Messages held for it. */
  held: number;
  /** Its subagents still working. */
  agents: number;
  lastActiveAt: string;
  endedAt: string | null;
  transcriptPath?: string;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    // Missing, or caught mid-write: as if there were none this time.
    return null;
  }
}

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value ? (value as Record<string, unknown>)[key] : undefined;
}

function lines(path: string): number {
  try {
    return readFileSync(path, 'utf8').split('\n').filter((line) => line.trim() !== '').length;
  } catch {
    return 0;
  }
}

function settingsText(dataDir: string): string | null {
  try {
    return readFileSync(join(dataDir, CONFIG_FILE), 'utf8');
  } catch {
    return null;
  }
}

/** The sessions in the text of `claude agents --json`; null when it is not that list. */
export function parseLiveSessions(text: string): LiveSession[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;
  const sessions: LiveSession[] = [];
  for (const entry of parsed) {
    const sessionId = field(entry, 'sessionId');
    const cwd = field(entry, 'cwd');
    const kind = field(entry, 'kind');
    if (typeof sessionId !== 'string' || typeof cwd !== 'string') continue;
    const id = field(entry, 'id');
    const name = field(entry, 'name');
    const pid = field(entry, 'pid');
    const startedAt = field(entry, 'startedAt');
    // Interactive sessions say "status", background ones "state": busy, or anything else.
    const activity = field(entry, 'status') ?? field(entry, 'state');
    sessions.push({
      sessionId,
      cwd,
      kind: kind === 'background' ? 'background' : 'interactive',
      ...(typeof id === 'string' && kind === 'background' ? { id } : {}),
      ...(typeof name === 'string' ? { name } : {}),
      ...(typeof pid === 'number' ? { pid } : {}),
      ...(typeof startedAt === 'number' ? { startedAt } : {}),
      busy: activity === 'busy' || activity === 'running' || activity === 'working',
    });
  }
  return sessions;
}

/** Every open session, as Claude Code lists it; null when it cannot be asked (an older version, no `claude`). */
export function liveSessions(claude: readonly string[] = [process.env.CMC_CLAUDE_BIN || 'claude']): LiveSession[] | null {
  const [command, ...args] = claude;
  if (command === undefined) return null;
  const run = spawnSync(command, [...args, 'agents', '--json'], { encoding: 'utf8', timeout: 10_000, windowsHide: true });
  return run.status === 0 ? parseLiveSessions(run.stdout) : null;
}

/** Without Claude Code's list: open while its heartbeat (or its last activity) is recent. */
function heardLately(record: SessionRecord, now: number): boolean {
  const at = field(readJson(join(record.dir, HEARTBEAT_FILE)), 'at');
  const last = Math.max(typeof at === 'string' ? Date.parse(at) || 0 : 0, Date.parse(record.lastActiveAt) || 0);
  return now - last <= ALIVE_WITHIN_MS;
}

const ORDER: Record<SessionStatus, number> = { working: 0, idle: 1, ended: 2 };

/**
 * Every session: open ones first (working, then idle), each group most
 * recently active first; ended ones from the last days only, up to a limit.
 * @param live Claude Code's list of open sessions; null to go by heartbeats.
 */
export function sessionsOverview(dataDirs: readonly string[], live: readonly LiveSession[] | null, now: number = Date.now()): SessionOverview[] {
  const records = new Map<string, { record: SessionRecord; dataDir: string }>();
  for (const dataDir of dataDirs) for (const record of listSessions([dataDir])) records.set(record.id, { record, dataDir });
  const settings = new Map(dataDirs.map((dataDir) => [dataDir, settingsText(dataDir)]));
  const firstSettings = dataDirs[0] === undefined ? null : (settings.get(dataDirs[0]) ?? null);

  const describe = (cwd: string, dataDir: string | undefined, folder: string | undefined) => {
    const { name, color } = identityFor(cwd, dataDir === undefined ? firstSettings : (settings.get(dataDir) ?? null));
    const active = folder === undefined ? undefined : field(readJson(join(folder, 'agents', 'active.json')), 'active');
    return {
      project: { name, color },
      held: folder === undefined ? 0 : lines(join(folder, 'queue.jsonl')),
      agents: typeof active === 'number' && active > 0 ? Math.floor(active) : 0,
    };
  };

  const shown = new Set(dataDirs.flatMap((dataDir) => liveLaunchers(dataDir).map((launcher) => launcher.sessionId)));
  const open: SessionOverview[] = [];
  const openIds = new Set<string>();
  if (live !== null) {
    for (const session of live) {
      const known = records.get(session.sessionId);
      openIds.add(session.sessionId);
      open.push({
        ...(shown.has(session.sessionId) ? { shown: true as const } : {}),
        id: session.sessionId,
        cwd: session.cwd,
        ...describe(session.cwd, known?.dataDir, known?.record.dir),
        status: session.busy ? 'working' : 'idle',
        kind: session.kind,
        ...(session.id === undefined ? {} : { attachId: session.id }),
        ...(session.name === undefined ? {} : { name: session.name }),
        // A session cmc has no record of (cmc not loaded there): its start is all there is.
        lastActiveAt: known?.record.lastActiveAt ?? new Date(session.startedAt ?? now).toISOString(),
        endedAt: null,
        ...(known?.record.transcriptPath ? { transcriptPath: known.record.transcriptPath } : {}),
      });
    }
  }

  const ended: SessionOverview[] = [];
  for (const { record, dataDir } of records.values()) {
    if (openIds.has(record.id)) continue;
    const isOpen = live === null && !record.endedAt && heardLately(record, now);
    const turnActive = field(readJson(join(record.dir, 'state.json')), 'turnActive') === true;
    const overview: SessionOverview = {
      id: record.id,
      cwd: record.cwd,
      ...describe(record.cwd, dataDir, record.dir),
      status: isOpen ? (turnActive ? 'working' : 'idle') : 'ended',
      kind: isOpen ? 'interactive' : null,
      lastActiveAt: record.lastActiveAt,
      // Closed with its window, it never said so: its last activity is when it ended.
      endedAt: isOpen ? null : (record.endedAt ?? record.lastActiveAt),
      ...(record.transcriptPath ? { transcriptPath: record.transcriptPath } : {}),
    };
    (isOpen ? open : ended).push(overview);
  }

  const byRecent = (a: SessionOverview, b: SessionOverview) => ORDER[a.status] - ORDER[b.status] || b.lastActiveAt.localeCompare(a.lastActiveAt);
  const recent = ended.filter((session) => now - Date.parse(session.endedAt ?? session.lastActiveAt) <= ENDED_DAYS * DAY_MS);
  return [...open.sort(byRecent), ...recent.sort(byRecent).slice(0, ENDED_LIMIT)];
}
