import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withoutTldr } from '../tools/lib/tldr.mjs';
import { makeVault, sessionId, userTurn, assistantTurn, offerOf, keepAllowed, editVault, denied, pageNote, ruleNote, prompt, recordedCall, undoAllowed } from './fixture.mjs';

// What agents change on their own is journaled in raw/changes/, listed in changes.md until the user marks it seen, and
// undone by id.
const typed = said => said.flatMap(s => [userTurn(s), assistantTurn('Noted.')]);

function started(v, said, cwd = v.project) {
  const sid = sessionId();
  v.startSession(sid, { cwd, transcript: v.transcript(sid, typed(said)) });
  return sid;
}

const QUOTE = 'call them by their screen';
const rule = (o = {}) => ({
  domain: 'glim', slug: 'tidy-names', topic: 'code', basis: 'stated', quote: QUOTE,
  do: 'Name widgets after their screen.', not: 'Leave widget names bare.', keywords: ['widgetz'], ...o,
});
const RULE = 'wiki/glim/code/tidy-names.md';

const rows = v => {
  const dir = v.at('raw', 'changes');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(f => f.endsWith('.jsonl')).flatMap(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
};
const changes = v => rows(v).filter(r => !r.undoes);
const undo = undoAllowed;

test('a rule written at once is journaled, undo deletes it, and the same words can\'t propose it again', t => {
  const v = makeVault(t);
  const sid = started(v, [QUOTE]);
  const out = v.propose(sid, rule());
  assert.equal(out.code, 0, out.stderr);
  const [c] = changes(v);
  assert.ok(c, 'no change row');
  assert.match(c.id, /^c-[0-9a-f]{8}$/);
  assert.equal(c.kind, 'rule');
  assert.equal(c.key, 'glim/tidy-names');
  assert.deepEqual(c.files.map(f => [f.rel, f.before]), [[RULE, null]]);
  assert.equal(c.files[0].after, v.read(RULE).replace(/\r\n/g, '\n'));

  const u = undo(v, { id: c.id });
  assert.equal(u.code, 0, u.stderr);
  assert.ok(!v.exists(RULE), 'the rule is still there');
  assert.ok(rows(v).some(r => r.undoes === c.id), 'no undo row');
  assert.match(undo(v, { id: c.id }).stderr, /already undone/);

  const again = v.propose(sid, rule());
  assert.notEqual(again.code, 0);
  assert.match(again.stderr, /undid/);
});

test("a retirement the user undid isn't written again while the rule is as the undo left it, unless they ask", t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/the-thing.md', ruleNote({ keywords: ['thingz'] }));
  const retire = { change: 'retire', key: 'glim/the-thing', because: 'Nothing uses it any more.' };
  const sid = started(v, []);
  assert.equal(v.propose(sid, retire).code, 0);
  const [c] = changes(v);
  assert.equal(undo(v, { id: c.id }).code, 0);

  const again = v.propose(started(v, []), { ...retire, because: 'It is out of date.' });
  assert.notEqual(again.code, 0);
  assert.match(again.stderr, new RegExp(`the user undid \`${c.id}\``));

  const sid2 = started(v, ['retire the thing rule']);
  const asked = v.propose(sid2, { ...retire, asked: 'retire the thing rule' });
  assert.equal(asked.code, 0, asked.stderr);
});

test('a retirement goes through again once the rule changed since the user undid one', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/the-thing.md';
  v.write(rel, ruleNote({ keywords: ['thingz'] }));
  const retire = { change: 'retire', key: 'glim/the-thing', because: 'Nothing uses it any more.' };
  assert.equal(v.propose(started(v, []), retire).code, 0);
  const [c] = changes(v);
  assert.equal(undo(v, { id: c.id }).code, 0);
  assert.match(v.propose(started(v, []), retire).stderr, /undid/);

  v.write(rel, v.read(rel).replace('## Examples', '## Examples\n\n- A hand example.'));
  const after = v.propose(started(v, []), retire);
  assert.equal(after.code, 0, after.stderr);
});

