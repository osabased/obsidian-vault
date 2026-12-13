import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, spawn } from 'node:child_process';
import { makeVault, cleanEnv, pageNote as page, prompt, sessionId, lintFound } from './fixture.mjs';

// A stand-in for claude: the writer gets two probes a page, the model answers GOOD to a question about a page whose slug
// holds "known" and plainly to the rest, and the grader scores each numbered answer 1 where it says GOOD. It logs each
// call. FAKE_COST sets a call's cost, FAKE_SLEEP delays it, and FAKE_FAIL_ONCE names a text whose first call fails.
const FAKE_CLAUDE = `import fs from 'node:fs';
const args = process.argv.slice(2);
let prompt = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) prompt += c;
const model = args[args.indexOf('--model') + 1];
const cost = Number(process.env.FAKE_COST ?? 0.01);
const kind = prompt.includes('Answer key, in order:') ? 'grade' : prompt.includes('You write quiz questions') ? 'writer' : 'answer';
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ model, kind, cost, bare: args.includes('--tools'), capped: args.includes('--max-budget-usd'), maxOutput: process.env.CLAUDE_CODE_MAX_OUTPUT_TOKENS }) + '\\n');
if (process.env.FAKE_SLEEP) await new Promise(r => setTimeout(r, Number(process.env.FAKE_SLEEP)));
const failOn = process.env.FAKE_FAIL_ONCE;
if (failOn && prompt.includes(failOn) && !fs.existsSync(process.env.FAKE_LOG + '.failed')) {
  fs.writeFileSync(process.env.FAKE_LOG + '.failed', '1');
  console.log(JSON.stringify({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'overloaded', total_cost_usd: cost }));
  process.exit(1);
}
let text;
if (kind === 'grade') {
  const id = /^Task (\\S+) \\(/m.exec(prompt)[1];
  const items = prompt.split('Answer key, in order:\\n')[1].split('\\n\\n')[0].split('\\n').length;
  text = [...prompt.matchAll(/--- Response (R\\d+) ---\\n([\\s\\S]*?)(?=\\n\\n---)/g)].map(([, label, r]) => {
    const lines = r.split('\\n');
    const score = i => (lines.find(l => l.startsWith(i + 1 + '. '))?.includes('GOOD') ? 1 : 0);
    return JSON.stringify({ task: id, label, items: Array.from({ length: items }, (_, i) => score(i)), outside_penalty: 0 });
  }).join('\\n');
} else if (kind === 'writer') {
  const keys = [...prompt.matchAll(/^=== PAGE (\\S+) ===/gm)].map(m => m[1]);
  text = JSON.stringify(Object.fromEntries(keys.map(k => [k, k.endsWith('zq-bare') ? [] : [1, 2].map(n => ({ q: 'Fact ' + n + ' of ' + k + '?', a: 'Key ' + n }))])));
} else {
  const body = prompt.split('\\n\\n')[0];
  text = body.split('\\n').map(l => l.replace(/^(\\d+)\\. .*of (\\S+)\\?$/, (_, n, k) => n + '. ' + (k.includes('known') ? 'GOOD' : 'plain'))).join('\\n');
}
// At an account's usage limit claude reports success with the limit notice as its reply, at no cost and no tokens.
if (fs.existsSync(process.env.FAKE_LOG + '.limit') && kind === 'answer') {
  console.log(JSON.stringify({ type: 'result', subtype: 'success', result: "You've hit your monthly spend limit", total_cost_usd: 0 }));
  process.exit(0);
}
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', result: text, total_cost_usd: cost, duration_ms: 2000, usage: { input_tokens: 100 } }));
`;

const long = ['A fact. '.repeat(200)];
const MODEL = 'claude-opus-5-5';

function rig(t, extraEnv = {}) {
  const v = makeVault(t);
  for (const f of ['run.mjs', 'turn.mjs', 'call.mjs', 'grading.md', 'recheck.mjs']) v.write(`bench/${f}`, fs.readFileSync(path.join(import.meta.dirname, '..', 'bench', f), 'utf8'));
  for (const slug of ['zq-known-a', 'zq-known-b', 'zq-plain', 'zq-bare']) v.write(`wiki/glim/code/${slug}.md`, page({ kind: 'concept', keywords: [slug], body: long }));
  v.write('wiki/glim/code/zq-short.md', page({ kind: 'concept', body: ['Short.'] }));
  const fake = path.join(v.root, 'fake-claude.mjs');
  fs.writeFileSync(fake, FAKE_CLAUDE);
  const log = path.join(v.root, 'calls.jsonl');
  const env = cleanEnv({ VAULT_BENCH_CLAUDE: fake, FAKE_LOG: log, ...extraEnv });
  const recheck = (...args) => spawnSync(process.execPath, [v.at('bench', 'recheck.mjs'), ...args], { env, encoding: 'utf8', cwd: v.root });
  const rows = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  const calls = () => rows().map(r => r.model);
  return { v, env, recheck, calls, rows, log, out: path.join(v.root, '.claude', 'evals', 'pilot') };
}
const knownOf = out => JSON.parse(fs.readFileSync(path.join(out, 'known.json'), 'utf8'));
const realSpend = rows => rows.reduce((s, x) => s + x.cost, 0);

