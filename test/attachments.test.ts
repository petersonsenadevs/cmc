// cmc — images and documents pasted into a held or dispatched message. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { placeItems } from '../plugins/cmc/hooks/attachments.ts';
import { buildCommand, DEFAULT_TOOLS } from '../plugins/cmc/lib/dispatch.ts';
import { mediaDir, saveMedia } from '../plugins/cmc/lib/media.ts';
import { sessionDir } from '../plugins/cmc/lib/paths.ts';

const ROOT = resolve('plugins/cmc');
const SESSION = '7c2e9a41-3b5d-4f80-9e1a-6d4c2b8f0a13';
// The 8 bytes every PNG starts with, enough to tell the file was written as bytes.
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const made: string[] = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

function dataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'cmc-media-'));
  made.push(dir);
  return dir;
}

const FOOTER = '(cmc: the attachments of this message were saved as files; open each path with the Read tool to see it.)';

describe('the text of a message with pasted items', () => {
  it('fills each "[Image #N]" with its path, in order, and tells the agent how to see them', () => {
    assert.equal(
      placeItems('compare [Image #1] with [Image #2]', [
        { type: 'image', path: '/d/a.png' },
        { type: 'image', path: '/d/b.png' },
      ]),
      `compare [Image #1: /d/a.png] with [Image #2: /d/b.png]\n${FOOTER}`,
    );
  });

  it('lists at the end what the text does not mark, and says which could not be kept', () => {
    assert.equal(
      placeItems('look at this', [
        { type: 'image', path: '/d/a.png' },
        { type: 'document', path: '/d/b.pdf' },
        { type: 'image' },
      ]),
      `look at this\n[Image: /d/a.png]\n[Document: /d/b.pdf]\n[Image: it could not be kept]\n${FOOTER}`,
    );
    assert.equal(placeItems('see [Image #3]', [{ type: 'image' }]), 'see [Image #3: it could not be kept]', 'no footer when nothing was kept');
  });

  it('leaves a message without pasted items as it was', () => {
    assert.equal(placeItems('plain [Image #1] text', []), 'plain [Image #1] text');
  });
});

describe('keeping a pasted item', () => {
  it('writes the bytes into the media folder of the session, named by its type', () => {
    const folder = sessionDir(dataDir(), SESSION);
    const path = saveMedia(folder, 'image/png', PNG.toString('base64'));
    assert.equal(dirname(path), mediaDir(folder));
    assert.match(path, /\.png$/);
    assert.deepEqual(readFileSync(path), PNG);
    assert.match(saveMedia(folder, 'application/pdf', 'JVBERi0='), /\.pdf$/);
  });

  it('refuses a type it does not keep and bytes that are not base64', () => {
    const folder = sessionDir(dataDir(), SESSION);
    assert.throws(() => saveMedia(folder, 'text/html', 'PGgxPg=='), { code: 'BAD_MEDIA' });
    assert.throws(() => saveMedia(folder, 'image/png', 'not base64!'), { code: 'BAD_MEDIA' });
    assert.throws(() => saveMedia(folder, 'image/png', ''), { code: 'BAD_MEDIA' });
    assert.equal(existsSync(mediaDir(folder)), false);
  });

  it('cmc media --type <mime> --stdin prints the path of the file it wrote', () => {
    const data = dataDir();
    const run = (...args: string[]) =>
      spawnSync('node', [join(ROOT, 'bin/cmc.ts'), 'media', ...args, '--data-dir', data, '--session', SESSION], {
        input: PNG.toString('base64'),
        encoding: 'utf8',
        cwd: tmpdir(),
      });
    const saved = run('--type', 'image/png', '--stdin');
    assert.equal(saved.status, 0, saved.stdout);
    assert.deepEqual(readFileSync(saved.stdout.trim()), PNG);
    const usage = run('--stdin');
    assert.notEqual(usage.status, 0);
    assert.match(usage.stdout, /"media" takes --type/);
  });
});

describe('a subagent given pasted images', () => {
  it('may read the media folder of the session with --add-dir, and nothing else is added', () => {
    const base = { claude: ['claude'], mode: 'fork' as const, sessionId: SESSION, worktree: null, permissionMode: 'acceptEdits', tools: DEFAULT_TOOLS };
    assert.deepEqual(buildCommand({ ...base, addDirs: ['/data/media'] }).slice(-2), ['--add-dir', '/data/media']);
    assert.equal(buildCommand(base).includes('--add-dir'), false);
  });
});
