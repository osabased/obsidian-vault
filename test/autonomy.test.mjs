import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { makeVault, sessionId, userTurn, assistantTurn, offerOf, pageNote, editVault, denied, recordedCall } from './fixture.mjs';

// The autonomy setting: capture auto or manual, and the capabilities that ask first. The proposals values from before it
// are read as autonomy, file by file, so a value the user set locally still wins over the one the vault ships.
const typed = said => said.flatMap(s => [userTurn(s), assistantTurn('Noted.')]);
const lintErrors = v => v.run('lint.mjs').stdout.split('\n').filter(l => l.startsWith('error '));

function started(v, said, cwd = v.project) {
  const sid = sessionId();
  v.startSession(sid, { cwd, transcript: v.transcript(sid, typed(said)) });
  return sid;
}

const rule = (o = {}) => ({
  domain: 'glim', slug: 'tidy-names', topic: 'code', basis: 'stated', quote: 'call them by their screen',
  do: 'Name widgets after their screen.', not: 'Leave widget names bare.', keywords: ['widgetz'], ...o,
});
const globalRule = rule({ domain: 'global', slug: 'plain-gizmos', quote: 'name gizmos plainly', do: 'Call gizmos plainly.', not: 'Dress gizmo names up.', keywords: ['gizmoz'] });
const SAID = ['call them by their screen', 'name gizmos plainly'];

// A vault with shared as vault.config.json's settings, none from the fixture's proposals, and local added to
// vault.local.json.
function vaultWith(t, shared, { local = {}, domains = {} } = {}) {
  const v = makeVault(t, { config: { proposals: undefined, ...shared }, domains });
  v.write('vault.local.json', `${JSON.stringify({ ...JSON.parse(v.read('vault.local.json')), ...local }, null, 2)}\n`);
  return v;
}

// What propose did with the rule: written at once, offered, or refused.
function outcome(v, sid, r = rule()) {
  const out = v.propose(sid, r);
  if (out.code !== 0) return `refused: ${out.stderr.trim()}`;
  if (offerOf(out.stdout)) return 'offered';
  assert.ok(v.exists(`wiki/${r.domain}/code/${r.slug}.md`), out.stdout);
  return 'written';
}

const AUTO = { capture: 'auto', askFirst: [] };

test('with autonomy auto and nothing asking first, a project session writes a rule at once', t => {
  const v = vaultWith(t, { autonomy: AUTO });
  assert.equal(outcome(v, started(v, SAID)), 'written');
});

test('the settings the repo ships are fully autonomous once rules are on: a rule is written at once', t => {
  const { domains: _, ...shipped } = JSON.parse(fs.readFileSync(new URL('../vault.config.json', import.meta.url), 'utf8'));
  const v = vaultWith(t, { ...shipped, rules: true });
  assert.equal(outcome(v, started(v, SAID)), 'written');
});

test('a used vault that never set when agents capture hears once that they now write at once; a fresh one, or one that set it, never does', t => {
  const heard = v => /agents now write new domains at once/.test(v.startSession(sessionId(), { cwd: v.project })?.hookSpecificOutput?.additionalContext ?? '');
  const used = (...a) => {
    const v = vaultWith(t, ...a);
    v.write('log.md', '# Log\n');
    return v;
  };
  const unset = used({ rules: false });
  assert.equal(heard(unset), true);
  assert.equal(heard(unset), false);
  const fresh = vaultWith(t, { rules: false });
  assert.equal(heard(fresh), false);
  fresh.write('log.md', '# Log\n');
  assert.equal(heard(fresh), false);
  assert.equal(heard(used({ rules: false }, { local: { proposals: 'ask' } })), false);
  assert.equal(heard(used({ rules: false, autonomy: AUTO })), false);
});

test('setting a mode through the tool takes effect over an autonomy vault.local.json already holds, and bare ask keeps pages auto', t => {
  const v = vaultWith(t, {}, { local: { autonomy: AUTO } });
  const sid = started(v, [...SAID, 'ask me first']);
  const input = { mode: 'ask' };
  const r = v.run('autonomy.mjs', [sid, recordedCall(v, sid, { tool: 'autonomy', input })], { input });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(v.read('vault.local.json')).autonomy, { capture: 'auto', askFirst: ['rules', 'rule-changes', 'domains'] });
  assert.equal(outcome(v, sid), 'offered');
  assert.deepEqual(lintErrors(v), []);
});

