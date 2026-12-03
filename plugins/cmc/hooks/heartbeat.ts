// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// Each open session says it is alive every 30 seconds, in `alive.json` of its
// folder. The hub learns which sessions are open from Claude Code itself
// (`claude agents --json`); this is what it goes by when Claude Code cannot be
// asked (lib/session-overview.ts).
//
// It also listens for the hub of another window asking this session to move
// there: a `to-background` file in its folder (lib/launcher.ts requestBackground)
// runs /bg in this session, as if the person typed it; a working session moves
// when its turn ends.
//
// Engine code: no `node:` imports.

/** Kept in step with lib/session-overview.ts (HEARTBEAT_MS). */
export const HEARTBEAT_MS = 30_000;
/** How often a session looks for a request to move to the background. */
export const BRING_CHECK_MS = 2_000;
/** The request's file, in the session's folder. */
export const TO_BACKGROUND = 'to-background';
/** Claude Code's command that moves an interactive session to the background, and its other name. */
export const BACKGROUND_COMMANDS = Object.freeze(['background', 'bg']);

export interface HeartbeatEngine {
  session: { id(): string | Promise<string> };
  process: { hookEnv(): Record<string, string | undefined> | Promise<Record<string, string | undefined>> };
  fs: {
    write(path: string, text: string): Promise<void>;
    exists(path: string): Promise<boolean>;
    remove(path: string): Promise<unknown>;
  };
  clock: { every(ms: number, task: () => Promise<void>): unknown };
  command: { run(request: { command: string; args?: string }): Promise<unknown> };
}

/** What `alive.json` holds. */
export function heartbeatText(at: Date, pid: string | undefined): string {
  const process = pid !== undefined && /^\d+$/.test(pid) ? Number(pid) : null;
  return JSON.stringify({ at: at.toISOString(), pid: process });
}

/**
 * Moves this session to the background when the hub asked: the request is
 * taken away first, so it runs once; the command's two names are tried in turn.
 * @returns Whether a request was found and Claude Code took the command.
 */
export async function answerBring($: HeartbeatEngine, folder: string): Promise<boolean> {
  const request = `${folder}/${TO_BACKGROUND}`;
  if (!(await $.fs.exists(request).catch(() => false))) return false;
  await $.fs.remove(request).catch(() => undefined);
  for (const command of BACKGROUND_COMMANDS) {
    try {
      await $.command.run({ command });
      return true;
    } catch {
      // Not a name Claude Code knows here: the next one.
    }
  }
  await $.fs.write(`${folder}/${TO_BACKGROUND}.failed`, new Date().toISOString()).catch(() => undefined);
  return false;
}

/** Starts the heartbeat of a session, and its ear for the hub: called once, from the module's session start. */
export async function startHeartbeat($: HeartbeatEngine): Promise<void> {
  const env = await $.process.hookEnv();
  const dataDir = env.CLAUDE_PLUGIN_DATA;
  if (dataDir === undefined) return;
  const folder = `${dataDir}/sessions/${await $.session.id()}`;
  const beat = async (): Promise<void> => {
    // A failed write is tried again at the next beat; being late is all it costs.
    await $.fs.write(`${folder}/alive.json`, heartbeatText(new Date(), env.CLAUDE_PID)).catch(() => undefined);
  };
  await beat();
  $.clock.every(HEARTBEAT_MS, beat);
  $.clock.every(BRING_CHECK_MS, async () => {
    await answerBring($, folder);
  });
}
