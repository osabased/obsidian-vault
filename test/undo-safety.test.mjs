import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeVault, sessionId, pageNote, denied, undoAllowed, prompt, rowsIn } from './fixture.mjs';

// wiki/ isn't in git, so every page edit is one undo can take back: an edit from the vault folder, which changes.md
// doesn't list, and a note a shell command saves, which the Stop hook records.
const REL = 'wiki/glim/code/code.md';
const WAS = pageNote({ body: ['Body.', '', 'Original.'] });

const rows = v => [...rowsIn(v, 'changes'), ...rowsIn(v, 'changes/hidden')];
const listing = v => (v.exists('changes.md') ? v.read('changes.md') : '');
const stop = (v, sid, cwd) => v.hook('stop', { session_id: sid, cwd, hook_event_name: 'Stop' });
// A turn's start, as the prompt hook marks it, with the page as it was before.
function turn(v, cwd) {
  v.write(REL, WAS);
  const sid = sessionId();
  v.startSession(sid, { cwd });
  prompt(v, sid, 'tidy the code page', { cwd });
  return sid;
}
const shell = (v, text) => fs.writeFileSync(v.at(...REL.split('/')), text);
// The change ids `undo --page` lists for a page, as the user's session finds an unlisted one.
const pageIds = v => {
  const r = v.run('undo.mjs', ['--page', REL]);
  assert.equal(r.code, 0, r.stderr);
  return [...r.stdout.matchAll(/`(c-[0-9a-f]{8})`/g)].map(m => m[1]);
};

for (const agent of [null, 'agent-1']) {
  test(`a page edit from the vault folder by a ${agent ? 'subagent' : 'session'} is unlisted, found by page, and undone`, t => {
    const v = makeVault(t);
    const sid = turn(v, v.root);
    const now = pageNote({ body: ['Body.', '', 'Reworded.'] });
    assert.equal(denied(v.edit(sid, 'Write', { file_path: v.at(...REL.split('/')), content: now }, { cwd: v.root, ...(agent ? { agent } : {}) })), null);
    v.write(REL, now);
    stop(v, sid, v.root);
    const [id, ...more] = pageIds(v);
    assert.deepEqual(more, []);
    assert.doesNotMatch(listing(v), new RegExp(id));
    assert.equal(undoAllowed(v, { id }).code, 0);
    assert.equal(v.read(REL), WAS);
  });
}

test('a note a shell command saves in a project session is listed at Stop, once, and undone to the text from before', t => {
  const v = makeVault(t);
  const sid = turn(v, v.project);
  shell(v, pageNote({ body: ['Body.', '', 'Clobbered by sed.'] }));
  stop(v, sid, v.project);
  stop(v, sid, v.project);
  const saved = rows(v).filter(r => r.kind === 'shell');
  assert.equal(saved.length, 1);
  assert.match(listing(v), new RegExp(saved[0].id));
  assert.equal(undoAllowed(v, { id: saved[0].id }).code, 0);
  assert.equal(v.read(REL), WAS);
});

test('a note a shell command saves in a vault session is recorded unlisted', t => {
  const v = makeVault(t);
  const sid = turn(v, v.root);
  shell(v, pageNote({ body: ['Body.', '', 'Clobbered by sed.'] }));
  stop(v, sid, v.root);
  const [id] = pageIds(v);
  assert.ok(id);
  assert.doesNotMatch(listing(v), new RegExp(id));
  assert.equal(undoAllowed(v, { id }).code, 0);
  assert.equal(v.read(REL), WAS);
});

// The edit hook writes its row before the edit lands, and a row may be for an edit the user then refused, so with no read of
// the note between the edit and the save, the save is undone to the text the cache last read.
test('a shell save after an edit is undone to the text the cache last read, and a save back to the edit is one more', t => {
  const v = makeVault(t);
  const sid = turn(v, v.project);
  const edited = pageNote({ body: ['Body.', '', 'Edited.'] });
  const sed = pageNote({ body: ['Body.', '', 'Then sed.'] });
  assert.equal(denied(v.edit(sid, 'Write', { file_path: v.at(...REL.split('/')), content: edited })), null);
  v.write(REL, edited);
  shell(v, sed);
  stop(v, sid, v.project);
  shell(v, edited);
  stop(v, sid, v.project);
  const saved = rows(v).filter(r => r.kind === 'shell');
  assert.deepEqual(saved.map(r => [r.files[0].before, r.files[0].after]), [[WAS, sed], [sed, edited]]);
  assert.equal(undoAllowed(v, { id: saved[1].id }).code, 0);
  assert.equal(undoAllowed(v, { id: saved[0].id }).code, 0);
  assert.equal(v.read(REL), WAS);
});

