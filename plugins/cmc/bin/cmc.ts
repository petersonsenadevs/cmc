#!/usr/bin/env node
// cmc — Claude Message Control. Author: Peterson Sena (r3v3rs3).
// Command line over the same core the hooks use. Run it from another terminal,
// in the folder where the Claude Code session was started.
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { parseAgentControl, parseDispatch, runAgentControl, startAgent, type DispatchOrigin } from '../lib/agent-control.ts';
import { CONFIG_FILE, loadConfig, writeDefaultConfig, type LoadedConfig, setMode, keepOpenMsOf, EFFORTS, MODEL_NAME } from '../lib/config.ts';
import { parseControl, runControl } from '../lib/control.ts';
import { CmcError, errorCode } from '../lib/errors.ts';
import { describeError, logEvent } from '../lib/log.ts';
import { resolveDataDir, sessionDir } from '../lib/paths.ts';
import { listAgents } from '../lib/agents-registry.ts';
import { saveMedia } from '../lib/media.ts';
import { fileURLToPath } from 'node:url';
import { projectName } from '../hooks/identity.ts';
import { findFolders } from '../lib/folder-search.ts';
import { requestBackground, requestSwitch, runLauncher, startBackground } from '../lib/launcher.ts';
import { liveSessions, sessionsOverview } from '../lib/session-overview.ts';
import { openTab } from '../lib/terminal.ts';
import { transcriptTail } from '../lib/transcript-tail.ts';
import { addMessage, listMessages } from '../lib/queue.ts';
import { updateState, readState } from '../lib/session-state.ts';
import { armAtEnd, holdReceipt, release, select, sendMessages, takeMessages } from '../lib/release.ts';
import { candidateDataDirs, formatSessions, listSessions, openSessionsIn, resolveSession } from '../lib/sessions.ts';

const USAGE = `cmc — Claude Message Control (Peterson Sena · r3v3rs3)

Usage: cmc <command> [--session <id>] [--data-dir <dir>]

The session is the one started in the current folder; name it with --session
(an id or the start of one) when there are several.

  hold <text>          hold a message for the agent, as ";; text" does in the session
                       (--typed: as typed in the session, so the subagent mode applies)
  list [--format json] show the held messages, in delivery order
  edit <N> <text>      replace the text of message N
  rm <N> [<N>…]        delete messages
  clear                delete every held message
  move <N> <M>         move message N to position M
  up <N> | down <N>    move message N one place
  top <N> | bottom <N> make message N the first or the last to be delivered
  release [<N>…]       hand messages (all, or those) to the agent when its turn ends
  send [<N>…] [--now]  for the plugin's /send: when the agent is idle, prints (JSON) the text
                       to submit and the ids, and takes nothing out; while it works, arms
                       the end of the turn like release (--now: prints the text to hand into
                       the running turn instead, and arms nothing)
  take <id>…           take messages out of the queue by id (after /send's prompt was accepted)
  media --type <mime> --stdin
                       keep an image or a PDF pasted into a message (base64 on standard input)
                       as a file of the session, and print its path
  idle                 note that the agent is not working (the plugin calls it when a turn
                       is interrupted with Esc, which runs no Stop hook)
  dispatch [--pack|--fork] [--auto|--held] [--model <m>] [--effort <e>] <task> | --message <N> | --stdin
                       start a second agent on a task, as ">> task" does in the session
                       (--pack: it gets a short summary instead of the whole conversation;
                       --auto: its result goes to the session by itself when a turn ends;
                       --fork and --held override settings that make the others the default;
                       --message N: the task is held message N, which leaves the queue
                       once the agent has started; --stdin: what follows ">>" on standard input,
                       short flags included: -m model, -e effort, -w whole conversation,
                       -s summary, -a automatic return)
  agents [--format json]
                       show the agents dispatched from the session
  log <id>             show what an agent was asked and its latest steps or final answer
  cancel <id>          stop an agent
  tell <id> <text>     write to a subagent (--stdin: the text on standard input); it reads it
                       after its current step, or its closed session is resumed with it
  sessions [--all]     show the open sessions started in this folder (--all: every session)
                       (--format json: every session on the machine, for the hub: project, state,
                       held messages, working subagents)
  home [<id|name>]     run this terminal as cmc's: it shows one background session (the latest, or the
                       one named; with none, it starts one in this folder) and switches to another when
                       the hub's "Switch" asks; leave with Ctrl+Z (--plugin-dir: the cmc folder that
                       session loads, to try a checkout)
  switch <id>          for the hub: the terminal showing --session shows background session <id> instead
  bring <session-id>   for the hub: a session open in another terminal moves to the background (its cmc
                       runs /bg in it), to be shown in the terminal of "cmc home"
  new <folder>         start a session in the background in a project folder (with --session: the terminal
                       showing that session switches to it)
  resume <id>          continue a closed session in the background, in its folder
  folders <under> <name>
                       folders under <under> whose name holds <name>, nearest first (JSON), for the hub
  open-tab <id>        open background session <id> in a new Windows Terminal tab, titled and coloured as
                       its project
  transcript <id> [--format json]
                       the title and last messages of a session (any folder), by its id or the start of it
  config [init]        show the settings in force and where the file is (init: write a file
                       with every setting at its default, to edit)
  config set <mode> <value>
                       switch a mode: sendAtEnd true|false, holdTarget main|subagent,
                       dispatch.context fork|pack, dispatch.return held|auto,
                       dispatch.model inherit|fable|opus|sonnet|haiku,
                       dispatch.effort inherit|low|medium|high|xhigh|max
  drain [--format prompt|json]
                       take every held message out of the queue and print it
`;

