import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeVault, sessionId, userTurn, assistantTurn, ruleNote, pageNote, lintFound, prompt, editVault, denied, undoAllowed } from './fixture.mjs';

// A note sits in its domain's folder for its topic, rules and pages alike, and its kind is in its frontmatter only.
const typed = said => said.flatMap(s => [userTurn(s), assistantTurn('Noted.')]);
function started(v, said) {
  const sid = sessionId();
  v.startSession(sid, { cwd: v.project, transcript: v.transcript(sid, typed(said)) });
  return sid;
}
const rows = v => {
  const dir = v.at('raw', 'changes');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
};
const QUOTE = 'call them by their screen';

test('a page and a rule in their topic folder lint clean, and a note elsewhere warns with the move', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/lit-types.md', pageNote({ kind: 'concept' }));
  v.write('wiki/glim/code/the-thing.md', ruleNote({ keywords: ['thingz'] }));
  v.write('wiki/glim/general/no-topic.md', pageNote({ kind: 'concept', topic: '' }));
  assert.deepEqual(await lintFound(v, /goes in/), []);
  v.write('wiki/glim/layout/stray.md', pageNote({ kind: 'concept', topic: 'code' }), { misplaced: true });
  const found = await lintFound(v, /goes in/);
  assert.deepEqual(found.map(f => [f.level, f.file, f.msg]), [['warn', 'wiki/glim/layout/stray.md', 'a note on topic code goes in wiki/glim/code/']]);
});

test('a topic that makes no kebab-case folder is an error', async t => {
  const v = makeVault(t, { topics: ['layout', 'code', 'Big Ideas'] });
  v.write('wiki/glim/big-ideas/odd.md', pageNote({ kind: 'concept', topic: 'Big Ideas' }), { misplaced: true });
  const found = await lintFound(v, /topic/);
  assert.ok(found.some(f => f.level === 'error' && /kebab/.test(f.msg)), JSON.stringify(found));
});

test('propose writes a new rule in its topic folder', t => {
  const v = makeVault(t);
  const sid = started(v, [QUOTE]);
  const r = v.propose(sid, { domain: 'glim', slug: 'tidy-names', topic: 'layout', basis: 'stated', quote: QUOTE, do: 'Name widgets after their screen.', not: 'Leave widget names bare.', keywords: ['widgetz'] });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(v.exists('wiki/glim/layout/tidy-names.md'));
});

test('a rule reworded to a new topic moves to its folder, and the links to it follow', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/the-thing.md', ruleNote({ keywords: ['thingz'] }));
  v.write('wiki/glim/code/code.md', pageNote({ body: ['## Rules', '- [[wiki/glim/code/the-thing|the-thing]]'] }));
  const sid = started(v, [QUOTE]);
  const r = v.propose(sid, { change: 'reword', key: 'glim/the-thing', topic: 'layout', basis: 'stated', quote: QUOTE });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(v.exists('wiki/glim/code/the-thing.md'), false);
  assert.match(v.read('wiki/glim/layout/the-thing.md'), /^topic: layout$/m);
  assert.match(v.read('wiki/glim/code/code.md'), /\[\[wiki\/glim\/layout\/the-thing\|the-thing\]\]/);
});

test('lint --fix moves a page whose topic changed, relinks it, and undo moves it back', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/lit-types.md', pageNote({ kind: 'concept', topic: 'layout' }), { misplaced: true });
  v.write('wiki/glim/code/code.md', pageNote({ body: ['See [[wiki/glim/code/lit-types|lit-types]].'] }));
  const before = v.read('wiki/glim/code/lit-types.md');
  const r = v.run('lint.mjs', ['--fix']);
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.equal(v.exists('wiki/glim/code/lit-types.md'), false);
  assert.equal(v.read('wiki/glim/layout/lit-types.md'), before);
  assert.match(v.read('wiki/glim/code/code.md'), /\[\[wiki\/glim\/layout\/lit-types\|lit-types\]\]/);
  const move = rows(v).find(row => !row.undoes && row.files.some(f => f.rel === 'wiki/glim/layout/lit-types.md'));
  assert.ok(move, JSON.stringify(rows(v)));
  const u = undoAllowed(v, { id: move.id });
  assert.equal(u.code, 0, u.stderr);
  assert.equal(v.read('wiki/glim/code/lit-types.md'), before);
  assert.equal(v.exists('wiki/glim/layout/lit-types.md'), false);
});

