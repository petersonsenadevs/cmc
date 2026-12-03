// cmc — control panel (hooks module), driven with a stand-in engine that runs the real command line. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { clearPendingInBox, pendingIn, register as registerInterface, startInterface } from '../plugins/cmc/hooks/interface.ts';
import {
  AUTHOR,
  activeCount,
  AUTHOR_URL,
  COLORS,
  dispatchToast,
  drawPanel,
  elapsed,
  fateOf,
  firstSentence,
  HELP,
  isWorking,
  MARK,
  MODES,
  modesSummary,
  newTaskHint,
  noteActivity,
  openPanel,
  PANE_ID,
  PRODUCT_NAME,
  parseAgents,
  parseConversation,
  parseQueue,
  PICKERS,
  readManifest,
  readModes,
  REPO_LABEL,
  register,
  resetPanelState,
  setView,
  setBrowse,
  rowText,
  sendsAtEnd,
  shouldAutoOpen,
  startPanel,
  stateMark,
  statusLine,
  togglePanel,
  VIEW_HELP,
  type PanelEngine,
} from '../plugins/cmc/hooks/panel.ts';
import { sessionDir } from '../plugins/cmc/lib/paths.ts';
import { addMessage, listMessages } from '../plugins/cmc/lib/queue.ts';
import { readState, updateState } from '../plugins/cmc/lib/session-state.ts';
import { present } from '../test-support/expect.ts';
import { projectColor, setIdentity } from '../plugins/cmc/hooks/identity.ts';
import { SECTION } from '../plugins/cmc/hooks/sessions-view.ts';

const ROOT = resolve('plugins/cmc');
const SESSION = '3e9b1c7a-5d2f-4a8e-b6c0-1f4d7a9e2b5c';
const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
beforeEach(() => {
  resetPanelState();
  clearPendingInBox();
});

/** A drawn element, as the stand-in elements build it. */
interface Node {
  type: string;
  props: Record<string, unknown> & { children?: unknown };
}

const make = (type: string) => (props: Record<string, unknown>) => ({ type, props }) as Node;

/** Every node of a drawing, depth first. */
function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (typeof tree !== 'object' || tree === null || !('type' in tree)) return [];
  const node = tree as Node;
  return [node, ...nodes(node.props.children)];
}
const ofType = (tree: unknown, type: string) => nodes(tree).filter((node) => node.type === type);
const keys = (tree: unknown) => ofType(tree, 'Button').map((node) => String(node.props.key));
const texts = (tree: unknown) => ofType(tree, 'Text').map((node) => String(node.props.children));
const labels = (tree: unknown) => ofType(tree, 'Button').map((node) => String(node.props.label));
function find(tree: unknown, key: string): Node {
  const node = nodes(tree).find((one) => one.props.key === key);
  assert.ok(node, `no element "${key}" in ${JSON.stringify(keys(tree))}`);
  return node;
}
async function press(tree: unknown, key: string): Promise<void> {
  await (find(tree, key).props.onPress as () => Promise<unknown>)();
}
async function submitInput(tree: unknown, key: string, value: string): Promise<void> {
  await (find(tree, key).props.onSubmit as (value: string) => Promise<unknown>)(value);
}

