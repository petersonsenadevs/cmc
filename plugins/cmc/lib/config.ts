// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// The user's settings: a JSON file in the plugin data directory. Every value is
// validated; one that is missing or wrong falls back to its default, and the
// problem is reported instead of stopping the plugin.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentMode, ReturnMode } from './agents-registry.ts';
import { writeFileAtomic } from './atomic-write.ts';
import { errorCode } from './errors.ts';
import { isRecord } from './types.ts';
import { readProjectSettings, type ProjectSetting } from '../hooks/identity.ts';

export const CONFIG_FILE = 'config.json';

/** Where a typed held message goes. */
export type HoldTarget = 'main' | 'subagent';

/** Efforts Claude Code takes (`--effort`); `inherit` passes none, so the user's own setup decides. */
export const EFFORTS: readonly string[] = Object.freeze(['inherit', 'low', 'medium', 'high', 'xhigh', 'max']);
/** Model aliases the panel offers; any full model name is taken too. */
export const MODEL_ALIASES: readonly string[] = Object.freeze(['inherit', 'fable', 'opus', 'sonnet', 'haiku']);
/** A model as `--model` takes it: `inherit` (pass none), an alias, or a full name. */
export const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._\-[\]]{0,79}$/;

/** Permission modes a dispatched agent may run with; `bypassPermissions` is never one of them. */
export const PERMISSION_MODES: readonly string[] = Object.freeze(['default', 'acceptEdits', 'plan']);
/** A tool name as Claude Code's `--allowedTools` takes it, optionally with a rule: `Bash(npm test:*)`. */
// No comma inside the rule: Claude Code splits the list on commas.
export const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_]*(\([^(),]*\))?$/;

export interface DispatchSettings {
  /** How a dispatched agent gets its context unless the user says otherwise. */
  context: AgentMode;
  /** How its result comes back unless the user says otherwise. */
  return: ReturnMode;
  permissionMode: string;
  tools: readonly string[];
  /**
   * Whether the agent has only the built-in tools in `tools` (true), or every
   * built-in tool with `tools` merely pre-approved (false). Restricting changes
   * the agent's prompt, so a fork no longer reuses the session's prompt cache
   * and costs much more.
   */
  restrictTools: boolean;
  /**
   * Paths (folders end in "/") that other tools write into a subagent's
   * worktree, such as the user's own hooks: they are not the subagent's work,
   * so a worktree with only these changes is removed like one with none.
   */
  ignoreChanges: readonly string[];
  /** How long a subagent's session stays open for the user's messages after it answers, in minutes; 0 closes it at once. */
  keepOpenMinutes: number;
  /** The model subagents run with (`--model`): `inherit` passes none. */
  model: string;
  /** Their effort (`--effort`): `inherit` passes none. */
  effort: string;
}

export interface CmcConfig {
  /** Starts a message to hold, and the control words. */
  holdPrefix: string;
  /** Starts a task for a second agent. */
  dispatchPrefix: string;
  dispatch: DispatchSettings;
  /**
   * Messages held while the agent works go to it by themselves when its turn
   * ends. `false`: they stay held until the user sends them.
   */
  sendAtEnd: boolean;
  /**
   * Where "<holdPrefix> message" goes: held for the main agent ("main"), or
   * to a new subagent that works on it apart ("subagent"), keeping the main
   * conversation clean.
   */
  holdTarget: HoldTarget;
  /** The hub (the cmc panel) opens by itself when a message is held or a subagent starts. */
  panelAutoOpen: boolean;
  /** Sessions inactive for longer are deleted with their queue; 0 keeps them forever. */
  retentionDays: number;
  /** The name and colour of project folders, where the defaults (the folder's name, a colour of its own) do not suit. */
  projects: Readonly<Record<string, ProjectSetting>>;
}