test('lint --fix leaves a page in place when its topic folder already holds that file', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/lit-types.md', pageNote({ kind: 'concept', topic: 'layout' }), { misplaced: true });
  v.write('wiki/glim/layout/lit-types.md', 'Not a note.\n', { misplaced: true });
  v.run('lint.mjs', ['--fix']);
  assert.ok(v.exists('wiki/glim/code/lit-types.md'));
});

test("lint --fix moves a user's page and rewrites the path an Evidence line cites it by, leaving the quote", async t => {
  const v = makeVault(t);
  const page = pageNote({ kind: 'concept', topic: 'layout', summary: "''", extra: ['author: user'], body: ['Cards need room to breathe.', '', '## Agent notes'] });
  v.write('wiki/glim/general/journal.md', page, { misplaced: true });
  v.write('wiki/glim/code/roomy.md', ruleNote({ keywords: ['card'], evidence: ['- 2026-10-01 · stated · wiki/glim/general/journal.md · "Cards need room to breathe." (a-00000001)'] }));
  assert.equal(v.run('lint.mjs', ['--fix']).code, 0);
  assert.ok(v.exists('wiki/glim/layout/journal.md'));
  assert.match(v.read('wiki/glim/code/roomy.md'), /^- 2026-10-01 · stated · wiki\/glim\/layout\/journal\.md · "Cards need room to breathe\." \(a-00000001\)$/m);
  assert.deepEqual(await lintFound(v, /roomy/), []);
});

test('propose refuses a topic that would name no kebab-case folder, for a new rule and a reword', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/the-thing.md', ruleNote({ keywords: ['thingz'] }));
  const sid = started(v, [QUOTE]);
  const rule = { domain: 'glim', slug: 'tidy-names', basis: 'stated', quote: QUOTE, do: 'Name widgets after their screen.', not: 'Leave widget names bare.', keywords: ['widgetz'] };
  for (const topic of ['../../../esc-x', 'a/b', 'UI design', 'Q&A?']) {
    const r = v.propose(sid, { ...rule, topic });
    assert.notEqual(r.code, 0, topic);
    assert.match(r.stderr, /kebab/, topic);
    const w = v.propose(sid, { change: 'reword', key: 'glim/the-thing', topic, basis: 'stated', quote: QUOTE });
    assert.notEqual(w.code, 0, topic);
    assert.match(w.stderr, /kebab/, topic);
  }
  assert.ok(v.exists('wiki/glim/code/the-thing.md'));
  assert.equal(fs.readdirSync(v.at('wiki', 'glim')).sort().join(), 'code');
});

test('lint --fix that fails partway journals the moves it made, and --unattended marks them', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/first.md', pageNote({ kind: 'concept', topic: 'layout' }), { misplaced: true });
  v.write('wiki/glim/code/second.md', pageNote({ kind: 'concept', topic: 'zeta' }), { misplaced: true });
  // A plain file where the second note's topic folder would go stops its move.
  v.write('wiki/glim/zeta', 'not a folder\n', { misplaced: true });
  const r = v.run('lint.mjs', ['--fix', '--unattended']);
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.ok(v.exists('wiki/glim/layout/first.md'));
  const move = rows(v).find(row => row.files.some(f => f.rel === 'wiki/glim/layout/first.md'));
  assert.ok(move, JSON.stringify(rows(v)));
  assert.equal(move.unattended, true);
});

const ctx = out => out?.hookSpecificOutput?.additionalContext ?? '';
const caseFolds = process.platform === 'win32' || process.platform === 'darwin';

test('a folder differing from the topic only in case is its folder where the disk ignores case, and a move into it undoes cleanly', { skip: !caseFolds }, async t => {
  const v = makeVault(t);
  v.write('wiki/glim/Code/casey.md', ruleNote({ keywords: ['casey'] }), { misplaced: true });
  assert.deepEqual(await lintFound(v, /goes in/), []);
  v.write('wiki/glim/general/mover.md', pageNote({ kind: 'concept', topic: 'code' }), { misplaced: true });
  v.write('wiki/glim/layout/layout.md', pageNote({ topic: 'layout', body: ['See [[wiki/glim/general/mover|mover]].'] }));
  assert.equal(v.run('lint.mjs', ['--fix']).code, 0);
  assert.ok(fs.readdirSync(v.at('wiki', 'glim', 'Code')).includes('mover.md'));
  const move = rows(v).find(row => row.files.some(f => f.rel.endsWith('/mover.md') && f.before === null));
  assert.equal(move.files.filter(f => f.rel.endsWith('/mover.md')).length, 2, JSON.stringify(move.files.map(f => f.rel)));
  assert.equal(undoAllowed(v, { id: move.id }).code, 0);
  assert.ok(v.exists('wiki/glim/general/mover.md'));
  assert.ok(!fs.readdirSync(v.at('wiki', 'glim', 'Code')).includes('mover.md'));
});