type ValueFlag = 'session' | 'data-dir' | 'format' | 'message' | 'model' | 'effort' | 'type' | 'plugin-dir';
type BooleanFlag = 'all' | 'pack' | 'fork' | 'auto' | 'held' | 'stdin' | 'now' | 'typed';
type Flags = Partial<Record<ValueFlag, string> & Record<BooleanFlag, boolean>>;

interface ParsedArgs {
  flags: Flags;
  positional: string[];
}

// The option as typed, and the name its value is kept under.
const VALUE_FLAGS: ReadonlyMap<string, ValueFlag> = new Map([
  ['--session', 'session'],
  ['--data-dir', 'data-dir'],
  ['--format', 'format'],
  ['--message', 'message'],
  ['--model', 'model'],
  ['--effort', 'effort'],
  ['--type', 'type'],
  ['--plugin-dir', 'plugin-dir'],
]);
const BOOLEAN_FLAGS: ReadonlyMap<string, BooleanFlag> = new Map([
  ['--all', 'all'],
  ['--pack', 'pack'],
  ['--fork', 'fork'],
  ['--auto', 'auto'],
  ['--held', 'held'],
  ['--stdin', 'stdin'],
  ['--now', 'now'],
  ['--typed', 'typed'],
]);
const QUEUE_COMMANDS: ReadonlySet<string> = new Set(['list', 'edit', 'rm', 'clear', 'move', 'up', 'down', 'top', 'bottom']);
const POSITION = /^[1-9]\d{0,5}$/;

/** Splits argv into flags and positional arguments. */
function parseArgs(argv: readonly string[]): ParsedArgs {
  const flags: Flags = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined) continue;
    // "--" ends the options: what follows is text, even if it starts with "--".
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    const valueFlag = VALUE_FLAGS.get(arg);
    const booleanFlag = BOOLEAN_FLAGS.get(arg);
    if (valueFlag) {
      const value = argv[(i += 1)];
      if (value === undefined) throw new CmcError('BAD_USAGE', `${arg} needs a value.`);
      flags[valueFlag] = value;
    } else if (booleanFlag) {
      flags[booleanFlag] = true;
    } else if (arg.startsWith('--')) {
      throw new CmcError('BAD_USAGE', `Unknown option ${arg}.`);
    } else {
      positional.push(arg);
    }
  }
  return { flags, positional };
}

