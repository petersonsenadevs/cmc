// cmc — the last exchange of a session, from the end of its transcript. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { parseTail, readTail, TEXT_LENGTH, transcriptTail } from '../plugins/cmc/lib/transcript-tail.ts';

const dir = mkdtempSync(join(tmpdir(), 'cmc-tail-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const line = (value: unknown) => JSON.stringify(value);

describe('the end of a transcript', () => {
  it('keeps what the person typed and what Claude answered, and the title; not tools, thinking or what the engine added', () => {
    const text = [
      line({ type: 'ai-title', aiTitle: 'Old title' }),
      line({ type: 'user', origin: { kind: 'human' }, message: { content: 'fix the tests' }, timestamp: 't1' }),
      line({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'On it.' }] }, timestamp: 't2' }),
      line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash' }] } }),
      line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } }),
      line({ type: 'assistant', message: { content: [{ type: 'text', text: 'All green.' }] }, timestamp: 't3' }),
      line({ type: 'user', isMeta: true, message: { content: 'Stop hook feedback' } }),
      line({ type: 'user', origin: { kind: 'plugin', name: 'cmc' }, message: { content: 'The cmc plugin sent a message' } }),
      line({ type: 'user', message: { content: '<command-name>/plugin</command-name>' } }),
      line({ type: 'user', isSidechain: true, origin: { kind: 'human' }, message: { content: 'a subagent' } }),
      'not json',
      line({ type: 'ai-title', aiTitle: 'Fix the tests' }),
    ].join('\n');
    assert.deepEqual(parseTail(text), {
      title: 'Fix the tests',
      lines: [
        { role: 'you', text: 'fix the tests', at: 't1' },
        { role: 'claude', text: 'On it. All green.', at: 't2' },
      ],
    });
  });

  it('keeps the last messages only, each cut to a readable length', () => {
    const many = Array.from({ length: 10 }, (_, n) => line({ type: 'user', origin: { kind: 'human' }, message: { content: `m${n} ${'x'.repeat(TEXT_LENGTH)}` } }));
    const { lines } = parseTail(many.join('\n'), 3);
    assert.equal(lines.length, 3);
    assert.ok(lines[0]?.text.startsWith('m7'));
    assert.equal(lines[0]?.text.length, TEXT_LENGTH);
  });

  it('reads only the end of a large file, and nothing from one that is not there', () => {
    const path = join(dir, 'big.jsonl');
    writeFileSync(path, `${'x'.repeat(5000)}\n${line({ type: 'user', origin: { kind: 'human' }, message: { content: 'last' } })}\n`);
    assert.ok(!readTail(path, 200).includes('xxxx'), 'the cut first line is dropped');
    assert.deepEqual(
      transcriptTail(path).lines.map((one) => one.text),
      ['last'],
    );
    assert.deepEqual(transcriptTail(join(dir, 'missing.jsonl')), { title: null, lines: [] });
  });
});
