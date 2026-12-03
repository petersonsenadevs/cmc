// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// Every Claude Code session on the machine, for the hub's Sessions tab (ADR 004):
// which project it is, whether it is working, idle, ended or silent, what it
// holds. All sessions with cmc share one data folder, so one read sees them all.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { identityFor } from '../hooks/identity.ts';
import { CONFIG_FILE } from './config.ts';
import { listSessions, type SessionRecord } from './sessions.ts';

/** Written by each open session's hooks module (hooks/heartbeat.ts). */
export const HEARTBEAT_FILE = 'alive.json';
/** How often an open session writes it. */
export const HEARTBEAT_MS = 30_000;
/** A session silent for longer is no longer counted as open. */
export const ALIVE_WITHIN_MS = 3 * HEARTBEAT_MS;
/** Ended sessions are listed from the last days only, and not more than this many. */
export const ENDED_DAYS = 7;
export const ENDED_LIMIT = 20;
/** Silent for longer, a session was closed with its window: it is listed with the ended ones. */
export const SILENT_FOR_MS = 12 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `working`: open, a turn is running. `idle`: open, waiting for the person.
 * `ended`: closed the normal way. `silent`: never said it ended, but has not
 * been heard from for a while (closed with the window, crashed, or a cmc too
 * old to send a heartbeat); after SILENT_FOR_MS it counts as ended.
 */
export type SessionStatus = 'working' | 'idle' | 'ended' | 'silent';

/** What a session wrote in its tab when cmc opened it (hooks/heartbeat.ts reads CMC_TAB). */
export interface SessionTab {
  /** The Windows Terminal window cmc opens sessions in. */
  window: string;
  /** When cmc opened the tab: the order of the tabs. */
  openedAt: string;
}

export interface SessionOverview {
  id: string;
  cwd: string;
  project: { name: string; color: string };
  status: SessionStatus;
  /** Messages held for it. */
  held: number;
  /** Its subagents still working. */
  agents: number;
  startedAt: string;
  lastActiveAt: string;
  endedAt: string | null;
  /** The last heartbeat, when there was one. */
  heardAt: string | null;
  transcriptPath?: string;
  tab?: SessionTab;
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

/** How a session reads now, from its folder. */
export function statusOf(record: SessionRecord, heard: string | null, turnActive: boolean, now: number): SessionStatus {
  if (record.endedAt) return 'ended';
  // Just started, before its first heartbeat lands, counts as heard.
  const last = Math.max(heard === null ? 0 : Date.parse(heard), Date.parse(record.lastActiveAt) || 0);
  if (now - last > SILENT_FOR_MS) return 'ended';
  if (now - last > ALIVE_WITHIN_MS) return 'silent';
  return turnActive ? 'working' : 'idle';
}

/** One session, as the hub lists it. */
export function overviewOf(record: SessionRecord, dataDir: string, now: number = Date.now(), settings: string | null = settingsText(dataDir)): SessionOverview {
  const folder = record.dir;
  const heartbeat = readJson(join(folder, HEARTBEAT_FILE));
  const heard = typeof field(heartbeat, 'at') === 'string' ? String(field(heartbeat, 'at')) : null;
  const tab = field(heartbeat, 'tab');
  const window = field(tab, 'window');
  const openedAt = field(tab, 'openedAt');
  const turnActive = field(readJson(join(folder, 'state.json')), 'turnActive') === true;
  const active = field(readJson(join(folder, 'agents', 'active.json')), 'active');
  const { name, color } = identityFor(record.cwd, settings);
  return {
    id: record.id,
    cwd: record.cwd,
    project: { name, color },
    status: statusOf(record, heard, turnActive, now),
    held: lines(join(folder, 'queue.jsonl')),
    agents: typeof active === 'number' && active > 0 ? Math.floor(active) : 0,
    startedAt: record.startedAt,
    lastActiveAt: record.lastActiveAt,
    endedAt: record.endedAt,
    heardAt: heard,
    ...(record.transcriptPath ? { transcriptPath: record.transcriptPath } : {}),
    ...(typeof window === 'string' && typeof openedAt === 'string' ? { tab: { window, openedAt } } : {}),
  };
}

const ORDER: Record<SessionStatus, number> = { working: 0, idle: 1, silent: 2, ended: 3 };

/**
 * Every session of the data folders: open ones first (working, then idle,
 * then silent), each group most recently active first; ended ones from the
 * last days only, up to a limit.
 */
export function sessionsOverview(dataDirs: readonly string[], now: number = Date.now()): SessionOverview[] {
  const all = dataDirs.flatMap((dataDir) => {
    const settings = settingsText(dataDir);
    return listSessions([dataDir]).map((record) => overviewOf(record, dataDir, now, settings));
  });
  const sorted = all.sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.lastActiveAt.localeCompare(a.lastActiveAt));
  const recent = (session: SessionOverview) => now - Date.parse(session.endedAt ?? session.lastActiveAt) <= ENDED_DAYS * DAY_MS;
  const open = sorted.filter((session) => session.status !== 'ended');
  const ended = sorted.filter((session) => session.status === 'ended' && recent(session)).slice(0, ENDED_LIMIT);
  return [...open, ...ended];
}

/** Whether a session folder has a heartbeat at all (a session of a cmc from before 1.2.0 has none). */
export function hasHeartbeat(sessionFolder: string): boolean {
  return existsSync(join(sessionFolder, HEARTBEAT_FILE));
}