const setAutonomy = (v, sid, input) => v.run('autonomy.mjs', [sid, recordedCall(v, sid, { tool: 'autonomy', input })], { input });

test('askFirst set alone keeps the capture a proposals value gave that level, and the proposals key goes', t => {
  const v = vaultWith(t, {}, { local: { proposals: 'off' } });
  const sid = started(v, [...SAID, 'ask me about pages']);
  const r = setAutonomy(v, sid, { askFirst: ['pages'] });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /\*\*Autonomy\*\* ask first for pages: sessions outside the vault folder capture nothing/);
  const local = JSON.parse(v.read('vault.local.json'));
  assert.deepEqual(local.autonomy, { capture: 'manual', askFirst: ['pages'] });
  assert.equal(Object.hasOwn(local, 'proposals'), false);
  assert.deepEqual(lintErrors(v), []);
});

test("capture set for one domain changes that domain alone, and keeps the top level's askFirst", t => {
  const v = vaultWith(t, {});
  const sid = started(v, [...SAID, 'glim stays manual']);
  const r = setAutonomy(v, sid, { capture: 'manual', domain: 'glim' });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(v.read('vault.local.json')).domains.glim.autonomy, { capture: 'manual' });
  assert.match(outcome(v, sid), /^refused: .*capture is manual for glim/);
  assert.equal(outcome(v, sid, globalRule), 'written');
});

