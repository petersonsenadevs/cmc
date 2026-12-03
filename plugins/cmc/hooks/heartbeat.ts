// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// Each open session says it is alive every 30 seconds, in `alive.json` of its
// folder. The hub learns which sessions are open from Claude Code itself
// (`claude agents --json`); this is what it goes by when Claude Code cannot be
// asked (lib/session-overview.ts).
//
// Engine code: no `node:` imports.

/** Kept in step with lib/session-overview.ts (HEARTBEAT_MS). */
export const HEARTBEAT_MS = 30_000;

export interface HeartbeatEngine {
  session: { id(): string | Promise<string> };
  process: { hookEnv(): Record<string, string | undefined> | Promise<Record<string, string | undefined>> };
  fs: { write(path: string, text: string): Promise<void> };
  clock: { every(ms: number, task: () => Promise<void>): unknown };
}

/** What `alive.json` holds. */
export function heartbeatText(at: Date, pid: string | undefined): string {
  const process = pid !== undefined && /^\d+$/.test(pid) ? Number(pid) : null;
  return JSON.stringify({ at: at.toISOString(), pid: process });
}

/** Starts the heartbeat of a session: called once, from the module's session start. */
export async function startHeartbeat($: HeartbeatEngine): Promise<void> {
  const env = await $.process.hookEnv();
  const dataDir = env.CLAUDE_PLUGIN_DATA;
  if (dataDir === undefined) return;
  const file = `${dataDir}/sessions/${await $.session.id()}/alive.json`;
  const beat = async (): Promise<void> => {
    // A failed write is tried again at the next beat; being late is all it costs.
    await $.fs.write(file, heartbeatText(new Date(), env.CLAUDE_PID)).catch(() => undefined);
  };
  await beat();
  $.clock.every(HEARTBEAT_MS, beat);
}
