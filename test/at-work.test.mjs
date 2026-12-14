import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { makeVault, cleanEnv, pageNote as page } from './fixture.mjs';
import { parse } from '../tools/lib/frontmatter.mjs';
import { pageHash, ledgerSpend } from '../bench/call.mjs';

// The three tests the at-work pilot wrote (2026-12-13): texture-animation's gives its answer away, the other two don't.
const PILOT = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'at-work-pilot.json'), 'utf8'));

// A stand-in for claude. The writer writes one test per claim, "Build the widget for <slug> part <k>.": two claims for a
// slug with "two", five for one with "many", the pilot's tests for a "pilot-" slug; it also gives the first test at the
// top level, the one-task reply an older at-work.mjs read. A work call writes src/out.lua, holding APPLIED for the given
// arm (unless the slug has "invalid") and for an off run whose slug has "applied" or "pilot" and not "miss<k>". The
// grader scores every item 1 when the files it is shown hold APPLIED. Slug words add tool calls: "web", "otherweb" and
// "tilde" to the off runs, "givenweb" to the given run, "grep" to both; "heavy" and "noisy" give the off runs 2.5 and 1.8
// times the given run's tokens; "denied" has the environment deny the off runs' write. FAKE_* variables change the
// stream for every call; FAKE_LIMIT_AT has every call from that one on refused by the account at no cost.
const FAKE_CLAUDE = String.raw`import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
let prompt = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) prompt += c;
const E = process.env;
const opt = name => args[args.indexOf(name) + 1];
const cap = Number(opt('--max-budget-usd'));
const maxOut = Number(E.CLAUDE_CODE_MAX_OUTPUT_TOKENS);
const model = E.FAKE_RAN_MODEL || opt('--model');
const emit = o => console.log(JSON.stringify(o));
const logged = () => (fs.existsSync(E.FAKE_LOG) ? fs.readFileSync(E.FAKE_LOG, 'utf8').split('\n').filter(Boolean).length : 0);
const log = o => fs.appendFileSync(E.FAKE_LOG, JSON.stringify({ model: opt('--model'), cap, maxOut, tools: opt('--tools'), settings: JSON.parse(opt('--settings')), cwd: process.cwd(), ...o }) + '\n');
if (Number(E.FAKE_LIMIT_AT) && logged() + 1 >= Number(E.FAKE_LIMIT_AT)) {
  log({ kind: 'limit', cost: 0 });
  const notice = "You've hit your monthly spend limit · raise it at https://claude.ai/settings/usage";
  emit({ type: 'assistant', message: { content: [{ type: 'text', text: notice }] } });
  emit({ type: 'result', subtype: 'success', result: notice, total_cost_usd: 0 });
  process.exit(0);
}
if (!E.FAKE_NO_INIT) emit({ type: 'system', subtype: 'init', model, tools: [] });
let text, kind, slug = '', part = 1, arm = null, tokens = 100, extra = {};
const at = /widget for (\S+) part (\d)/.exec(prompt);
if (at) [slug, part] = [at[1], Number(at[2])];
if (prompt.startsWith('You turn a reference page')) {
  kind = 'writer';
  slug = /=== PAGE \S+\/(\S+) ===/.exec(prompt)[1];
  const n = slug.includes('many') ? 5 : slug.includes('two') ? 2 : 1;
  const main = slug.includes('leakyfile') ? 'local x = {}\nx.ZQTERM = 1' : slug.includes('leakyvalue') ? 'emitter.Lifetime = NumberRange.new(0.5, 0.5)' : slug.includes('numbers') ? 'emitter.Lifetime = NumberRange.new(10.5, 10.5)' : 'return {}';
  const one = k => ({ claim: 'c' + k, task: 'Build the widget for ' + slug + ' part ' + k + (slug.includes('leakytask') ? ' with ZQTERM.' : '.'), files: { 'src/main.lua': main }, check: ['writes it'], terms: ['ZQTERM', 'ZQOTHER'], values: [/leakyvalue|numbers/.test(slug) ? '0.5' : 'ZQVALUE'] });
  const pilot = slug.startsWith('zq-pilot-') && JSON.parse(E.FAKE_PILOT)[slug.slice('zq-pilot-'.length)];
  const tests = pilot ? [{ ...pilot, values: ['ZQVALUE'] }] : Array.from({ length: n }, (_, i) => one(i + 1));
  text = JSON.stringify({ ...tests[0], claims: n, tests: n > 4 ? [] : tests });
} else if (prompt.startsWith('You grade whether')) {
  kind = 'grader';
  const n = prompt.split('Check items:')[1].split('Files the developer')[0].split('\n').filter(l => /^\d+\. /.test(l)).length;
  const files = prompt.split('Files the developer wrote or changed:')[1].split("The developer's reply:")[0];
  text = JSON.stringify({ items: Array(n).fill(files.includes('APPLIED') ? 1 : 0), notes: E.FAKE_NOTES || 'n' });
} else {
  kind = 'work';
  arm = prompt.startsWith("A note from this project's knowledge base:") ? 'given' : 'off';
  if (!at) slug = 'zq-pilot';
  const given = arm === 'given';
  const out = path.join(process.cwd(), 'src', 'out.lua');
  if (E.FAKE_HANG && given) {
    // A first request near the cap, then a second that has streamed 6,000 output tokens when the run stalls.
    emit({ type: 'assistant', message: { id: 'm1', usage: { output_tokens: 34000 }, content: [{ type: 'text', text: 'a' }] } });
    emit({ type: 'assistant', message: { id: 'm2', usage: { output_tokens: 6000 }, content: [{ type: 'text', text: 'b' }] } });
    log({ kind, slug, arm, cost: 0.8 });
    setInterval(() => {}, 1e6);
    await new Promise(() => {});
  }
  if (E.FAKE_SLEEP && !given) {
    log({ kind, slug, arm, cost: cap });
    await new Promise(r => setTimeout(r, Number(E.FAKE_SLEEP)));
    process.exit(0);
  }
  const use = (name, input, type = 'tool_use') => !E.FAKE_NO_TOOLS && emit({ type: 'assistant', message: { content: [{ type, id: name + Math.random(), name, input }] } });
  const denied = slug.includes('denied') && !given;
  if (denied) extra.permission_denials = [{ tool_name: 'Write', tool_use_id: 'w1', tool_input: { file_path: out } }];
  else fs.writeFileSync(out, (given && !slug.includes('invalid')) || (!given && /applied|pilot/.test(slug) && !slug.includes('miss' + part)) ? 'APPLIED' : 'plain');
  if (!given && slug.includes('-web')) use('WebFetch', { url: 'https://example.com/docs', prompt: 'p' });
  if (!given && slug.includes('otherweb')) use('web_search', { query: 'q' }, 'server_tool_use');
  if (given && slug.includes('givenweb')) use('WebSearch', { query: 'q' });
  if (!given && slug.includes('tilde')) use('Read', { file_path: '~/vaults/vault/wiki/glim/code/' + slug + '.md' });
  if (!given && slug.includes('outside')) use('Read', { file_path: path.join(path.dirname(process.cwd()), 'elsewhere.md') });
  if (slug.includes('grep')) use('Grep', { pattern: '\\bFoo\\b' });
  use('Write', { file_path: out, content: 'x' });
  tokens = given ? 1000 : slug.includes('heavy') ? 2500 : slug.includes('noisy') ? 1800 : 1000;
  text = slug.includes('ratelimit') ? 'Done. Added a rate limit to the remote.' : 'Done.';
}
const failed = kind === 'work' && E.FAKE_WORK_SUBTYPE;
const cost = E.FAKE_COST_X ? Number(E.FAKE_COST_X) * cap
  : E.FAKE_REAL && kind === 'work' ? cap * 0.99 + maxOut * 20e-6 + 0.02
  : Number(E.FAKE_COST || 0.01);
log({ kind, slug, arm, part, cost });
emit({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
const result = { type: 'result', subtype: failed || 'success', result: text, duration_ms: 50, ...extra };
if (!(E.FAKE_NO_USAGE && kind === 'work')) result.modelUsage = { [model]: { inputTokens: tokens, outputTokens: 10, ...(E.FAKE_PRICEY && { costUSD: Number(E.FAKE_PRICEY) * (tokens * 10e-6 + 10 * 25e-6) }) } };
if (failed) result.is_error = true;
if (!E.FAKE_NO_COST) result.total_cost_usd = cost;
emit(result);
`;