test('a rule the user kept through an offer is not journaled', t => {
  const v = makeVault(t, { config: { proposals: 'ask' } });
  const sid = started(v, [QUOTE]);
  const offer = offerOf(v.propose(sid, rule()).stdout);
  assert.ok(offer);
  const kept = keepAllowed(v, sid, offer.id, offer.text);
  assert.equal(kept.code, 0, kept.stderr);
  assert.ok(v.exists(RULE));
  assert.deepEqual(changes(v), []);
});

test('an auto reword is journaled, undo puts the old text back, and refuses once the note changed since', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/the-thing.md', ruleNote({ keywords: ['thingz'] }));
  const old = v.read('wiki/glim/code/the-thing.md');
  const sid = started(v, [QUOTE]);
  const out = v.propose(sid, { change: 'reword', key: 'glim/the-thing', do: 'Do the thing twice.', basis: 'stated', quote: QUOTE });
  assert.equal(out.code, 0, out.stderr);
  assert.match(v.read('wiki/glim/code/the-thing.md'), /Do the thing twice\./);
  const c = changes(v).find(r => r.kind === 'reword');
  assert.ok(c, JSON.stringify(rows(v)));

  const u = undo(v, { id: c.id });
  assert.equal(u.code, 0, u.stderr);
  assert.equal(v.read('wiki/glim/code/the-thing.md').replace(/\r\n/g, '\n'), old.replace(/\r\n/g, '\n'));

  const sid2 = started(v, [QUOTE, 'do it thrice']);
  assert.equal(v.propose(sid2, { change: 'reword', key: 'glim/the-thing', do: 'Do the thing thrice.', basis: 'stated', quote: 'do it thrice' }).code, 0);
  const c2 = changes(v).find(r => r.kind === 'reword' && r.id !== c.id);
  v.write('wiki/glim/code/the-thing.md', `${v.read('wiki/glim/code/the-thing.md')}\nA hand edit.\n`);
  const refused = undo(v, { id: c2.id });
  assert.notEqual(refused.code, 0);
  assert.match(refused.stderr, /changed since/);
});

test('a page a project session writes through the edit hook is journaled, and undo restores it', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/code.md';
  const was = pageNote();
  v.write(rel, was);
  const sid = started(v, []);
  const now = pageNote({ body: ['Body.', '', 'More we learned.'] });
  assert.equal(denied(editVault(v, sid, rel, 'Write', { content: now }, v.project)), null);
  v.write(rel, now);
  const c = changes(v).find(r => r.kind === 'page');
  assert.ok(c, JSON.stringify(rows(v)));
  assert.equal(c.key, 'glim/code');
  assert.equal(c.unattended, undefined);
  assert.equal(undo(v, { id: c.id }).code, 0);
  assert.equal(v.read(rel), was);
});

test("a subagent's page edit is journaled as unattended", t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/code.md';
  v.write(rel, pageNote());
  const sid = started(v, []);
  const now = pageNote({ body: ['Body.', '', 'What upkeep found.'] });
  assert.equal(denied(v.edit(sid, 'Write', { file_path: v.at(...rel.split('/')), content: now }, { agent: 'agent-1' })), null);
  v.write(rel, now);
  assert.deepEqual(changes(v).map(r => [r.kind, r.key, r.unattended]), [['page', 'glim/code', true]]);
});

test("a subagent can't edit a page again while it is as the user's undo left it; the session can", t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/code.md';
  v.write(rel, pageNote());
  const sid = started(v, []);
  const write = (content, agent) => v.edit(sid, 'Write', { file_path: v.at(...rel.split('/')), content }, agent ? { agent } : {});
  const now = pageNote({ body: ['Body.', '', 'What upkeep found.'] });
  assert.equal(denied(write(now, 'agent-1')), null);
  v.write(rel, now);
  const [c] = changes(v);
  assert.equal(undo(v, { id: c.id }).code, 0);

  assert.match(denied(write(now, 'agent-2')) ?? '', new RegExp(`undid \`${c.id}\``));
  assert.equal(denied(write(now)), null, 'the session itself may');
});

