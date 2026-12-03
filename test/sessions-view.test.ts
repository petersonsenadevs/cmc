// cmc — the Sessions tab's reading and wording. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ago, detailLine, parseSessions, parseTail, stateLabel, type SessionEntry } from '../plugins/cmc/hooks/sessions-view.ts';

const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const base: SessionEntry = {
  id: 'a',
  cwd: 'D:\\Work\\Shop',
  project: { name: 'Shop', color: '#14B8A6' },
  status: 'idle',
  kind: 'background',
  held: 0,
  agents: 0,
  lastActiveAt: '2026-12-03T11:55:00.000Z',
  endedAt: null,
};

describe('the Sessions tab', () => {
  it('says how long ago, in the largest unit that reads well', () => {
    assert.equal(ago('2026-12-03T11:59:30.000Z', NOW), 'now');
    assert.equal(ago('2026-12-03T11:55:00.000Z', NOW), '5m ago');
    assert.equal(ago('2026-12-03T09:00:00.000Z', NOW), '3h ago');
    assert.equal(ago('2026-11-30T12:00:00.000Z', NOW), '3d ago');
    assert.equal(ago('not a date', NOW), 'now');
  });

  it('says whether a session can be switched to, and what it holds', () => {
    assert.equal(stateLabel(base), 'idle · in the background');
    assert.equal(stateLabel({ ...base, status: 'working', kind: 'interactive' }), 'working · in its own terminal');
    assert.equal(stateLabel({ ...base, status: 'ended', kind: null }), 'closed');
    assert.equal(detailLine({ ...base, held: 2, agents: 1 }, NOW), 'D:\\Work\\Shop · 2 held · 1 subagent · 5m ago');
  });

  it('reads only what is a session or a transcript tail', () => {
    assert.deepEqual(parseSessions(JSON.stringify([base, { id: 'b' }, 'x'])), [base]);
    assert.deepEqual(parseSessions('oops'), []);
    assert.deepEqual(parseTail(JSON.stringify({ title: 'T', lines: [{ role: 'you', text: 'hi', at: '' }, { role: 'bot', text: 'x' }] })), {
      title: 'T',
      lines: [{ role: 'you', text: 'hi', at: '' }],
    });
    assert.deepEqual(parseTail('oops'), { title: null, lines: [] });
  });
});