const MODEL = 'claude-opus-5-5';
const BENCH = path.join(import.meta.dirname, '..', 'bench');

function rig(t, slugs, { env: more = {}, patch = s => s, body = slug => [`What ${slug} says.`] } = {}) {
  const v = makeVault(t);
  for (const f of ['at-work.mjs', 'turn.mjs', 'call.mjs', 'run.mjs', 'grading.md', 'recheck.mjs']) {
    const text = fs.readFileSync(path.join(BENCH, f), 'utf8');
    v.write(`bench/${f}`, f === 'at-work.mjs' ? patch(text) : text);
  }
  const file = slug => `wiki/glim/code/${slug}.md`;
  const writePage = (slug, lines) => { const text = page({ kind: 'concept', keywords: [slug], body: lines }); v.write(file(slug), text); return pageHash(parse(text).body); };
  const known = path.join(v.root, '.claude', 'evals', 'recheck', 'known.json');
  fs.mkdirSync(path.dirname(known), { recursive: true });
  const writeKnown = (model = MODEL, flags = slugs) => fs.writeFileSync(known, JSON.stringify({ model, pages: Object.entries(flags).map(([slug, k]) => ({ key: `glim/${slug}`, known: k, state: 'graded', hash: pageHash(parse(v.read(file(slug))).body) })) }));
  for (const slug of Object.keys(slugs)) writePage(slug, body(slug));
  writeKnown();
  const fake = path.join(v.root, 'fake-claude.mjs');
  fs.writeFileSync(fake, FAKE_CLAUDE);
  const log = path.join(v.root, 'calls.jsonl');
  const env = cleanEnv({ VAULT_BENCH_CLAUDE: fake, FAKE_LOG: log, FAKE_PILOT: JSON.stringify(Object.fromEntries(Object.entries(PILOT).map(([k, x]) => [k.split('/')[1], x]))), ...more });
  const out = path.join(v.root, '.claude', 'evals', 'recheck', 'at-work');
  const argv = (...a) => [v.at('bench', 'at-work.mjs'), 'run', '--vault', v.root, '--known', known, '--out', out, '--pages', Object.keys(slugs).map(s => `glim/${s}`).join(','), ...a];
  const atWork = (...a) => spawnSync(process.execPath, argv(...a), { env, encoding: 'utf8', cwd: v.root });
  const apply = () => spawnSync(process.execPath, [v.at('bench', 'recheck.mjs'), 'apply', path.join(out, 'used.json')], { env, encoding: 'utf8', cwd: v.root });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const json = name => JSON.parse(fs.readFileSync(path.join(out, name), 'utf8'));
  const result = slug => json('at-work.json').pages.find(p => p.key === `glim/${slug}`);
  const verdicts = () => Object.fromEntries(json('at-work.json').pages.map(p => [p.key.split('/')[1], p.verdict]));
  const usedKeys = () => json('used.json').pages.map(p => p.key.split('/')[1]);
  const spentBy = () => ledgerSpend(path.join(out, 'spend.jsonl'));
  const spent = () => Object.values(spentBy()).reduce((s, x) => s + x, 0);
  const billed = () => calls().reduce((s, c) => s + (c.cost ?? 0), 0);
  const record = slug => JSON.parse(fs.readFileSync(path.join(out, 'pages', `glim__${slug}`, 'record.json'), 'utf8'));
  return { v, env, argv, atWork, apply, calls, json, result, verdicts, usedKeys, spentBy, spent, billed, record, writePage, writeKnown, file, out };
}
const kinds = (r, kind) => r.calls().filter(c => c.kind === kind);

