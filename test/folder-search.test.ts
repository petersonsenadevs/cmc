// cmc — finding a folder by name for a new session. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { isPath } from '../plugins/cmc/hooks/sessions-view.ts';
import { findFolders } from '../plugins/cmc/lib/folder-search.ts';

const root = mkdtempSync(join(tmpdir(), 'cmc-find-'));
after(() => rmSync(root, { recursive: true, force: true }));
for (const path of ['work/Shop-API', 'work/shop-web/src', 'clients/acme/shop', 'deep/a/b/c/d/e/shop-too-deep', 'work/node_modules/shop-lib', '.hidden/shop']) {
  mkdirSync(join(root, path), { recursive: true });
}

describe('finding a folder', () => {
  it('finds folders whose name holds the words, any case, nearest first, skipping what holds no project', () => {
    const found = findFolders(root, 'SHOP').map((folder) => folder.path.slice(root.length + 1).replace(/\\/g, '/'));
    assert.deepEqual(found, ['work/Shop-API', 'work/shop-web', 'clients/acme/shop']);
  });

  it('stops at its limits', () => {
    assert.equal(findFolders(root, 'shop', { limit: 1 }).length, 1);
    assert.deepEqual(findFolders(root, 'shop', { depth: 1 }).length, 2);
    assert.deepEqual(findFolders(root, '   '), []);
    assert.deepEqual(findFolders(join(root, 'missing'), 'shop'), []);
  });

  it('cmc folders answers with them', () => {
    const run = spawnSync('node', [resolve('plugins/cmc/bin/cmc.ts'), 'folders', root, 'acme'], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stdout);
    assert.deepEqual(JSON.parse(run.stdout), [{ path: join(root, 'clients', 'acme'), name: 'acme' }]);
  });

  it('tells a whole path, to go to, from a name, to look for', () => {
    for (const path of ['D:\\Work', 'd:/work', 'C:', '/home/me', '~/code']) assert.equal(isPath(path), true, path);
    for (const name of ['shop', 'my project', 'neuron']) assert.equal(isPath(name), false, name);
  });
});
