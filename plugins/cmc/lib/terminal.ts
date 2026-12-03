// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// "Open in new tab": a background session in a tab of its own, titled and
// coloured as its project, for two side by side (ADR 004). Windows Terminal on
// Windows; elsewhere the hub shows the command to run.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

/** Where Windows installs Windows Terminal's command. */
export function windowsTerminal(env: NodeJS.ProcessEnv = process.env): string {
  return env.LOCALAPPDATA ? join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'wt.exe') : 'wt.exe';
}

export interface TabRequest {
  attachId: string;
  title: string;
  color: string;
  cwd: string;
}

/** The arguments of Windows Terminal that open the tab in the window used last. */
export function newTabArgs({ attachId, title, color, cwd }: TabRequest): string[] {
  return ['-w', '0', 'new-tab', '--title', title, '--suppressApplicationTitle', '--tabColor', color, '-d', cwd, 'claude', 'attach', attachId];
}

/** The command a person runs by hand where cmc cannot open a tab. */
export function manualCommand({ attachId }: TabRequest): string {
  return `claude attach ${attachId}`;
}

/**
 * Opens the tab. Returns what happened, for the hub to say.
 * @param platform the system, for tests
 */
export function openTab(request: TabRequest, platform: NodeJS.Platform = process.platform): { opened: boolean; text: string } {
  if (platform !== 'win32') {
    return { opened: false, text: `Run this in a new terminal tab to see ${request.title} there: ${manualCommand(request)}` };
  }
  const run = spawnSync(windowsTerminal(), newTabArgs(request), { windowsHide: true, timeout: 10_000 });
  if (run.status === 0) return { opened: true, text: `${request.title} opened in a new tab.` };
  return { opened: false, text: `Windows Terminal did not open the tab. Run this in a new tab: ${manualCommand(request)}` };
}
