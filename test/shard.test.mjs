import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SHARD = pathToFileURL(path.join(import.meta.dirname, 'shard.mjs')).href;

// Every import form the suite uses, a suite with tests of its own, the skip form, and a check that what a test starts
// isn't sharded.
const FILE = `import test from 'node:test';
import { test as named, describe, it } from 'node:test';
import { spawnSync } from 'node:child_process';
for (let k = 0; k < 5; k++) test('plain ' + k, () => {});
named('named', () => {});
describe('suite', () => { it('inner a', () => {}); test('inner b', () => {}); });
test.skip('skipped', () => {});
test('nothing it starts is sharded', () => {
  const r = spawnSync(process.execPath, ['-e', 'console.log(process.env.VAULT_TEST_SHARD ?? "", (process.env.NODE_OPTIONS ?? "").includes("shard.mjs") ? process.env.NODE_OPTIONS : "")'], { encoding: 'utf8' });
  if (r.stdout.trim()) throw new Error('a child got ' + r.stdout);
});
`;

const ran = (dir, shard) => {
  const env = { ...process.env };
  delete env.VAULT_TEST_SHARD;
  delete env.NODE_TEST_CONTEXT;
  if (shard) Object.assign(env, { VAULT_TEST_SHARD: shard, NODE_OPTIONS: `${env.NODE_OPTIONS ?? ''} --import=${SHARD}`.trim() });
  const r = spawnSync(process.execPath, ['--test', '--test-reporter=spec', 'a.test.mjs'], { cwd: dir, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return [...r.stdout.matchAll(/^\s*[✔﹣] (.+?)(?: # SKIP)? \(/gm)].map(m => m[1]).sort();
};

test('the shards of a test file run each of its tests once between them', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-shard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'a.test.mjs'), FILE);
  const whole = ran(dir);
  assert.equal(whole.length, 11, whole.join('\n'));
  const shards = ['0/3', '1/3', '2/3'].map(s => ran(dir, s));
  for (const s of shards) assert.ok(s.length > 0 && s.length < whole.length, s.join('\n'));
  assert.deepEqual(shards.flat().sort(), whole);
  const suite = shards.find(s => s.includes('suite'));
  assert.ok(['inner a', 'inner b'].every(x => suite.includes(x)), 'a suite runs with its own tests');
});