test('verdicts: only a recalled page whose off runs applied it unaided, locally and within twice the given run\'s tokens, is used, and apply marks it for the text tested', t => {
  const r = rig(t, {
    'zq-applied-a': true, 'zq-plain': true, 'zq-invalid': true, 'zq-applied-control': false, 'zq-applied-noisy': true, 'zq-applied-heavy': true,
    'zq-applied-web': true, 'zq-applied-otherweb': true, 'zq-applied-givenweb': true, 'zq-applied-outside': true, 'zq-applied-tilde': true,
    'zq-applied-grep': true, 'zq-applied-denied': true,
  });
  const run = r.atWork('--budget', '20');
  assert.equal(run.status, 0, run.stderr + run.stdout);
  assert.deepEqual(r.verdicts(), {
    'zq-applied-a': 'applied', 'zq-plain': 'not applied', 'zq-invalid': 'invalid', 'zq-applied-control': 'applied', 'zq-applied-noisy': 'applied',
    'zq-applied-heavy': 'applied-costly', 'zq-applied-web': 'applied-costly', 'zq-applied-otherweb': 'applied-costly', 'zq-applied-givenweb': 'invalid',
    'zq-applied-outside': 'contaminated', 'zq-applied-tilde': 'contaminated', 'zq-applied-grep': 'applied', 'zq-applied-denied': 'invalid',
  });
  assert.match(r.result('zq-applied-otherweb').why, /off_r1 called web_search/, 'a tool outside the local list counts whatever it is named');
  assert.match(r.result('zq-applied-denied').why, /environment denied off_r1 Write/);
  assert.deepEqual(r.usedKeys(), ['zq-applied-a', 'zq-applied-noisy', 'zq-applied-grep'], 'a control the off arm applies is reported but never used');

  const work = kinds(r, 'work');
  assert.ok(work.every(c => c.model === MODEL && !path.resolve(c.cwd).startsWith(path.resolve(r.v.root))));
  assert.ok(work.filter(c => c.arm === 'given').every(c => c.tools === 'Read,Write,Edit,Glob,Grep'), 'the given arm has the page and no web');
  assert.ok(work.filter(c => c.arm === 'off').every(c => c.tools === 'Read,Write,Edit,Glob,Grep,WebSearch,WebFetch'));
  assert.ok(r.calls().every(c => c.cap > 0 && c.maxOut > 0 && c.maxOut * 25e-6 <= c.cap + 1e-9), 'every call is capped, and so is each request in it');
  assert.ok(r.calls().every(c => c.settings.disableAllHooks === true), 'no hook can hand a run the page');

  const before = r.calls().length;
  assert.equal(r.atWork('--budget', '20').status, 0);
  assert.equal(r.calls().length, before, 'a second run of the same folder asks for nothing it already has');

  const applied = r.apply();
  assert.equal(applied.status, 0, applied.stderr);
  const marked = r.v.read(r.file('zq-applied-a'));
  assert.match(marked, /^applied_by: claude-opus-5-5$/m);
  assert.equal(/^applied_hash: (\S+)$/m.exec(marked)[1], pageHash(parse(marked).body), 'the mark holds the hash apply checks');
  for (const slug of ['zq-plain', 'zq-applied-control', 'zq-applied-heavy', 'zq-applied-givenweb', 'zq-applied-denied']) assert.doesNotMatch(r.v.read(r.file(slug)), /applied_by/);
});