function world() {
  const data = mkdtempSync(join(tmpdir(), 'cmc-panel-'));
  made.push(data);
  const opened: unknown[] = [];
  const openPanes = new Set<string>();
  const registered: string[] = [];
  const submitted: string[] = [];
  const box = { text: '' };
  let invalidations = 0;
  let tick: (() => Promise<void>) | undefined;
  const $: PanelEngine = {
    session: { id: async () => SESSION, send: async () => ({ isDelivered: false, reason: 'no live session' }) },
    plugin: { root: ROOT },
    process: {
      hookEnv: async () => ({ CLAUDE_PLUGIN_DATA: data }),
      run: async (argv, init) => {
        const [command, ...args] = argv;
        const run = spawnSync(present(command), args, { input: init?.stdin ?? '', encoding: 'utf8', cwd: tmpdir() });
        return { exitCode: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
      },
    },
    fs: {
      read: async (path) => readFileSync(path, 'utf8'),
      list: async (path) => readdirSync(path, { withFileTypes: true }).map((entry) => ({ name: entry.name, kind: entry.isDirectory() ? ('dir' as const) : ('file' as const) })),
    },
    clock: {
      sleep: async () => undefined,
      every: (_ms, task) => {
        tick = task;
      },
    },
    prompt: {
      read: async () => ({ text: box.text, cursor: box.text.length }),
      // As an engine without pasted images to read: $.prompt.media throws there.
      media: async () => {
        throw new Error('no media in this engine');
      },
      fill: async ({ text, mode }) => {
        box.text = mode === 'append' ? box.text + text : text;
      },
      submit: async ({ text }) => {
        submitted.push(text);
      },
    },
    command: {
      register: async ({ name }) => {
        registered.push(name);
      },
    },
    ui: {
      ask: async () => {
        throw new Error('no dialog in this test');
      },
      log: () => undefined,
      toast: () => undefined,
      open: async (pane) => {
        opened.push(pane);
        openPanes.add(pane.id);
        return { isPlaced: true };
      },
      close: async ({ id }) => {
        openPanes.delete(id);
      },
      panes: async () => [...openPanes].map((id) => ({ id, isShown: true })),
      invalidate: () => {
        invalidations += 1;
      },
      resolve: () => ({ Box: make('Box'), Text: make('Text'), Button: make('Button'), Input: make('Input'), Select: make('Select'), Link: make('Link') }) as never,
    },
  };
  const dir = sessionDir(data, SESSION);
  const draw = () => drawPanel($, { surface: 'terminal', component: 'Pane', requestId: PANE_ID });
  const ids = () => listMessages(dir).messages.map((message) => message.id);
  return {
    $,
    data,
    dir,
    draw,
    box,
    ids,
    opened,
    openPanes,
    registered,
    submitted,
    held: () => listMessages(dir).messages.map((message) => message.text),
    invalidations: () => invalidations,
    tick: () => present(tick)(),
    start: async () => {
      await startInterface($);
      await startPanel($);
    },
  };
}

const until = async (check: () => boolean) => {
  for (let i = 0; i < 200 && !check(); i += 1) await new Promise((done) => setTimeout(done, 10));
};

describe('panel: what it reads and says', () => {
  it('reads each message of the queue file and skips lines it cannot read', () => {
    const text = `${JSON.stringify({ id: 'a1', text: 'one', source: 'user' })}\nnot json\n\n${JSON.stringify({ id: 'b2', text: 'two' })}\n`;
    assert.deepEqual(parseQueue(text), [
      { id: 'a1', text: 'one', source: 'user' },
      { id: 'b2', text: 'two', source: 'user' },
    ]);
  });

  it('shows one line per message, and says when it comes from a subagent', () => {
    assert.equal(rowText(1, { id: 'a', text: 'fix\nthe bug', source: 'user' }), '1  fix the bug');
    assert.equal(rowText(2, { id: 'b', text: 'done', source: 'agent 1a2b3c4d' }), '2  done (from subagent 1a2b3c4d)');
    assert.ok(rowText(1, { id: 'c', text: 'x'.repeat(200), source: 'user' }).endsWith('…'));
  });

  it('reads the agent state, the modes, and words the status and what happens to each message', () => {
    assert.equal(isWorking('{"turnActive":true}'), true);
    assert.equal(isWorking(''), false);
    assert.deepEqual(readModes(''), { panelAutoOpen: 'true', sendAtEnd: 'true', holdTarget: 'main', 'dispatch.context': 'fork', 'dispatch.return': 'held', 'dispatch.model': 'inherit', 'dispatch.effort': 'inherit' });
    assert.deepEqual(readModes('{"sendAtEnd":false,"holdTarget":"subagent","dispatch":{"context":"pack","return":"auto"}}'), {
      panelAutoOpen: 'true',
      sendAtEnd: 'false',
      holdTarget: 'subagent',
      'dispatch.context': 'pack',
      'dispatch.return': 'auto',
      'dispatch.model': 'inherit',
      'dispatch.effort': 'inherit',
    });
    assert.equal(sendsAtEnd('{"sendAtEnd":false}'), false);
    assert.equal(statusLine(false, true), '○ Agent idle · Send hands a message over now');
    assert.equal(statusLine(true, false), '● Agent working · Send puts a message in the prompt box (Ctrl+Enter)');
    const mine = { id: 'a', text: 'x', source: 'user' };
    assert.equal(fateOf(mine, true, true), 'goes when the turn ends');
    assert.equal(fateOf(mine, false, true), 'held until you send it');
    assert.equal(fateOf({ ...mine, source: 'agent 1a2b3c4d' }, true, true), 'subagent result');
  });

  it('words subagents: their age, their state, and who took a message', () => {
    assert.equal(elapsed('2026-11-21T10:00:00Z', '2026-11-21T10:00:27Z'), '27s');
    assert.equal(elapsed('2026-11-21T10:00:00Z', '2026-11-21T10:02:05Z'), '2m 05s');
    assert.equal(elapsed('2026-11-21T10:00:00Z', null, Date.parse('2026-11-21T10:00:09Z')), '9s');
    assert.deepEqual(stateMark('running'), { icon: '⟳', color: COLORS.working });
    assert.deepEqual(stateMark('finished'), { icon: '✓', color: COLORS.done });
    assert.deepEqual(stateMark('failed'), { icon: '✗', color: COLORS.error });
    assert.equal(firstSentence('[cmc] No such message. More.\nmore'), 'No such message.');
    assert.equal(
      dispatchToast('Held message 1 left the queue. Dispatched to agent 6e3ccfc8: it gets a short summary of this conversation.'),
      'Subagent 6e3ccfc8 took the message, with a summary of the conversation as context; it works apart and its result comes back here.',
    );
    assert.match(dispatchToast('Dispatched to agent 6e3ccfc8: it inherits this conversation.'), /with the whole conversation as context/);
    assert.deepEqual(parseAgents('not json'), []);
    assert.deepEqual(parseConversation('{"at":"x","role":"you","text":"hi"}\nbroken\n{"role":"robot","text":"no"}'), [{ at: 'x', role: 'you', text: 'hi' }]);
    assert.deepEqual(stateMark('waiting'), { icon: '●', color: COLORS.accent });
  });

  it('uses the violet palette', () => {
    assert.equal(COLORS.accent, '#7C5CFF');
  });

  it('has a two-line mark of equal width, where the logo goes', () => {
    assert.equal(MARK.length, 2);
    assert.equal(MARK[0]?.length, MARK[1]?.length);
  });
});

describe('panel: opening', () => {
  it('registers /cmc, which opens the pane and closes with Escape', async () => {
    const w = world();
    await w.start();
    assert.ok(w.registered.includes('cmc'));
    assert.equal(await openPanel(w.$), 'cmc panel opened. Escape closes it.');
    assert.deepEqual(w.opened, [{ id: PANE_ID, title: 'cmc hub', closeOnEscape: true }]);
  });

  it('/cmc opens the hub when it is closed and closes it when it is open', async () => {
    const w = world();
    await w.start();
    assert.equal(await togglePanel(w.$), 'cmc panel opened. Escape closes it.');
    assert.ok(w.openPanes.has(PANE_ID));
    assert.equal(await togglePanel(w.$), 'cmc hub closed. /cmc opens it again.');
    assert.ok(!w.openPanes.has(PANE_ID));
  });

  it('opens by itself when a message is held or a subagent starts, unless it is open or the setting is off', async () => {
    assert.equal(shouldAutoOpen({ held: 0, working: 0 }, { held: 1, working: 0 }, true), true);
    assert.equal(shouldAutoOpen({ held: 0, working: 0 }, { held: 0, working: 1 }, true), true);
    assert.equal(shouldAutoOpen({ held: 2, working: 1 }, { held: 1, working: 1 }, true), false, 'fewer is nothing new');
    assert.equal(shouldAutoOpen({ held: 0, working: 0 }, { held: 1, working: 0 }, false), false);
    assert.equal(activeCount('{"active":2}'), 2);
    assert.equal(activeCount('broken'), 0);

    const w = world();
    await w.start();
    await w.tick();
    assert.equal(w.opened.length, 0, 'nothing new: it stays closed');
    addMessage(w.dir, { text: 'held while it works' });
    await w.tick();
    assert.equal(w.opened.length, 1, 'a message held: it opens');
    addMessage(w.dir, { text: 'another' });
    await w.tick();
    assert.equal(w.opened.length, 1, 'already open: not opened again');

    const off = world();
    await off.start();
    writeFileSync(join(off.data, 'config.json'), JSON.stringify({ panelAutoOpen: false }));
    addMessage(off.dir, { text: 'held' });
    await off.tick();
    assert.equal(off.opened.length, 0, 'setting off: only /cmc opens it');
  });

  it('says so when the terminal has no room for the pane', async () => {
    const w = world();
    await w.start();
    w.$.ui.open = async () => ({ isPlaced: false });
    assert.match(await openPanel(w.$), /too narrow/);
  });

  it('hooks the pane and the /cmc command', () => {
    const hooked: string[] = [];
    register(((event: string, matcher: Record<string, string>) => {
      hooked.push(`${event} ${JSON.stringify(matcher)}`);
    }) as never);
    assert.deepEqual(hooked, ['command.run {"command":"cmc"}', `ui.render {"component":"Pane","requestId":"${PANE_ID}"}`]);
  });
});

describe('panel: header, tabs and modes', () => {
  it("names this window's project in its own colour beside its state, as the row above the prompt does", async () => {
    const w = world();
    await w.start();
    assert.deepEqual(texts(find(await w.draw(), 'project')), ['idle'], 'only the state before the project is known');
    setIdentity({ name: 'shop', color: '#FB923C', root: 'D:\\Work\\Shop' });
    try {
      const line = find(await w.draw(), 'project');
      assert.deepEqual(texts(line), ['● shop', 'idle']);
      assert.equal(ofType(line, 'Text')[0]?.props.color, '#FB923C');
      assert.equal(ofType(line, 'Text')[1]?.props.color, COLORS.done);
    } finally {
      setIdentity(undefined);
    }
  });

  it('opens on Sessions; the tabs have counts and keys; the messages view says the state and the modes', async () => {
    const w = world();
    await w.start();
    addMessage(w.dir, { text: 'one' });
    let tree = await w.draw();
    const brand = find(tree, 'brand');
    assert.deepEqual(texts(brand.props.children), [...MARK, PRODUCT_NAME, 'idle']);
    const author = find(brand.props.children, 'author');
    assert.equal(author.type, 'Link');
    assert.equal(author.props.label, 'by r3v3rs3', 'the text drawn; without it the terminal draws the URL');
    assert.equal(author.props.href, AUTHOR_URL);
    assert.equal(AUTHOR_URL, 'https://github.com/petersonsenadevs');
    assert.ok(ofType(brand.props.children, 'Text').slice(0, 2).every((node) => node.props.color === COLORS.accent));
    assert.equal(AUTHOR, 'by r3v3rs3');
    assert.deepEqual(
      ['tab-sessions', 'tab-messages', 'tab-agents', 'tab-activity', 'tab-settings', 'tab-help'].map((key) => [find(tree, key).props.label, find(tree, key).props.hotkey]),
      [
        ['Sessions', '1'],
        ['Messages 1', '2'],
        ['Subagents 0', '3'],
        ['Activity', '4'],
        ['Settings', '5'],
        ['Help', '6'],
      ],
    );
    assert.equal(find(tree, 'tabs').props.flexWrap, 'wrap', 'a narrow pane wraps the tabs instead of cutting one off');
    assert.equal(find(tree, 'tab-sessions').props.variant, 'primary');
    assert.ok(texts(tree).includes(VIEW_HELP.sessions));
    assert.ok(!texts(tree).includes('○ Agent idle · Send hands a message over now'), 'how messages go is said in Messages, not here');
    await press(tree, 'tab-messages');
    tree = await w.draw();
    assert.ok(texts(tree).includes('○ Agent idle · Send hands a message over now'));
    assert.ok(texts(tree).includes(VIEW_HELP.messages));
    assert.ok(texts(tree).includes('Messages delivered when the turn ends · ;; holds for the agent · subagents get the whole conversation'));
    assert.ok(!keys(tree).includes('mode-sendAtEnd-true'), 'the modes live in Settings, not in every view');
    await press(tree, 'tab-settings');
    const settings = await w.draw();
    assert.equal(find(settings, 'mode-sendAtEnd-true').props.variant, 'primary');
    assert.equal(find(settings, 'mode-holdTarget-subagent').props.dimColor, true);
    // Every mode and selector says what it does.
    for (const mode of [...MODES, ...PICKERS]) assert.ok(texts(settings).includes(mode.help), mode.key);
  });

  it('the repository link at the bottom right reads "cmc", like "by r3v3rs3", not the address', async () => {
    const w = world();
    await w.start();
    const repo = find(await w.draw(), 'repo');
    assert.equal(repo.type, 'Link');
    assert.equal(repo.props.label, REPO_LABEL);
    assert.equal(REPO_LABEL, 'cmc');
    assert.equal(repo.props.href, 'https://github.com/petersonsenadevs/cmc');
  });

  it('Help explains how cmc works, section by section, with the short flags of subagents', async () => {
    const w = world();
    await w.start();
    await press(await w.draw(), 'tab-help');
    const tree = await w.draw();
    const shown = texts(tree);
    for (const section of HELP) {
      assert.ok(shown.includes(section.title), section.title);
      for (const line of section.lines) assert.ok(shown.includes(line), line);
    }
    assert.deepEqual(HELP.map((section) => section.title), ['Hold a message', 'Send, edit, reorder', 'Subagents', 'Settings', 'Sessions', 'The hub']);
    assert.ok(shown.some((line) => line.includes('-m model') && line.includes('-e effort') && line.includes('-w the whole conversation')));
  });

  it('shows the version at the bottom right, and the repository once the manifest names one', () => {
    assert.deepEqual(readManifest('{"version":"1.0.0"}'), { version: '1.0.0', repository: null });
    assert.deepEqual(readManifest('{"version":"1.1.0","repository":"https://github.com/petersonsenadevs/cmc"}'), {
      version: '1.1.0',
      repository: 'https://github.com/petersonsenadevs/cmc',
    });
    assert.equal(readManifest('{"repository":"javascript:alert(1)"}').repository, null, 'only https links');
    assert.deepEqual(readManifest('broken'), { version: null, repository: null });
  });

  it('words the modes in one line', () => {
    assert.equal(
      modesSummary({ sendAtEnd: 'false', holdTarget: 'subagent', 'dispatch.context': 'pack', 'dispatch.model': 'haiku', 'dispatch.effort': 'low' }),
      'Messages held until you send · ;; starts a subagent · subagents get the summary, haiku, effort low',
    );
  });

  it('switches a mode with one click, into the settings file', async () => {
    const w = world();
    await w.start();
    await press(await w.draw(), 'tab-settings');
    await press(await w.draw(), 'mode-holdTarget-subagent');
    assert.deepEqual(JSON.parse(readFileSync(join(w.data, 'config.json'), 'utf8')), { holdTarget: 'subagent' });
    const tree = await w.draw();
    assert.equal(find(tree, 'mode-holdTarget-subagent').props.variant, 'primary');
    assert.ok(texts(tree).includes('Subagent mode on.'));
  });

  it('changes view with the tabs', async () => {
    const w = world();
    await w.start();
    await press(await w.draw(), 'tab-agents');
    assert.ok(texts(await w.draw()).some((text) => text.startsWith('No subagents yet.')));
    await press(await w.draw(), 'tab-activity');
    assert.ok(texts(await w.draw()).includes('Nothing has happened yet.'));
  });

  it('starts a new subagent task from the Subagents view, saying what it will run with', async () => {
    assert.equal(newTaskHint(readModes('')), 'It gets this whole conversation. Change it in Settings.');
    assert.equal(
      newTaskHint(readModes('{"dispatch":{"context":"pack","model":"sonnet","effort":"low"}}')),
      'It gets a summary of this conversation, runs with sonnet, effort low. Change it in Settings.',
    );
    const w = world();
    await w.start();
    await press(await w.draw(), 'tab-agents');
    const tree = await w.draw();
    const box = find(tree, 'new-task-box');
    assert.equal(box.type, 'Input');
    assert.equal(box.props.submitLabel, 'Start');
    assert.ok(texts(tree).includes('New subagent task'));
    await submitInput(tree, 'new-task-box', '   ');
    assert.ok(texts(await w.draw()).includes('Type the task first.'));
  });
});

describe('panel: messages', () => {
  beforeEach(() => setView('messages'));

  it('shows an empty state and the hold box', async () => {
    const w = world();
    await w.start();
    const tree = await w.draw();
    assert.ok(texts(tree).some((text) => text.startsWith('Nothing is held.')));
    assert.equal(find(tree, 'hold-box').props.submitLabel, 'Hold');
  });

  it('shows each message on one line with what will happen to it; a click selects it and shows its actions', async () => {
    const w = world();
    await w.start();
    addMessage(w.dir, { text: 'one' });
    addMessage(w.dir, { text: 'two' });
    let tree = await w.draw();
    const [first, second] = w.ids();
    assert.deepEqual(
      labels(tree).filter((label) => /^\d {2}/.test(label)),
      ['1  one', '2  two'],
    );
    assert.ok(texts(tree).includes('· held until you send it'));
    assert.ok(!keys(tree).includes(`send-${first}`), 'actions show only on the selected row');
    await press(tree, `pick-${second}`);
    tree = await w.draw();
    assert.deepEqual(
      keys(tree).filter((key) => key.endsWith(String(second)) && !key.startsWith('pick')),
      [`send-${second}`, `agent-${second}`, `edit-${second}`, `up-${second}`, `down-${second}`, `delete-${second}`],
    );
    assert.ok(texts(tree).includes('▸'));
  });

  it('Send now with the agent idle hands the message over as a new prompt', async () => {
    const w = world();
    await w.start();
    addMessage(w.dir, { text: 'one' });
    addMessage(w.dir, { text: 'two' });
    const second = present(w.ids()[1]);
    await press(await w.draw(), `pick-${second}`);
    await press(await w.draw(), `send-${second}`);
    await until(() => w.held().length === 1);
    assert.deepEqual(w.submitted, ['[cmc] The user released their held message with "/send":\n1. two']);
    let tree = await w.draw();
    for (let i = 0; i < 100 && !texts(tree).includes('Sent 1 message to the agent.'); i += 1) {
      await new Promise((done) => setTimeout(done, 10));
      tree = await w.draw();
    }
    assert.ok(texts(tree).includes('Sent 1 message to the agent.'), 'the activity says it was sent, not only "Sending…"');
  });

  it('Send now while the agent works puts the text in the prompt box, and Ctrl+Enter takes it out of the queue', async () => {
    const w = world();
    await w.start();
    const hooks: Record<string, unknown> = {};
    registerInterface(((event: string, handler: unknown) => {
      hooks[event] = handler;
    }) as never);
    addMessage(w.dir, { text: 'also say kiwi' });
    updateState(w.dir, { turnActive: true });
    const id = present(w.ids()[0]);
    await press(await w.draw(), `pick-${id}`);
    await press(await w.draw(), `send-${id}`);
    assert.equal(w.box.text, 'also say kiwi');
    assert.deepEqual(w.held(), ['also say kiwi'], 'still held until the person sends it');
    assert.deepEqual(pendingIn('also say kiwi'), [id]);
    assert.ok(texts(await w.draw()).some((text) => text.startsWith('In the prompt box: press Ctrl+Enter')));
    // The person presses Ctrl+Enter: the prompt goes through the interface's prompt.submit hook.
    const submit = hooks['prompt.submit'] as ($: PanelEngine, e: { text: string }, next: (e: unknown) => Promise<unknown>) => Promise<unknown>;
    await submit(w.$, { text: 'also say kiwi' }, async (e) => ({ passed: e }));
    assert.deepEqual(w.held(), []);
    assert.deepEqual(pendingIn('also say kiwi'), []);
  });

  it('Send now while the agent works keeps a draft the person was typing', async () => {
    const w = world();
    await w.start();
    addMessage(w.dir, { text: 'kiwi' });
    updateState(w.dir, { turnActive: true });
    w.box.text = 'my own draft';
    const id = present(w.ids()[0]);
    await press(await w.draw(), `pick-${id}`);
    await press(await w.draw(), `send-${id}`);
    assert.equal(w.box.text, 'my own draft\nkiwi');
  });

  it('Edit changes the text in the row and keeps its place', async () => {
    const w = world();
    await w.start();
    addMessage(w.dir, { text: 'one' });
    addMessage(w.dir, { text: 'two' });
    const first = present(w.ids()[0]);
    await press(await w.draw(), `pick-${first}`);
    await press(await w.draw(), `edit-${first}`);
    const tree = await w.draw();
    assert.equal(find(tree, `edit-${first}`).type, 'Input');
    await submitInput(tree, `edit-${first}`, '--one, edited');
    assert.deepEqual(w.held(), ['--one, edited', 'two']);
  });

  it('moves a message up, and Delete removes it even if the queue moved since it was drawn', async () => {
    const w = world();
    await w.start();
    addMessage(w.dir, { text: 'one' });
    addMessage(w.dir, { text: 'two' });
    const second = present(w.ids()[1]);
    await press(await w.draw(), `pick-${second}`);
    await press(await w.draw(), `up-${second}`);
    assert.deepEqual(w.held(), ['two', 'one']);
    const tree = await w.draw();
    addMessage(w.dir, { text: 'zero' });
    await press(tree, `delete-${second}`);
    assert.deepEqual(w.held(), ['one', 'zero']);
  });

  it('the hold box holds what was typed; in subagent mode it offers to start a subagent instead', async () => {
    const w = world();
    await w.start();
    await submitInput(await w.draw(), 'hold-box', 'typed in the panel');
    assert.deepEqual(w.held(), ['typed in the panel']);
    writeFileSync(join(w.data, 'config.json'), JSON.stringify({ holdTarget: 'subagent' }));
    assert.equal(find(await w.draw(), 'hold-box').props.submitLabel, 'To subagent');
  });

  it('Send all and Clear act on the whole queue', async () => {
    const w = world();
    await w.start();
    addMessage(w.dir, { text: 'one' });
    addMessage(w.dir, { text: 'two' });
    await press(await w.draw(), 'send-all');
    await until(() => w.held().length === 0);
    assert.equal(w.submitted.length, 1);
    addMessage(w.dir, { text: 'three' });
    await press(await w.draw(), 'clear');
    assert.deepEqual(w.held(), []);
  });

  it('an action on a message that is gone says so in the activity', async () => {
    const w = world();
    await w.start();
    addMessage(w.dir, { text: 'one' });
    const id = present(w.ids()[0]);
    await press(await w.draw(), `pick-${id}`);
    const tree = await w.draw();
    spawnSync('node', [join(ROOT, 'bin/cmc.ts'), 'take', id, '--data-dir', w.data, '--session', SESSION], { cwd: tmpdir() });
    await press(tree, `agent-${id}`);
    assert.ok(texts(await w.draw()).includes('That message is no longer held.'));
  });
});

describe('panel: subagents', () => {
  /** Writes a subagent record as the dispatcher does, without starting anything. */
  function agent(w: ReturnType<typeof world>, fields: Record<string, unknown>) {
    const id = String(fields.id);
    const dir = join(w.dir, 'agents', id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, 'agent.json'),
      JSON.stringify({
        id,
        task: 'summarise what we talked about',
        state: 'finished',
        mode: 'fork',
        cwd: tmpdir(),
        worktree: null,
        command: ['claude'],
        runnerPid: null,
        pid: null,
        startedAt: '2026-11-21T10:00:00.000Z',
        endedAt: '2026-11-21T10:00:27.000Z',
        exitCode: 0,
        summary: 'We built a plugin that holds messages.',
        ...fields,
      }),
    );
  }

  /** Writes a subagent's conversation as its supervisor does. */
  function chat(w: ReturnType<typeof world>, id: string, entries: [string, string][]) {
    const lines = entries.map(([role, text], index) => JSON.stringify({ at: `2026-11-21T10:0${index}:00.000Z`, role, text }));
    writeFileSync(join(w.dir, 'agents', id, 'conversation.jsonl'), `${lines.join('\n')}\n`);
  }
  /** The chat bubbles of a drawing: who speaks, on which side, and what they say. */
  function bubbles(tree: unknown): string[] {
    return nodes(tree)
      .filter((node) => node.type === 'Box' && String(node.props.key).startsWith('chat-') && (node.props.justifyContent === 'flex-end' || node.props.justifyContent === 'flex-start'))
      .map((node) => {
        const words = texts(node.props.children);
        return `${node.props.justifyContent === 'flex-end' ? 'right' : 'left'} ${(words[0] ?? '').split('  ')[0]}: ${words[1] ?? ''}`;
      });
  }

  it('lists each subagent; selecting one shows the conversation as a chat, in order, you on the right and it on the left', async () => {
    const w = world();
    await w.start();
    agent(w, { id: 'ab12cd34' });
    chat(w, 'ab12cd34', [
      ['you', 'summarise what we talked about'],
      ['step', 'Read README.md'],
      ['agent', 'We built a plugin that holds messages.'],
      ['you', 'and the open tasks?'],
      ['agent', 'F5-T7 and F5-T8.'],
      ['note', 'Its session closed.'],
    ]);
    addMessage(w.dir, { text: 'Agent ab12cd34 finished…', source: 'agent ab12cd34' });
    await press(await w.draw(), 'tab-agents');
    let tree = await w.draw();
    assert.equal(find(tree, 'tab-agents').props.label, 'Subagents 1');
    assert.ok(texts(tree).includes('  finished · 27s · whole conversation'));
    await press(tree, 'agent-pick-ab12cd34');
    tree = await w.draw();
    assert.ok(texts(tree).some((text) => text.startsWith('Sent with the whole conversation as context')));
    assert.deepEqual(bubbles(tree), [
      'right You: summarise what we talked about',
      'left Agent: We built a plugin that holds messages.',
      'right You: and the open tasks?',
      'left Agent: F5-T7 and F5-T8.',
    ]);
    assert.ok(texts(tree).includes('   › Read README.md'), 'its steps, between the messages');
    assert.ok(texts(tree).includes('   — Its session closed.'));
    await press(tree, 'to-main-ab12cd34');
    await until(() => w.held().length === 0);
    assert.equal(w.submitted.length, 1);
  });

  it('writes to a subagent from its conversation: a waiting one gets it in its inbox', async () => {
    const w = world();
    await w.start();
    agent(w, { id: 'cd34ef56', state: 'waiting', endedAt: null, startedAt: new Date().toISOString(), runnerPid: process.pid, pid: process.pid });
    chat(w, 'cd34ef56', [['you', 'first task'], ['agent', 'done']]);
    await press(await w.draw(), 'tab-agents');
    await press(await w.draw(), 'agent-pick-cd34ef56');
    let tree = await w.draw();
    assert.ok(texts(tree).includes('● waiting for you: write below, or it closes after a while'));
    assert.equal(find(tree, 'tell-cd34ef56').props.placeholder, 'Write to cd34ef56');
    await submitInput(tree, 'tell-cd34ef56', 'one more thing');
    const inbox = readFileSync(join(w.dir, 'agents', 'cd34ef56', 'inbox.jsonl'), 'utf8');
    assert.equal((JSON.parse(inbox.trim()) as { text: string }).text, 'one more thing');
    tree = await w.draw();
    assert.equal(bubbles(tree).at(-1), 'right You: one more thing');
    assert.ok(texts(tree).includes('Sent to agent cd34ef56.'));
  });

  it('still draws when the engine aborts its call for the subagents, with the last list it read', async () => {
    const w = world();
    await w.start();
    agent(w, { id: 'ab12cd34', state: 'waiting', endedAt: null, startedAt: new Date().toISOString(), runnerPid: process.pid, pid: process.pid });
    await press(await w.draw(), 'tab-agents');
    assert.ok(keys(await w.draw()).includes('agent-pick-ab12cd34'));
    const run = w.$.process.run;
    w.$.process.run = async () => {
      throw new Error('cmc: $.process.run(node) aborted');
    };
    try {
      const tree = await w.draw();
      assert.ok(keys(tree).includes('agent-pick-ab12cd34'), 'the subagent read before is still listed');
    } finally {
      w.$.process.run = run;
    }
  });

  it('a working subagent can be stopped, has no result to send yet, and says it reads messages after its step', async () => {
    const w = world();
    await w.start();
    agent(w, { id: 'ef56ab78', state: 'running', endedAt: null, summary: null, mode: 'pack', startedAt: new Date().toISOString(), runnerPid: process.pid, pid: process.pid });
    await press(await w.draw(), 'tab-agents');
    await press(await w.draw(), 'agent-pick-ef56ab78');
    const tree = await w.draw();
    assert.ok(keys(tree).includes('stop-ef56ab78'));
    assert.ok(!keys(tree).includes('to-main-ef56ab78'));
    assert.ok(texts(tree).some((text) => text.startsWith('Sent with a summary of the conversation as context')));
    assert.equal(find(tree, 'tell-ef56ab78').props.placeholder, 'Write to ef56ab78: it reads it after its current step');
    assert.deepEqual(bubbles(tree), ['right You: summarise what we talked about'], 'with no conversation yet, the task');
  });
});