test('a run marks as known the pages whose probes the model answers right on both runs, and apply writes known_by to just those', async t => {
  const { v, recheck, calls, rows, out } = rig(t);
  // A TL;DR block as the build writes one, which the hash leaves out, as most real pages have.
  const tldr = ['<!-- tldr:start -->', '> [!tldr] TL;DR', '> - One.', '> - Two.', '> - Three.', '>', '> Cost: TL;DR 20 · whole page 400. Read more: Facts', '<!-- tldr:end -->', ''];
  v.write('wiki/glim/code/zq-known-a.md', page({ kind: 'concept', keywords: ['zq-known-a'], body: [...tldr, ...long] }));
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

  assert.equal(rows().every(c => c.capped && c.maxOutput === '4000'), true, 'every call is capped and its output limited, since the budget is checked only between requests');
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
  assert.match(v.read('wiki/glim/code/zq-known-a.md'), /^known_hash: '?[0-9a-f]{16}'?$/m, 'the mark keeps the hash of the text the probes ran on');
  assert.doesNotMatch(v.read('wiki/glim/code/zq-known-b.md'), /known_by/);
  assert.doesNotMatch(v.read('wiki/glim/code/zq-plain.md'), /known_by/);
  const stale = async () => (await lintFound(v, /changed since/)).map(f => f.file);
  assert.deepEqual(await stale(), [], 'the hash apply writes, past the TL;DR, is the one lint and the hooks compute');
  fs.appendFileSync(v.at('wiki', 'glim', 'code', 'zq-known-a.md'), 'A line added after the check.\n');
  assert.deepEqual(await stale(), ['wiki/glim/code/zq-known-a.md']);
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

test('a reply that ran no model, as at a usage limit, is saved as no answer and stops the run, which a rerun finishes', t => {
  const { v, recheck, calls, log, out } = rig(t);
  fs.writeFileSync(log + '.limit', '');
  const r = recheck('run', '--vault', v.root, '--out', out, '--sample', '4', '--batch', '2', '--budget', '1');
  assert.equal(r.status, 1, r.stderr + r.stdout);
  assert.match(r.stderr, /stopped: .*usage limit.*monthly spend limit/);
  const answers = path.join(out, 'runs', 'answers');
  for (const f of ['off_r1.json', 'off_r2.json']) {
    const file = path.join(answers, f);
    assert.deepEqual(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}, {}, `${f} saves no reply`);
  }
  assert.ok(calls().filter(m => m === MODEL).length <= 2, 'no call starts after the first such reply, beside the one already running');
  assert.equal(fs.existsSync(path.join(out, 'known.json')), false, 'no grade or verdict follows');

  fs.rmSync(log + '.limit');
  const again = recheck('run', '--vault', v.root, '--out', out, '--sample', '4', '--batch', '2', '--budget', '1');
  assert.equal(again.status, 0, again.stderr + again.stdout);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'known.json'), 'utf8')).known, 2);
});

test('a cached answer counts only for its model and the page text it was asked about, wherever --out is', t => {
  const { v, recheck, rows, out } = rig(t);
  const run = (dir, ...more) => recheck('run', '--vault', v.root, '--out', dir, '--sample', '4', '--batch', '2', '--budget', '1', ...more);
  assert.equal(run(out).status, 0);
  const again = run(out, '--model', 'claude-opus-6');
  assert.equal(again.status, 0, again.stderr);
  assert.equal(rows().filter(r => r.model === 'claude-opus-6' && r.kind === 'answer').length, 4, 'a new --model in the same folder is asked every probe again');
  assert.equal(knownOf(out).model, 'claude-opus-6');

  const before = rows().length;
  v.write('wiki/glim/code/zq-known-a.md', page({ kind: 'concept', keywords: ['zq-known-a'], body: ['A different claim nobody asked about. '.repeat(60)] }));
  const out2 = path.join(v.root, '.claude', 'evals', 'second', 'pilot');
  assert.equal(run(out2).status, 0);
  assert.ok(rows().slice(before).some(r => r.kind === 'writer'), 'another folder of the same name asks about the edited text afresh');
  assert.ok(fs.existsSync(path.join(out2, 'runs', 'answers')), 'a run keeps its run files inside --out');
});

test('a writer call that fails once leaves each page its own grades on the rerun', t => {
  const { v, recheck, out } = rig(t, { FAKE_FAIL_ONCE: '=== PAGE glim/zq-plain ===' });
  const pages = 'glim/zq-plain,glim/zq-bare,glim/zq-known-a,glim/zq-known-b';
  recheck('run', '--vault', v.root, '--out', out, '--pages', pages, '--batch', '2', '--budget', '1');
  const second = recheck('run', '--vault', v.root, '--out', out, '--pages', pages, '--batch', '2', '--budget', '1');
  assert.equal(second.status, 0, second.stderr);
  const by = Object.fromEntries(knownOf(out).pages.map(p => [p.key, p.known]));
  assert.deepEqual([by['glim/zq-plain'], by['glim/zq-known-a'], by['glim/zq-known-b']], [false, true, true]);
});