test('an undone rule comes back from the same words once the user\'s latest message asks for it', t => {
  const v = makeVault(t);
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, rule()).code, 0);
  assert.equal(undo(v, { id: changes(v)[0].id }).code, 0);
  const asking = started(v, [QUOTE, 'put the tidy names rule back']);
  // The undone change's words back nothing now, so nothing asks to check a deleted note first.
  const out = v.propose(asking, rule({ asked: 'put the tidy names rule back' }));
  assert.equal(out.code, 0, out.stderr);
  assert.ok(v.exists(RULE));
});

test('a rule written at a release is journaled', t => {
  const v = makeVault(t);
  const sid = started(v, [QUOTE]);
  const held = v.propose(sid, rule({ hold: true }));
  assert.equal(held.code, 0, held.stderr);
  assert.deepEqual(changes(v), []);
  const out = v.propose(sid, { release: true });
  assert.equal(out.code, 0, out.stderr);
  assert.ok(v.exists(RULE), out.stdout);
  assert.deepEqual(changes(v).map(c => [c.kind, c.key]), [['rule', 'glim/tidy-names']]);
});

test('a page written with CRLF line endings is journaled as plain text, so undo still takes it back', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/code.md';
  const was = pageNote();
  v.write(rel, was);
  const sid = started(v, []);
  const now = pageNote({ body: ['Body.', '', 'More we learned.'] }).replace(/\n/g, '\r\n');
  assert.equal(denied(editVault(v, sid, rel, 'Write', { content: now }, v.project)), null);
  v.write(rel, now);
  const u = undo(v, { id: changes(v).find(r => r.kind === 'page').id });
  assert.equal(u.code, 0, u.stderr);
  assert.equal(v.read(rel), was.replace(/\n/g, '\r\n'));
});

test('a page edit the agent never applied is not listed in changes.md', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/code.md';
  v.write(rel, pageNote());
  const sid = started(v, []);
  assert.equal(denied(editVault(v, sid, rel, 'Write', { content: pageNote({ body: ['Body.', '', 'More.'] }) }, v.project)), null);
  const [c] = changes(v);
  assert.ok(c);
  assert.doesNotMatch(v.read('changes.md'), new RegExp(c.id));
});

test('auto evidence through repeats is journaled, and undo takes the Evidence line back off', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/name-widgets.md';
  v.write(rel, ruleNote({ keywords: ['widgetz'], doLine: 'Name widgets after their screen.', notLine: 'Leave widget names bare.' }));
  const was = v.read(rel);
  const sid = started(v, [QUOTE]);
  const out = v.propose(sid, rule({ repeats: 'glim/name-widgets' }));
  assert.equal(out.code, 0, out.stderr);
  assert.notEqual(v.read(rel), was);
  const c = changes(v).find(r => r.kind === 'evidence');
  assert.ok(c, JSON.stringify(rows(v)));
  assert.equal(c.key, 'glim/name-widgets');
  assert.equal(undo(v, { id: c.id }).code, 0);
  assert.equal(v.read(rel).replace(/\r\n/g, '\n'), was.replace(/\r\n/g, '\n'));
});

test('an auto move is journaled, and undo puts the note back at its old path with the links to it as they were', t => {
  const v = makeVault(t, { domains: { quill: { title: 'Quill', topics: ['code'], markers: ['quill.project'] } } });
  const old = 'wiki/glim/code/the-thing.md';
  const page = 'wiki/glim/code/code.md';
  v.write(old, ruleNote({ keywords: ['thing'] }));
  v.write(page, pageNote({ body: ['See [[wiki/glim/code/the-thing|the-thing]].'] }));
  const [note, linking] = [v.read(old), v.read(page)];
  const sid = started(v, []);
  const out = v.propose(sid, { change: 'move', key: 'glim/the-thing', domain: 'quill' });
  assert.equal(out.code, 0, out.stderr);
  assert.ok(v.exists('wiki/quill/code/the-thing.md') && !v.exists(old), out.stdout);
  assert.notEqual(v.read(page), linking);
  const c = changes(v).find(r => r.kind === 'move');
  assert.ok(c, JSON.stringify(rows(v)));
  const u = undo(v, { id: c.id });
  assert.equal(u.code, 0, u.stderr);
  assert.ok(!v.exists('wiki/quill/code/the-thing.md'));
  assert.equal(v.read(old), note);
  assert.equal(v.read(page), linking);
});