/**
 * Finds the folder of the session a command is meant for.
 *
 * The plugin's own commands pass both the data directory and the full session
 * id, and that pair is used as given. From a terminal, the session is looked
 * up in the registry by folder or by the id the user typed.
 */
function targetDir(flags: Flags): string {
  const dataDirs = candidateDataDirs(flags['data-dir']);
  try {
    return resolveSession({ dataDirs, cwd: process.cwd(), wanted: flags.session }).dir;
  } catch (error) {
    if (errorCode(error) === 'NO_SESSION' && flags.session && flags['data-dir']) {
      return sessionDir(resolveDataDir(flags['data-dir']), flags.session);
    }
    throw error;
  }
}

function hold({ flags, positional }: ParsedArgs): string {
  // --stdin: the text comes on standard input (the plugin's interface sends it
  // so; no length limit of the command line, nothing to quote).
  const text = flags.stdin ? readFileSync(0, 'utf8') : positional.join(' ');
  const dir = targetDir(flags);
  const { config } = settingsOf(dir);
  // --typed: the plugin's interface holding what the user typed after the prefix,
  // so the subagent mode applies, as it does to the prompt hook.
  if (flags.typed && config.holdTarget === 'subagent') {
    return startAgent(originFor(flags), text.trim(), { mode: config.dispatch.context, returnMode: config.dispatch.return });
  }
  const { messages, warning } = addMessage(dir, { text });
  const receipt = holdReceipt(messages.length, config.sendAtEnd && readState(dir).turnActive);
  return warning ? `${receipt}\n${warning}` : receipt;
}

function sendCommand({ flags, positional }: ParsedArgs): string {
  if (!positional.every((word) => POSITION.test(word))) throw new CmcError('BAD_USAGE', `Wrong arguments for "send".\n\n${USAGE}`);
  return JSON.stringify(sendMessages(targetDir(flags), positional.map(Number), '/send', { tryNow: flags.now === true }));
}

function idle({ flags, positional }: ParsedArgs): string {
  if (positional.length > 0) throw new CmcError('BAD_USAGE', `"idle" takes no arguments.\n\n${USAGE}`);
  updateState(targetDir(flags), { turnActive: false });
  return 'The agent is idle.';
}

function media({ flags, positional }: ParsedArgs): string {
  if (flags.stdin !== true || flags.type === undefined || positional.length > 0) {
    throw new CmcError('BAD_USAGE', `"media" takes --type <mime> and the bytes, base64, with --stdin.\n\n${USAGE}`);
  }
  return saveMedia(targetDir(flags), flags.type, readFileSync(0, 'utf8'));
}

const MESSAGE_ID = /^[0-9a-f]{8}$/;

function take({ flags, positional }: ParsedArgs): string {
  if (positional.length === 0 || !positional.every((word) => MESSAGE_ID.test(word))) {
    throw new CmcError('BAD_USAGE', `"take" needs message ids.\n\n${USAGE}`);
  }
  return `Took ${takeMessages(targetDir(flags), positional)} message(s).`;
}

function drain({ flags }: ParsedArgs): string {
  const format = flags.format ?? 'prompt';
  if (format !== 'prompt' && format !== 'json') throw new CmcError('BAD_USAGE', '--format must be "prompt" or "json".');

  const result = release(targetDir(flags), 'all', '/cmc:release');
  if (format === 'json') return JSON.stringify(result);
  const text = result.text ?? '[cmc] The user ran "/cmc:release", but no messages are held. There is nothing to do.';
  return result.warning ? `${text}\n\n[cmc] ${result.warning}` : text;
}

/**
 * Arms a release from outside the session. The CLI cannot talk to the agent,
 * so it leaves a note that the plugin's hooks act on.
 */
