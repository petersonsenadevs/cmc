// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// One terminal that switches between Claude Code sessions (ADR 004, D-045).
//
// The person runs `cmc home` in a terminal instead of `claude`. It shows one
// background session there (`claude attach <id>`) and says which in
// `launchers/<pid>.json` of the data folder. "Switch" in the hub of the session
// on screen writes the next one into `launchers/<pid>.next`; the launcher drops
// the attach client it runs (the session itself keeps working in the background)
// and attaches the next one, in the same terminal.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, unwatchFile, watchFile } from 'node:fs';
import { join } from 'node:path';
import { writeFileAtomic } from './atomic-write.ts';
import { CmcError } from './errors.ts';
import type { LiveSession } from './session-overview.ts';

export const LAUNCHERS_DIR = 'launchers';
/** Background ids as `claude --bg` prints them, and names as `claude agents` shows them. */
const ATTACH_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** What a launcher says about itself. */
export interface LauncherRecord {
  pid: number;
  /** The attach id of the session on screen, and its full id when known. */
  showing: string | null;
  sessionId: string | null;
  startedAt: string;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function launchersDir(dataDir: string): string {
  return join(dataDir, LAUNCHERS_DIR);
}

/** The launchers running now; the files of those that are gone are removed. */
export function liveLaunchers(dataDir: string, alive: (pid: number) => boolean = isAlive): LauncherRecord[] {
  const dir = launchersDir(dataDir);
  if (!existsSync(dir)) return [];
  const records: LauncherRecord[] = [];
  for (const name of readdirSync(dir)) {
    if (!/^\d+\.json$/.test(name)) continue;
    const path = join(dir, name);
    let record: LauncherRecord;
    try {
      record = JSON.parse(readFileSync(path, 'utf8')) as LauncherRecord;
    } catch {
      continue;
    }
    if (typeof record.pid !== 'number' || !alive(record.pid)) {
      rmSync(path, { force: true });
      rmSync(join(dir, `${name.slice(0, -'.json'.length)}.next`), { force: true });
      continue;
    }
    records.push(record);
  }
  return records;
}

/** The launcher that shows a session (by its full id), if any. */
export function launcherShowing(dataDir: string, sessionId: string, alive?: (pid: number) => boolean): LauncherRecord | undefined {
  return liveLaunchers(dataDir, alive).find((launcher) => launcher.sessionId === sessionId);
}

/**
 * Asks the launcher that shows `fromSessionId` to show `target` instead.
 * @throws CmcError NOT_SHOWN when no launcher shows that session (it runs in a terminal of its own).
 */
export function requestSwitch(dataDir: string, fromSessionId: string, target: string, alive?: (pid: number) => boolean): LauncherRecord {
  if (!ATTACH_ID.test(target)) throw new CmcError('BAD_USAGE', `"${target}" is not a background session id.`);
  const launcher = launcherShowing(dataDir, fromSessionId, alive);
  if (launcher === undefined) {
    throw new CmcError('NOT_SHOWN', 'This session is not shown by "cmc home", so cmc cannot switch its terminal. Open the other one in a new tab instead.');
  }
  writeFileAtomic(join(launchersDir(dataDir), `${launcher.pid}.next`), target);
  return launcher;
}

/** The session to show first: the one named, else the most recently started background session. */
export function firstTarget(live: readonly LiveSession[], wanted: string | undefined): LiveSession | undefined {
  const background = live.filter((session) => session.kind === 'background' && session.id !== undefined);
  if (wanted !== undefined) {
    return background.find((session) => session.id === wanted || session.sessionId.startsWith(wanted) || session.name === wanted || session.name?.includes(wanted));
  }
  return [...background].sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0))[0];
}

/** Escape sequences that undo what a full-screen client may have left on: the other screen, mouse reporting, bracketed paste, a hidden cursor. */
export const RESET_SCREEN = '\x1b[?1049l\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?1006l\x1b[?2004l\x1b[0m\x1b[?25h';

export interface LauncherOptions {
  /** Every cmc data folder: the hub of a session may write to any of them (an installed cmc, one from a folder). */
  dataDirs: readonly string[];
  claude: readonly string[];
  /** Claude Code's list of open sessions, asked again when needed. */
  live: () => LiveSession[] | null;
  /** The session to show first (an attach id or a name); the latest background one when left out. */
  wanted?: string;
  out?: NodeJS.WritableStream;
}

/** Stops an attach client and what it started; the session it showed keeps running. */
function dropClient(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill('SIGTERM');
}

/**
 * Runs the launcher until the person leaves the session on screen (Ctrl+Z, or
 * the session ends) without asking for another one.
 * @returns The exit code to end with.
 */
export function runLauncher({ dataDirs, claude, live, wanted, out = process.stdout }: LauncherOptions): Promise<number> {
  if (dataDirs.length === 0) throw new CmcError('NO_DATA_DIR', 'cmc has no data folder yet: start Claude Code with cmc once.');
  const sessions = live();
  if (sessions === null) throw new CmcError('NO_CLAUDE', 'cmc could not ask Claude Code for its sessions ("claude agents --json"). Is Claude Code 2.1.335 or newer installed?');
  const first = firstTarget(sessions, wanted);
  if (first?.id === undefined) {
    throw new CmcError(
      'NO_SESSION',
      wanted === undefined
        ? 'No background session to show yet. Start one with "claude --bg" in a project, or from the hub (Sessions, New session).'
        : `No background session "${wanted}". "claude agents" lists them.`,
    );
  }

  const dirs = dataDirs.map(launchersDir);
  for (const dir of dirs) mkdirSync(dir, { recursive: true });
  const recordPaths = dirs.map((dir) => join(dir, `${process.pid}.json`));
  const nextPaths = dirs.map((dir) => join(dir, `${process.pid}.next`));
  const startedAt = new Date().toISOString();
  const [command, ...prefix] = claude;
  if (command === undefined) throw new CmcError('NO_CLAUDE', 'No Claude Code command to run.');

  return new Promise((done) => {
    let child: ChildProcess | null = null;
    let switching = false;

    const finish = (code: number) => {
      for (const path of nextPaths) unwatchFile(path);
      for (const path of [...recordPaths, ...nextPaths]) rmSync(path, { force: true });
      done(code);
    };

    const show = (id: string) => {
      const known = live()?.find((session) => session.id === id);
      const record = JSON.stringify({ pid: process.pid, showing: id, sessionId: known?.sessionId ?? null, startedAt } satisfies LauncherRecord);
      for (const path of recordPaths) writeFileAtomic(path, record);
      out.write(`${RESET_SCREEN}\x1b[2J\x1b[H`);
      const client = spawn(command, [...prefix, 'attach', id], { stdio: 'inherit' });
      child = client;
      client.on('exit', (code) => {
        if (child !== client) return;
        child = null;
        // Dropped for a switch: the next one is on its way. Left by the person: the launcher ends too.
        if (!switching) finish(code ?? 0);
      });
    };

    const onRequest = (nextPath: string) => {
      let next: string;
      try {
        next = readFileSync(nextPath, 'utf8').trim();
      } catch {
        return;
      }
      rmSync(nextPath, { force: true });
      if (!ATTACH_ID.test(next)) return;
      switching = true;
      const current = child;
      if (current !== null) dropClient(current);
      out.write(RESET_SCREEN);
      // Let the dropped client's last output land before the next one draws.
      setTimeout(() => {
        switching = false;
        show(next);
      }, 300);
    };
    for (const path of nextPaths) watchFile(path, { interval: 250 }, () => onRequest(path));

    process.on('SIGINT', () => undefined);
    show(first.id as string);
  });
}
