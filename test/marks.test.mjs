import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { makeVault, ruleNote, pageNote as page, sessionId, editFile as edit, prompt, denied, lintFound, withFields, LEDGER_GUIDE } from './fixture.mjs';
import { payload } from './drivers/claude-code.mjs';
import { markHash } from '../tools/lib/digest.mjs';
import { today } from '../tools/lib/vault.mjs';

// The marks bench/recheck.mjs apply writes on a page: known_by (the model answers its probes right with no vault), which
// only spares the page upkeep, and applied_by (the model applies it at work unprompted), which takes it out of
// unprompted delivery for sessions on that model. Each holds while the page's text hashes as its _hash says.

const MODEL = 'claude-opus-5-5';
const OTHER = 'claude-sonnet-5-5';
const marked = (mark, by = MODEL, body = ['Body.']) => [`${mark}_by: ${by}`, `${mark}_hash: '${markHash(body.join('\n'))}'`];
const context = out => out?.hookSpecificOutput?.additionalContext ?? denied(out) ?? '';
const pointed = out => context(out).split('\n').filter(l => /^- \S+ \(\w+ page\)/.test(l)).map(l => l.split(' ')[1]);
const withExcerpts = t => makeVault(t, { config: { delivery: { lookupSeed: false, promptExcerpts: 6000 } } });
const typed = (v, sid, text, transcript) => context(v.hook('prompt', { session_id: sid, cwd: v.project, prompt: text, hook_event_name: 'UserPromptSubmit', ...(transcript ? { transcript_path: transcript } : {}) }));
const lookup = v => JSON.stringify(v.hook('lookup-call', {
  session_id: sessionId(), cwd: v.project, hook_event_name: 'PreToolUse', tool_name: 'Agent',
  tool_input: { subagent_type: 'obsidian-vault:vault-lookup', description: 'vault lookup', prompt: 'How does strict mode treat an implicit any?' },
}));
const search = (v, input) => v.run('search.mjs', ['--json'], { input }).stdout;
// A session whose transcript says which model it runs on, as Claude Code writes it.
const onModel = (v, model) => {
  const sid = sessionId();
  return { sid, transcript: v.transcript(sid, [{ type: 'user', message: { content: 'hi' } }, { type: 'assistant', message: { model, content: [{ type: 'text', text: 'ok' }] } }]) };
};
const STRICT = ['## Strict mode', 'Strict mode rejects an implicit any; turn it on with the zq strict flag.'];

// Excerpts take the place of pointers on a prompt, so each test reads pointers from one vault and excerpts from another.
const twoVaults = (t, rel, text) => {
  const v = makeVault(t);
  const x = withExcerpts(t);
  for (const w of [v, x]) w.write(rel, text);
  return { v, x };
};

test('a page known by the model stays in every delivery: prompt and edit pointers, excerpts, lookups and search', t => {
  const { v, x } = twoVaults(t, 'wiki/glim/code/zq-known.md', page({ kind: 'concept', keywords: ['strict mode'], applies_to: ['src/strict/**'], extra: marked('known', MODEL, STRICT), body: STRICT }));
  const { sid, transcript } = onModel(v, MODEL);
  assert.deepEqual(pointed(prompt(v, sid, 'turn on strict mode here', { transcript })), ['glim/zq-known']);
  const fresh = onModel(v, MODEL);
  assert.deepEqual(pointed(edit(v, fresh.sid, 'src/strict/a.zq', { transcript: fresh.transcript })), ['glim/zq-known'], 'a session points to a page once, so the edit is a new session');
  assert.match(typed(x, sessionId(), 'how does the checker treat strict mode flags', onModel(x, MODEL).transcript), /Strict mode rejects/);
  assert.match(lookup(x), /Strict mode rejects/);
  assert.match(search(v, { words: 'strict mode implicit any' }), /glim\/zq-known/);
});