function releaseCommand({ flags, positional }: ParsedArgs): string {
  // --now belongs to "send": release always waits for the end of the turn.
  if (flags.now) throw new CmcError('BAD_USAGE', '"release" always waits for the end of the turn; to hand a message over now, use the panel\'s Send or /send.');
  if (!positional.every((word) => POSITION.test(word))) {
    throw new CmcError('BAD_USAGE', `Wrong arguments for "release".\n\n${USAGE}`);
  }
  const dir = targetDir(flags);
  const { selection, count, held } = select(dir, positional.map(Number));
  if (held === 0) return 'Nothing is held, so there is nothing to release.';
  armAtEnd(dir, selection);
  return `${count} held message(s) will be released when the agent's turn ends.`;
}

/**
 * The session a dispatch starts from, found as `targetDir` finds it. The
 * transcript comes from the session registry, since no hook is there to say.
 */
/** The settings of the data directory a session folder belongs to (<data>/sessions/<id>). */
function settingsOf(sessionFolder: string): LoadedConfig {
  return loadConfig(dirname(dirname(sessionFolder)));
}

function originFor(flags: Flags): DispatchOrigin {
  const dir = targetDir(flags);
  const { config } = settingsOf(dir);
  const record = listSessions(candidateDataDirs(flags['data-dir'])).find((session) => session.dir === dir);
  const sessionId = basename(dir);
  return {
    dir,
    sessionId,
    cwd: record?.cwd ?? process.cwd(),
    ...(record?.transcriptPath === undefined ? {} : { transcriptPath: record.transcriptPath }),
    permissionMode: config.dispatch.permissionMode,
    tools: config.dispatch.tools,
    restrictTools: config.dispatch.restrictTools,
    keepOpenMs: keepOpenMsOf(config),
    model: config.dispatch.model,
    effort: config.dispatch.effort,
  };
}

function dispatchCommand({ flags, positional }: ParsedArgs): string {
  if (flags.pack && flags.fork) throw new CmcError('BAD_USAGE', 'Use --pack or --fork, not both.');
  if (flags.auto && flags.held) throw new CmcError('BAD_USAGE', 'Use --auto or --held, not both.');
  const origin = originFor(flags);
  const { config } = settingsOf(origin.dir);
  if (flags.message !== undefined) {
    if (!POSITION.test(flags.message) || positional.length > 0) throw new CmcError('BAD_USAGE', 'Use dispatch --message <N> with no task text.');
    const mode = flags.pack ? 'pack' : flags.fork ? 'fork' : config.dispatch.context;
    const returnMode = flags.auto ? 'auto' : flags.held ? 'held' : config.dispatch.return;
    return runAgentControl(origin, { name: 'dispatch', position: Number(flags.message), mode, returnMode, ...chosenModelAndEffort(flags) });
  }
  // --stdin: what was typed after ">>", flags included, as the plugin's interface sends it.
  const typed = flags.stdin ? readFileSync(0, 'utf8') : positional.join(' ');
  const { task, mode, returnMode, model, effort } = parseDispatch(typed, { mode: config.dispatch.context, returnMode: config.dispatch.return });
  if (task === '') throw new CmcError('BAD_USAGE', 'dispatch needs a task: cmc dispatch [--pack|--fork] [--auto|--held] <task>.');
  const chosenMode = flags.pack ? 'pack' : flags.fork ? 'fork' : mode;
  const chosenReturn = flags.auto ? 'auto' : flags.held ? 'held' : returnMode;
  // The flags of the command line win over those typed in the task.
  const typedChoice = { ...(model === undefined ? {} : { model }), ...(effort === undefined ? {} : { effort }) };
  return startAgent(origin, task, { mode: chosenMode, returnMode: chosenReturn, ...typedChoice, ...chosenModelAndEffort(flags) });
}

