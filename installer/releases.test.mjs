import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { stage } from './releases.mjs';

function fixture(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'release fixture '));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const remote = path.join(base, 'remote.git');
  const work = path.join(base, 'source');
  const run = (cwd, ...args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
  run(base, 'init', '--bare', remote);
  fs.mkdirSync(work);
  run(work, 'init'); run(work, 'config', 'user.email', 'test@example.invalid'); run(work, 'config', 'user.name', 'Test');
  fs.mkdirSync(path.join(work, 'skills', 'sample'), { recursive: true });
  fs.mkdirSync(path.join(work, '.claude-plugin'));
  fs.writeFileSync(path.join(work, 'skills', 'sample', 'SKILL.md'), '---\nname: sample\n---\n');
  fs.writeFileSync(path.join(work, '.claude-plugin', 'plugin.json'), '{"name":"osaskills"}');
  run(work, 'add', '.'); run(work, 'commit', '-m', 'initial'); run(work, 'branch', '-M', 'main'); run(work, 'remote', 'add', 'origin', remote); run(work, 'push', '-u', 'origin', 'main');
  return { base, remote, work, run };
}

test('stages immutable main sha and skips an unchanged release', t => {
  const f = fixture(t); const root = path.join(f.base, 'root with spaces');
  const first = stage(root, 'osaskills', f.remote);
  assert.equal(fs.existsSync(path.join(first.dir, 'skills', 'sample', 'SKILL.md')), true);
  assert.deepEqual(stage(root, 'osaskills', f.remote), first);
});

test('failed update leaves prior staged release intact', t => {
  const f = fixture(t); const root = path.join(f.base, 'root');
  const first = stage(root, 'osaskills', f.remote);
  fs.mkdirSync(path.join(f.work, 'skills', 'second'));
  fs.writeFileSync(path.join(f.work, 'skills', 'second', 'SKILL.md'), 'bad');
  f.run(f.work, 'add', '.'); f.run(f.work, 'commit', '-m', 'invalid'); f.run(f.work, 'push', 'origin', 'main');
  assert.throws(() => stage(root, 'osaskills', f.remote), /frontmatter/);
  assert.equal(fs.existsSync(first.dir), true);
});
