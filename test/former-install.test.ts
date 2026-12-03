// cmc — the marketplace was renamed (r3v3rs3 → cmc): settings and held messages carry over. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { sessionDir } from '../plugins/cmc/lib/paths.ts';
import { addMessage, listMessages } from '../plugins/cmc/lib/queue.ts';
import { adoptFormerInstall, handleSessionStart } from '../plugins/cmc/lib/sessions.ts';

const OLD = '1f2e3d4c-5b6a-4789-8a7b-6c5d4e3f2a1b';
const NEW = '9a8b7c6d-5e4f-4a3b-9c2d-1e0f9a8b7c6d';
const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/** A plugins/data folder with the 1.1.x install in it. */
function pluginsData(): { root: string; former: string; current: string } {
  const root = mkdtempSync(join(tmpdir(), 'cmc-former-'));
  made.push(root);
  const former = join(root, 'cmc-r3v3rs3');
  mkdirSync(former);
  writeFileSync(join(former, 'cmc.json'), '{"plugin":"cmc"}');
  writeFileSync(join(former, 'config.json'), '{"sendAtEnd":false}');
  addMessage(sessionDir(former, OLD), { text: 'still held from 1.1.2' });
  return { root, former, current: join(root, 'cmc-cmc') };
}

describe('an install under the renamed marketplace', () => {
  it('takes over the settings and the held messages the first time a session starts, and leaves the old folder as it was', () => {
    const { former, current } = pluginsData();
    handleSessionStart({ session_id: NEW, cwd: tmpdir() }, { dataDir: current });
    assert.equal(readFileSync(join(current, 'config.json'), 'utf8'), '{"sendAtEnd":false}');
    assert.deepEqual(listMessages(sessionDir(current, OLD)).messages.map((message) => message.text), ['still held from 1.1.2']);
    assert.ok(existsSync(join(former, 'config.json')), 'the old folder is not touched');
  });

  it('does it only once: later changes in the new folder are never replaced', () => {
    const { current } = pluginsData();
    handleSessionStart({ session_id: NEW, cwd: tmpdir() }, { dataDir: current });
    writeFileSync(join(current, 'config.json'), '{"sendAtEnd":true}');
    handleSessionStart({ session_id: NEW, cwd: tmpdir() }, { dataDir: current });
    assert.equal(readFileSync(join(current, 'config.json'), 'utf8'), '{"sendAtEnd":true}');
  });

  it('does nothing without an earlier install, or for the earlier install itself', () => {
    const empty = mkdtempSync(join(tmpdir(), 'cmc-former-none-'));
    made.push(empty);
    assert.equal(adoptFormerInstall(join(empty, 'cmc-cmc')), null);
    const { former } = pluginsData();
    assert.equal(adoptFormerInstall(former), null);
  });
});