/** --model and --effort of the command line, checked; absent: the settings decide. */
function chosenModelAndEffort(flags: Flags): { model?: string; effort?: string } {
  if (flags.model !== undefined && !MODEL_NAME.test(flags.model)) throw new CmcError('BAD_USAGE', `"${flags.model}" is not a model name.`);
  if (flags.effort !== undefined && !EFFORTS.includes(flags.effort)) throw new CmcError('BAD_USAGE', `"${flags.effort}" is not an effort; use one of ${EFFORTS.join(', ')}.`);
  return { ...(flags.model === undefined ? {} : { model: flags.model }), ...(flags.effort === undefined ? {} : { effort: flags.effort }) };
}

/** `tell <id> <text>` (or the text on standard input with --stdin): writes to a subagent. */
function tell({ flags, positional }: ParsedArgs): string {
  const [id, ...words] = positional;
  const text = flags.stdin ? readFileSync(0, 'utf8') : words.join(' ');
  if (id === undefined || text.trim() === '') throw new CmcError('BAD_USAGE', `"tell" needs an agent id and a message.\n\n${USAGE}`);
  return runAgentControl(originFor(flags), { name: 'tell', id, text });
}

/** `agents`, `log <id>` and `cancel <id>` share their grammar with the control words. */
function agentCommand(name: string, { flags, positional }: ParsedArgs): string {
  if (name === 'agents' && flags.format === 'json') {
    if (positional.length > 0) throw new CmcError('BAD_USAGE', `Wrong arguments for "agents".

${USAGE}`);
    return JSON.stringify(
      listAgents(targetDir(flags)).map((agent) => ({
        id: agent.id,
        task: agent.task,
        state: agent.state,
        mode: agent.mode,
        branch: agent.branch ?? null,
        worktreePath: agent.worktreePath ?? null,
        changedFiles: agent.changedFiles ?? [],
        startedAt: agent.startedAt,
        endedAt: agent.endedAt,
        answer: agent.summary,
        model: agent.model ?? 'inherit',
        effort: agent.effort ?? 'inherit',
      })),
    );
  }
  const control = parseAgentControl([name, ...positional].join(' '));
  if (!control) throw new CmcError('BAD_USAGE', `Wrong arguments for "${name}".\n\n${USAGE}`);
  return runAgentControl(originFor(flags), control);
}

/**
 * Shows the settings in force, or writes a file with the defaults. The data
 * directory is found like a session's, but no session needs to be open.
 */
function configCommand({ flags, positional }: ParsedArgs): string {
  const [action, ...extra] = positional;
  const isSet = action === 'set' && extra.length === 2;
  if (!isSet && (extra.length > 0 || (action !== undefined && action !== 'init'))) throw new CmcError('BAD_USAGE', `Wrong arguments for "config".\n\n${USAGE}`);
  const dataDirs = candidateDataDirs(flags['data-dir']);
  const [dataDir, ...others] = dataDirs;
  if (dataDir === undefined) throw new CmcError('NO_DATA_DIR', 'cmc has no data directory yet: start a Claude Code session with cmc once, or pass --data-dir.');
  if (others.length > 0) throw new CmcError('AMBIGUOUS_DATA_DIR', `cmc found several data directories; pick one with --data-dir:\n${dataDirs.map((dir) => `  ${dir}`).join('\n')}`);
  if (isSet) {
    const [key = '', value = ''] = extra;
    try {
      return `${key} is now ${value} (${setMode(dataDir, key, value)}).`;
    } catch (error) {
      throw new CmcError('BAD_USAGE', error instanceof Error ? error.message : String(error));
    }
  }
  if (action === 'init') {
    // Never over a file that exists, valid or not: it holds what the user wrote.
    const loaded = loadConfig(dataDir);
    if (existsConfig(loaded.path)) {
      throw new CmcError('CONFIG_EXISTS', `${loaded.path} already exists; edit it, or delete it first to start again from the defaults.`);
    }
    return `Wrote ${writeDefaultConfig(dataDir)} with every setting at its default. Edit it; the changes apply to the next prompt.`;
  }
  const { config, warnings, path } = loadConfig(dataDir);
  const lines = [`Settings file: ${path}${existsConfig(path) ? '' : ' (not created; these are the defaults)'}`, JSON.stringify(config, null, 2)];
  if (warnings.length > 0) lines.push('', `Problems in ${CONFIG_FILE}:`, ...warnings.map((warning) => `- ${warning}`));
  return lines.join('\n');
}