export const DEFAULT_CONFIG: CmcConfig = Object.freeze({
  holdPrefix: ';;',
  dispatchPrefix: '>>',
  sendAtEnd: true,
  holdTarget: 'main',
  panelAutoOpen: true,
  dispatch: Object.freeze({
    context: 'fork',
    return: 'held',
    permissionMode: 'acceptEdits',
    tools: Object.freeze(['Read', 'Glob', 'Grep', 'Edit', 'Write']),
    restrictTools: true,
    ignoreChanges: Object.freeze([]),
    keepOpenMinutes: 10,
    model: 'inherit',
    effort: 'inherit',
  }),
  retentionDays: 30,
  projects: Object.freeze({}),
}) as CmcConfig;

/** The settings in force, and what was wrong with the file, if anything. */
export interface LoadedConfig {
  config: CmcConfig;
  /** One line per value that was ignored. Empty when the file is fine or absent. */
  warnings: string[];
  /** Where the file is (or would be). */
  path: string;
}

const PREFIX = /^[^\sA-Za-z0-9/]{1,4}$/;

/** A path inside the worktree: relative, not empty, never climbing out of it. */
function isPlainPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() === '') return false;
  const path = value.replace(/\\/g, '/');
  return !path.startsWith('/') && !/^[A-Za-z]:/.test(path) && !path.split('/').includes('..');
}

function prefixProblem(value: unknown): string | null {
  if (typeof value !== 'string') return 'it must be text';
  if (!PREFIX.test(value)) return 'it must be 1 to 4 symbols, without spaces, letters, digits or "/"';
  return null;
}

/**
 * Validates parsed settings. Unknown keys are reported and ignored, so a typo
 * does not pass unnoticed.
 */