function quillDir(t, v) {
  const dir = fs.mkdtempSync(`${v.root}-quill-`);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'quill.project'), '');
  return dir;
}
const QUILL = { name: 'quill', title: 'Quill', topics: ['code'], marker: 'quill.project' };

test('a domain is written at once where domains don\'t ask first, and undo puts vault.local.json back', t => {
  const v = makeVault(t);
  const before = v.exists('vault.local.json') ? v.read('vault.local.json') : null;
  const sid = started(v, [], quillDir(t, v));
  const out = v.run('domain.mjs', [sid], { input: QUILL });
  assert.equal(out.code, 0, out.stderr);
  assert.match(out.stdout, /^Added quill to vault\.local\.json\./);
  const c = changes(v).find(r => r.kind === 'domain');
  assert.ok(c, JSON.stringify(rows(v)));
  assert.equal(c.key, 'quill');
  assert.equal(undo(v, { id: c.id }).code, 0);
  assert.equal(v.exists('vault.local.json') ? v.read('vault.local.json') : null, before);
});

test('undoing a domain after the user changed vault.local.json takes out only its entry, and only while it is as written', t => {
  const v = makeVault(t);
  const sid = started(v, [], quillDir(t, v));
  assert.equal(v.run('domain.mjs', [sid], { input: QUILL }).code, 0);
  const c = changes(v).find(r => r.kind === 'domain');
  const local = JSON.parse(v.read('vault.local.json'));
  v.write('vault.local.json', `${JSON.stringify({ ...local, rules: true }, null, 2)}\n`);
  const u = undo(v, { id: c.id });
  assert.equal(u.code, 0, u.stderr);
  const after = JSON.parse(v.read('vault.local.json'));
  assert.equal(after.rules, true);
  assert.equal(after.domains?.quill, undefined);

  const sid2 = started(v, [], quillDir(t, v));
  assert.equal(v.run('domain.mjs', [sid2], { input: QUILL }).code, 0);
  const c2 = changes(v).filter(r => r.kind === 'domain').at(-1);
  const edited = JSON.parse(v.read('vault.local.json'));
  edited.domains.quill.topics.push('docs');
  v.write('vault.local.json', `${JSON.stringify(edited, null, 2)}\n`);
  assert.match(undo(v, { id: c2.id }).stderr, /changed since/);
});

test('changes.md and the status line list unseen changes until they are marked seen', t => {
  const v = makeVault(t);
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, rule()).code, 0);
  const [c] = changes(v);
  assert.match(v.read('changes.md'), new RegExp(c.id));
  assert.match(v.run('status.mjs', [sid]).stdout, /changes 1/);

  const seen = undo(v, { seen: true });
  assert.equal(seen.code, 0, seen.stderr);
  assert.doesNotMatch(v.read('changes.md'), new RegExp(c.id));
  assert.doesNotMatch(v.run('status.mjs', [sid]).stdout, /changes \d/);
});

test('evidence the user undid is added again only when they ask', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/name-widgets.md';
  v.write(rel, ruleNote({ keywords: ['widgetz'], doLine: 'Name widgets after their screen.', notLine: 'Leave widget names bare.' }));
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, rule({ repeats: 'glim/name-widgets' })).code, 0);
  assert.equal(undo(v, { id: changes(v).find(r => r.kind === 'evidence').id }).code, 0);
  const unasked = v.propose(sid, rule({ repeats: 'glim/name-widgets' }));
  assert.notEqual(unasked.code, 0);
  assert.match(unasked.stderr, /undid/);
  const asking = started(v, [QUOTE, 'add that evidence back']);
  const out = v.propose(asking, rule({ repeats: 'glim/name-widgets', asked: 'add that evidence back' }));
  assert.equal(out.code, 0, out.stderr);
  assert.match(v.read(rel), /call them by their screen/);
});

