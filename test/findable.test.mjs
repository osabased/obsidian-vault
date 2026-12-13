import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeVault, pageNote as page } from './fixture.mjs';

function vaultOfTwo(t) {
  const v = makeVault(t);
  v.write('wiki/glim/code/toast-states.md', page({ kind: 'entity', keywords: ['notification'], summary: "'How a toast shows while a save runs.'" }));
  v.write('wiki/glim/code/save-queue.md', page({ kind: 'entity', summary: "'Saves wait in a queue.'" }));
  for (let i = 0; i < 4; i++) v.write(`wiki/glim/code/queue-notes-${i}.md`, page({ kind: 'entity', summary: "'Queue lengths while many saves wait, queue limits, queue delays and a retry.'" }));
  return v;
}

test('findable passes a page the hook points to or search ranks, and fails a page neither reaches, saying which words to add', t => {
  const v = vaultOfTwo(t);
  const ok = v.run('findable.mjs', ['glim/toast-states', 'show a notification when it saves']);
  assert.equal(ok.code, 0, ok.stderr);
  assert.match(ok.stdout, /pass {2}"show a notification when it saves" {2}hook: yes, #1 of 1 · search: #\d+ of \d+/);
  assert.match(ok.stdout, /questions 1 · pass 1\/1 · hook points 1\/1/);

  const bad = v.run('findable.mjs', ['glim/save-queue', 'why does a queue retry delay stall everything']);
  assert.equal(bad.code, 1, bad.stderr);
  assert.match(bad.stdout, /FAIL .*hook: no keyword in it · search: #\d+ of \d+/);
  assert.match(bad.stdout, /words the page lacks: retry, delay, stall, everything/);
  assert.match(bad.stdout, /questions 1 · pass 0\/1 · hook points 0\/1 · search top 3 0\/1/);
});

test('findable reads a probes.json and counts each question', t => {
  const v = vaultOfTwo(t);
  const file = path.join(v.root, 'probes.json');
  fs.writeFileSync(file, JSON.stringify({ 'glim/toast-states': [{ q: 'show a notification when it saves', a: 'x' }, 'a notification toast'], 'glim/save-queue': [] }));
  const r = v.run('findable.mjs', ['--probes', file]);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /questions 2 · pass 2\/2/);
  assert.equal(v.run('findable.mjs', ['glim/nope', 'q']).code, 2);
});