describe('panel: activity and refresh', () => {
  it('notes what happened, newest first, and shows the last two under the other views', async () => {
    const w = world();
    await w.start();
    noteActivity('first', false, new Date('2026-11-21T19:42:00'));
    noteActivity('second', false, new Date('2026-11-21T19:43:00'));
    noteActivity('third went wrong', true, new Date('2026-11-21T19:44:00'));
    const tree = await w.draw();
    assert.ok(texts(tree).includes('third went wrong'));
    assert.ok(texts(tree).includes('second'));
    assert.ok(!texts(tree).includes('first'));
    const error = ofType(tree, 'Text').find((node) => node.props.children === 'third went wrong');
    assert.equal(error?.props.color, COLORS.error);
  });

  it('redraws by itself when the queue or the state changes, and not otherwise', async () => {
    const w = world();
    await w.start();
    // The Sessions view redraws every second, as other sessions change: the messages view only on news.
    setView('messages');
    await w.tick();
    assert.equal(w.invalidations(), 0);
    addMessage(w.dir, { text: 'typed meanwhile' });
    await w.tick();
    assert.equal(w.invalidations(), 1);
    await w.tick();
    assert.equal(w.invalidations(), 1);
    updateState(w.dir, { turnActive: true });
    await w.tick();
    assert.equal(w.invalidations(), 2);
    assert.equal(readState(w.dir).turnActive, true);
  });
});