test("changes.md lists a project session's page edit once its turn stops, though the edit landed after the row", t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/code.md';
  v.write(rel, pageNote());
  const sid = started(v, []);
  prompt(v, sid, 'note what we learned');
  const now = pageNote({ body: ['Body.', '', 'More we learned.'] });
  assert.equal(denied(editVault(v, sid, rel, 'Write', { content: now }, v.project)), null);
  v.write(rel, now);
  const c = changes(v).find(r => r.kind === 'page');
  assert.doesNotMatch(v.read('changes.md'), new RegExp(c.id));
  v.hook('stop', { session_id: sid, cwd: v.project, hook_event_name: 'Stop' });
  assert.match(v.read('changes.md'), new RegExp(c.id));
});

test("undoing a domain waits for config.lock, which the autonomy and domain tools write vault.local.json under", async t => {
  const v = makeVault(t);
  const sid = started(v, [], quillDir(t, v));
  assert.equal(v.run('domain.mjs', [sid], { input: QUILL }).code, 0);
  const c = changes(v).find(r => r.kind === 'domain');
  // A live holder's lock, which goes stale only after 30 s.
  v.write('.state/config.lock', `${process.pid}:held`, { settled: false });
  const running = undoAllowed(v, { id: c.id }, { async: true });
  await new Promise(r => setTimeout(r, 1500));
  assert.ok(JSON.parse(v.read('vault.local.json')).domains?.quill, 'undo wrote vault.local.json while config.lock was held');
  fs.rmSync(v.at('.state', 'config.lock'));
  const u = await running;
  assert.equal(u.code, 0, u.stderr);
  assert.equal(JSON.parse(v.read('vault.local.json')).domains?.quill, undefined);
});

test('undoing one lint --fix that moved same-slug notes in two domains gives each its own line endings back', t => {
  const v = makeVault(t, { domains: { zed: { title: 'Zed', topics: ['code', 'layout'], vaultOnly: true } }, topics: ['code', 'layout'] });
  const crlf = `\uFEFF${pageNote({ domain: 'glim', topic: 'code', body: ['Glim body.'] }).replace(/\n/g, '\r\n')}`;
  const lf = pageNote({ domain: 'zed', topic: 'code', body: ['Zed body.'] });
  v.write('wiki/glim/layout/dup.md', crlf, { misplaced: true });
  v.write('wiki/zed/layout/dup.md', lf, { misplaced: true });
  assert.equal(v.run('lint.mjs', ['--fix']).code, 0);
  const c = changes(v).find(r => r.kind === 'fix');
  const u = undo(v, { id: c.id });
  assert.equal(u.code, 0, u.stderr);
  assert.equal(v.read('wiki/glim/layout/dup.md'), crlf);
  assert.equal(v.read('wiki/zed/layout/dup.md'), lf);
});

test("a subagent can't undo a change or mark changes seen", t => {
  const v = makeVault(t);
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, rule()).code, 0);
  const c = changes(v)[0];
  for (const input of [{ id: c.id }, { seen: true }]) {
    const r = v.run('undo.mjs', ['--json', sid, recordedCall(v, sid, { tool: 'undo', input, subagent: 'agent-1' })], { input });
    assert.equal(r.code, 1, JSON.stringify(input));
    assert.match(r.stderr, /a subagent can't undo changes or mark them seen/);
  }
  assert.ok(v.exists(RULE));
  const own = v.run('undo.mjs', ['--json', sid, recordedCall(v, sid, { tool: 'undo', input: { id: c.id } })], { input: { id: c.id } });
  assert.equal(own.code, 0, own.stderr);
});

test('a move into a domain whose rule changes ask first is offered, though the rule\'s own domain writes at once', t => {
  const v = makeVault(t, { domains: { quill: { title: 'Quill', topics: ['code'], markers: ['quill.project'], autonomy: { capture: 'auto', askFirst: ['rule-changes'] } } } });
  v.write('wiki/glim/code/the-thing.md', ruleNote({ keywords: ['thing'] }));
  const out = v.propose(started(v, []), { change: 'move', key: 'glim/the-thing', domain: 'quill' });
  assert.equal(out.code, 0, out.stderr);
  assert.ok(offerOf(out.stdout), out.stdout);
  assert.ok(v.exists('wiki/glim/code/the-thing.md') && !v.exists('wiki/quill/code/the-thing.md'));
});