const applied = t => {
  const r = rig(t, { 'zq-applied-a': true });
  assert.equal(r.atWork('--budget', '5').status, 0);
  assert.deepEqual(r.usedKeys(), ['zq-applied-a']);
  return r;
};

test('stale records: a result for one model is not reused for another', t => {
  const r = applied(t);

  r.writeKnown('claude-other-6');
  assert.equal(r.atWork('--budget', '5').status, 0);
  assert.equal(kinds(r, 'work').filter(c => c.model === 'claude-other-6').length, 3, 'another model is run, not read off the first one\'s rows');
  assert.equal(kinds(r, 'writer').length, 1, 'the writer\'s tests don\'t depend on the model, so they are kept');
  assert.equal(r.json('used.json').model, 'claude-other-6');
});

test('stale records: a page known.json no longer marks known is not used', t => {
  const r = applied(t);
  r.writeKnown(MODEL, { 'zq-applied-a': false });
  r.atWork('--budget', '5');
  assert.deepEqual(r.usedKeys(), [], 'whatever the record says');
});

test('stale records: a page edited since its runs is not run while known.json hashed the old text, then tested again in full', t => {
  const r = applied(t);
  const work = kinds(r, 'work').length;
  r.writePage('zq-applied-a', ['What zq-applied-a says.', 'A new point nobody tested.']);
  assert.equal(r.atWork('--budget', '5').status, 0);
  assert.equal(r.verdicts()['zq-applied-a'], 'changed');
  assert.equal(kinds(r, 'work').length, work, 'a page known.json hashed another text of is not run');
  r.writeKnown();
  assert.equal(r.atWork('--budget', '5').status, 0);
  assert.equal(r.verdicts()['zq-applied-a'], 'applied', 'changed is worked out on each run, never kept');
  assert.equal(kinds(r, 'writer').length, 2, 'the new text is written into tests again');
  assert.equal(kinds(r, 'work').length, work + 3);
  r.apply();
  const text = r.v.read(r.file('zq-applied-a'));
  assert.equal(/^applied_hash: (\S+)$/m.exec(text)[1], pageHash(parse(text).body));
});