function sessions({ flags }: ParsedArgs): string {
  // For the hub: every session on the machine, with its project, state and what it holds.
  if (flags.format === 'json') return JSON.stringify(sessionsOverview(candidateDataDirs(flags['data-dir']), liveSessions()));
  const records = listSessions(candidateDataDirs(flags['data-dir']));
  if (flags.all) return records.length > 0 ? `Sessions known to cmc:\n${formatSessions(records)}` : 'cmc knows no sessions yet.';
  const here = openSessionsIn(records, process.cwd());
  return here.length > 0
    ? `Open sessions started in this folder:\n${formatSessions(here)}`
    : 'No open session was started in this folder. See "cmc sessions --all".';
}

/** The title and last messages of a session, by its id or the start of it: for the hub's Sessions tab. */
function transcript({ flags, positional }: ParsedArgs): string {
  const [wanted, ...rest] = positional;
  if (wanted === undefined || rest.length > 0) throw new CmcError('BAD_USAGE', `"transcript" takes one session id.\n\n${USAGE}`);
  const matches = listSessions(candidateDataDirs(flags['data-dir'])).filter((record) => record.id.startsWith(wanted));
  const [record] = matches;
  if (matches.length !== 1 || record === undefined) throw new CmcError('NO_SESSION', matches.length > 1 ? `Several sessions start with "${wanted}".` : `cmc knows no session "${wanted}".`);
  const tail = record.transcriptPath ? transcriptTail(record.transcriptPath) : { title: null, lines: [] };
  if (flags.format === 'json') return JSON.stringify(tail);
  const body = tail.lines.map((line) => `${line.role === 'you' ? 'You' : 'Claude'}: ${line.text}`).join('\n\n');
  return [tail.title ?? record.cwd, body || '(no messages yet)'].join('\n\n');
}

/** The queue commands share their grammar with the control words of the prompt. */
function queueCommand(name: string, { flags, positional }: ParsedArgs): string {
  if (name === 'list' && flags.format === 'json') {
    if (positional.length > 0) throw new CmcError('BAD_USAGE', `Wrong arguments for "list".\n\n${USAGE}`);
    const { messages } = listMessages(targetDir(flags));
    return JSON.stringify(messages.map(({ id, text, source }) => ({ id, text, source })));
  }
  const control = parseControl([name, ...positional].join(' '));
  if (!control) throw new CmcError('BAD_USAGE', `Wrong arguments for "${name}".\n\n${USAGE}`);
  const answer = runControl(targetDir(flags), control);
  // No queue command hands text to the agent (that is ";;now", which the CLI does not offer).
  if (!('reply' in answer)) throw new Error(`"${name}" answered with context for the agent, not with a reply`);
  return answer.reply;
}

/** "Switch" in the hub: the terminal that shows this session (--session) shows another background session instead. */
function switchCommand({ flags, positional }: ParsedArgs): string {
  const [target, ...rest] = positional;
  if (target === undefined || rest.length > 0 || flags.session === undefined || flags['data-dir'] === undefined) {
    throw new CmcError('BAD_USAGE', `"switch" takes the id of a background session, with --session and --data-dir.\n\n${USAGE}`);
  }
  requestSwitch(resolveDataDir(flags['data-dir']), flags.session, target);
  return `Switching this terminal to ${target}; this session keeps running in the background.`;
}

