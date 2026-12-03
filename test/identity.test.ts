// cmc — which project a session is: its name and colour, above the prompt. Author: Peterson Sena (r3v3rs3).
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  drawIdentity,
  folderKey,
  identityFor,
  projectColor,
  projectName,
  PROJECT_COLORS,
  readProjectSettings,
  register,
  setIdentity,
  type AbovePromptEvent,
  type IdentityElements,
} from '../plugins/cmc/hooks/identity.ts';
import { present } from '../test-support/expect.ts';

/** Elements that record what they were given, as plain objects. */
const elements: IdentityElements = {
  Box: (props) => ({ type: 'Box', props }),
  Text: (props) => ({ type: 'Text', props }),
};

afterEach(() => setIdentity(undefined));

describe('the name of a project', () => {
  it('is its folder\'s own name, whatever the system\'s separators', () => {
    assert.equal(projectName('D:\\Agent_Cli_Tolling\\claud-code-message-control'), 'claud-code-message-control');
    assert.equal(projectName('/home/peterson/shop/'), 'shop');
    assert.equal(projectName('D:\\'), 'D:');
    assert.equal(projectName(`/w/${'x'.repeat(60)}`).length, 40);
  });
});

describe('the colour of a project', () => {
  it('is always the same for the same folder, however it is spelled', () => {
    const color = projectColor('D:\\Work\\Shop');
    assert.ok(PROJECT_COLORS.includes(color));
    assert.equal(projectColor('d:/work/shop/'), color);
    assert.equal(folderKey('D:\\Work\\Shop\\'), 'd:/work/shop');
    assert.equal(folderKey('C:\\'), 'c:/');
  });

  it('differs between projects: a handful of folders do not all share one', () => {
    const colors = new Set(['shop', 'blog', 'api', 'cmc', 'senzu', 'corvus', 'web', 'docs'].map((name) => projectColor(`D:\\Work\\${name}`)));
    assert.ok(colors.size >= 5, `only ${colors.size} colours`);
  });
});

describe('the settings of a project', () => {
  it('rename it and recolour it, keyed by folder however it is spelled', () => {
    const settings = JSON.stringify({ projects: { 'D:\\Work\\Shop\\': { name: 'tienda', color: '#FB923C' } } });
    assert.deepEqual(identityFor('d:/work/shop', settings), { name: 'tienda', color: '#FB923C', root: 'd:/work/shop' });
    assert.deepEqual(identityFor('D:\\Work\\Blog', settings), { name: 'Blog', color: projectColor('D:\\Work\\Blog'), root: 'D:\\Work\\Blog' });
  });

  it('leave out what is wrong, say why, and fall back to the defaults', () => {
    const { projects, warnings } = readProjectSettings({ '/a': { name: '', color: 'red' }, '/b': 'blue' });
    assert.deepEqual(projects, { '/a': {} });
    assert.equal(warnings.length, 3);
    assert.deepEqual(readProjectSettings([]).warnings, ['"projects" ignored: it must be an object of folders']);
    assert.equal(identityFor('/w/shop', '{ broken').name, 'shop');
    assert.equal(identityFor('/w/shop', null).name, 'shop');
  });
});

describe('the row above the prompt', () => {
  async function render(e: AbovePromptEvent): Promise<unknown> {
    let hook: ((...args: never[]) => Promise<unknown>) | undefined;
    register(((_event: string, _matcher: unknown, handler: never) => {
      hook = handler;
    }) as never);
    const $ = { ui: { resolve: () => elements } };
    return present(hook)(...([$, e, async () => 'beneath'] as never[]));
  }

  it('shows "● name" in the project\'s colour, then its folder', async () => {
    setIdentity({ name: 'shop', color: '#FB923C', root: 'D:\\Work\\Shop' });
    const row = await render({ surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: false } });
    assert.deepEqual(row, drawIdentity(elements, { name: 'shop', color: '#FB923C', root: 'D:\\Work\\Shop' }));
    const texts = (row as { props: { children: { props: { children: string; color?: string } }[] } }).props.children;
    assert.equal(texts[0]?.props.children, '● shop');
    assert.equal(texts[0]?.props.color, '#FB923C');
  });

  it('gives way to a survey of Claude Code\'s, and draws nothing before the project is known', async () => {
    assert.equal(await render({ surface: 'terminal', component: 'AbovePrompt' }), 'beneath');
    setIdentity({ name: 'shop', color: '#FB923C', root: '/w/shop' });
    assert.equal(await render({ surface: 'terminal', component: 'AbovePrompt', props: { hasSurvey: true } }), 'beneath');
  });
});