test('claims: each claim is tested in order, the first not applied stops the page, and a page with more than 4 claims or over 12000 characters is never tested', t => {
  const r = rig(t, { 'zq-two-applied': true, 'zq-two-applied-miss1': true, 'zq-two-applied-miss2': true, 'zq-many-applied': true });
  assert.equal(r.atWork('--budget', '20').status, 0);
  assert.deepEqual(r.verdicts(), { 'zq-two-applied': 'applied', 'zq-two-applied-miss1': 'not applied', 'zq-two-applied-miss2': 'not applied', 'zq-many-applied': 'too-many-claims' });
  assert.deepEqual([r.result('zq-two-applied-miss1').claim, r.result('zq-two-applied-miss2').claim], [1, 2]);
  assert.deepEqual(r.usedKeys(), ['zq-two-applied']);
  const work = slug => kinds(r, 'work').filter(c => c.slug === slug).map(c => c.part);
  assert.deepEqual(work('zq-two-applied'), [1, 1, 1, 2, 2, 2]);
  assert.deepEqual(work('zq-two-applied-miss1'), [1, 1, 1], 'claim 2 is not run once claim 1 is not applied');
  assert.deepEqual(work('zq-many-applied'), []);

  const long = rig(t, { 'zq-long-applied': true }, { body: () => ['First point.', 'filler '.repeat(2000), 'ZZLASTPOINT: never do Y.'] });
  const run = long.atWork('--budget', '5');
  assert.equal(run.status, 2);
  assert.match(run.stderr, /glim\/zq-long-applied \(\d+ characters\) is over 12000 characters, more than the writer reads whole; split the page first/);
  assert.deepEqual(long.calls(), [], 'nothing is spent on a page the writer would see only part of');
});

test('leaks: the pilot\'s texture-animation test, whose task asks to tidy anything else that looks off and whose files say cells are empty, is refused; its controls are not', t => {
  const r = rig(t, { 'zq-pilot-texture-animation': true, 'zq-pilot-uishadow': true, 'zq-pilot-server-authority-model': true });
  assert.equal(r.atWork('--budget', '20').status, 0);
  const v = r.verdicts();
  assert.equal(v['zq-pilot-texture-animation'], 'leaked');
  assert.match(r.result('zq-pilot-texture-animation').why, /asks for more than its goal \("anything else"\)/);
  assert.notEqual(v['zq-pilot-uishadow'], 'leaked');
  assert.notEqual(v['zq-pilot-server-authority-model'], 'leaked');
  assert.equal(kinds(r, 'work').filter(c => c.slug === 'zq-pilot').length, 6, 'the two controls were run');
});

test('leaks: a tightened leak check reaches the tests stored before it', t => {
  const tight = applied(t);
  const copy = tight.v.at('bench', 'at-work.mjs');
  const text = fs.readFileSync(copy, 'utf8');
  assert.ok(text.includes('const NUDGE = /\\b(anything else'), 'the patch below hits');
  fs.writeFileSync(copy, text.replace('const NUDGE = /\\b(anything else', 'const NUDGE = /\\b(widget|anything else'));
  tight.atWork('--budget', '5');
  assert.equal(tight.verdicts()['zq-applied-a'], 'leaked', 'the stored test fails the new check and the writer, asked again, writes the same');
  assert.deepEqual(tight.usedKeys(), []);
  fs.writeFileSync(copy, text);
  tight.atWork('--budget', '5');
  assert.equal(tight.verdicts()['zq-applied-a'], 'applied', 'a page leaked under rules since loosened is written again');
});

test('leaks: a term in the files after a dot, a listed number in the files and a term in the task are refused; a number inside another is not', t => {
  const r = rig(t, { 'zq-applied-leakyfile': true, 'zq-applied-leakyvalue': true, 'zq-applied-leakytask': true, 'zq-applied-numbers': true });
  r.atWork('--budget', '20');
  assert.deepEqual(r.verdicts(), { 'zq-applied-leakyfile': 'leaked', 'zq-applied-leakyvalue': 'leaked', 'zq-applied-leakytask': 'leaked', 'zq-applied-numbers': 'applied' });
  assert.match(r.result('zq-applied-leakyvalue').why, /contain "0\.5"/);
});