test('a page applied by the session\'s model leaves its unprompted delivery, and stays for another model, an unknown one, lookups and search', t => {
  const rel = 'wiki/glim/code/zq-applied.md';
  const { v, x } = twoVaults(t, rel, page({ kind: 'concept', keywords: ['strict mode'], applies_to: ['src/strict/**'], extra: marked('applied', MODEL, STRICT), body: STRICT }));
  const same = onModel(v, MODEL);
  const other = onModel(v, OTHER);
  assert.deepEqual(pointed(prompt(v, same.sid, 'turn on strict mode here', { transcript: same.transcript })), []);
  assert.deepEqual(pointed(edit(v, same.sid, 'src/strict/a.zq', { transcript: same.transcript })), []);
  assert.deepEqual(pointed(prompt(v, other.sid, 'turn on strict mode here', { transcript: other.transcript })), ['glim/zq-applied']);
  const other2 = onModel(v, OTHER);
  assert.deepEqual(pointed(edit(v, other2.sid, 'src/strict/a.zq', { transcript: other2.transcript })), ['glim/zq-applied']);
  assert.deepEqual(pointed(prompt(v, sessionId(), 'turn on strict mode here')), ['glim/zq-applied'], 'with no transcript the model is unknown, so the page is shown');
  const ask = 'how does the checker treat strict mode flags';
  assert.doesNotMatch(typed(x, sessionId(), ask, onModel(x, MODEL).transcript), /Strict mode rejects/);
  assert.match(typed(x, sessionId(), ask, onModel(x, OTHER).transcript), /Strict mode rejects/);
  assert.match(lookup(x), /Strict mode rejects/);
  assert.match(search(v, { words: 'strict mode implicit any' }), /glim\/zq-applied/);
  assert.match(search(v, { note: 'glim/zq-applied' }), /applied at work unprompted by claude-opus-5-5/);

  // A subagent reads its own transcript, beside its parent's, never the parent's model.
  const agent = 'a1b2c3';
  const sub = path.join(same.transcript.replace(/\.jsonl$/, ''), 'subagents', `agent-${agent}.jsonl`);
  fs.mkdirSync(path.dirname(sub), { recursive: true });
  fs.writeFileSync(sub, `${JSON.stringify({ type: 'assistant', message: { model: OTHER, content: [] } })}\n`);
  assert.deepEqual(pointed(edit(v, same.sid, 'src/strict/a.zq', { transcript: same.transcript, agent })), ['glim/zq-applied']);

  v.write(rel, v.read(rel).replace('turn it on with', 'turn it on only with'));
  assert.deepEqual(pointed(prompt(v, same.sid, 'turn on strict mode here', { transcript: same.transcript })), ['glim/zq-applied'], 'an edit ends the mark');
});

