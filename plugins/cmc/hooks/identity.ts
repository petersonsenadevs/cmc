// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// Which project this session is: a name and a colour of its own, the same every
// time, drawn in a row right above the prompt and in the hub. With two to four
// Claude Code sessions open, one per project, it says at a glance which one you
// are about to type into (ADR 004).
//
// Engine code (no `node:` imports); the settings validation in lib/config.ts
// reads the overrides with the same function.

/**
 * The colours projects get: distinct on a dark terminal, and none of the hub's
 * own state colours (working, done, error), which mean something else there.
 */
export const PROJECT_COLORS: readonly string[] = Object.freeze([
  '#8B7CFF', // violet
  '#14B8A6', // teal
  '#38BDF8', // sky
  '#EC4899', // pink
  '#84CC16', // lime
  '#FB923C', // orange
  '#6366F1', // indigo
  '#22D3EE', // cyan
  '#FB7185', // rose
  '#34D399', // emerald
  '#FACC15', // yellow
  '#D946EF', // fuchsia
]);

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
/** The longest project name shown; a longer one is cut. */
const NAME_LENGTH = 40;

/** A project's name and colour, and the folder they belong to. */
export interface ProjectIdentity {
  name: string;
  color: string;
  root: string;
}

/** What the settings may say about one project folder. */
export interface ProjectSetting {
  name?: string;
  color?: string;
}

/** A folder spelled one way whatever the system wrote: forward slashes, no trailing one, lower case (Windows and macOS ignore case). */
export function folderKey(folder: string): string {
  const slashed = folder.replace(/\\/g, '/');
  const trimmed = /^[A-Za-z]:\/$/.test(slashed) || slashed === '/' ? slashed : slashed.replace(/\/+$/, '');
  return trimmed.toLowerCase();
}

/** The name of a project: its folder's own name (a drive's letter for a drive root). */
export function projectName(root: string): string {
  const parts = root.replace(/\\/g, '/').split('/').filter((part) => part !== '');
  const last = parts.at(-1) ?? root;
  return last.length > NAME_LENGTH ? `${last.slice(0, NAME_LENGTH - 1)}…` : last;
}

/** A colour from the palette, always the same for the same folder (FNV-1a over its key). */
export function projectColor(root: string): string {
  let hash = 0x811c9dc5;
  for (const char of folderKey(root)) {
    hash ^= char.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return PROJECT_COLORS[hash % PROJECT_COLORS.length] ?? '#8B7CFF';
}

/**
 * The project settings found in the settings object (`projects`: folder →
 * `{ name, color }`), keyed by folder, and a line for each value left out.
 */
export function readProjectSettings(raw: unknown): { projects: Record<string, ProjectSetting>; warnings: string[] } {
  const projects: Record<string, ProjectSetting> = {};
  const warnings: string[] = [];
  if (raw === undefined) return { projects, warnings };
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { projects, warnings: ['"projects" ignored: it must be an object of folders'] };
  for (const [folder, value] of Object.entries(raw)) {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      warnings.push(`"projects.${folder}" ignored: it must be an object with "name" and/or "color"`);
      continue;
    }
    const setting: ProjectSetting = {};
    const { name, color } = value as Record<string, unknown>;
    if (typeof name === 'string' && name.trim() !== '' && name.length <= NAME_LENGTH) setting.name = name.trim();
    else if (name !== undefined) warnings.push(`"projects.${folder}.name" ignored: it must be text of 1 to ${NAME_LENGTH} characters`);
    if (typeof color === 'string' && HEX_COLOR.test(color)) setting.color = color;
    else if (color !== undefined) warnings.push(`"projects.${folder}.color" ignored: it must be a colour such as "#38BDF8"`);
    projects[folderKey(folder)] = setting;
  }
  return { projects, warnings };
}

/** The identity of the project in `root`, with what the settings file (its text) says about it. */
export function identityFor(root: string, settingsText: string | null): ProjectIdentity {
  let own: ProjectSetting = {};
  try {
    const parsed: unknown = settingsText === null || settingsText.trim() === '' ? {} : JSON.parse(settingsText);
    const raw = typeof parsed === 'object' && parsed !== null && 'projects' in parsed ? parsed.projects : undefined;
    own = readProjectSettings(raw).projects[folderKey(root)] ?? {};
  } catch {
    // A settings file being written or broken: the defaults until it is fixed.
  }
  return { name: own.name ?? projectName(root), color: own.color ?? projectColor(root), root };
}

/** The parts of `$` this file uses. */
export interface IdentityEngine {
  session: { root(): Promise<string> };
  process: { hookEnv(): Record<string, string | undefined> | Promise<Record<string, string | undefined>> };
  fs: { read(path: string): string | Promise<string> };
  clock: { every(ms: number, task: () => Promise<void>): unknown };
  ui: { invalidate(event: 'ui.render'): void };
}

/** What the row above the prompt is drawn with. */
export interface IdentityElements {
  Box: (props: { flexDirection?: 'row'; columnGap?: number; children?: unknown }) => unknown;
  Text: (props: { color?: string; bold?: boolean; dimColor?: boolean; wrap?: 'truncate-middle'; children?: unknown }) => unknown;
}

/** `ui.render` for the row above the prompt, as the engine hands it. */
export interface AbovePromptEvent {
  surface: string;
  component: string;
  props?: { hasSurvey?: boolean };
}

export type IdentityOn = (
  event: 'ui.render',
  matcher: { component: 'AbovePrompt' },
  handler: (
    $: IdentityEngine & { ui: { resolve(e: AbovePromptEvent): IdentityElements } },
    e: AbovePromptEvent,
    next: (e: AbovePromptEvent) => Promise<unknown>,
  ) => Promise<unknown>,
) => void;

/** How often a change in the settings (a new name or colour) is picked up. */
const REFRESH_MS = 5000;

let current: ProjectIdentity | undefined;

/** This session's project, once known. */
export function currentIdentity(): ProjectIdentity | undefined {
  return current;
}

/** Sets this session's project: for tests. */
export function setIdentity(identity: ProjectIdentity | undefined): void {
  current = identity;
}

async function settingsOf($: IdentityEngine): Promise<string | null> {
  const { CLAUDE_PLUGIN_DATA: dataDir } = await $.process.hookEnv();
  if (dataDir === undefined) return null;
  try {
    return await $.fs.read(`${dataDir}/config.json`);
  } catch {
    return null;
  }
}

/** Learns this session's project and keeps it in step with the settings: called once, from the module's session start. */
export async function startIdentity($: IdentityEngine): Promise<void> {
  const refresh = async (): Promise<void> => {
    const next = identityFor(await $.session.root(), await settingsOf($));
    if (current?.name === next.name && current.color === next.color && current.root === next.root) return;
    current = next;
    $.ui.invalidate('ui.render');
  };
  await refresh();
  $.clock.every(REFRESH_MS, refresh);
}

/** The row above the prompt: "● name" in the project's colour, then its folder. */
export function drawIdentity(el: IdentityElements, identity: ProjectIdentity): unknown {
  const { Box, Text } = el;
  return Box({
    flexDirection: 'row',
    columnGap: 1,
    children: [Text({ color: identity.color, bold: true, children: `● ${identity.name}` }), Text({ dimColor: true, wrap: 'truncate-middle', children: identity.root })],
  });
}

export const register = (on: IdentityOn): void => {
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    // A survey of Claude Code's own takes the place; so does an unknown project.
    if (current === undefined || e.props?.hasSurvey === true) return next(e);
    return drawIdentity($.ui.resolve(e), current);
  });
};