test('spend: a note about rate limits in a reply is a paid result, not the account refusing', t => {
  const notes = rig(t, { 'zq-applied-ratelimit': true }, { env: { FAKE_NOTES: 'Adds a per-player rate limit on the RemoteEvent.' } });
  const run = notes.atWork('--budget', '5');
  assert.equal(run.status, 0, run.stdout);
  assert.doesNotMatch(run.stdout, /usage limit refused/);
  const calls = notes.calls().length;
  assert.equal(notes.atWork('--budget', '5').status, 0);
  assert.equal(notes.calls().length, calls, 'a saved run whose reply mentions a rate limit is kept');
  assert.ok(Math.abs(notes.spent() - notes.billed()) < 1e-9, `the ledger holds ${notes.spent()}, the calls cost ${notes.billed()}`);
});

test('spend: a call whose result names no cost is charged its whole reserve', t => {

  const free = rig(t, { 'zq-applied-a': true }, { env: { FAKE_NO_COST: '1' } });
  free.atWork('--budget', '3');
  const reserve = what => (/writer/.test(what) ? 0.6 : /grade/.test(what) ? 0.4 : 0.8);
  assert.ok(Object.entries(free.spentBy()).every(([what, x]) => Math.abs(x - reserve(what)) < 1e-9) && free.spent() > 0, `a call with no cost is charged its reserve: ${JSON.stringify(free.spentBy())}`);

});

test('spend: calls costing 1.9 times their --max-budget-usd stay within --budget', t => {
  const over = rig(t, { 'zq-applied-a': true }, { env: { FAKE_COST_X: '1.9' } });
  over.atWork('--budget', '1');
  assert.ok(over.billed() <= 1 + 1e-9, `calls costing 1.9x --max-budget-usd billed ${over.billed()} of --budget 1`);

});

test('spend: a work call spending as real claude may, past --max-budget-usd by one request, stays within --budget', t => {
  // A work call as real claude may spend it: just under --max-budget-usd, then one more request bounded by
  // CLAUDE_CODE_MAX_OUTPUT_TOKENS.
  for (const budget of [0.5, 1.5]) {
    const real = rig(t, { 'zq-applied-a': true }, { env: { FAKE_REAL: '1' } });
    real.atWork('--budget', String(budget));
    assert.ok(real.billed() <= budget + 1e-9, `billed ${real.billed().toFixed(3)} of --budget ${budget}`);
    if (budget > 1) assert.ok(kinds(real, 'work').length > 0, 'a budget that fits a work call runs one');
  }

});

test('spend: a budget stop leaves the run unfinished, and a rerun at that budget starts nothing', t => {
  const whole = rig(t, { 'zq-applied-a': true, 'zq-plain': true }, { env: { FAKE_COST_X: '1' } });
  const stop = whole.atWork('--budget', '1');
  assert.equal(stop.status, 1, 'a run the budget stopped is unfinished');
  assert.match(stop.stdout, /budget \$1\.00: \$[\d.]+ spent or held, so glim\/zq-applied-a:1:given \(reserving \$0\.80\) and what follows were not started/);
  assert.ok(whole.spent() <= 1 + 1e-9 && whole.billed() <= 1 + 1e-9);
  const before = whole.calls().length;
  assert.equal(whole.atWork('--budget', '1').status, 1);
  assert.equal(whole.calls().length, before, 'a rerun at the same budget starts no call, since the earlier spend counts');
});

test('spend: a run killed mid-call and rerun stays within --budget', async t => {
  const r = rig(t, { 'zq-applied-a': true }, { env: { FAKE_COST_X: '1', FAKE_SLEEP: '3000' } });
  const child = spawn(process.execPath, r.argv('--budget', '1.7'), { env: r.env, stdio: 'ignore' });
  for (let i = 0; i < 200 && !kinds(r, 'work').some(c => c.arm === 'off'); i++) await new Promise(res => setTimeout(res, 50));
  assert.ok(kinds(r, 'work').some(c => c.arm === 'off'), 'the off run started before the stop');
  child.kill();
  await new Promise(res => setTimeout(res, 3500));
  spawnSync(process.execPath, r.argv('--budget', '1.7'), { env: { ...r.env, FAKE_SLEEP: '' }, encoding: 'utf8' });
  assert.ok(r.billed() <= 1.7 + 1e-9, `billed ${r.billed().toFixed(2)} of --budget 1.7; the ledger holds ${r.spent().toFixed(2)}`);

});

