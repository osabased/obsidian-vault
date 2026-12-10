import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sessionId, userTurn, assistantTurn, keepAllowed, offerOf, undoAllowed, pageNote, ruleNote, sectionOf } from './fixture.mjs';

// Upkeep drafts the deletion of a page no session uses into the review queue, since deleting waits for the user. Kept,
// the deletion is journaled in raw/changes/, so undo brings the page back.

const REL = 'wiki/glim/code/zq-net.md';
const typed = said => said.flatMap(s => [userTurn(s), assistantTurn('Noted.')]);
const rowsIn = (v, dir) => (fs.existsSync(v.at('raw', dir))
  ? fs.readdirSync(v.at('raw', dir)).flatMap(f => v.read(`raw/${dir}/${f}`).trim().split('\n').filter(Boolean).map(l => JSON.parse(l)))
  : []);
const entries = v => rowsIn(v, 'queue').filter(r => !r.decides);

function setUp(t, files = {}) {
  const v = makeVault(t, { config: { proposals: 'ask' } });
  v.write('wiki/glim/code/code.md', pageNote({ kind: 'topic' }));
  v.write(REL, pageNote({ kind: 'concept', body: ['Zq-net listens on port 4000.'] }));
  for (const [rel, text] of Object.entries(files)) v.write(rel, text);
  const sid = sessionId();
  v.startSession(sid, { cwd: v.root, transcript: v.transcript(sid, typed(['tidy the vault'])) });
  const draft = input => v.run('queue.mjs', ['draft'], { input: JSON.stringify(input), env: { CLAUDE_CODE_SESSION_ID: sid } });
  return { v, sid, draft };
}

function offered(r) {
  assert.equal(r.code, 0, r.stderr);
  const o = offerOf(r.stdout);
  assert.ok(o, r.stdout);
  return o;
}

test('queue.mjs draft takes a page deletion, kept it deletes the page and journals it, and undo brings it back', t => {
  const { v, sid, draft } = setUp(t);
  const before = v.read(REL);
  const r = draft({ page: REL, delete: true });
  assert.equal(r.code, 0, r.stderr);
  const [row] = entries(v);
  assert.deepEqual([row.kind, row.why, row.fields.page, row.fields.delete], ['page', 'drafted', REL, true]);
  assert.ok(v.exists(REL), 'a draft deletes nothing');

  const o = offered(v.propose(sid, { queued: row.id }));
  assert.match(o.text, /^\*\*Delete this page\?\*\* wiki\/glim\/code\/zq-net\.md\n/);
  const k = keepAllowed(v, sid, o.id, o.text);
  assert.equal(k.code, 0, k.stderr);
  assert.ok(!v.exists(REL), 'the page is still there');
  assert.deepEqual(rowsIn(v, 'queue').filter(d => d.decides).map(d => [d.decides, d.decision]), [[row.id, 'kept']]);

  const [c] = rowsIn(v, 'changes').filter(x => !x.undoes);
  assert.deepEqual(c.files.map(f => [f.rel, f.before, f.after]), [[REL, before.replace(/\r\n/g, '\n'), null]]);
  const u = undoAllowed(v, { id: c.id }, { sid });
  assert.equal(u.code, 0, u.stderr);
  assert.equal(v.read(REL), before);
});

test('a page deletion is refused for a rule, a page the vault lacks, and with text beside it', t => {
  const { v, draft } = setUp(t, { 'wiki/glim/code/the-thing.md': ruleNote() });
  for (const [input, re] of [
    [{ page: 'wiki/glim/code/the-thing.md', delete: true }, /is a rule/],
    [{ page: 'wiki/glim/code/nope.md', delete: true }, /there's no page/],
    [{ page: REL, delete: true, text: pageNote() }, /delete or text/],
    [{ page: REL, delete: 'yes' }, /delete must be true/],
  ]) {
    const r = draft(input);
    assert.equal(r.code, 1, `${JSON.stringify(input)}: ${r.stdout}`);
    assert.match(r.stderr, re);
  }
  assert.deepEqual(entries(v), []);
});

test('a deletion is drafted while another page links it, but not written until the link is gone', t => {
  const { v, sid, draft } = setUp(t);
  v.write('wiki/glim/code/code.md', pageNote({ kind: 'topic', body: ['See [[zq-net]].'] }));
  assert.equal(draft({ page: REL, delete: true }).code, 0);
  const [row] = entries(v);
  const r = v.propose(sid, { queued: row.id });
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, /glim\/code links it/);
  v.write('wiki/glim/code/code.md', pageNote({ kind: 'topic', body: ['Zq-net listens on port 4000.'] }));
  offered(v.propose(sid, { queued: row.id }));
});

test('a page deletion is always an offer, even where pages write at once', t => {
  const v = makeVault(t);
  v.write(REL, pageNote({ kind: 'concept' }));
  const sid = sessionId();
  v.startSession(sid, { cwd: v.root, transcript: v.transcript(sid, typed(['tidy the vault'])) });
  const o = offered(v.propose(sid, { page: REL, delete: true }));
  assert.match(o.text, /^\*\*Delete this page\?\*\*/);
  assert.ok(v.exists(REL));
});

// Upkeep runs daily, so status marks a page whose deletion is queued or was dropped, and upkeep skips it.
test('status marks an unused page whose deletion is queued, or the user dropped', t => {
  const { v, sid, draft } = setUp(t, { 'wiki/glim/code/zq-old.md': pageNote({ kind: 'concept' }) });
  const day = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10);
  const usage = v.at('.state', 'usage', `${day.slice(0, 7)}.jsonl`);
  fs.mkdirSync(path.dirname(usage), { recursive: true });
  fs.writeFileSync(usage, `${JSON.stringify({ at: day, via: 'read', keys: ['glim/none'] })}\n`);
  assert.equal(draft({ page: REL, delete: true }).code, 0);
  assert.equal(draft({ page: 'wiki/glim/code/zq-old.md', delete: true }).code, 0);
  const old = entries(v).find(e => e.fields.page.endsWith('zq-old.md'));
  const dropped = v.run('queue.mjs', ['drop', old.id, sid]);
  assert.equal(dropped.code, 0, dropped.stderr);
  const listed = sectionOf(v.run('review.mjs', ['upkeep']).stdout, 'Pages no session was served or opened');
  const line = key => listed.find(l => l.startsWith(`- ${key} `));
  const queued = entries(v).find(e => e.fields.page === REL);
  assert.match(line('glim/zq-net'), new RegExp(`; its deletion is queued as \`${queued.id}\`$`));
  assert.match(line('glim/zq-old'), new RegExp(`; the user dropped its deletion, \`${old.id}\`$`));
});
