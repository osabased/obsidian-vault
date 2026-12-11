import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeVault, sha256 } from './fixture.mjs';

const PAGES = { 'wiki/glim/code/alpha.md': 'Alpha — ünïcode\r\nsecond line\n', 'wiki/glim/code/beta.md': 'Beta body\n', 'wiki/glim/layout/gamma.md': 'Gamma body\n' };
const snapshot = v => v.run('backup.mjs');
const pagesOf = v => Object.fromEntries(Object.keys(PAGES).filter(rel => v.exists(rel)).map(rel => [rel, sha256(fs.readFileSync(v.at(...rel.split('/'))))]));

test('a page deleted from wiki/ comes back byte for byte from the backup, and the backup adds nothing to wiki/', t => {
  const v = makeVault(t);
  for (const [rel, text] of Object.entries(PAGES)) v.write(rel, text);
  const before = pagesOf(v);

  const first = snapshot(v);
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /created the backup; snapshot \w+: 3 changed files/);
  assert.equal(fs.existsSync(v.at('wiki', '.git')), false, 'no git dir inside wiki/');
  assert.deepEqual(fs.readdirSync(v.at('wiki')).sort(), ['glim'], 'wiki/ holds only its own folders');
  assert.match(snapshot(v).stdout, /no changes/);

  fs.rmSync(v.at('wiki', 'glim', 'code', 'alpha.md'));
  v.write('wiki/glim/code/beta.md', 'Beta edited\n');
  assert.match(snapshot(v).stdout, /2 changed files/);
  assert.equal(v.exists('wiki/glim/code/alpha.md'), false);

  const log = v.run('backup.mjs', ['log', 'glim/code/alpha.md']);
  assert.match(log.stdout, /^D\s+glim\/code\/alpha\.md$/m, 'the deletion is in the page\'s history');

  const gone = v.run('backup.mjs', ['restore', 'wiki/glim/code/alpha.md']);
  assert.equal(gone.code, 1, 'the latest snapshot no longer holds the page');
  assert.match(gone.stderr, /holds no glim\/code\/alpha\.md/);

  const back = v.run('backup.mjs', ['restore', 'glim/code/alpha.md', '--at', 'HEAD~1']);
  assert.equal(back.code, 0, back.stderr);
  assert.equal(sha256(fs.readFileSync(v.at('wiki', 'glim', 'code', 'alpha.md'))), before['wiki/glim/code/alpha.md']);
  assert.equal(v.read('wiki/glim/code/beta.md'), 'Beta edited\n', 'a restore of one page leaves the others as they are');

  const refused = v.run('backup.mjs', ['restore', 'glim/code/beta.md', '--at', 'HEAD~1']);
  assert.equal(refused.code, 1);
  assert.match(refused.stderr, /already exist/);
  assert.equal(v.read('wiki/glim/code/beta.md'), 'Beta edited\n', 'nothing was overwritten');
  // What --force overwrites is saved first, and --at still names the snapshot it named before that one.
  v.write('wiki/glim/code/beta.md', 'Beta unsaved\n');
  const forced = v.run('backup.mjs', ['restore', 'glim/code/beta.md', '--at', 'HEAD~1', '--force']);
  assert.equal(forced.code, 0, forced.stderr);
  const saved = /what it overwrote is in snapshot ([0-9a-f]+)/.exec(forced.stdout)?.[1];
  assert.ok(saved, forced.stdout);
  assert.equal(v.read('wiki/glim/code/beta.md'), 'Beta body\n');
  assert.equal(v.run('backup.mjs', ['restore', 'glim/code/beta.md', '--at', saved, '--force']).code, 0);
  assert.equal(v.read('wiki/glim/code/beta.md'), 'Beta unsaved\n');
  v.write('wiki/glim/code/beta.md', 'Beta body\n');
  assert.deepEqual(pagesOf(v), before);
});

test('a whole folder restores into another folder, and the whole wiki/ is lost and recovered from the backup', t => {
  const v = makeVault(t);
  for (const [rel, text] of Object.entries(PAGES)) v.write(rel, text);
  const before = pagesOf(v);
  assert.equal(snapshot(v).code, 0);

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-restore-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const r = v.run('backup.mjs', ['restore', 'glim', '--to', out]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(sha256(fs.readFileSync(path.join(out, 'glim', 'code', 'alpha.md'))), before['wiki/glim/code/alpha.md']);
  assert.equal(fs.readdirSync(path.join(out, 'glim')).length, 2);

  fs.rmSync(v.at('wiki', 'glim'), { recursive: true });
  assert.equal(v.run('backup.mjs', ['restore', '.']).code, 0);
  assert.deepEqual(pagesOf(v), before);
});

test('bad arguments and a missing backup are refused without touching anything', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/alpha.md', 'A\n');
  assert.equal(v.run('backup.mjs', ['restore', 'glim']).code, 1, 'restore before any snapshot');
  assert.equal(fs.existsSync(v.at('.claude', 'backups', 'wiki.git')), false);
  assert.equal(snapshot(v).code, 0);
  for (const args of [['restore', '../raw'], ['restore', 'glim', '--at', '--help'], ['restore'], ['frobnicate'], ['restore', 'glim', '--to', v.at('nope')]]) {
    assert.equal(v.run('backup.mjs', args).code, 2, args.join(' '));
  }
});

test('a whole wiki whose names overrun a Windows command line restores, names are literal, and no ignore file leaves a page out', t => {
  const v = makeVault(t);
  const deep = 'glim/code/a-rather-long-folder-name-for-pages-to-sit-in';
  const names = Array.from({ length: 400 }, (_, i) => `${deep}/a-page-with-a-long-descriptive-slug-number-${i}.md`);
  for (const n of names) v.write(`wiki/${n}`, `${n}\n`);
  v.write('wiki/glim/code/x[1].md', 'bracketed\n');
  v.write('wiki/glim/code/x1.md', 'plain\n');
  v.write('wiki/.gitignore', 'ignored.md\n');
  v.write('wiki/glim/code/ignored.md', 'kept anyway\n');
  assert.ok(names.join(' ').length > 33000, 'the names alone overrun 32k characters');
  const first = snapshot(v);
  assert.equal(first.code, 0, first.stderr);
  assert.match(first.stdout, /404 changed files/);

  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'wiki-restore-'));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const all = v.run('backup.mjs', ['restore', '.', '--to', out]);
  assert.equal(all.code, 0, all.stderr);
  assert.equal(fs.readFileSync(path.join(out, ...names[399].split('/')), 'utf8'), `${names[399]}\n`);
  assert.equal(fs.readFileSync(path.join(out, 'glim', 'code', 'ignored.md'), 'utf8'), 'kept anyway\n');

  fs.rmSync(path.join(out, 'glim', 'code', 'x1.md'));
  const one = v.run('backup.mjs', ['restore', 'glim/code/x[1].md', '--to', out, '--force']);
  assert.equal(one.code, 0, one.stderr);
  assert.equal(fs.existsSync(path.join(out, 'glim', 'code', 'x1.md')), false, 'x[1].md is not a pattern matching x1.md');

  fs.renameSync(v.at('wiki', 'glim', 'code', 'x1.md'), v.at('wiki', 'glim', 'code', 'x2.md'));
  assert.match(snapshot(v).stdout, /: 2 changed files/, 'a rename counts the page it left and the one it became');

  const raw = v.run('backup.mjs', ['restore', 'glim/code/x2.md', '--to', v.at('raw')]);
  assert.equal(raw.code, 2, 'raw/ is append-only');
});