test('undo runs only once the user allows the call at the prompt', t => {
  const v = makeVault(t);
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, rule()).code, 0);
  const [c] = changes(v);
  for (const input of [{ id: c.id }, { seen: true }]) {
    const r = v.run('undo.mjs', ['--json', sid, recordedCall(v, sid, { tool: 'undo', input, allow: false })], { input });
    assert.notEqual(r.code, 0);
    assert.match(r.stderr, /once the user allows it at the prompt/);
    const none = v.run('undo.mjs', ['--json', sid], { input });
    assert.notEqual(none.code, 0);
  }
  assert.ok(v.exists(RULE));
  assert.match(v.read('changes.md'), new RegExp(c.id));
});

test('after an undo of a page edit, a different change to the page can still be proposed', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/code.md';
  v.write(rel, pageNote());
  const sid = started(v, []);
  prompt(v, sid, 'note what we learned');
  const now = pageNote({ body: ['Body.', '', 'More we learned.'] });
  assert.equal(denied(editVault(v, sid, rel, 'Write', { content: now }, v.project)), null);
  v.write(rel, now);
  const c = changes(v).find(r => r.kind === 'page');
  assert.equal(undo(v, { id: c.id }).code, 0);
  const s2 = started(v, ['add the other thing']);
  const again = v.propose(s2, { page: rel, text: now }, { raw: true });
  assert.notEqual(again.code, 0);
  assert.match(again.stderr, /undid/);
  const other = pageNote({ body: ['Body.', '', 'A different thing entirely.'] });
  const out = v.propose(s2, { page: rel, text: other });
  assert.equal(out.code, 0, out.stderr);
});

test('undoing a domain that holds notes is refused, naming them', t => {
  const v = makeVault(t);
  const dir = quillDir(t, v);
  const sid = started(v, [], dir);
  assert.equal(v.run('domain.mjs', [sid], { input: QUILL }).code, 0);
  const c = changes(v).find(r => r.kind === 'domain');
  v.write('wiki/quill/code/code.md', pageNote({ domain: 'quill', topic: 'code' }));
  const u = undo(v, { id: c.id });
  assert.notEqual(u.code, 0);
  assert.match(u.stderr, /wiki\/quill\/code\/code\.md/);
  assert.ok(JSON.parse(v.read('vault.local.json')).domains.quill);
});

test('a domain is undone though the user set its mode since', t => {
  const v = makeVault(t);
  const dir = quillDir(t, v);
  const sid = started(v, [], dir);
  assert.equal(v.run('domain.mjs', [sid], { input: QUILL }).code, 0);
  const c = changes(v).find(r => r.kind === 'domain');
  const s2 = started(v, ['make quill manual']);
  const input = { capture: 'manual', domain: 'quill' };
  assert.equal(v.run('autonomy.mjs', [s2, recordedCall(v, s2, { tool: 'autonomy', input })], { input }).code, 0);
  const u = undo(v, { id: c.id });
  assert.equal(u.code, 0, u.stderr);
  assert.equal(JSON.parse(v.read('vault.local.json')).domains?.quill, undefined);
});

test('changes.md left listing a change put back by hand is a lint warning, not an error', t => {
  const v = makeVault(t);
  const sid = started(v, [QUOTE]);
  assert.equal(v.propose(sid, rule()).code, 0);
  fs.rmSync(v.at(...RULE.split('/')));
  const out = v.run('lint.mjs').stdout.split('\n').filter(l => /changes\.md/.test(l));
  assert.ok(out.length && out.every(l => l.startsWith('warn ')), out.join('\n'));
});

