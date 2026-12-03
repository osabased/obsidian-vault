import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sessionId, userTurn, assistantTurn, offerOf, pageNote, ruleNote, editVault, denied, keepAllowed, recordedCall } from './fixture.mjs';

// Capture manual: outside the vault folder, nothing a session proposes or edits grows the vault, not even a rule the user
// asks for; the vault folder, where /ingest and /lint go through each change with the user, still offers each one.
const typed = said => said.flatMap(s => [userTurn(s), assistantTurn('Noted.')]);
const SAID = ['call them by their screen', 'make a rule of that'];
const MANUAL = { capture: 'manual', askFirst: [] };

function vaultWith(t, shared, { local = {}, domains = {} } = {}) {
  const v = makeVault(t, { config: { proposals: undefined, ...shared }, domains });
  v.write('vault.local.json', `${JSON.stringify({ ...JSON.parse(v.read('vault.local.json')), ...local }, null, 2)}\n`);
  return v;
}

const turnManual = v => v.write('vault.local.json', `${JSON.stringify({ ...JSON.parse(v.read('vault.local.json')), autonomy: MANUAL }, null, 2)}\n`);

function started(v, said = SAID, cwd = v.project) {
  const sid = sessionId();
  v.startSession(sid, { cwd, transcript: v.transcript(sid, typed(said)) });
  return sid;
}

// A folder no domain reaches, holding files.
function folder(t, files = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-manual-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const rel of files) fs.writeFileSync(path.join(dir, rel), '');
  return dir;
}

const context = (v, cwd = v.project) => v.startSession(sessionId(), { cwd })?.hookSpecificOutput?.additionalContext ?? '';

const rule = (o = {}) => ({
  domain: 'glim', slug: 'tidy-names', kind: 'taste', topic: 'code', basis: 'stated', quote: 'call them by their screen',
  do: 'Name widgets after their screen.', not: 'Leave widget names bare.', keywords: ['widgetz'], ...o,
});
const MANUAL_REFUSAL = /capture is manual for glim.*\/ingest/;

const refused = (out, want = MANUAL_REFUSAL) => {
  assert.equal(out.code, 1, out.stdout);
  assert.match(out.stderr, want);
  assert.equal(offerOf(out.stdout), null);
};

test('under capture manual a project session can keep no rule, even one the user asks for', t => {
  const v = vaultWith(t, { rules: true, autonomy: MANUAL });
  const sid = started(v);
  refused(v.propose(sid, rule({ asked: 'make a rule of that' })));
  refused(v.propose(sid, rule()));
  assert.equal(v.exists('wiki/glim/rules/tidy-names.md'), false);
});

test('under capture manual a project session can change no rule: evidence, reword, retire and move are refused', t => {
  const v = vaultWith(t, { rules: true, autonomy: MANUAL });
  v.write('wiki/glim/rules/name-widgets.md', ruleNote({ keywords: ['widgetz'], doLine: 'Name widgets after their screen.', notLine: 'Leave widget names bare.' }));
  const sid = started(v);
  refused(v.propose(sid, rule({ repeats: 'glim/name-widgets', asked: 'make a rule of that' })));
  refused(v.propose(sid, { change: 'reword', key: 'glim/name-widgets', do: 'Name every widget after its screen.', basis: 'stated', quote: 'call them by their screen' }));
  refused(v.propose(sid, { change: 'retire', key: 'glim/name-widgets', because: 'No longer wanted.' }));
  refused(v.propose(sid, { change: 'move', key: 'glim/name-widgets', domain: 'global' }), /capture is manual for (glim|global).*\/ingest/);
});

test('a move from a domain that captures into one whose capture is manual is refused for the target', t => {
  const v = vaultWith(t, { rules: true, autonomy: { capture: 'auto', askFirst: [] } }, { domains: { glim: { autonomy: MANUAL } } });
  v.write('wiki/global/rules/name-widgets.md', ruleNote({ domain: 'global', keywords: ['widgetz'] }));
  refused(v.propose(started(v), { change: 'move', key: 'global/name-widgets', domain: 'glim' }));
  assert.ok(v.exists('wiki/global/rules/name-widgets.md'));
});