test('a model id with a context suffix matches the bare id in a mark, on either side', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zq-applied.md', page({ kind: 'concept', keywords: ['strict mode'], applies_to: ['src/strict/**'], extra: marked('applied', MODEL, STRICT), body: STRICT }));
  const long = onModel(v, `${MODEL}[1m]`);
  assert.deepEqual(pointed(prompt(v, long.sid, 'turn on strict mode here', { transcript: long.transcript })), [], 'a session on the suffixed id applies the bare mark');
  v.write('wiki/glim/code/zq-applied.md', page({ kind: 'concept', keywords: ['strict mode'], applies_to: ['src/strict/**'], extra: marked('applied', `${MODEL}[1m]`, STRICT), body: STRICT }));
  const bare = onModel(v, MODEL);
  assert.deepEqual(pointed(prompt(v, bare.sid, 'turn on strict mode here', { transcript: bare.transcript })), [], 'a suffixed mark holds for the bare session id');
});

test('lint warns when recheck.model is older than the newest model of its family a session or the canary ran on, and for nothing else', async t => {
  const drift = async runs => {
    const v = makeVault(t);
    if (runs) v.write('.state/canary.json', JSON.stringify({ runs: runs.map((model, i) => ({ key: `9.${i}.0|${model}|working`, version: `9.${i}.0`, model, status: 'passed' })) }));
    return (await v.import('lib/lint.mjs')).lint().filter(f => /recheck\.model/.test(f.msg));
  };
  const [found] = await drift(['claude-opus-5-5', 'claude-opus-5-6[1m]', 'claude-opus-5-10', 'claude-sonnet-6-0']);
  assert.equal(found.level, 'warn');
  assert.match(found.msg, /claude-opus-5-5.*claude-opus-5-10/);
  assert.deepEqual(await drift(null), [], 'no canary records');
  assert.deepEqual(await drift(['claude-opus-5-5[1m]', 'claude-opus-4-1-20250805', 'claude-sonnet-6-0', 'claude-haiku-6-0']), [], 'the same, an older, or another family is not drift');

  // With the canary off, a session's end notes the model it ran on.
  const v = makeVault(t);
  const { sid, transcript } = onModel(v, 'claude-opus-5-10');
  v.hook('stop', { ...payload.stop(v, sid), transcript_path: transcript });
  const [seen] = (await v.import('lib/lint.mjs')).lint().filter(f => /recheck\.model/.test(f.msg));
  assert.match(seen?.msg ?? '', /claude-opus-5-10/);
});

test('lint takes a mark with its hash on a page, and reports a mark with no model id, no hash, on a rule, or on text edited since', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zq-ok.md', page({ kind: 'concept', extra: [...marked('known'), ...marked('applied')] }));
  v.write('wiki/glim/code/zq-list.md', page({ kind: 'concept', extra: ['known_by: [a, b]'] }));
  v.write('wiki/glim/code/zq-nohash.md', page({ kind: 'concept', extra: [`applied_by: ${MODEL}`] }));
  v.write('wiki/glim/code/zq-edited.md', page({ kind: 'concept', extra: marked('known'), body: ['Body, edited.'] }));
  v.write('wiki/glim/code/zq-rule.md', ruleNote({ extra: [`known_by: ${MODEL}`] }));
  const found = await lintFound(v, /known_by|applied_by/);
  assert.deepEqual(found.map(f => f.file).sort(), ['wiki/glim/code/zq-edited.md', 'wiki/glim/code/zq-list.md', 'wiki/glim/code/zq-nohash.md', 'wiki/glim/code/zq-rule.md']);
  assert.match(found.find(f => f.file.endsWith('zq-edited.md')).msg, /re-check it with node bench\/recheck\.mjs run --pages glim\/zq-edited/);
});

test('upkeep leaves a page known by recheck.model be: no shape warning, not listed unused, no newer-copy entry', async t => {
  const v = makeVault(t, { config: { lint: { maxPageChars: 300 } } });
  const long = ['A long page. '.repeat(60)];
  v.write('wiki/glim/code/zq-known.md', page({ kind: 'concept', extra: marked('known', MODEL, long), body: long }));
  v.write('wiki/glim/code/zq-older.md', page({ kind: 'concept', extra: marked('known', 'claude-opus-4-1', long), body: long }));
  v.write('wiki/glim/code/zq-fresh.md', page({ kind: 'concept', body: long }));
  const shape = await lintFound(v, /lint\.maxPageChars/);
  assert.deepEqual(shape.map(f => f.file).sort(), ['wiki/glim/code/zq-fresh.md', 'wiki/glim/code/zq-older.md']);
  const month = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 7);
  fs.mkdirSync(v.at('.state', 'usage'), { recursive: true });
  fs.writeFileSync(v.at('.state', 'usage', `${month}.jsonl`), `${JSON.stringify({ at: `${month}-01`, via: 'read', keys: ['glim/none'] })}\n`);
  const unused = v.run('review.mjs', ['unused']);
  assert.equal(unused.code, 0, unused.stderr);
  assert.match(unused.stdout, /glim\/zq-fresh/);
  assert.doesNotMatch(unused.stdout, /glim\/zq-known/);
});

test('a page known by recheck.model gets no entry when a newer copy of its source is saved, and its sibling does', t => {
  const v = makeVault(t, { presets: ['almanac'] });
  const url = 'https://pkg.invalid/ledger';
  const daysAgo = n => today(new Date(Date.now() - n * 864e5));
  const body = ['openLedger takes a path.[^1]', '', `[^1]: ${url} · dated ${daysAgo(20)}`];
  v.write('wiki/almanac/ledger/zq-known.md', page({ domain: 'almanac', topic: 'ledger', kind: 'concept', extra: [`as_of: ${daysAgo(20)}`, ...marked('known', MODEL, body)], body }));
  v.write('wiki/almanac/ledger/zq-plain.md', page({ domain: 'almanac', topic: 'ledger', kind: 'concept', extra: [`as_of: ${daysAgo(20)}`], body }));
  v.write('raw/refs/ledger-guide.1234abcd.md', withFields({ url, fetched: daysAgo(10), replaces: 'raw/refs/ledger-guide.md' }, LEDGER_GUIDE.replace('takes a path and', 'takes a path or a URL and')));
  v.run('build.mjs');
  const keys = Object.keys(JSON.parse(v.read('.state/derived.json')).unverified);
  assert.ok(keys.includes('almanac/zq-plain'), `the unmarked page is listed: ${keys.join(', ')}`);
  assert.ok(!keys.includes('almanac/zq-known'), 'the known page is not');
});