test('a shell save a note load read before Stop is still undone to the text from before', t => {
  const v = makeVault(t);
  const sid = turn(v, v.project);
  const now = pageNote({ body: ['Body.', '', 'Clobbered by sed.'] });
  shell(v, now);
  // As the index watcher or another session's hook does between the save and the turn's end.
  prompt(v, sessionId(), 'something else', { cwd: v.project });
  stop(v, sid, v.project);
  const saved = rows(v).filter(r => r.kind === 'shell');
  assert.equal(saved.length, 1);
  assert.match(listing(v), new RegExp(saved[0].id));
  assert.equal(undoAllowed(v, { id: saved[0].id }).code, 0);
  assert.equal(v.read(REL), WAS);
});

test('a shell save, then an edit of the same page in one turn, are undone back to the text from before', t => {
  const v = makeVault(t);
  const sid = turn(v, v.project);
  const sed = pageNote({ body: ['Body.', '', 'By sed.'] });
  const edited = pageNote({ body: ['Body.', '', 'By sed.', '', 'Then edited.'] });
  shell(v, sed);
  assert.equal(denied(v.edit(sid, 'Write', { file_path: v.at(...REL.split('/')), content: edited })), null);
  v.write(REL, edited, { settled: false });
  stop(v, sid, v.project);
  const done = rows(v).filter(x => !x.undoes).sort((a, b) => (a.at < b.at ? 1 : -1));
  assert.equal(done.length, 2);
  for (const r of done) assert.equal(undoAllowed(v, { id: r.id }).code, 0);
  assert.equal(v.read(REL), WAS);
});

test("a shell save after an edit that never landed is undone to the note's own text", t => {
  const v = makeVault(t);
  const sid = turn(v, v.project);
  assert.equal(denied(v.edit(sid, 'Write', { file_path: v.at(...REL.split('/')), content: pageNote({ body: ['Body.', '', 'Denied.'] }) })), null);
  shell(v, pageNote({ body: ['Body.', '', 'By sed.'] }));
  stop(v, sid, v.project);
  const saved = rows(v).find(r => r.kind === 'shell');
  assert.equal(undoAllowed(v, { id: saved.id }).code, 0);
  assert.equal(v.read(REL), WAS);
});

test('a shell save that brings back a change the user undid is recorded', t => {
  const v = makeVault(t);
  const sid = turn(v, v.project);
  const edited = pageNote({ body: ['Body.', '', 'Edited.'] });
  assert.equal(denied(v.edit(sid, 'Write', { file_path: v.at(...REL.split('/')), content: edited })), null);
  v.write(REL, edited, { settled: false });
  stop(v, sid, v.project);
  assert.equal(undoAllowed(v, { id: rows(v).find(r => r.kind === 'page').id }).code, 0);
  prompt(v, sid, 'next turn', { cwd: v.project });
  shell(v, edited);
  stop(v, sid, v.project);
  const saved = rows(v).filter(r => r.kind === 'shell');
  assert.equal(saved.length, 1);
  assert.equal(undoAllowed(v, { id: saved[0].id }).code, 0);
  assert.equal(v.read(REL), WAS);
});

for (const how of ['copied over keeping its old date', 'deleted']) {
  test(`a note a shell command ${how} is recorded and undone`, t => {
    const v = makeVault(t);
    const sid = turn(v, v.project);
    const file = v.at(...REL.split('/'));
    if (how === 'deleted') fs.rmSync(file);
    else {
      shell(v, pageNote({ body: ['Body.', '', 'Copied with cp -p.'] }));
      const old = new Date(Date.now() - 86400e3);
      fs.utimesSync(file, old, old);
    }
    stop(v, sid, v.project);
    const saved = rows(v).filter(r => r.kind === 'shell');
    assert.equal(saved.length, 1);
    assert.equal(undoAllowed(v, { id: saved[0].id }).code, 0);
    assert.equal(v.read(REL), WAS);
  });
}