test('under capture manual a project session writes no page, through propose or directly', t => {
  const v = vaultWith(t, { autonomy: MANUAL });
  const rel = 'wiki/glim/topics/code.md';
  v.write(rel, pageNote());
  const now = pageNote({ body: ['Body.', '', 'More we learned.'] });
  const sid = started(v);
  refused(v.propose(sid, { page: rel, text: now }));
  assert.match(denied(editVault(v, sid, rel, 'Write', { content: now }, v.project)) ?? '', MANUAL_REFUSAL);
  assert.match(denied(editVault(v, sid, 'wiki/glim/topics/new.md', 'Write', { content: pageNote({ topic: 'new' }) }, v.project)) ?? '', MANUAL_REFUSAL);
  assert.match(denied(editVault(v, sid, 'wiki/quill/topics/ink.md', 'Write', { content: pageNote({ domain: 'quill', topic: 'ink' }) }, v.project)) ?? '', /capture is manual for quill/, 'a domain the config lacks takes the top level');
});

test('a domain set to manual stops page writes in it alone; global and auto domains still take them', t => {
  const v = vaultWith(t, { autonomy: { capture: 'auto', askFirst: [] } }, { domains: { glim: { autonomy: MANUAL } } });
  const sid = started(v);
  assert.match(denied(editVault(v, sid, 'wiki/glim/topics/code.md', 'Write', { content: pageNote() }, v.project)) ?? '', MANUAL_REFUSAL);
  assert.equal(denied(editVault(v, sid, 'wiki/global/topics/code.md', 'Write', { content: pageNote({ domain: 'global' }) }, v.project)), null);
  const text = context(v);
  assert.match(text, /For glim, capture is manual, so propose no rules and write no pages there/);
  assert.doesNotMatch(text, /from this session/);
  assert.match(text, /Write the rest worth keeping/);
});

test('with rules off and only global manual, the start note says to write no pages in global', t => {
  const v = vaultWith(t, { rules: false, autonomy: MANUAL }, { domains: { glim: { autonomy: { capture: 'auto', askFirst: [] } } } });
  assert.match(context(v), /Write the rest worth keeping.*Capture is manual for global, so write no pages there\./);
});

test('under top-level capture manual a project session starts no domain', t => {
  const v = vaultWith(t, { autonomy: MANUAL });
  const sid = started(v, ['start a quill domain'], folder(t, ['quill.toml']));
  const out = v.run('domain.mjs', [sid], { input: { name: 'quill', title: 'Quill', topics: ['ink'], marker: 'quill.toml' } });
  refused(out, /capture is manual.*\/ingest/);
  assert.doesNotMatch(v.read('vault.local.json'), /quill/);
});

test('an offer made before capture turned manual is no longer kept from a project session', t => {
  const v = vaultWith(t, { rules: true, autonomy: { capture: 'auto', askFirst: ['rules'] } });
  const sid = started(v);
  const o = offerOf(v.propose(sid, rule()).stdout);
  assert.ok(o, 'offered under ask first');
  turnManual(v);
  refused(keepAllowed(v, sid, o.id, o.text));
  assert.equal(v.exists('wiki/glim/rules/tidy-names.md'), false);
});

test('a page change offered before capture turned manual is no longer kept from a project session', t => {
  const v = vaultWith(t, { autonomy: { capture: 'auto', askFirst: ['pages'] } });
  const rel = 'wiki/glim/topics/code.md';
  v.write(rel, pageNote());
  const sid = started(v);
  const o = offerOf(v.propose(sid, { page: rel, text: pageNote({ body: ['Body.', '', 'More we learned.'] }) }).stdout);
  assert.ok(o, 'offered under ask first');
  turnManual(v);
  refused(keepAllowed(v, sid, o.id, o.text), MANUAL_REFUSAL);
  assert.equal(v.read(rel), pageNote());
});

