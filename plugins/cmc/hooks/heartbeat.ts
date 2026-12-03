// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// Each open session says it is alive every 30 seconds, in `alive.json` of its
// folder, so the hub of any other session can tell open ones from those that
// were closed with their window or crashed (lib/session-overview.ts). A session
// cmc opened in a terminal tab also says which tab (CMC_TAB, set by cmc).
//
// Engine code: no `node:` imports.

/** Kept in step with lib/session-overview.ts (HEARTBEAT_MS). */
export const HEARTBEAT_MS = 30_000;
/** The variable cmc sets in a tab it opens: "<window>|<opened at>". */
export const TAB_VARIABLE = 'CMC_TAB';

export interface HeartbeatEngine {
  session: { id(): string | Promise<string> };
  process: { hookEnv(): Record<string, string | undefined> | Promise<Record<string, string | undefined>> };
  env: { get(name: string): Promise<string | undefined> };
  fs: { write(path: string, text: string): Promise<void> };
  clock: { every(ms: number, task: () => Promise<void>): unknown };
}

/** The tab a CMC_TAB value names, when it is one cmc wrote. */
export function tabFrom(value: string | undefined): { window: string; openedAt: string } | undefined {
  if (value === undefined) return undefined;
  const [window, openedAt, ...rest] = value.split('|');
  if (rest.length > 0 || window === undefined || openedAt === undefined) return undefined;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(window) || Number.isNaN(Date.parse(openedAt))) return undefined;
  return { window, openedAt };
}

/** What `alive.json` holds. */
export function heartbeatText(at: Date, pid: string | undefined, tab: { window: string; openedAt: string } | undefined): string {
  const process = pid !== undefined && /^\d+$/.test(pid) ? Number(pid) : null;
  return JSON.stringify({ at: at.toISOString(), pid: process, ...(tab === undefined ? {} : { tab }) });
}

/** Starts the heartbeat of a session: called once, from the module's session start. */
export async function startHeartbeat($: HeartbeatEngine): Promise<void> {
  const env = await $.process.hookEnv();
  const dataDir = env.CLAUDE_PLUGIN_DATA;
  if (dataDir === undefined) return;
  const tab = tabFrom(await $.env.get('CMC_TAB'));
  const file = `${dataDir}/sessions/${await $.session.id()}/alive.json`;
  const beat = async (): Promise<void> => {
    // A failed write is tried again at the next beat; being late is all it costs.
    await $.fs.write(file, heartbeatText(new Date(), env.CLAUDE_PID, tab)).catch(() => undefined);
  };
  await beat();
  $.clock.every(HEARTBEAT_MS, beat);
}