test('a run never spends past --budget, however many calls run at once, and counts a call it was killed during at its cap', async t => {
  const cheap = rig(t, { FAKE_COST: '0.2' });
  for (let i = 0; i < 8; i++) cheap.v.write(`wiki/glim/code/zq-more-${i}.md`, page({ kind: 'concept', body: long }));
  cheap.recheck('run', '--vault', cheap.v.root, '--out', cheap.out, '--sample', '12', '--batch', '1', '--budget', '0.5', '--jobs', '10');
  assert.ok(realSpend(cheap.rows()) <= 0.5, `spent ${realSpend(cheap.rows())} of 0.5`);

  const slow = rig(t, { FAKE_COST: '0.2', FAKE_SLEEP: '3000' });
  const child = spawn(process.execPath, [slow.v.at('bench', 'recheck.mjs'), 'run', '--vault', slow.v.root, '--out', slow.out, '--sample', '4', '--batch', '1', '--budget', '1', '--jobs', '2'], { env: slow.env, cwd: slow.v.root, stdio: 'ignore' });
  for (let i = 0; i < 100 && slow.rows().length < 1; i++) await new Promise(r => setTimeout(r, 100));
  child.kill();
  await new Promise(r => setTimeout(r, 4000));
  delete slow.env.FAKE_SLEEP;
  slow.recheck('run', '--vault', slow.v.root, '--out', slow.out, '--sample', '4', '--batch', '1', '--budget', '1', '--jobs', '2');
  assert.ok(knownOf(slow.out).spent >= realSpend(slow.rows()) - 1e-9, `counted ${knownOf(slow.out).spent}, spent ${realSpend(slow.rows())}`);
});

test('a call that runs past its time is killed and charged its cap', t => {
  const { v, env, log } = rig(t, { FAKE_SLEEP: '20000' });
  const set = path.join(v.root, 'slow-set.json');
  fs.writeFileSync(set, JSON.stringify({ meta: { name: 'slow', bare: true, callBudget: 0.3, callSeconds: 1 }, tasks: [{ id: 't1', points: 1, answer_key: ['-'], prompt: 'Say hi.' }] }));
  const dir = path.join(v.root, 'slow-run');
  const began = Date.now();
  const r = spawnSync(process.execPath, [v.at('bench', 'run.mjs'), 'answer', set, '--arms', 'off', '--runs', '1', '--dir', dir], { env, encoding: 'utf8', cwd: v.root });
  assert.ok(Date.now() - began < 15000, 'the call was not left to sleep out its 20 seconds');
  assert.match(r.stderr, /ran past 1s and was killed/);
  const ended = fs.readFileSync(path.join(dir, 'spend.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).find(x => 'cost' in x);
  assert.equal(ended.cost, 0.3);
  assert.ok(fs.existsSync(log));
});

test('--pages refuses a page longer than the probes cover', t => {
  const { v, recheck, out } = rig(t);
  v.write('wiki/glim/code/zq-known-big.md', page({ kind: 'concept', body: ['A fact. '.repeat(1500), '## Late section', 'The late claim nobody probed. '.repeat(800)] }));
  const r = recheck('run', '--vault', v.root, '--out', out, '--pages', 'glim/zq-known-big,glim/zq-known-a', '--batch', '2', '--budget', '1');
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /glim\/zq-known-big \(\d+ characters\) is over 12000 characters/);
  assert.equal(fs.existsSync(path.join(out, 'writer-set.json')), false);
});

test('apply takes a used.json from the at-work pass and marks its pages applied_by, with the hash', t => {
  const { v, recheck, out } = rig(t);
  assert.equal(recheck('run', '--vault', v.root, '--out', out, '--sample', '4', '--batch', '2', '--budget', '1').status, 0);
  const known = knownOf(out);
  const used = path.join(v.root, '.claude', 'evals', 'at-work', 'used.json');
  fs.mkdirSync(path.dirname(used), { recursive: true });
  fs.writeFileSync(used, JSON.stringify({ model: MODEL, pages: known.pages.filter(p => p.key === 'glim/zq-plain').map(p => ({ key: p.key, kind: p.kind, hash: p.hash, known: true })) }));
  const r = recheck('apply', used);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /marked glim\/zq-plain applied_by claude-opus-5-5/);
  const text = v.read('wiki/glim/code/zq-plain.md');
  assert.match(text, /^applied_by: claude-opus-5-5$/m);
  assert.match(text, /^applied_hash: /m);
  assert.doesNotMatch(text, /known_by/);
  const sid = sessionId();
  const transcript = v.transcript(sid, [{ type: 'assistant', message: { model: MODEL, content: [] } }]);
  assert.doesNotMatch(JSON.stringify(prompt(v, sid, 'how does zq-plain work', { transcript })), /glim\/zq-plain/, 'a session on the model is no longer pointed to it');
  assert.match(JSON.stringify(prompt(v, sessionId(), 'how does zq-plain work')), /glim\/zq-plain/, 'one whose model is unknown still is');
});