test('lint --fix leaves a move the user undid, while the note is as the undo left it', t => {
  const v = makeVault(t);
  v.write('wiki/glim/layout/strict.md', pageNote({ kind: 'concept', topic: 'code' }), { misplaced: true });
  assert.equal(v.run('lint.mjs', ['--fix']).code, 0);
  const move = rows(v).find(row => !row.undoes);
  assert.equal(undoAllowed(v, { id: move.id }).code, 0);
  assert.ok(v.exists('wiki/glim/layout/strict.md'));
  v.run('lint.mjs', ['--fix']);
  assert.ok(v.exists('wiki/glim/layout/strict.md'));
  assert.equal(rows(v).filter(row => !row.undoes).length, 1);
});

test("a topic move doesn't show again a rule whose links to the moved rule it rewrote", t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/the-thing.md', ruleNote({ keywords: ['thingz'] }));
  v.write('wiki/glim/code/other-thing.md', ruleNote({ keywords: ['gadget'], doLine: 'Do the gadget after [[wiki/glim/code/the-thing|the-thing]].' }));
  const seen = started(v, []);
  assert.match(ctx(prompt(v, seen, 'fix the gadget')), /glim\/other-thing:/);
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, { change: 'reword', key: 'glim/the-thing', topic: 'layout', basis: 'stated', quote: QUOTE }).code, 0);
  assert.match(v.read('wiki/glim/code/other-thing.md'), /layout\/the-thing/);
  assert.doesNotMatch(ctx(prompt(v, seen, 'fix the gadget again')), /other-thing:/);
});

test("lint --fix doesn't show again a rule whose links it rewrote", t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/lit-types.md', pageNote({ kind: 'concept', topic: 'layout' }), { misplaced: true });
  v.write('wiki/glim/code/other-thing.md', ruleNote({ keywords: ['gadget'], doLine: 'Do the gadget after [[wiki/glim/code/lit-types|lit-types]].' }));
  const seen = started(v, []);
  assert.match(ctx(prompt(v, seen, 'fix the gadget')), /glim\/other-thing:/);
  assert.equal(v.run('lint.mjs', ['--fix']).code, 0);
  assert.match(v.read('wiki/glim/code/other-thing.md'), /layout\/lit-types/);
  assert.doesNotMatch(ctx(prompt(v, seen, 'fix the gadget again')), /other-thing:/);
});

test("a moved note's own ./ and ../ links keep pointing where they did", async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/sibling.md', pageNote({ kind: 'concept' }));
  v.write('wiki/glim/code/the-thing.md', ruleNote({ keywords: ['thingz'], doLine: 'Do the thing, as [sib](./sibling.md) says.' }));
  v.write('wiki/glim/code/stray.md', pageNote({ kind: 'concept', topic: 'layout', body: ['See [sib](./sibling.md) and [the code page](../code/code.md).'] }), { misplaced: true });
  v.write('wiki/glim/code/code.md', pageNote({ body: ['[[wiki/glim/code/stray|stray]] [[wiki/glim/code/sibling|sibling]]'] }));
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, { change: 'reword', key: 'glim/the-thing', topic: 'layout', basis: 'stated', quote: QUOTE }).code, 0);
  assert.match(v.read('wiki/glim/layout/the-thing.md'), /\[sib\]\(wiki\/glim\/code\/sibling\.md\)/);
  assert.equal(v.run('lint.mjs', ['--fix']).code, 0);
  assert.match(v.read('wiki/glim/layout/stray.md'), /\[sib\]\(wiki\/glim\/code\/sibling\.md\) and \[the code page\]\(wiki\/glim\/code\/code\.md\)/);
  assert.deepEqual(await lintFound(v, /link/), []);
});