describe('panel: sessions', () => {
  const OTHER = '7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const CLOSED = '0f1e2d3c-4b5a-4968-8776-655443322110';
  const before = process.env.CMC_CLAUDE_BIN;
  // A Claude Code that cannot be asked: the list comes from what cmc knows, the same on every machine.
  beforeEach(() => {
    process.env.CMC_CLAUDE_BIN = 'cmc-no-such-claude';
  });
  after(() => {
    if (before === undefined) delete process.env.CMC_CLAUDE_BIN;
    else process.env.CMC_CLAUDE_BIN = before;
  });

  function record(data: string, id: string, cwd: string, fields: Record<string, unknown> = {}): string {
    const dir = sessionDir(data, id);
    const now = new Date().toISOString();
    writeFileSync(join(dir, 'session.json'), JSON.stringify({ id, cwd, startedAt: now, lastActiveAt: now, endedAt: null, ...fields }));
    writeFileSync(join(dir, 'alive.json'), JSON.stringify({ at: now, pid: null }));
    return dir;
  }

  it('lists every session in its colour, grouped by what a click does; details shows its last messages', async () => {
    const w = world();
    await w.start();
    record(w.data, SESSION, join(tmpdir(), 'shop'));
    const transcript = join(w.data, 'blog.jsonl');
    writeFileSync(
      transcript,
      [
        JSON.stringify({ type: 'ai-title', aiTitle: 'Fix the blog layout' }),
        JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'the sidebar overlaps' }, timestamp: '2026-12-03T10:00:00Z' }),
        JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Fixed in layout.css.' }] }, timestamp: '2026-12-03T10:01:00Z' }),
      ].join('\n'),
    );
    record(w.data, OTHER, join(tmpdir(), 'blog'), { transcriptPath: transcript });
    record(w.data, CLOSED, join(tmpdir(), 'old'), { endedAt: new Date().toISOString() });

    let tree = await w.draw();
    const shown = texts(tree);
    assert.ok(shown.includes('● shop') && shown.includes('● blog') && shown.includes('● old'), JSON.stringify(shown));
    assert.deepEqual(
      shown.filter((text) => text.startsWith('─ ')),
      [SECTION.here, SECTION.bring, SECTION.resume],
      'this window, then the ones in other terminals, then the closed ones',
    );
    assert.ok(shown.indexOf('● shop') < shown.indexOf(SECTION.bring), 'this one first');
    assert.ok(shown.indexOf('● old') > shown.indexOf(SECTION.resume), 'closed ones last');
    assert.ok(!keys(tree).includes(`session-go-${SESSION}`), 'this window has nothing to go to');
    assert.ok(keys(tree).includes(`session-go-${OTHER}`) && keys(tree).includes(`session-go-${CLOSED}`));
    assert.equal(ofType(find(tree, `session-${OTHER}`), 'Text')[0]?.props.color, projectColor(join(tmpdir(), 'blog')));

    await press(tree, `session-pick-${OTHER}`);
    tree = await w.draw();
    assert.ok(texts(tree).includes('Fix the blog layout'));
    assert.ok(texts(tree).includes('the sidebar overlaps'));
    assert.ok(texts(tree).includes('Fixed in layout.css.'));
    await press(tree, 'session-back');
    assert.ok(keys(await w.draw()).includes(`session-pick-${OTHER}`));
  });

  function folder(): string {
    const dir = mkdtempSync(join(tmpdir(), 'cmc-browse-'));
    made.push(dir);
    return dir;
  }

  /** A world whose `cmc sessions` answers with these sessions, and that records the other cmc commands it runs. */
  function worldWith(sessions: unknown[]) {
    const w = world();
    const commands: string[][] = [];
    const run = w.$.process.run;
    w.$.process.run = async (argv, init) => {
      const args = argv.slice(2);
      if (args[0] === 'sessions') return { exitCode: 0, stdout: JSON.stringify(sessions), stderr: '' };
      if (args[0] === 'bring') {
        commands.push(args.slice(0, 2));
        return { exitCode: 0, stdout: 'Asked it to move to the background.', stderr: '' };
      }
      if (args[0] === 'switch' || args[0] === 'open-tab') {
        commands.push(args.slice(0, 2));
        return { exitCode: 0, stdout: args[0] === 'switch' ? 'Switching this terminal to bbbb2222; this session keeps running in the background.' : 'blog opened in a new tab.', stderr: '' };
      }
      if (args[0] === 'new' || args[0] === 'resume') {
        commands.push(args.slice(0, 2));
        return { exitCode: 0, stdout: `Started it (9c8b7a6d); switching this terminal to it.`, stderr: '' };
      }
      return run(argv, init);
    };
    return { w, commands };
  }
  const entry = (id: string, name: string, fields: Record<string, unknown> = {}) => ({
    id,
    cwd: `/w/${name}`,
    project: { name, color: '#14B8A6' },
    status: 'idle',
    kind: 'background',
    held: 0,
    agents: 0,
    lastActiveAt: new Date().toISOString(),
    endedAt: null,
    ...fields,
  });

  it('in the window of "cmc home", a click on a background session shows it here; details offers a new tab', async () => {
    const { w, commands } = worldWith([entry(SESSION, 'shop', { attachId: 'aaaa1111', shown: true }), entry(OTHER, 'blog', { attachId: 'bbbb2222' })]);
    await w.start();
    let tree = await w.draw();
    assert.ok(texts(tree).includes(SECTION.switch));
    assert.ok(!keys(tree).includes(`session-go-${SESSION}`), 'not to this one');
    assert.ok(!texts(tree).some((text) => text.includes('cmc.ts" home')), 'no hint: this window switches already');
    await press(tree, `session-go-${OTHER}`);
    assert.deepEqual(commands, [['switch', 'bbbb2222']]);
    assert.ok(texts(await w.draw()).includes('Switching this terminal to bbbb2222; this session keeps running in the background.'));

    await press(await w.draw(), `session-pick-${OTHER}`);
    tree = await w.draw();
    await press(tree, 'session-switch-bbbb2222');
    assert.deepEqual(commands.at(-1), ['switch', 'bbbb2222']);
    await press(tree, 'session-tab-bbbb2222');
    assert.deepEqual(commands.at(-1), ['open-tab', 'bbbb2222']);
  });

  it('in any other window, a click on a background session opens it in a new tab, and the list says how to switch one window', async () => {
    const { w, commands } = worldWith([entry(SESSION, 'shop', { kind: 'interactive' }), entry(OTHER, 'blog', { attachId: 'bbbb2222' })]);
    await w.start();
    const tree = await w.draw();
    assert.ok(texts(tree).includes(SECTION.tab));
    assert.ok(texts(tree).some((text) => text.includes('/bin/cmc.ts" home')));
    await press(tree, `session-go-${OTHER}`);
    assert.deepEqual(commands, [['open-tab', 'bbbb2222']]);
  });

  it('brings a session open in another terminal here: asks it to move, then shows it once it is in the background', async () => {
    const sessions = [entry(SESSION, 'shop', { attachId: 'aaaa1111', shown: true }), entry(OTHER, 'blog', { kind: 'interactive' })];
    const { w, commands } = worldWith(sessions);
    await w.start();
    let tree = await w.draw();
    assert.ok(texts(tree).includes(SECTION.bring));
    await press(tree, `session-go-${OTHER}`);
    assert.deepEqual(commands, [['bring', OTHER]]);
    tree = await w.draw();
    assert.ok(texts(tree).includes('Bringing blog here…'));
    assert.ok(texts(tree).includes('coming here…'));
    // It moved: Claude Code lists it in the background, under a new id in the same folder.
    sessions[1] = entry('5c5c5c5c-0000-4000-8000-000000000000', 'blog', { attachId: 'cccc3333' });
    await w.draw();
    await until(() => commands.length === 2);
    assert.deepEqual(commands.at(-1), ['switch', 'cccc3333']);
    assert.ok(!texts(await w.draw()).includes('coming here…'));
  });

  it('a working session comes when its turn ends; details offers Bring it here too', async () => {
    const { w, commands } = worldWith([entry(SESSION, 'shop', { attachId: 'aaaa1111', shown: true }), entry(OTHER, 'blog', { kind: 'interactive', status: 'working' })]);
    await w.start();
    await press(await w.draw(), `session-pick-${OTHER}`);
    await press(await w.draw(), `session-bring-${OTHER}`);
    assert.deepEqual(commands, [['bring', OTHER]]);
    assert.ok(texts(await w.draw()).includes('blog comes here when its current turn ends.'));
  });

  it('writes to another session under its name, and says whether Claude Code delivered it', async () => {
    const { w } = worldWith([entry(SESSION, 'shop'), entry(OTHER, 'blog', { kind: 'interactive', status: 'working' })]);
    const sent: unknown[] = [];
    w.$.session.send = async (args) => {
      sent.push(args);
      return { isDelivered: true };
    };
    await w.start();
    await press(await w.draw(), 'tab-sessions');
    await press(await w.draw(), `session-pick-${OTHER}`);
    let tree = await w.draw();
    assert.equal(find(tree, `session-write-${OTHER}`).props.placeholder, 'Write to blog: it reads it after its current step');
    await submitInput(tree, `session-write-${OTHER}`, '  also run the linter  ');
    assert.deepEqual(sent, [{ to: { sessionId: OTHER }, text: 'also run the linter' }]);
    assert.ok(texts(await w.draw()).includes('Sent to blog.'));

    w.$.session.send = async () => ({ isDelivered: false, reason: 'the session is gone' });
    tree = await w.draw();
    await submitInput(tree, `session-write-${OTHER}`, 'hello?');
    assert.ok(texts(await w.draw()).includes('Not sent to blog: the session is gone.'));
  });

  it('starts a new session from a recent project or a folder browsed to, and resumes a closed one', async () => {
    const projects = folder();
    mkdirSync(join(projects, 'alpha'));
    mkdirSync(join(projects, 'beta'));
    mkdirSync(join(projects, '.hidden'));
    const { w, commands } = worldWith([entry(SESSION, 'shop'), entry(CLOSED, 'old', { status: 'ended', kind: null, endedAt: new Date().toISOString() })]);
    await w.start();
    await press(await w.draw(), 'tab-sessions');
    let tree = await w.draw();
    await press(tree, `session-go-${CLOSED}`);
    assert.deepEqual(commands.at(-1), ['resume', CLOSED]);
    assert.ok(texts(await w.draw()).includes('Started it (9c8b7a6d); switching this terminal to it.'));

    await press(await w.draw(), 'session-new');
    tree = await w.draw();
    assert.ok(texts(tree).includes('─ Recent projects'));
    await press(tree, 'browse-start-recent-0');
    assert.equal(commands.at(-1)?.[0], 'new');

    // The browser starts beside this session's project: from alpha, ".." is the folder of projects.
    setIdentity({ name: 'alpha', color: '#14B8A6', root: join(projects, 'alpha') });
    try {
      await press(await w.draw(), 'session-new');
      await press(await w.draw(), 'browse-up');
    } finally {
      setIdentity(undefined);
    }
    setBrowse(projects);
    tree = await w.draw();
    assert.deepEqual(
      keys(tree).filter((key) => key.startsWith('browse-go-')),
      ['browse-go-alpha', 'browse-go-beta'],
      'hidden folders left out',
    );
    await press(tree, 'browse-go-beta');
    tree = await w.draw();
    await press(tree, 'browse-start-here');
    assert.deepEqual(commands.at(-1), ['new', join(projects, 'beta')]);
  });

  it('finds a folder by name from the browser, or goes to a pasted path', async () => {
    const projects = folder();
    mkdirSync(join(projects, 'clients', 'acme-shop'), { recursive: true });
    const { w, commands } = worldWith([entry(SESSION, 'shop')]);
    await w.start();
    await press(await w.draw(), 'tab-sessions');
    await press(await w.draw(), 'session-new');
    setBrowse(projects);
    await submitInput(await w.draw(), 'browse-search', 'ACME');
    let tree = await w.draw();
    assert.ok(texts(tree).includes('─ Found for "ACME"'));
    assert.ok(texts(tree).includes('acme-shop'));
    await press(tree, 'browse-start-found-0');
    assert.deepEqual(commands.at(-1), ['new', join(projects, 'clients', 'acme-shop')]);

    await press(await w.draw(), 'session-new');
    setBrowse(projects);
    await submitInput(await w.draw(), 'browse-search', 'nothing-like-it');
    assert.ok(texts(await w.draw()).some((text) => text.startsWith('No folder named like "nothing-like-it"')));
    await submitInput(await w.draw(), 'browse-search', `"${join(projects, 'clients')}"`);
    tree = await w.draw();
    assert.ok(keys(tree).includes('browse-go-acme-shop'), 'a pasted path, quotes and all, is gone to');
  });
});