/** "Bring it here" in the hub: a session open in another terminal is asked to move to the background. */
function bringCommand({ flags, positional }: ParsedArgs): string {
  const [target, ...rest] = positional;
  if (target === undefined || rest.length > 0) throw new CmcError('BAD_USAGE', `"bring" takes the full id of a session open in another terminal.\n\n${USAGE}`);
  requestBackground(candidateDataDirs(flags['data-dir']), target);
  return `Asked ${target} to move to the background.`;
}

/** "Open in new tab" in the hub: a background session in a tab of its own, as its project. */
function openTabCommand({ flags, positional }: ParsedArgs): string {
  const [target, ...rest] = positional;
  if (target === undefined || rest.length > 0) throw new CmcError('BAD_USAGE', `"open-tab" takes the id of a background session.\n\n${USAGE}`);
  const dataDirs = candidateDataDirs(flags['data-dir']);
  const session = sessionsOverview(dataDirs, liveSessions()).find((one) => one.attachId === target);
  if (session === undefined) throw new CmcError('NO_SESSION', `No background session "${target}" is open. "claude agents" lists them.`);
  return openTab({ attachId: target, title: session.project.name, color: session.project.color, cwd: session.cwd }).text;
}

/**
 * After a session is started in the background from the hub: the terminal that
 * shows --session switches to it when it runs "cmc home"; otherwise the hub
 * lists it, to switch to or open in a tab.
 */
function startedText(flags: Flags, id: string, what: string): string {
  if (flags.session !== undefined && flags['data-dir'] !== undefined) {
    try {
      requestSwitch(resolveDataDir(flags['data-dir']), flags.session, id);
      return `${what} (${id}); switching this terminal to it.`;
    } catch {
      // Not shown by "cmc home": it waits in the list.
    }
  }
  return `${what} (${id}), in the background: Sessions lists it, to switch to or open in a new tab.`;
}

/**
 * The command that starts a session in the background. A cmc loaded from a
 * folder (`claude --plugin-dir`, its data folder is "cmc-inline") passes that
 * folder on, so the new session has the same cmc and its hub.
 */
function backgroundClaude(flags: Flags): string[] {
  const claude = [process.env.CMC_CLAUDE_BIN || 'claude'];
  const dataDir = flags['data-dir'];
  if (dataDir !== undefined && basename(resolveDataDir(dataDir)) === 'cmc-inline') claude.push('--plugin-dir', dirname(dirname(fileURLToPath(import.meta.url))));
  return claude;
}

/** "New session here" in the hub: a background session in a project folder. */
function newCommand({ flags, positional }: ParsedArgs): string {
  const folder = positional.join(' ');
  if (folder === '' || !existsSync(folder)) throw new CmcError('BAD_USAGE', `"new" takes a folder that exists.\n\n${USAGE}`);
  const name = projectName(folder);
  const id = startBackground({ claude: backgroundClaude(flags), cwd: folder, name });
  return startedText(flags, id, `Started ${name}`);
}

/** The search of the hub's "New session" browser: folders named like the query, under a folder. */
function foldersCommand({ flags, positional }: ParsedArgs): string {
  const [under, ...words] = positional;
  if (under === undefined || words.length === 0) throw new CmcError('BAD_USAGE', `"folders" takes a folder to search under and what to look for.\n\n${USAGE}`);
  return JSON.stringify(findFolders(under, words.join(' ')));
}

/** "Resume" in the hub: a closed session continues in the background, in its folder. */
function resumeCommand({ flags, positional }: ParsedArgs): string {
  const [wanted, ...rest] = positional;
  if (wanted === undefined || rest.length > 0) throw new CmcError('BAD_USAGE', `"resume" takes one session id.\n\n${USAGE}`);
  const matches = listSessions(candidateDataDirs(flags['data-dir'])).filter((record) => record.id.startsWith(wanted));
  const [record] = matches;
  if (matches.length !== 1 || record === undefined) throw new CmcError('NO_SESSION', `cmc knows no single session "${wanted}".`);
  const name = projectName(record.cwd);
  const id = startBackground({ claude: backgroundClaude(flags), cwd: record.cwd, name, resume: record.id });
  return startedText(flags, id, `Resumed ${name}`);
}

