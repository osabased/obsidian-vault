import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, pageNote, lintFound } from './fixture.mjs';

const FILE = 'raw/refs/fx/Slash.rbxm';
const row = (n, name, props = {}, file = FILE) => JSON.stringify({
  id: `fx/Slash.rbxm#${n}`, source_file: file, creator: null, part_group: 'effect', part_class: 'ParticleEmitter', name, props, added: '2026-12-01',
});
const catalog = (...rows) => `${rows.join('\n')}\n`;
const page = (text, file = FILE) => pageNote({ body: [
  'Rows (#n) are this file\'s rows in `catalog/ref.jsonl`.[^a1]', '', text, '',
  `[^a1]: measured 2026-12-14 · Lune read, read-only, of ${file}`,
] });
const ROW = /catalog|row/i;

function vaultWith(t, text, rows, file) {
  const v = makeVault(t);
  v.write('catalog/ref.jsonl', rows);
  v.write('wiki/glim/code/slash.md', page(text, file));
  return v;
}

test('a page citing a row the catalog no longer holds is warned, naming the page, the file and the row', async t => {
  const v = vaultWith(t, 'Core is #1, tail is #5, colour #000000.', catalog(row(1, 'core'), row(2, 'tail')));
  const found = await lintFound(v, ROW);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0].level, 'warn');
  assert.equal(found[0].file, 'wiki/glim/code/slash.md');
  assert.match(found[0].msg, /#5\b.*Slash\.rbxm|Slash\.rbxm.*#5\b/);
  assert.doesNotMatch(found[0].msg, /#1\b|#000000/);
});

test('a file whose name holds brackets or an apostrophe is checked like any other', async t => {
  const file = "raw/refs/fx/Axel's Slash (1).rbxm";
  const v = vaultWith(t, 'Core is #1, tail is #5.', catalog(row(1, 'core', {}, file)), file);
  const found = await lintFound(v, ROW);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.match(found[0].msg, /#5\b/);
});

test('a range of rows is checked row by row', async t => {
  const v = vaultWith(t, 'Layers #1-#3.', catalog(row(1, 'a'), row(3, 'c')));
  const found = await lintFound(v, ROW);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.match(found[0].msg, /#2\b/);
  assert.doesNotMatch(found[0].msg, /#1\b|#3\b/);
  v.write('catalog/ref.jsonl', catalog(...Array.from({ length: 700 }, (_, i) => i + 1).filter(n => n !== 300).map(n => row(n, 'a'))));
  v.write('wiki/glim/code/slash.md', page('Layers #1-#700.'));
  const long = await lintFound(v, ROW);
  assert.equal(long.length, 1, JSON.stringify(long));
  assert.match(long[0].msg, /#300\b/);
});

test('a cited row whose content changed since lint saw the page agree is warned until the page is edited', async t => {
  const v = vaultWith(t, 'Core is #1, tail is #2.', catalog(row(1, 'core', { Rate: 2 }), row(2, 'tail', { Rate: 4 })));
  assert.deepEqual(await lintFound(v, ROW), [], 'the first sight records what the page agrees with');
  v.write('catalog/ref.jsonl', catalog(row(1, 'core', { Rate: 2 }), row(2, 'tail', { Rate: 9 })));
  const changed = await lintFound(v, ROW);
  assert.equal(changed.length, 1, JSON.stringify(changed));
  assert.equal(changed[0].file, 'wiki/glim/code/slash.md');
  assert.match(changed[0].msg, /#2\b/);
  assert.doesNotMatch(changed[0].msg, /#1\b/);
  assert.equal((await lintFound(v, ROW)).length, 1, 'the warning stays until someone re-checks the page');
  v.write('wiki/glim/code/slash.md', page('Core is #1, tail is #2, rate now 9.'));
  assert.deepEqual(await lintFound(v, ROW), []);
});

test('a catalog row dated differently but holding the same values is not a change', async t => {
  const v = vaultWith(t, 'Core is #1.', catalog(row(1, 'core')));
  await lintFound(v, ROW);
  v.write('catalog/ref.jsonl', catalog(row(1, 'core').replace('2026-12-01', '2026-12-20')));
  assert.deepEqual(await lintFound(v, ROW), []);
});

test('a page that cites a file the catalog lost entirely is warned once it had rows there', async t => {
  const v = vaultWith(t, 'Core is #1.', catalog(row(1, 'core')));
  await lintFound(v, ROW);
  v.write('catalog/ref.jsonl', catalog(row(1, 'other', {}, 'raw/refs/fx/Other.rbxm')));
  const found = await lintFound(v, ROW);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.match(found[0].msg, /#1\b/);
});

test('only the dated rows of a file stand for it: a changed dated row warns, a changed legacy twin does not', async t => {
  const legacy = (n, props = {}) => JSON.stringify({ id: `slash#${n}`, source_file: 'Slash.rbxm', creator: null, part_group: 'effect', part_class: 'ParticleEmitter', name: 'core', props });
  const v = vaultWith(t, 'Core is #1.', catalog(row(1, 'core', { Rate: 2 }), legacy(1, { Rate: 2 })));
  assert.deepEqual(await lintFound(v, ROW), []);
  v.write('catalog/ref.jsonl', catalog(row(1, 'core', { Rate: 2 }), legacy(1, { Rate: 7 })));
  assert.deepEqual(await lintFound(v, ROW), [], 'the legacy twin is not what the page cites');
  v.write('catalog/ref.jsonl', catalog(row(1, 'core', { Rate: 9 }), legacy(1, { Rate: 7 })));
  const found = await lintFound(v, ROW);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0].level, 'warn');
});