export function validateConfig(raw: unknown): { config: CmcConfig; warnings: string[] } {
  const warnings: string[] = [];
  const config: CmcConfig = { ...DEFAULT_CONFIG, dispatch: { ...DEFAULT_CONFIG.dispatch } };
  if (!isRecord(raw) || Array.isArray(raw)) return { config, warnings: ['the file must hold a JSON object; using the defaults'] };

  const ignored = (key: string, why: string) => warnings.push(`"${key}" ignored: ${why}; using the default`);
  const known = new Set(['holdPrefix', 'dispatchPrefix', 'sendAtEnd', 'holdTarget', 'panelAutoOpen', 'dispatch', 'retentionDays', 'projects']);
  for (const key of Object.keys(raw)) if (!known.has(key) && !key.startsWith('$')) warnings.push(`unknown setting "${key}" ignored`);

  for (const key of ['holdPrefix', 'dispatchPrefix'] as const) {
    if (raw[key] === undefined) continue;
    const problem = prefixProblem(raw[key]);
    if (problem === null) config[key] = String(raw[key]);
    else ignored(key, problem);
  }
  // Two prefixes where one starts the other would make some prompts ambiguous.
  if (config.holdPrefix.startsWith(config.dispatchPrefix) || config.dispatchPrefix.startsWith(config.holdPrefix)) {
    warnings.push(`"holdPrefix" and "dispatchPrefix" overlap ("${config.holdPrefix}", "${config.dispatchPrefix}"); using the defaults for both`);
    config.holdPrefix = DEFAULT_CONFIG.holdPrefix;
    config.dispatchPrefix = DEFAULT_CONFIG.dispatchPrefix;
  }

  if (raw.sendAtEnd !== undefined) {
    if (typeof raw.sendAtEnd === 'boolean') config.sendAtEnd = raw.sendAtEnd;
    else ignored('sendAtEnd', 'it must be true or false');
  }

  if (raw.panelAutoOpen !== undefined) {
    if (typeof raw.panelAutoOpen === 'boolean') config.panelAutoOpen = raw.panelAutoOpen;
    else ignored('panelAutoOpen', 'it must be true or false');
  }

  if (raw.holdTarget !== undefined) {
    if (raw.holdTarget === 'main' || raw.holdTarget === 'subagent') config.holdTarget = raw.holdTarget;
    else ignored('holdTarget', 'it must be "main" or "subagent"');
  }

  if (raw.retentionDays !== undefined) {
    const days = raw.retentionDays;
    if (typeof days === 'number' && Number.isInteger(days) && days >= 0 && days <= 3650) config.retentionDays = days;
    else ignored('retentionDays', 'it must be a whole number of days from 0 to 3650');
  }

  if (raw.projects !== undefined) {
    // The same reading the identity row does, so the file and the screen agree.
    const { projects, warnings: projectWarnings } = readProjectSettings(raw.projects);
    config.projects = Object.freeze(projects);
    warnings.push(...projectWarnings);
  }

  if (raw.dispatch !== undefined) {
    const dispatch = raw.dispatch;
    if (!isRecord(dispatch) || Array.isArray(dispatch)) ignored('dispatch', 'it must be an object');
    else {
      const knownDispatch = new Set(['context', 'return', 'permissionMode', 'tools', 'restrictTools', 'ignoreChanges', 'keepOpenMinutes', 'model', 'effort']);
      for (const key of Object.keys(dispatch)) if (!knownDispatch.has(key)) warnings.push(`unknown setting "dispatch.${key}" ignored`);
      if (dispatch.context !== undefined) {
        if (dispatch.context === 'fork' || dispatch.context === 'pack') config.dispatch.context = dispatch.context;
        else ignored('dispatch.context', 'it must be "fork" or "pack"');
      }
      if (dispatch.return !== undefined) {
        if (dispatch.return === 'held' || dispatch.return === 'auto') config.dispatch.return = dispatch.return;
        else ignored('dispatch.return', 'it must be "held" or "auto"');
      }
      if (dispatch.permissionMode !== undefined) {
        const mode = dispatch.permissionMode;
        if (typeof mode === 'string' && PERMISSION_MODES.includes(mode)) config.dispatch.permissionMode = mode;
        else ignored('dispatch.permissionMode', `it must be one of ${PERMISSION_MODES.map((m) => `"${m}"`).join(', ')}`);
      }
      if (dispatch.tools !== undefined) {
        const tools = dispatch.tools;
        const valid = Array.isArray(tools) && tools.length <= 50 && tools.every((tool): tool is string => typeof tool === 'string' && TOOL_NAME.test(tool));
        if (valid) config.dispatch.tools = Object.freeze([...tools]);
        else ignored('dispatch.tools', 'it must be a list of tool names such as "Read" or "Bash(npm test:*)"');
      }
      if (dispatch.model !== undefined) {
        if (typeof dispatch.model === 'string' && MODEL_NAME.test(dispatch.model)) config.dispatch.model = dispatch.model;
        else ignored('dispatch.model', 'it must be "inherit", an alias such as "sonnet", or a model name');
      }
      if (dispatch.effort !== undefined) {
        if (typeof dispatch.effort === 'string' && EFFORTS.includes(dispatch.effort)) config.dispatch.effort = dispatch.effort;
        else ignored('dispatch.effort', `it must be one of ${EFFORTS.join(', ')}`);
      }
      if (dispatch.keepOpenMinutes !== undefined) {
        const minutes = dispatch.keepOpenMinutes;
        if (typeof minutes === 'number' && Number.isInteger(minutes) && minutes >= 0 && minutes <= 240) config.dispatch.keepOpenMinutes = minutes;
        else ignored('dispatch.keepOpenMinutes', 'it must be a whole number of minutes from 0 to 240');
      }
      if (dispatch.ignoreChanges !== undefined) {
        const paths = dispatch.ignoreChanges;
        if (Array.isArray(paths) && paths.every(isPlainPath)) config.dispatch.ignoreChanges = paths.map((path: string) => path.replace(/\\/g, '/'));
        else ignored('dispatch.ignoreChanges', 'it must be a list of relative paths, without ".."');
      }
      if (dispatch.restrictTools !== undefined) {
        if (typeof dispatch.restrictTools === 'boolean') config.dispatch.restrictTools = dispatch.restrictTools;
        else ignored('dispatch.restrictTools', 'it must be true or false');
      }
    }
  }
  return { config, warnings };
}