test('a domain offered before capture turned manual is no longer kept from a project session', t => {
  const v = vaultWith(t, { autonomy: { capture: 'auto', askFirst: ['domains'] } });
  const sid = started(v, ['start a quill domain'], folder(t, ['quill.toml']));
  const o = offerOf(v.run('domain.mjs', [sid], { input: { name: 'quill', title: 'Quill', topics: ['ink'], marker: 'quill.toml' } }).stdout);
  assert.ok(o, 'offered under ask first');
  turnManual(v);
  refused(keepAllowed(v, sid, o.id, o.text), /capture is manual.*\/ingest/);
  assert.doesNotMatch(v.read('vault.local.json'), /quill/);
});

test('under capture manual a project session can still turn captures back on through the autonomy tool', t => {
  const v = vaultWith(t, { rules: true, autonomy: MANUAL });
  const sid = started(v, ['call them by their screen', 'turn captures back on']);
  const input = { mode: 'corrections' };
  const r = v.run('autonomy.mjs', [sid, recordedCall(v, sid, { tool: 'autonomy', input })], { input });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(v.read('vault.local.json')).autonomy, { capture: 'auto', askFirst: [] });
});

test('under capture manual the vault folder still offers each change: a rule without asked, a page written directly, a domain', t => {
  const v = vaultWith(t, { rules: true, autonomy: MANUAL });
  const home = started(v, SAID, v.root);
  const out = v.propose(home, rule());
  assert.equal(out.code, 0, out.stderr);
  assert.ok(offerOf(out.stdout), out.stdout);
  assert.equal(denied(editVault(v, home, 'wiki/glim/topics/code.md', 'Write', { content: pageNote() }, v.root)), null);
  const d = v.run('domain.mjs', [home], { input: { name: 'quill', title: 'Quill', topics: ['ink'], marker: 'quill.toml' } });
  assert.equal(d.code, 0, d.stderr);
  assert.ok(offerOf(d.stdout), d.stdout);
});

test('under capture manual picks are still recorded', t => {
  const v = vaultWith(t, { autonomy: MANUAL });
  const sid = started(v, ['cards breathe']);
  const out = v.run('pick.mjs', [sid], { input: { subject: 'shop', comment: 'cards breathe', domain: 'glim' } });
  assert.equal(out.code, 0, out.stderr);
});

test('under capture manual session start asks for no captures and says the vault grows through /ingest', t => {
  for (const rules of [true, false]) {
    const v = vaultWith(t, { rules, autonomy: MANUAL });
    const inDomain = context(v);
    assert.doesNotMatch(inDomain, /propose a rule|hold a knowledge rule|Write the rest worth keeping/, `rules ${rules}`);
    assert.match(inDomain, /capture is manual.*\/ingest/, `rules ${rules}`);
    assert.match(inDomain, /`pick` tool/, 'picks are still asked for');
    const elsewhere = context(v, folder(t));
    assert.doesNotMatch(elsewhere, /[Pp]ropose .*`global`|Write the rest worth keeping|suggest a domain/, `rules ${rules}`);
    assert.match(elsewhere, /capture is manual.*\/ingest/, `rules ${rules}`);
  }
});

test('a vault that set proposals off hears once that off now reads as capture manual; one that set manual never does', t => {
  const heard = v => /reads as capture manual/.test(context(v));
  const off = vaultWith(t, { rules: true }, { local: { proposals: 'off' } });
  assert.equal(heard(off), true);
  assert.equal(heard(off), false);
  const domainOff = vaultWith(t, { rules: true }, { domains: { glim: { proposals: 'off' } } });
  assert.equal(heard(domainOff), true);
  assert.equal(heard(vaultWith(t, { rules: true, autonomy: MANUAL })), false);
  assert.equal(heard(vaultWith(t, { rules: true, proposals: 'off' }, { local: { autonomy: { capture: 'auto', askFirst: [] } } })), false, 'an off the local file overrides');
});
