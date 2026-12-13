import test from 'node:test';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { makeVault, ruleNote, pageNote as page, sessionId, editFile as edit, prompt, denied, lintFound } from './fixture.mjs';

const MODEL = 'claude-opus-5-5';
const known = (by = MODEL) => [`known_by: ${by}`];
const context = out => out?.hookSpecificOutput?.additionalContext ?? denied(out) ?? '';
const pointed = out => context(out).split('\n').filter(l => /^- \S+ \(\w+ page\)/.test(l)).map(l => l.split(' ')[1]);
const withExcerpts = (config = {}) => t => makeVault(t, { config: { delivery: { promptExcerpts: 6000 }, ...config } });
const typed = (v, sid, text) => context(v.hook('prompt', { session_id: sid, cwd: v.project, prompt: text, hook_event_name: 'UserPromptSubmit' }));

test('a page known by the current model comes up in no prompt pointer and no edit refusal, one known by an older model does', t => {
  const v = makeVault(t);
  v.write('wiki/glim/strict-mode.md', page({ kind: 'concept', keywords: ['strict mode'], applies_to: ['src/strict/**'], extra: known() }));
  v.write('wiki/glim/loose-mode.md', page({ kind: 'concept', keywords: ['loose mode'], applies_to: ['src/loose/**'], extra: known('claude-opus-4-1') }));
  v.write('wiki/glim/plain-mode.md', page({ kind: 'concept', keywords: ['plain mode'], applies_to: ['src/plain/**'] }));
  assert.deepEqual(pointed(prompt(v, sessionId(), 'turn on strict mode here')), []);
  assert.deepEqual(pointed(prompt(v, sessionId(), 'turn on loose mode here')), ['glim/loose-mode']);
  assert.deepEqual(pointed(prompt(v, sessionId(), 'turn on plain mode here')), ['glim/plain-mode']);
  assert.deepEqual(pointed(edit(v, sessionId(), 'src/strict/a.zq')), []);
  assert.deepEqual(pointed(edit(v, sessionId(), 'src/loose/a.zq')), ['glim/loose-mode']);
});

test('recheck.model says which model a page must be known by, so a newer model delivers the page again', t => {
  const v = makeVault(t, { config: { recheck: { model: 'claude-opus-6' } } });
  v.write('wiki/glim/strict-mode.md', page({ kind: 'concept', keywords: ['strict mode'], extra: known() }));
  v.write('wiki/glim/loose-mode.md', page({ kind: 'concept', keywords: ['loose mode'], extra: known('claude-opus-6') }));
  assert.deepEqual(pointed(prompt(v, sessionId(), 'turn on strict mode here')), ['glim/strict-mode']);
  assert.deepEqual(pointed(prompt(v, sessionId(), 'turn on loose mode here')), []);
});

test('a page known by the current model gives no prompt excerpt and no lookup passage', t => {
  const v = withExcerpts({ delivery: { lookupSeed: false, promptExcerpts: 6000 } })(t);
  const body = ['## Strict mode', 'Strict mode rejects an implicit any; turn it on with the zq strict flag.'];
  const ask = () => {
    const out = v.hook('lookup-call', {
      session_id: sessionId(), cwd: v.project, hook_event_name: 'PreToolUse', tool_name: 'Agent',
      tool_input: { subagent_type: 'obsidian-vault:vault-lookup', description: 'vault lookup', prompt: 'How does strict mode treat an implicit any?' },
    });
    return JSON.stringify(out);
  };
  v.write('wiki/glim/code/zq-known.md', page({ kind: 'concept', extra: known('claude-opus-4-1'), body }));
  assert.match(typed(v, sessionId(), 'how does the checker treat strict mode flags'), /Strict mode rejects/);
  assert.match(ask(), /Strict mode rejects/);
  v.write('wiki/glim/code/zq-known.md', page({ kind: 'concept', extra: known(), body }));
  assert.doesNotMatch(typed(v, sessionId(), 'how does the checker treat strict mode flags'), /Strict mode rejects/);
  assert.doesNotMatch(ask(), /Strict mode rejects/);
});

test('a words search leaves out a page known by the current model, and the note read still has it', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zq-known.md', page({ kind: 'concept', summary: "'Strict mode in zq.'", extra: known(), body: ['Strict mode rejects an implicit any.'] }));
  v.write('wiki/glim/code/zq-older.md', page({ kind: 'concept', summary: "'Strict mode in zq, older.'", extra: known('claude-opus-4-1'), body: ['Strict mode rejects an implicit any.'] }));
  const r = v.run('search.mjs', ['--json'], { input: { words: 'strict mode implicit any' } });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /glim\/zq-older/);
  assert.doesNotMatch(r.stdout, /glim\/zq-known/);
  assert.match(v.run('search.mjs', ['--json'], { input: { note: 'glim/zq-known' } }).stdout, /known by claude-opus-5-5/);
});

test('lint takes known_by as a model id on a page, and reports one that is no such id or sits on a rule', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zq-ok.md', page({ kind: 'concept', extra: known() }));
  v.write('wiki/glim/code/zq-list.md', page({ kind: 'concept', extra: ['known_by: [a, b]'] }));
  v.write('wiki/glim/code/zq-rule.md', ruleNote({ extra: [`known_by: ${MODEL}`] }));
  const found = await lintFound(v, /known_by/);
  assert.deepEqual(found.map(f => f.file).sort(), ['wiki/glim/code/zq-list.md', 'wiki/glim/code/zq-rule.md']);
});

test('upkeep leaves a page known by the current model be: not listed unused, and no shape warning', async t => {
  const v = makeVault(t, { config: { lint: { maxPageChars: 300 } } });
  const long = ['A long page. '.repeat(60)];
  v.write('wiki/glim/code/zq-known.md', page({ kind: 'concept', extra: known(), body: long }));
  v.write('wiki/glim/code/zq-fresh.md', page({ kind: 'concept', body: long }));
  const shape = await lintFound(v, /lint\.maxPageChars/);
  assert.deepEqual(shape.map(f => f.file), ['wiki/glim/code/zq-fresh.md']);
  const month = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 7);
  fs.mkdirSync(v.at('.state', 'usage'), { recursive: true });
  fs.writeFileSync(v.at('.state', 'usage', `${month}.jsonl`), `${JSON.stringify({ at: `${month}-01`, via: 'read', keys: ['glim/none'] })}\n`);
  const unused = v.run('review.mjs', ['unused']);
  assert.equal(unused.code, 0, unused.stderr);
  assert.match(unused.stdout, /glim\/zq-fresh/);
  assert.doesNotMatch(unused.stdout, /glim\/zq-known/);
});
