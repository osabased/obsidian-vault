import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sourcePage, filesUnder } from './fixture.mjs';

const copy = (url, text) => ['---', `url: ${url}`, 'fetched: 2026-01-01', '---', '', text, ''].join('\n');

test('remove-source sets every copy of an uncited source and its text aside, refuses a cited one, and --undo puts it back', t => {
  const v = makeVault(t);
  v.write('raw/refs/gone.md', copy('https://example.com/gone', 'Old text.'));
  v.write('raw/refs/gone.0a1b2c3d.md', copy('https://example.com/gone', 'Newer text.'));
  v.write('raw/refs/kept.md', copy('https://example.com/kept', 'Kept text.'));
  v.write('wiki/glim/code/source-kept.md', sourcePage({ source: 'raw/refs/kept.md' }));
  const refs = filesUnder(v, 'raw/refs');

  const cited = v.run('remove-source.mjs', ['raw/refs/kept.md']);
  assert.equal(cited.code, 1);
  assert.match(cited.stderr, /cited by 1 note, such as glim\/source-kept/);
  assert.equal(v.run('remove-source.mjs', ['wiki/glim/code/source-kept.md']).code, 2, 'only a file under raw/refs/');

  const out = v.run('remove-source.mjs', ['raw/refs/gone.0a1b2c3d.md']);
  assert.equal(out.code, 0, out.stderr);
  const dir = /undo with node tools\/remove-source\.mjs --undo (\S+)/.exec(out.stdout)[1];
  assert.deepEqual(Object.keys(filesUnder(v, 'raw/refs')), ['raw/refs/kept.md'], 'both copies of the one source go');
  assert.deepEqual(Object.keys(filesUnder(v, dir)).sort(), [`${dir}/raw/refs/gone.0a1b2c3d.md`, `${dir}/raw/refs/gone.md`]);
  assert.match(v.read('log.md'), /removed source https:\/\/example\.com\/gone: 2 files set aside/);

  const back = v.run('remove-source.mjs', ['--undo', dir]);
  assert.equal(back.code, 0, back.stderr);
  assert.deepEqual(filesUnder(v, 'raw/refs'), refs, 'the same bytes come back');
  assert.equal(v.exists(dir), false);
});