/**
 * Reads the settings of a data directory. Never throws for a bad or missing
 * file: the defaults apply and the problem is in `warnings`.
 */
export function loadConfig(dataDir: string | undefined): LoadedConfig {
  const path = join(dataDir ?? '', CONFIG_FILE);
  if (dataDir === undefined || !existsSync(path)) return { config: DEFAULT_CONFIG, warnings: [], path };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const why = error instanceof SyntaxError ? `it is not valid JSON (${error.message})` : `it cannot be read (${errorCode(error) ?? 'unknown error'})`;
    return { config: DEFAULT_CONFIG, warnings: [`${CONFIG_FILE} ignored: ${why}; using the defaults`], path };
  }
  return { ...validateConfig(raw), path };
}

/** How long a subagent's session stays open after it answers, in ms: CMC_KEEP_OPEN_MS when set, else the setting. */
export function keepOpenMsOf(config: CmcConfig, env: NodeJS.ProcessEnv = process.env): number {
  const override = env.CMC_KEEP_OPEN_MS;
  if (override !== undefined && /^\d+$/.test(override)) return Number(override);
  return config.dispatch.keepOpenMinutes * 60_000;
}

/** The settings the panel's modes switch, and the values each one takes. */
export const MODES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  sendAtEnd: Object.freeze(['true', 'false']),
  holdTarget: Object.freeze(['main', 'subagent']),
  panelAutoOpen: Object.freeze(['true', 'false']),
  'dispatch.context': Object.freeze(['fork', 'pack']),
  'dispatch.return': Object.freeze(['held', 'auto']),
  'dispatch.model': MODEL_ALIASES,
  'dispatch.effort': EFFORTS,
});

/**
 * Switches one mode in the settings file, keeping everything else in it as the
 * user wrote it. Refuses a file that is not valid JSON rather than overwrite it.
 * @returns The path of the file.
 */
export function setMode(dataDir: string, key: string, value: string): string {
  const allowed = MODES[key];
  if (allowed === undefined) throw new Error(`"${key}" is not a mode; modes: ${Object.keys(MODES).join(', ')}`);
  if (!allowed.includes(value)) throw new Error(`"${key}" takes ${allowed.map((one) => `"${one}"`).join(' or ')}`);
  const path = join(dataDir, CONFIG_FILE);
  let raw: Record<string, unknown> = {};
  if (existsSync(path)) {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (!isRecord(parsed) || Array.isArray(parsed)) throw new Error(`${CONFIG_FILE} does not hold a JSON object; fix it first`);
    raw = { ...parsed };
  }
  const typed = value === 'true' ? true : value === 'false' ? false : value;
  if (key.startsWith('dispatch.')) {
    const dispatch = isRecord(raw.dispatch) && !Array.isArray(raw.dispatch) ? { ...raw.dispatch } : {};
    dispatch[key.slice('dispatch.'.length)] = typed;
    raw.dispatch = dispatch;
  } else {
    raw[key] = typed;
  }
  writeFileAtomic(path, `${JSON.stringify(raw, null, 2)}\n`);
  return path;
}

/** Writes a settings file with every value at its default, for the user to edit. */
export function writeDefaultConfig(dataDir: string): string {
  const path = join(dataDir, CONFIG_FILE);
  writeFileAtomic(path, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`);
  return path;
}

/**
 * Rewrites cmc's own help and hints for the prefixes in force. Only for text
 * cmc writes: never for text that contains what the user typed.
 */
export function withPrefixes(text: string, config: CmcConfig): string {
  return text.split(';;').join(config.holdPrefix).split('>>').join(config.dispatchPrefix);
}
