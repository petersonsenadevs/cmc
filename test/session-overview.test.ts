// cmc — every session on the machine, for the hub's Sessions tab. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { heartbeatText, tabFrom } from '../plugins/cmc/hooks/heartbeat.ts';
import { projectColor } from '../plugins/cmc/hooks/identity.ts';
import { sessionDir } from '../plugins/cmc/lib/paths.ts';
import { addMessage } from '../plugins/cmc/lib/queue.ts';
import { ALIVE_WITHIN_MS, ENDED_LIMIT, HEARTBEAT_FILE, sessionsOverview, SILENT_FOR_MS } from '../plugins/cmc/lib/session-overview.ts';

const ROOT = resolve('plugins/cmc');
const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cmc-overview-'));
  made.push(dir);
  return dir;
}

/** A session folder as cmc leaves it: its record, and optionally a heartbeat and a running turn. */
function session(
  data: string,
  id: string,
  { cwd, lastActive, ended = null, heard, working = false }: { cwd: string; lastActive: number; ended?: number | null; heard?: number; working?: boolean },
): string {
  const dir = sessionDir(data, id);
  writeFileSync(
    join(dir, 'session.json'),
    JSON.stringify({ id, cwd, startedAt: ago(lastActive + 60_000), lastActiveAt: ago(lastActive), endedAt: ended === null ? null : ago(ended) }),
  );
  if (heard !== undefined) writeFileSync(join(dir, HEARTBEAT_FILE), heartbeatText(new Date(NOW - heard), '4242', { window: 'cmc', openedAt: ago(heard + 5000) }));
  if (working) writeFileSync(join(dir, 'state.json'), JSON.stringify({ turnActive: true }));
  return dir;
}

const ID = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

describe('the sessions on the machine', () => {
  it('tell working, idle, silent and ended apart, open ones first', () => {
    const data = dataDir();
    session(data, ID(1), { cwd: 'D:\\Work\\Shop', lastActive: 600_000, heard: 10_000, working: true });
    session(data, ID(2), { cwd: 'D:\\Work\\Blog', lastActive: 60_000, heard: 5_000 });
    session(data, ID(3), { cwd: 'D:\\Work\\Api', lastActive: ALIVE_WITHIN_MS + 60_000 });
    session(data, ID(4), { cwd: 'D:\\Work\\Docs', lastActive: 30_000, ended: 20_000 });
    session(data, ID(5), { cwd: 'D:\\Work\\Old', lastActive: SILENT_FOR_MS + 60_000 });
    const list = sessionsOverview([data], NOW);
    assert.deepEqual(
      list.map((one) => [one.project.name, one.status]),
      [['Shop', 'working'], ['Blog', 'idle'], ['Api', 'silent'], ['Docs', 'ended'], ['Old', 'ended']],
    );
    assert.equal(list[0]?.project.color, projectColor('D:\\Work\\Shop'));
    assert.deepEqual(list[0]?.tab, { window: 'cmc', openedAt: ago(15_000) });
  });

  it('counts what each one holds and its working subagents', () => {
    const data = dataDir();
    const dir = session(data, ID(1), { cwd: '/w/shop', lastActive: 1000, heard: 1000 });
    addMessage(dir, { text: 'one' });
    addMessage(dir, { text: 'two' });
    mkdirSync(join(dir, 'agents'), { recursive: true });
    writeFileSync(join(dir, 'agents', 'active.json'), '{"active":1}');
    const [one] = sessionsOverview([data], NOW);
    assert.equal(one?.held, 2);
    assert.equal(one?.agents, 1);
  });

  it('lists ended sessions of the last days only, and not too many', () => {
    const data = dataDir();
    for (let n = 1; n <= ENDED_LIMIT + 5; n += 1) session(data, ID(n), { cwd: `/w/p${n}`, lastActive: n * 60_000, ended: n * 60_000 });
    session(data, ID(99), { cwd: '/w/ancient', lastActive: 8 * 24 * 3_600_000, ended: 8 * 24 * 3_600_000 });
    const list = sessionsOverview([data], NOW);
    assert.equal(list.length, ENDED_LIMIT);
    assert.ok(!list.some((one) => one.project.name === 'ancient'));
  });

  it('cmc sessions --format json gives the same list', () => {
    const data = dataDir();
    session(data, ID(1), { cwd: tmpdir(), lastActive: 1000, heard: 1000 });
    const run = spawnSync('node', [join(ROOT, 'bin/cmc.ts'), 'sessions', '--format', 'json', '--data-dir', data], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout);
    const list = JSON.parse(run.stdout) as { id: string }[];
    assert.deepEqual(list.map((one) => one.id), [ID(1)]);
  });
});

describe('the heartbeat', () => {
  it('reads the tab cmc opened, and nothing it did not write', () => {
    assert.deepEqual(tabFrom('cmc|2026-12-03T11:59:00.000Z'), { window: 'cmc', openedAt: '2026-12-03T11:59:00.000Z' });
    for (const bad of [undefined, '', 'cmc', 'cmc|not a date', 'c m c|2026-12-03T11:59:00.000Z', 'a|2026-12-03T11:59:00.000Z|x']) assert.equal(tabFrom(bad), undefined, String(bad));
  });

  it('writes when, which process and which tab', () => {
    assert.deepEqual(JSON.parse(heartbeatText(new Date(NOW), '4242', undefined)), { at: ago(0), pid: 4242 });
    assert.equal(JSON.parse(heartbeatText(new Date(NOW), 'x', undefined)).pid, null);
  });
});
