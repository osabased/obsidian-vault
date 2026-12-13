import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, cleanEnv, pageNote as page } from './fixture.mjs';

// A stand-in for claude: the writer gets two probes a page, the model answers GOOD to a question about a page whose slug
// holds "known" and plainly to the rest, and the grader scores each numbered answer 1 where it says GOOD. It logs each
// call's model.
const FAKE_CLAUDE = `import fs from 'node:fs';
const args = process.argv.slice(2);
let prompt = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) prompt += c;
const model = args[args.indexOf('--model') + 1];
let text;
if (prompt.includes('Answer key, in order:')) {
  const id = /^Task (\\S+) \\(/m.exec(prompt)[1];
  const items = prompt.split('Answer key, in order:\\n')[1].split('\\n\\n')[0].split('\\n').length;
  text = [...prompt.matchAll(/--- Response (R\\d+) ---\\n([\\s\\S]*?)(?=\\n\\n---)/g)].map(([, label, r]) => {
    const lines = r.split('\\n');
    const score = i => (lines.find(l => l.startsWith(i + 1 + '. '))?.includes('GOOD') ? 1 : 0);
    return JSON.stringify({ task: id, label, items: Array.from({ length: items }, (_, i) => score(i)), outside_penalty: 0 });
  }).join('\\n');
} else if (prompt.includes('You write quiz questions')) {
  const keys = [...prompt.matchAll(/^=== PAGE (\\S+) ===/gm)].map(m => m[1]);
  text = JSON.stringify(Object.fromEntries(keys.map(k => [k, k.endsWith('zq-bare') ? [] : [1, 2].map(n => ({ q: 'Fact ' + n + ' of ' + k + '?', a: 'Key ' + n }))])));
} else {
  const body = prompt.split('\\n\\n')[0];
  text = body.split('\\n').map(l => l.replace(/^(\\d+)\\. .*of (\\S+)\\?$/, (_, n, k) => n + '. ' + (k.includes('known') ? 'GOOD' : 'plain'))).join('\\n');
}
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ model, bare: args.includes('--tools'), capped: args.includes('--max-budget-usd') }) + '\\n');
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', result: text, total_cost_usd: 0.01, duration_ms: 2000, usage: { input_tokens: 100 } }));
`;

const long = ['A fact. '.repeat(200)];
const MODEL = 'claude-opus-5-5';

function rig(t) {
  const v = makeVault(t);
  for (const f of ['run.mjs', 'turn.mjs', 'grading.md', 'recheck.mjs']) v.write(`bench/${f}`, fs.readFileSync(path.join(import.meta.dirname, '..', 'bench', f), 'utf8'));
  for (const slug of ['zq-known-a', 'zq-known-b', 'zq-plain', 'zq-bare']) v.write(`wiki/glim/code/${slug}.md`, page({ kind: 'concept', keywords: [slug], body: long }));
  v.write('wiki/glim/code/zq-short.md', page({ kind: 'concept', body: ['Short.'] }));
  const fake = path.join(v.root, 'fake-claude.mjs');
  fs.writeFileSync(fake, FAKE_CLAUDE);
  const log = path.join(v.root, 'calls.jsonl');
  const env = cleanEnv({ VAULT_BENCH_CLAUDE: fake, FAKE_LOG: log });
  const recheck = (...args) => spawnSync(process.execPath, [v.at('bench', 'recheck.mjs'), ...args], { env, encoding: 'utf8', cwd: v.root });
  const rows = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const calls = () => rows().map(r => r.model);
  return { v, recheck, calls, rows, out: path.join(v.root, '.claude', 'evals', 'pilot') };
}

test('a run marks as known the pages whose probes the model answers right on both runs, and apply writes known_by to just those', t => {
  const { v, recheck, calls, rows, out } = rig(t);
  const r = recheck('run', '--vault', v.root, '--out', out, '--sample', '4', '--batch', '2', '--budget', '1');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const result = JSON.parse(fs.readFileSync(path.join(out, 'known.json'), 'utf8'));
  assert.equal(result.model, MODEL);
  assert.equal(result.population.pages, 5, 'the pool counts the short page too, which the sample skips');
  const by = Object.fromEntries(result.pages.map(p => [p.key, p]));
  assert.deepEqual(Object.keys(by).sort(), ['glim/zq-bare', 'glim/zq-known-a', 'glim/zq-known-b', 'glim/zq-plain']);
  assert.deepEqual([by['glim/zq-known-a'].known, by['glim/zq-known-b'].known, by['glim/zq-plain'].known], [true, true, false]);
  assert.equal(by['glim/zq-bare'].state, 'unprobed', 'a page the writer found nothing to ask of stays delivered');
  assert.equal(result.known, 2);
  assert.equal(result.graded, 3);
  assert.deepEqual([...new Set(calls())].sort(), [MODEL, 'sonnet'], 'the answers come from the model, the writer and grader from the cheaper one');

  assert.equal(rows().every(c => c.capped), true, 'every call is capped, since the budget is checked only between calls');
  assert.equal(rows().every(c => c.bare), true, 'no call has tools or connectors, or the model could read the pages it is asked about');
  const before = calls().length;
  const again = recheck('run', '--vault', v.root, '--out', out, '--sample', '4', '--batch', '2', '--budget', '1');
  assert.equal(again.status, 0, again.stderr);
  assert.equal(calls().length, before, 'a second run of the same folder asks for nothing it already has');

  fs.appendFileSync(v.at('wiki', 'glim', 'code', 'zq-known-b.md'), 'A new line the probe never saw.\n');
  const applied = recheck('apply', path.join(out, 'known.json'));
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stdout, /marked glim\/zq-known-a known_by claude-opus-5-5/);
  assert.match(applied.stdout, /skipped glim\/zq-known-b: its text changed since the probe/);
  assert.match(v.read('wiki/glim/code/zq-known-a.md'), /^known_by: claude-opus-5-5$/m);
  assert.doesNotMatch(v.read('wiki/glim/code/zq-known-b.md'), /known_by/);
  assert.doesNotMatch(v.read('wiki/glim/code/zq-plain.md'), /known_by/);
});

test('a run stops starting calls once its budget is spent, counting what the folder spent before', t => {
  const { v, recheck, calls, out } = rig(t);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'spend.json'), JSON.stringify({ earlier: 5 }));
  const r = recheck('run', '--vault', v.root, '--out', out, '--sample', '4', '--budget', '3');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(calls().length, 0);
  assert.match(r.stdout, /budget \$3\.00 reached/);
});