test('the autonomy tool refuses mode beside capture or askFirst, a capability it lacks, and nothing to set', t => {
  const v = vaultWith(t, {});
  const sid = started(v, SAID);
  for (const [input, why] of [
    [{ mode: 'ask', capture: 'auto' }, /mode goes without capture and askFirst/],
    [{ askFirst: ['rules', 'everything'] }, /everything isn't a capability/],
    [{ capture: 'sometimes' }, /capture must be auto or manual/],
    [{ domain: 'glim' }, /give capture, askFirst or both/],
  ]) {
    const r = setAutonomy(v, sid, input);
    assert.equal(r.code, 1, JSON.stringify(input));
    assert.match(r.stderr, why);
  }
});

test('a proposals value set in vault.local.json wins over the autonomy vault.config.json ships', t => {
  const v = vaultWith(t, { autonomy: AUTO }, { local: { proposals: 'ask' } });
  assert.equal(outcome(v, started(v, SAID)), 'offered');
});

test('an autonomy setting in vault.local.json wins over a proposals value left beside it', t => {
  const v = vaultWith(t, {}, { local: { proposals: 'ask', autonomy: AUTO } });
  assert.equal(outcome(v, started(v, SAID)), 'written');
});

test('rules in askFirst makes a rule an offer, and a domain\'s own autonomy wins over the top-level one for it', t => {
  const v = vaultWith(t, { autonomy: AUTO }, { domains: { glim: { autonomy: { askFirst: ['rules'] } } } });
  const sid = started(v, SAID);
  assert.equal(outcome(v, sid), 'offered');
  assert.equal(outcome(v, sid, globalRule), 'written');
});

test('a domain\'s autonomy that gives only askFirst keeps the top-level capture', t => {
  const v = vaultWith(t, { autonomy: { capture: 'manual' } }, { domains: { glim: { autonomy: { askFirst: [] } } } });
  assert.match(outcome(v, started(v, SAID)), /^refused: .*capture is manual for glim/);
});

test('the old proposals values still read as before: corrections writes, ask offers, off refuses', t => {
  for (const [mode, want] of [['corrections', /^written$/], ['ask', /^offered$/], ['off', /^refused: /]]) {
    const v = vaultWith(t, { proposals: mode });
    assert.match(outcome(v, started(v, SAID)), want, mode);
  }
});

test('pages in askFirst stop a project session writing a page directly and point it at propose, which offers the change', t => {
  const v = vaultWith(t, { autonomy: { capture: 'auto', askFirst: ['pages'] } });
  const rel = 'wiki/glim/code/code.md';
  v.write(rel, pageNote());
  const now = pageNote({ body: ['Body.', '', 'More we learned.'] });
  const sid = started(v, SAID);
  assert.match(denied(editVault(v, sid, rel, 'Write', { content: now }, v.project)) ?? '', /pages in glim ask the user first.*`propose` tool with `page` and `text`/);
  const out = v.propose(sid, { page: rel, text: now });
  assert.equal(out.code, 0, out.stderr);
  assert.ok(offerOf(out.stdout), out.stdout);
  const home = started(v, SAID, v.root);
  assert.equal(denied(editVault(v, home, rel, 'Write', { content: now }, v.root)), null, 'the vault folder writes pages as before');
});

test('with nothing asking first, a proposed page change that drops lines under ## Evidence is still an offer', t => {
  const v = vaultWith(t, { autonomy: AUTO });
  const rel = 'wiki/glim/code/code.md';
  v.write(rel, pageNote({ body: ['Body.', '', '## Evidence', '', '- 2026-11-01 · stated · "keep it short"'] }));
  const sid = started(v, SAID);
  const out = v.propose(sid, { page: rel, text: pageNote({ body: ['Body, shorter.'] }) });
  assert.equal(out.code, 0, out.stderr);
  assert.ok(offerOf(out.stdout), out.stdout);
});

test('an autonomy value lint can\'t read asks first for everything, and lint reports it', t => {
  for (const autonomy of [{ capture: 'manaul' }, { askFirst: 'rules' }, { askFirst: ['ruels'] }, 'auto']) {
    const v = vaultWith(t, { autonomy });
    assert.equal(outcome(v, started(v, SAID)), 'offered', JSON.stringify(autonomy));
    const errors = lintErrors(v);
    assert.ok(errors.some(l => /autonomy/.test(l)), `${JSON.stringify(autonomy)}\n${errors.join('\n')}`);
  }
  const v = vaultWith(t, { autonomy: AUTO }, { domains: { glim: { autonomy: { capture: 'never' } } } });
  assert.ok(lintErrors(v).some(l => /glim/.test(l) && /never/.test(l)), lintErrors(v).join('\n'));
});

test('lint reports a broken autonomy in vault.config.json that vault.local.json overrides, at the top and for a domain', t => {
  const v = vaultWith(t, { autonomy: { capture: 'manaul' } }, { local: { autonomy: AUTO }, domains: { glim: { autonomy: { capture: 'never' } } } });
  const local = JSON.parse(v.read('vault.local.json'));
  v.write('vault.local.json', `${JSON.stringify({ ...local, domains: { ...local.domains, glim: { ...local.domains?.glim, autonomy: AUTO } } }, null, 2)}\n`);
  const errors = lintErrors(v);
  assert.ok(errors.some(l => l.includes('vault.config.json') && /manaul/.test(l)), errors.join('\n'));
  assert.ok(errors.some(l => l.includes('vault.config.json') && /glim/.test(l) && /never/.test(l)), errors.join('\n'));
});

test('setting one field over a broken autonomy keeps only the held fields lint accepts, and the reply says what the level now does', t => {
  const v = vaultWith(t, {}, { local: { autonomy: { capture: 'manual', askFirst: ['ruels'] } } });
  const sid = started(v, [...SAID, 'ask me about pages']);
  const r = setAutonomy(v, sid, { askFirst: ['pages'] });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(JSON.parse(v.read('vault.local.json')).autonomy, { capture: 'manual', askFirst: ['pages'] });
  assert.match(r.stdout, /\*\*Autonomy\*\* ask first for pages: sessions outside the vault folder capture nothing/);
  assert.deepEqual(lintErrors(v), []);
});

test('a proposals value that names an Object property asks first for everything, like any other value lint reports', t => {
  for (const proposals of ['constructor', 'toString', '__proto__']) {
    const v = vaultWith(t, { proposals });
    assert.equal(outcome(v, started(v, SAID)), 'offered', proposals);
  }
});

test('with nothing asking first, a proposed page change that cuts most of the page is an offer', t => {
  const v = vaultWith(t, { autonomy: AUTO });
  const rel = 'wiki/glim/code/code.md';
  const long = pageNote({ body: ['Body.', '', ...Array.from({ length: 12 }, (_, i) => `Line ${i} of what we learned about widgets.`)] });
  v.write(rel, long);
  const sid = started(v, SAID);
  const out = v.propose(sid, { page: rel, text: pageNote({ body: ['Body.'] }) });
  assert.equal(out.code, 0, out.stderr);
  assert.ok(offerOf(out.stdout), out.stdout);
  assert.equal(v.read(rel), long);
});

test('an autonomy value lint reports asks first for everything and keeps the capture it would have replaced', async t => {
  const v = vaultWith(t, {}, { local: { autonomy: { capture: 'manual' }, domains: { glim: { autonomy: { askFirst: ['page'] } } } } });
  const vault = await v.import('lib/vault.mjs');
  assert.deepEqual(vault.autonomyOf('glim'), { capture: 'manual', askFirst: vault.CAPABILITIES });
});