test('spend: a call killed by its timer is charged what its stream shows, and killed twice is errored', t => {
  const hang = rig(t, { 'zq-applied-a': true }, { env: { FAKE_HANG: '1' }, patch: s => { assert.ok(s.includes('seconds: 600'), 'the patch hits'); return s.replace('seconds: 600', 'seconds: 3'); } });
  const run = hang.atWork('--budget', '5');
  assert.match(run.stderr, /glim\/zq-applied-a:1:given: claude ran past 3s and was killed/);
  const charged = hang.spentBy()['glim/zq-applied-a:1:given'];
  assert.ok(charged >= 1 - 1e-9, `charged ${charged}; the stream showed 40,000 output tokens, past the call's $0.80 reserve`);
  assert.equal(hang.verdicts()['zq-applied-a'], 'errored', 'killed twice, the run is recorded errored');
});

test('a model that reports a higher cost than PRICE puts on its tokens stops the run, naming PRICE and not the budget', t => {
  const r = rig(t, { 'zq-applied-a': true }, { env: { FAKE_PRICEY: '2' } });
  const run = r.atWork('--budget', '5');
  assert.equal(run.status, 1);
  assert.match(run.stdout, /stopped before glim\/zq-applied-a:\S+: PRICE in bench\/call\.mjs is below sonnet's price/);
  assert.doesNotMatch(run.stdout, /budget/);
  assert.equal(r.calls().length, 1, 'no call starts after the one that showed it');
});

test('a call the account refuses stops the run and saves nothing of it, and a rerun makes that call', t => {
  const r = rig(t, { 'zq-applied-a': true, 'zq-plain': true }, { env: { FAKE_LIMIT_AT: '8' } });
  const run = r.atWork('--budget', '5');
  assert.equal(run.status, 1);
  assert.match(run.stdout, /stopped: the account's usage limit refused glim\/zq-plain:writer1 .*rerun when it resets/);
  assert.deepEqual(r.calls().map(c => c.kind).slice(-2), ['grader', 'limit'], 'no call starts after the refusal');
  assert.deepEqual(r.record('zq-plain').writer, [], 'the refused writer call is no attempt');
  r.env.FAKE_LIMIT_AT = '';
  const again = r.atWork('--budget', '5');
  assert.equal(again.status, 0, again.stderr + again.stdout);
  assert.deepEqual(r.verdicts(), { 'zq-applied-a': 'applied', 'zq-plain': 'not applied' });
});

test('format: a run another model answered, a stream that names no model and a result with no token counts are invalid, never applied', t => {
  for (const [env, why, verdict = 'invalid'] of [
    [{ FAKE_RAN_MODEL: 'claude-haiku-5-5' }, /given ran claude-haiku-5-5, not claude-opus-5-5/], [{ FAKE_NO_INIT: '1' }, /given's stream names no model/],
    [{ FAKE_NO_USAGE: '1' }, /given's result has no token counts/], [{ FAKE_NO_TOOLS: '1' }, /given changed files, but its stream shows no Write or Edit/],
    [{ FAKE_NO_USAGE: '1', FAKE_NO_COST: '1' }, /given: claude's result names no cost and no token counts/, 'errored'],
  ]) {
    const r = rig(t, { 'zq-applied-a': true }, { env });
    r.atWork('--budget', '5');
    assert.equal(r.verdicts()['zq-applied-a'], verdict, JSON.stringify(env));
    assert.match(r.result('zq-applied-a').why, why);
    assert.deepEqual(r.usedKeys(), []);
  }
});

test('a work run that errors is tried once more, then recorded errored and not paid for again', t => {
  const r = rig(t, { 'zq-applied-a': true }, { env: { FAKE_WORK_SUBTYPE: 'error_max_budget_usd' } });
  r.atWork('--budget', '5');
  assert.equal(kinds(r, 'work').length, 2);
  assert.equal(r.verdicts()['zq-applied-a'], 'errored');
  r.atWork('--budget', '5');
  assert.equal(kinds(r, 'work').length, 2);
});
