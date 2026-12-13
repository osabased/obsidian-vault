import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const RECORDER = pathToFileURL(path.join(import.meta.dirname, 'reads.mjs')).href;

test('the recorder sees copies, listings and the reads of a child given its own NODE_OPTIONS, and keeps fs.exists promisifiable', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reads-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (...p) => path.join(dir, ...p);
  for (const f of ['copied.txt', 'child.txt']) fs.writeFileSync(at(f), f);
  fs.mkdirSync(at('listed'));
  fs.mkdirSync(at('records'));
  const script = `
    import fs from 'node:fs';
    import { spawnSync } from 'node:child_process';
    import { promisify } from 'node:util';
    fs.copyFileSync(${JSON.stringify(at('copied.txt'))}, ${JSON.stringify(at('copy.txt'))});
    fs.readdirSync(${JSON.stringify(at('listed'))});
    const child = spawnSync(process.execPath, ['-e', 'require("fs").readFileSync(' + JSON.stringify(${JSON.stringify(at('child.txt'))}) + ')'], { env: { ...process.env, NODE_OPTIONS: '' } });
    if (child.status !== 0) process.exit(3);
    if (!(await promisify(fs.exists)(process.execPath))) process.exit(4);
  `;
  fs.writeFileSync(at('script.mjs'), script);
  const r = spawnSync(process.execPath, [at('script.mjs')], { env: { ...process.env, VAULT_TEST_READS: at('records'), NODE_OPTIONS: `--import=${RECORDER}` }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = new Set(fs.readdirSync(at('records')).flatMap(f => fs.readFileSync(at('records', f), 'utf8').split('\n')));
  for (const want of [`r\t${at('copied.txt')}`, `l\t${at('listed')}`, `r\t${at('child.txt')}`]) assert.ok(lines.has(want), `${want} not recorded`);
});
