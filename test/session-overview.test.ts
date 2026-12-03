// cmc — every session on the machine, for the hub's Sessions tab. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { heartbeatText } from '../plugins/cmc/hooks/heartbeat.ts';
import { projectColor } from '../plugins/cmc/hooks/identity.ts';
import { sessionDir } from '../plugins/cmc/lib/paths.ts';
import { addMessage } from '../plugins/cmc/lib/queue.ts';
import { ALIVE_WITHIN_MS, ENDED_LIMIT, HEARTBEAT_FILE, parseLiveSessions, sessionsOverview, type LiveSession } from '../plugins/cmc/lib/session-overview.ts';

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
  if (heard !== undefined) writeFileSync(join(dir, HEARTBEAT_FILE), heartbeatText(new Date(NOW - heard), '4242'));
  if (working) writeFileSync(join(dir, 'state.json'), JSON.stringify({ turnActive: true }));
  return dir;
}

const ID = (n: number) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;

// What `claude agents --json` printed on 2026-12-03 (Claude Code 2.1.335), trimmed.
const AGENTS_JSON = JSON.stringify([
  { pid: 9112, cwd: 'D:\\Magneto\\Proyectos\\NeuronOS', kind: 'interactive', startedAt: 1796288055849, sessionId: ID(1), name: 'neuronos-71', status: 'idle' },
  { pid: 2396, cwd: 'D:\\Sinapsis\\agentes\\loyalti_master', kind: 'interactive', startedAt: 1796289099223, sessionId: ID(2), name: 'loyalti-master-1e', status: 'busy' },
  { id: '2f0ded5c', cwd: 'D:\\Agent_Cli_Tolling\\claud-code-message-control', kind: 'background', startedAt: 1796297011683, sessionId: ID(3), name: 'cmc-probe', state: 'blocked' },
]);

describe("Claude Code's list of open sessions", () => {
  it('reads interactive and background sessions, busy or not, and the id that attaches a background one', () => {
    const live = parseLiveSessions(AGENTS_JSON);
    assert.deepEqual(live?.map((one) => [one.name, one.kind, one.busy, one.id]), [
      ['neuronos-71', 'interactive', false, undefined],
      ['loyalti-master-1e', 'interactive', true, undefined],
      ['cmc-probe', 'background', false, '2f0ded5c'],
    ]);
    assert.equal(parseLiveSessions('not json'), null);
    assert.equal(parseLiveSessions('{"a":1}'), null);
  });
});

describe('the sessions on the machine', () => {
  const live = parseLiveSessions(AGENTS_JSON) as LiveSession[];

  it('lists the open ones from Claude Code, working first, with what cmc knows of each; closed ones after', () => {
    const data = dataDir();
    const dir = session(data, ID(1), { cwd: 'D:\\Magneto\\Proyectos\\NeuronOS', lastActive: 5000 });
    addMessage(dir, { text: 'held for neuronos' });
    session(data, ID(4), { cwd: 'D:\\Work\\Docs', lastActive: 30_000, ended: 20_000 });
    // Never said it ended, and Claude Code does not list it: it was closed with its window.
    session(data, ID(5), { cwd: 'D:\\Work\\Old', lastActive: 60_000, heard: 10_000 });
    const list = sessionsOverview([data], live, NOW);
    assert.deepEqual(
      list.map((one) => [one.project.name, one.status, one.kind]),
      [
        ['loyalti_master', 'working', 'interactive'],
        ['NeuronOS', 'idle', 'interactive'],
        ['claud-code-message-control', 'idle', 'background'],
        ['Docs', 'ended', null],
        ['Old', 'ended', null],
      ],
    );
    const neuron = list.find((one) => one.project.name === 'NeuronOS');
    assert.equal(neuron?.held, 1);
    assert.equal(neuron?.project.color, projectColor('D:\\Magneto\\Proyectos\\NeuronOS'));
    assert.equal(list.find((one) => one.kind === 'background')?.attachId, '2f0ded5c');
    assert.equal(list.find((one) => one.project.name === 'Old')?.endedAt, ago(60_000));
  });

  it("without Claude Code's list, goes by the heartbeats", () => {
    const data = dataDir();
    session(data, ID(1), { cwd: '/w/shop', lastActive: 600_000, heard: 10_000, working: true });
    session(data, ID(2), { cwd: '/w/blog', lastActive: ALIVE_WITHIN_MS + 60_000 });
    assert.deepEqual(
      sessionsOverview([data], null, NOW).map((one) => [one.project.name, one.status]),
      [
        ['shop', 'working'],
        ['blog', 'ended'],
      ],
    );
  });

  it('counts working subagents', () => {
    const data = dataDir();
    const dir = session(data, ID(1), { cwd: '/w/shop', lastActive: 1000, heard: 1000 });
    mkdirSync(join(dir, 'agents'), { recursive: true });
    writeFileSync(join(dir, 'agents', 'active.json'), '{"active":1}');
    assert.equal(sessionsOverview([data], null, NOW)[0]?.agents, 1);
  });

  it('lists ended sessions of the last days only, and not too many', () => {
    const data = dataDir();
    for (let n = 1; n <= ENDED_LIMIT + 5; n += 1) session(data, ID(n), { cwd: `/w/p${n}`, lastActive: n * 60_000, ended: n * 60_000 });
    session(data, ID(99), { cwd: '/w/ancient', lastActive: 8 * 24 * 3_600_000, ended: 8 * 24 * 3_600_000 });
    const list = sessionsOverview([data], [], NOW);
    assert.equal(list.length, ENDED_LIMIT);
    assert.ok(!list.some((one) => one.project.name === 'ancient'));
  });

  it('cmc sessions --format json answers with the list', () => {
    const data = dataDir();
    session(data, ID(1), { cwd: tmpdir(), lastActive: 1000, ended: 500 });
    // A Claude Code that cannot be asked: the list still comes, from what cmc knows.
    const run = spawnSync('node', [join(ROOT, 'bin/cmc.ts'), 'sessions', '--format', 'json', '--data-dir', data], {
      encoding: 'utf8',
      env: { ...process.env, CMC_CLAUDE_BIN: 'cmc-no-such-claude' },
    });
    assert.equal(run.status, 0, run.stdout);
    assert.deepEqual((JSON.parse(run.stdout) as { id: string }[]).map((one) => one.id), [ID(1)]);
  });
});

describe('the heartbeat', () => {
  it('writes when and which process', () => {
    assert.deepEqual(JSON.parse(heartbeatText(new Date(NOW), '4242')), { at: ago(0), pid: 4242 });
    assert.equal(JSON.parse(heartbeatText(new Date(NOW), 'x')).pid, null);
  });
});