test("a note the vault's own tools wrote is no shell save", async t => {
  const v = makeVault(t);
  const sid = turn(v, v.project);
  const text = pageNote({ body: ['Body.', '', 'By a tool.'] });
  (await v.import('lib/vault.mjs')).writeText(v.at(...REL.split('/')), text);
  stop(v, sid, v.project);
  // A sync client or an editor saving it again unchanged is no change either.
  shell(v, text);
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(v.at(...REL.split('/')), later, later);
  stop(v, sid, v.project);
  assert.deepEqual(rows(v).filter(r => r.kind === 'shell'), []);
});

test("a note the vault's own tools moved or deleted is no shell save", async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/other.md', pageNote({ body: ['Other.'] }));
  const sid = turn(v, v.project);
  const { moveFile, removeFile } = await v.import('lib/vault.mjs');
  moveFile(v.at(...REL.split('/')), v.at('wiki', 'glim', 'code', 'moved.md'));
  removeFile(v.at('wiki', 'glim', 'code', 'other.md'));
  stop(v, sid, v.project);
  assert.deepEqual(rows(v).filter(r => r.kind === 'shell').map(r => r.key ?? r.files?.[0]?.rel), []);
  // A shell bringing the deleted note back and then removing it again is a save each, whatever the tool's mark says.
  const other = v.at('wiki', 'glim', 'code', 'other.md');
  const back = pageNote({ body: ['Back.'] });
  fs.writeFileSync(other, back);
  stop(v, sid, v.project);
  fs.rmSync(other);
  stop(v, sid, v.project);
  const saved = rows(v).filter(r => r.kind === 'shell');
  assert.deepEqual(saved.map(r => [r.files[0]?.before ?? null, r.files[0]?.after ?? null]), [[null, back], [back, null]]);
});

test('a Stop cut short after a batch of shell saves leaves the rest to the next, each recorded once', t => {
  const v = makeVault(t);
  const notes = Array.from({ length: 60 }, (_, i) => `wiki/glim/code/p${i}.md`);
  for (const rel of notes) v.write(rel, pageNote({ body: ['Body.', '', rel] }).replace('kind: topic', 'kind: concept'));
  const sid = turn(v, v.project);
  for (const rel of notes) fs.appendFileSync(v.at(...rel.split('/')), 'A line sed added.\n');
  prompt(v, sid, 'and the rest', { cwd: v.project });
  const kept = v.at('.state', 'replaced');
  const records = fs.readdirSync(kept).map(f => [f, fs.readFileSync(`${kept}/${f}`)]);
  stop(v, sid, v.project);
  // As a deadline after the first batch of 50 rows leaves it: those rows written, the kept entries not yet removed.
  const day = fs.readdirSync(v.at('raw', 'changes')).find(f => f.endsWith('.jsonl'));
  const lines = v.read(`raw/changes/${day}`).split('\n').filter(Boolean);
  v.write(`raw/changes/${day}`, `${lines.slice(0, 50).join('\n')}\n`);
  for (const [f, bytes] of records) fs.writeFileSync(`${kept}/${f}`, bytes);
  stop(v, sid, v.project);
  const saved = rows(v).filter(r => r.kind === 'shell');
  assert.equal(saved.length, 60);
  assert.equal(new Set(saved.flatMap(r => r.from)).size, 60);
  assert.deepEqual(fs.readdirSync(kept), []);
});

test('a shell save is recorded while another process holds changes.lock', t => {
  const v = makeVault(t);
  const sid = turn(v, v.project);
  shell(v, pageNote({ body: ['Body.', '', 'By sed.'] }));
  v.write('.state/changes.lock', `${process.pid}:held`, { settled: false });
  stop(v, sid, v.project);
  assert.equal(rows(v).filter(r => r.kind === 'shell').length, 1);
});

test('a page propose writes while another process holds changes.lock is journaled, without waiting for it', t => {
  const v = makeVault(t);
  const sid = turn(v, v.project);
  v.write('.state/changes.lock', `${process.pid}:held`, { settled: false });
  const t0 = Date.now();
  const r = v.run('propose.mjs', [sid], { input: { page: REL, text: pageNote({ body: ['Body.', '', 'Original.', '', 'Added by propose.'] }) } });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(Date.now() - t0 < 20000);
  assert.notEqual(v.read(REL), WAS);
  assert.equal(rows(v).filter(x => x.kind === 'page').length, 1);
});