function existsConfig(path: string): boolean {
  return existsSync(path);
}

function main(argv: readonly string[]): string {
  const [name, ...rest] = argv;
  if (!name || name === 'help' || name === '--help') return USAGE;
  const parsed = parseArgs(rest);
  if (name === 'hold') return hold(parsed);
  if (name === 'send') return sendCommand(parsed);
  if (name === 'take') return take(parsed);
  if (name === 'idle') return idle(parsed);
  if (name === 'media') return media(parsed);
  if (name === 'drain') return drain(parsed);
  if (name === 'release') return releaseCommand(parsed);
  if (name === 'sessions') return sessions(parsed);
  if (name === 'transcript') return transcript(parsed);
  if (name === 'switch') return switchCommand(parsed);
  if (name === 'open-tab') return openTabCommand(parsed);
  if (name === 'bring') return bringCommand(parsed);
  if (name === 'new') return newCommand(parsed);
  if (name === 'folders') return foldersCommand(parsed);
  if (name === 'resume') return resumeCommand(parsed);
  if (name === 'config') return configCommand(parsed);
  if (name === 'dispatch') return dispatchCommand(parsed);
  if (name === 'agents' || name === 'log' || name === 'cancel') return agentCommand(name, parsed);
  if (name === 'tell') return tell(parsed);
  if (QUEUE_COMMANDS.has(name)) return queueCommand(name, parsed);
  throw new CmcError('BAD_USAGE', `Unknown command "${name}".\n\n${USAGE}`);
}

/** `cmc home`: this terminal shows one background session and switches when the hub asks (lib/launcher.ts). */
async function home(argv: readonly string[]): Promise<number> {
  const { flags, positional } = parseArgs(argv);
  if (positional.length > 1) throw new CmcError('BAD_USAGE', `"home" takes at most one session id or name.\n\n${USAGE}`);
  const claude = process.env.CMC_CLAUDE_BIN || 'claude';
  const pluginDir = flags['plugin-dir'];
  const cwd = process.cwd();
  return runLauncher({
    dataDirs: candidateDataDirs(flags['data-dir']),
    claude: [claude],
    live: () => liveSessions(),
    ...(positional[0] === undefined ? {} : { wanted: positional[0] }),
    // Nothing in the background yet: the hub opens on a session in this folder, and starts the others.
    start: () => {
      process.stdout.write(`[cmc] No background session yet: starting one in ${cwd}…\n`);
      return startBackground({ claude: pluginDir === undefined ? [claude] : [claude, '--plugin-dir', pluginDir], cwd, name: projectName(cwd) });
    },
  });
}

function failed(error: unknown): void {
  if (!(error instanceof CmcError)) logEvent(undefined, 'error', 'cmc cli failed', describeError(error));
  process.stdout.write(`[cmc] ${error instanceof CmcError ? error.message : 'cmc failed unexpectedly; see the log.'}\n`);
  process.exitCode = 1;
}

if (process.argv[2] === 'home') {
  // The one command that runs until the person leaves: it hands the terminal to Claude Code.
  home(process.argv.slice(3)).then((code) => (process.exitCode = code), failed);
} else try {
  process.stdout.write(`${main(process.argv.slice(2))}\n`);
} catch (error) {
  if (!(error instanceof CmcError)) logEvent(undefined, 'error', 'cmc cli failed', describeError(error));
  // The message also goes to stdout: when a slash command runs this, stdout is
  // what the user and the agent get to read.
  process.stdout.write(`[cmc] ${error instanceof CmcError ? error.message : 'cmc failed unexpectedly; see the log.'}\n`);
  process.exitCode = 1;
}