test("undoing a lint --fix move puts the note back with its line endings, BOM and day", t => {
  const v = makeVault(t);
  const saved = new Date(Date.now() - 30 * 864e5);
  v.write('wiki/glim/layout/crlf.md', `﻿${pageNote({ kind: 'concept', topic: 'code' }).replace(/\n/g, '\r\n')}`, { misplaced: true, saved });
  assert.equal(v.run('lint.mjs', ['--fix']).code, 0);
  const move = rows(v).find(row => !row.undoes);
  assert.equal(undoAllowed(v, { id: move.id }).code, 0);
  const back = fs.readFileSync(v.at('wiki', 'glim', 'layout', 'crlf.md'), 'utf8');
  assert.ok(back.startsWith('﻿') && back.includes('\r\n') && !/[^\r]\n/.test(back));
  assert.ok(Math.abs(fs.statSync(v.at('wiki', 'glim', 'layout', 'crlf.md')).mtimeMs - saved.getTime()) < 5000);
});

test("a moved rule whose own ./ links were rebased isn't shown again, after a topic reword or lint --fix", t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/sibling.md', pageNote({ kind: 'concept' }));
  v.write('wiki/glim/code/sprocket.md', ruleNote({ keywords: ['sprocket'], doLine: 'Do the sprocket, as [sib](./sibling.md) says.' }));
  v.write('wiki/glim/code/cog.md', ruleNote({ keywords: ['cogwheel'], topic: 'layout', doLine: 'Do the cogwheel, as [sib](./sibling.md) says.' }), { misplaced: true });
  const seen = started(v, []);
  assert.match(ctx(prompt(v, seen, 'fix the sprocket')), /glim\/sprocket:/);
  assert.match(ctx(prompt(v, seen, 'fix the cogwheel')), /glim\/cog:/);
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, { change: 'reword', key: 'glim/sprocket', topic: 'layout', basis: 'stated', quote: QUOTE }).code, 0);
  assert.doesNotMatch(ctx(prompt(v, seen, 'fix the sprocket again')), /sprocket:/);
  assert.equal(v.run('lint.mjs', ['--fix']).code, 0);
  assert.ok(v.exists('wiki/glim/layout/cog.md'));
  assert.doesNotMatch(ctx(prompt(v, seen, 'fix the cogwheel again')), /cog:/);
});

test('undoing a topic reword puts the rule back with its line endings and BOM', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/the-thing.md', `﻿${ruleNote({ keywords: ['thingz'] }).replace(/\n/g, '\r\n')}`);
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, { change: 'reword', key: 'glim/the-thing', topic: 'layout', basis: 'stated', quote: QUOTE }).code, 0);
  const change = rows(v).find(row => row.kind === 'reword');
  assert.equal(undoAllowed(v, { id: change.id }).code, 0);
  const back = fs.readFileSync(v.at('wiki', 'glim', 'code', 'the-thing.md'), 'utf8');
  assert.ok(back.startsWith('﻿') && back.includes('\r\n') && !/[^\r]\n/.test(back));
  assert.ok(!v.exists('wiki/glim/layout/the-thing.md'));
});

test("a page's topic names its folder, so the hook and propose refuse one that isn't kebab-case", t => {
  const v = makeVault(t);
  const sid = started(v, []);
  const page = pageNote({ kind: 'concept', topic: 'UI Design' });
  const rel = 'wiki/glim/ui design/zq.md';
  assert.match(denied(editVault(v, sid, rel, 'Write', { content: page }, v.project)) ?? '', /topic ui design must be lowercase-kebab-case/);
  const out = v.propose(sid, { page: rel, text: page }, { raw: true });
  assert.notEqual(out.code, 0);
  assert.match(out.stderr, /topic ui design must be lowercase-kebab-case/);
  assert.ok(!v.exists(rel));
});

test('a page written over a file that is no note goes in its topic folder like a new one', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/misc/x.md';
  v.write(rel, '# scratch\n\nsome text\n');
  const sid = started(v, []);
  const page = pageNote({ kind: 'concept' });
  assert.match(denied(editVault(v, sid, rel, 'Write', { content: page }, v.project)) ?? '', /neither a vault page nor a rule/);
  const out = v.propose(sid, { page: rel, text: page }, { raw: true });
  assert.notEqual(out.code, 0);
  assert.match(out.stderr, /not wiki\/glim\/misc\/x\.md/);
  assert.equal(v.read(rel), '# scratch\n\nsome text\n');
});
