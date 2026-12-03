// cmc — bringing a session open in another terminal to the window of "cmc home". Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { answerBring, BRING_CHECK_MS, startHeartbeat, TO_BACKGROUND, type HeartbeatEngine } from '../plugins/cmc/hooks/heartbeat.ts';
import { requestBackground } from '../plugins/cmc/lib/launcher.ts';

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function folder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cmc-bring-'));
  made.push(dir);
  return dir;
}

const ID = '3e9b1c7a-5d2f-4a8e-b6c0-1f4d7a9e2b5c';

/** An engine on real files, whose commands are recorded; the names in `known` are the ones it takes. */
function engine(dataDir: string, known: readonly string[]) {
  const ran: string[] = [];
  const timers: { ms: number; task: () => Promise<void> }[] = [];
  const $: HeartbeatEngine = {
    session: { id: () => ID },
    process: { hookEnv: () => ({ CLAUDE_PLUGIN_DATA: dataDir, CLAUDE_PID: '4242' }) },
    fs: {
      write: async (path, text) => writeFileSync(path, text),
      exists: async (path) => existsSync(path),
      remove: async (path) => rmSync(path, { force: true }),
    },
    clock: { every: (ms, task) => timers.push({ ms, task }) },
    command: {
      run: async ({ command }) => {
        ran.push(command);
        if (!known.includes(command)) throw new Error(`Unknown command: ${command}`);
        return { text: '' };
      },
    },
  };
  return { $, ran, timers };
}

describe('asking a session to move to the background', () => {
  it('writes the request in the folder of that session, for every cmc that has it', () => {
    const one = folder();
    const two = folder();
    mkdirSync(join(one, 'sessions', ID), { recursive: true });
    const asked = requestBackground([one, two], ID);
    assert.deepEqual(asked, [join(one, 'sessions', ID)]);
    assert.ok(existsSync(join(one, 'sessions', ID, TO_BACKGROUND)));
    assert.ok(!existsSync(join(two, 'sessions', ID)), 'no folder is made for a cmc that does not have it');
  });

  it('says what to do when no cmc has that session, and refuses what is not a session id', () => {
    assert.throws(() => requestBackground([folder()], ID), { code: 'NO_CMC', message: /Type \/bg in its terminal/ });
    assert.throws(() => requestBackground([folder()], '../escape'), { code: 'BAD_USAGE' });
  });

  it('cmc bring does it from the command line', () => {
    const data = folder();
    mkdirSync(join(data, 'sessions', ID), { recursive: true });
    const run = spawnSync('node', [resolve('plugins/cmc/bin/cmc.ts'), 'bring', ID, '--data-dir', data], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout);
    assert.match(run.stdout, /Asked 3e9b1c7a-.* to move to the background\./);
    assert.ok(existsSync(join(data, 'sessions', ID, TO_BACKGROUND)));
  });
});

describe('a session asked to move', () => {
  it('runs /bg once, as the person would, and takes the request away', async () => {
    const data = folder();
    const dir = join(data, 'sessions', ID);
    mkdirSync(dir, { recursive: true });
    const { $, ran, timers } = engine(data, ['background', 'bg']);
    await startHeartbeat($);
    const check = timers.find((timer) => timer.ms === BRING_CHECK_MS);
    assert.ok(check, 'it listens every few seconds');
    await check.task();
    assert.deepEqual(ran, [], 'nothing asked, nothing run');
    writeFileSync(join(dir, TO_BACKGROUND), 'now');
    await check.task();
    await check.task();
    assert.deepEqual(ran, ['background'], 'once');
    assert.ok(!existsSync(join(dir, TO_BACKGROUND)));
    assert.ok(existsSync(join(dir, 'alive.json')), 'the heartbeat beats as before');
  });

  it('tries the other name of the command, and leaves a note when Claude Code takes neither', async () => {
    const dir = folder();
    writeFileSync(join(dir, TO_BACKGROUND), 'now');
    const short = engine(dir, ['bg']);
    assert.equal(await answerBring(short.$, dir), true);
    assert.deepEqual(short.ran, ['background', 'bg']);

    writeFileSync(join(dir, TO_BACKGROUND), 'now');
    const none = engine(dir, []);
    assert.equal(await answerBring(none.$, dir), false);
    assert.ok(readFileSync(join(dir, `${TO_BACKGROUND}.failed`), 'utf8').length > 0);
  });
});
