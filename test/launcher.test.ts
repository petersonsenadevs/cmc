// cmc — one terminal that switches between background sessions, from the hub. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Writable } from 'node:stream';
import { after, describe, it } from 'node:test';
import { firstTarget, LAUNCHERS_DIR, liveLaunchers, requestSwitch, runLauncher } from '../plugins/cmc/lib/launcher.ts';
import type { LiveSession } from '../plugins/cmc/lib/session-overview.ts';
import { manualCommand, newTabArgs, openTab } from '../plugins/cmc/lib/terminal.ts';

const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
function folder(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}

const A = '11111111-0000-4000-8000-000000000000';
const B = '22222222-0000-4000-8000-000000000000';
const live: LiveSession[] = [
  { sessionId: A, cwd: '/w/shop', kind: 'background', id: 'aaaa1111', name: 'shop', startedAt: 1, busy: false },
  { sessionId: B, cwd: '/w/blog', kind: 'background', id: 'bbbb2222', name: 'blog', startedAt: 2, busy: true },
  { sessionId: 'c', cwd: '/w/api', kind: 'interactive', name: 'api', startedAt: 3, busy: false },
];

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 300; i += 1) {
    if (check()) return;
    await new Promise((done) => setTimeout(done, 20));
  }
  assert.fail(`timed out waiting for ${what}`);
}

const isGone = (pid: number) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};

describe('the first session a launcher shows', () => {
  it('is the one named, by id, full id or name; else the latest background one; never one with its own terminal', () => {
    assert.equal(firstTarget(live, undefined)?.id, 'bbbb2222');
    assert.equal(firstTarget(live, 'aaaa1111')?.id, 'aaaa1111');
    assert.equal(firstTarget(live, '0000-4000')?.id, undefined, 'the start of the full id, not any part');
    assert.equal(firstTarget(live, '11111111')?.id, 'aaaa1111');
    assert.equal(firstTarget(live, 'sho')?.id, 'aaaa1111');
    assert.equal(firstTarget(live, 'api'), undefined);
    assert.equal(firstTarget([], undefined), undefined);
  });
});

describe('asking a launcher to switch', () => {
  it('writes the next session for the launcher that shows this one, and refuses where none does', () => {
    const data = folder('cmc-launch-');
    const dir = join(data, LAUNCHERS_DIR);
    mkdirSync(dir);
    writeFileSync(join(dir, '4242.json'), JSON.stringify({ pid: 4242, showing: 'aaaa1111', sessionId: A, startedAt: 'x' }));
    writeFileSync(join(dir, '5353.json'), JSON.stringify({ pid: 5353, showing: 'bbbb2222', sessionId: B, startedAt: 'x' }));
    const alive = (pid: number) => pid === 4242;
    assert.deepEqual(liveLaunchers(data, alive).map((one) => one.pid), [4242]);
    assert.ok(!existsSync(join(dir, '5353.json')), 'a launcher that is gone is forgotten');
    requestSwitch(data, A, 'bbbb2222', alive);
    assert.equal(readFileSync(join(dir, '4242.next'), 'utf8'), 'bbbb2222');
    assert.throws(() => requestSwitch(data, B, 'aaaa1111', alive), { code: 'NOT_SHOWN' });
    assert.throws(() => requestSwitch(data, A, 'no spaces allowed', alive), { code: 'BAD_USAGE' });
  });
});

describe('a launcher', () => {
  it('shows a session, switches when asked (the one it dropped is only its client), and ends when the person leaves', async () => {
    const data = folder('cmc-launch-run-');
    const fakes = folder('cmc-launch-fake-');
    process.env.FAKE_ATTACH_DIR = fakes;
    const out = new Writable({ write: (_chunk, _encoding, done) => done() });
    const finished = runLauncher({
      dataDirs: [data],
      claude: [process.execPath, resolve('test-support/fake-attach.ts')],
      live: () => live,
      wanted: 'aaaa1111',
      out,
    });
    const shown = () => (existsSync(join(fakes, 'shown.log')) ? readFileSync(join(fakes, 'shown.log'), 'utf8').trim().split('\n') : []);
    await until(() => shown().length === 1, 'the first session');
    assert.deepEqual(liveLaunchers(data).map((one) => [one.showing, one.sessionId]), [['aaaa1111', A]]);

    requestSwitch(data, A, 'bbbb2222');
    await until(() => shown().length === 2, 'the switch');
    const [first, second] = shown().map((line) => line.split(' '));
    assert.equal(second?.[0], 'bbbb2222');
    await until(() => isGone(Number(first?.[1])), 'the first client to be dropped');
    await until(() => liveLaunchers(data)[0]?.showing === 'bbbb2222', 'the record to follow');

    writeFileSync(join(fakes, 'leave-bbbb2222'), '');
    assert.equal(await finished, 0);
    assert.deepEqual(liveLaunchers(data), [], 'its record goes with it');
  });

  it('says what to do when there is no background session to show', () => {
    assert.throws(() => runLauncher({ dataDirs: [folder('cmc-launch-none-')], claude: ['claude'], live: () => [] }), { code: 'NO_SESSION' });
    assert.throws(() => runLauncher({ dataDirs: [folder('cmc-launch-none-')], claude: ['claude'], live: () => null }), { code: 'NO_CLAUDE' });
  });
});

describe('a new tab for a session', () => {
  const request = { attachId: 'bbbb2222', title: 'blog', color: '#14B8A6', cwd: 'D:\\w\\blog' };
  it('is a Windows Terminal tab titled and coloured as its project, running claude attach', () => {
    assert.deepEqual(newTabArgs(request), ['-w', '0', 'new-tab', '--title', 'blog', '--suppressApplicationTitle', '--tabColor', '#14B8A6', '-d', 'D:\\w\\blog', 'claude', 'attach', 'bbbb2222']);
  });
  it('elsewhere, is the command to run by hand', () => {
    assert.equal(manualCommand(request), 'claude attach bbbb2222');
    assert.deepEqual(openTab(request, 'linux'), { opened: false, text: 'Run this in a new terminal tab to see blog there: claude attach bbbb2222' });
  });
});
