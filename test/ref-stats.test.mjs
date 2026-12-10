import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeVault } from './fixture.mjs';

// Session start hashes raw/refs/ on every run, and on Windows a stat opens the file, so the hash reads the folders'
// listings and nothing else (see refStats in lib/cache.mjs).
test('refStats and refStatsAsync stat no file under raw/refs, only list its folders', async t => {
  const v = makeVault(t);
  for (let i = 0; i < 5; i++) v.write(`raw/refs/src-${i}.md`, `---\nurl: https://example.com/${i}\nfetched: 2026-12-01\n---\n${i}`);
  v.write('raw/refs/bundle/page.md', 'B');
  const { refStats, refStatsAsync } = await v.import('lib/cache.mjs');
  const refs = v.at('raw', 'refs').split('\\').join('/').toLowerCase();
  const seen = [];
  const watch = (obj, name) => {
    const orig = obj[name];
    obj[name] = function (p, ...rest) {
      const s = String(p).split('\\').join('/').toLowerCase();
      if (s.startsWith(`${refs}/`)) seen.push(`${name} ${s.slice(refs.length + 1)}`);
      return orig.call(this, p, ...rest);
    };
    t.after(() => { obj[name] = orig; });
  };
  for (const name of ['statSync', 'lstatSync', 'openSync', 'readFileSync']) watch(fs, name);
  for (const name of ['stat', 'lstat', 'open', 'readFile']) watch(fs.promises, name);
  refStats();
  await refStatsAsync();
  assert.deepEqual(seen, []);
});