test('changes.md lists a change whose file is named for a day before the reader marked changes seen', async t => {
  const v = makeVault(t);
  const changesLib = await v.import('lib/changes.mjs');
  changesLib.markSeen();
  // Written in a timezone behind the reader's: its file is named for the writer's day, a day before the reader's.
  const at = new Date(Date.now() + 60_000);
  const day = new Date(at.getTime() - 864e5).toISOString().slice(0, 10);
  const row = { id: 'c-0badc0de', at: at.toISOString(), kind: 'found', key: 'glim/a and glim/b', keys: ['glim/a', 'glim/b'], what: 'they disagree', session: 's', files: [], unattended: true };
  v.write(`raw/changes/${day}-abcd1234.jsonl`, `${JSON.stringify(row)}\n`);
  assert.ok(changesLib.unseenChanges().some(r => r.id === row.id));
});

test("a turn's end lists a page edit that landed after the turn that journaled it ended", t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/code.md';
  v.write(rel, pageNote());
  const sid = started(v, []);
  prompt(v, sid, 'note what we learned');
  const now = pageNote({ body: ['Body.', '', 'More we learned.'] });
  assert.equal(denied(editVault(v, sid, rel, 'Write', { content: now }, v.project, )), null);
  v.hook('stop', { session_id: sid, cwd: v.project, hook_event_name: 'Stop' });
  const c = changes(v).find(r => r.kind === 'page');
  assert.doesNotMatch(v.read('changes.md'), new RegExp(c.id));
  v.write(rel, now);
  prompt(v, sid, 'and the next thing');
  v.hook('stop', { session_id: sid, cwd: v.project, hook_event_name: 'Stop' });
  assert.match(v.read('changes.md'), new RegExp(c.id));
});

const MISTAKES = ['## Common mistakes', '- Saving every frame.', '- Caching the handle.', '- Blocking the loop.'];

test("a build's TL;DR is no edit: undo still takes the change back, and the undo still holds a subagent off", t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/code.md';
  // Saved just now, so the session start leaves it without a block, and the change's before has none.
  const was = pageNote({ body: MISTAKES });
  v.write(rel, was, { settled: false });
  const sid = started(v, []);
  const write = (content, agent) => v.edit(sid, 'Write', { file_path: v.at(...rel.split('/')), content }, agent ? { agent } : {});
  const now = pageNote({ body: [...MISTAKES, '- Polling the disk.'] });
  assert.equal(denied(write(now, 'agent-1')), null);
  v.write(rel, now);
  assert.equal(v.run('build.mjs').code, 0);
  assert.match(v.read(rel), /tldr:start/);
  const [c] = changes(v);
  const u = undo(v, { id: c.id });
  assert.equal(u.code, 0, u.stderr);
  assert.equal(withoutTldr(v.read(rel)), was);
  assert.equal(v.run('build.mjs').code, 0);
  assert.match(v.read(rel), /tldr:start/, 'the page the undo put back has its block');
  assert.match(denied(write(now, 'agent-2')) ?? '', new RegExp(`undid \`${c.id}\``));
});

test("on a page the build gives no TL;DR, a block typed by hand is an edit, and undo refuses to overwrite it", t => {
  const block = ['<!-- tldr:start -->', '> [!tldr] TL;DR', '> - Typed by hand.', '<!-- tldr:end -->', ''].join('\n');
  for (const extra of [['open: false'], ['author: user']]) {
    const v = makeVault(t);
    const rel = 'wiki/glim/code/code.md';
    const after = pageNote({ extra, body: MISTAKES });
    v.write(rel, after);
    const row = { id: 'c-0000aaaa', at: new Date().toISOString(), kind: 'page', key: 'glim/code', session: 'x', files: [{ rel, before: pageNote({ extra, body: MISTAKES.slice(0, 2) }), after }] };
    v.write('raw/changes/2026-12-04-x.jsonl', `${JSON.stringify(row)}\n`);
    v.write(rel, after.replace('\n---\n\n', `\n---\n\n${block}\n`));
    const u = undo(v, { id: row.id });
    assert.match(u.stderr, /changed since/, extra[0]);
    assert.match(v.read(rel), /Typed by hand/, extra[0]);
  }
});
