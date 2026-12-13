import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { makeVault, cleanEnv, pageNote as page } from './fixture.mjs';
import { parse } from '../tools/lib/frontmatter.mjs';

// A stand-in for claude. The writer's task names the page's slug; a work call writes src/out.lua, holding APPLIED when
// the page is in its prompt (the given arm, except for a slug with "invalid") or its slug holds "applied"; the grader
// scores every item 1 when the files it is shown hold APPLIED. A slug with "leaky" gets a task holding its own term.
// Each call costs FAKE_COST, or its whole --max-budget-usd when that is unset, the most a real call may spend.
const FAKE_CLAUDE = `import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
let prompt = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) prompt += c;
const opt = name => args[args.indexOf(name) + 1];
let text, kind;
if (prompt.startsWith('You turn a reference page')) {
  kind = 'writer';
  const slug = /=== PAGE \\S+\\/(\\S+) ===/.exec(prompt)[1];
  text = JSON.stringify({ claim: 'c', task: 'Build the widget for ' + slug + (slug.includes('leaky') ? ' with ZQTERM.' : '.'), files: { 'src/main.lua': 'return {}' }, check: ['writes it'], terms: ['ZQTERM', 'ZQOTHER'] });
} else if (prompt.startsWith('You grade whether')) {
  kind = 'grader';
  const files = prompt.split('Files the developer wrote or changed:')[1].split("The developer's reply:")[0];
  text = JSON.stringify({ items: [files.includes('APPLIED') ? 1 : 0], notes: 'n' });
} else {
  kind = 'work';
  const slug = /widget for (\\S+?)[ .]/.exec(prompt)[1];
  const given = prompt.startsWith("A note from this project's knowledge base:");
  fs.writeFileSync(path.join(process.cwd(), 'src', 'out.lua'), (given && !slug.includes('invalid')) || slug.includes('applied') ? 'APPLIED' : 'plain');
  text = 'Done.';
}
const cost = Number(process.env.FAKE_COST || opt('--max-budget-usd'));
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ kind, model: opt('--model'), cap: args.includes('--max-budget-usd') ? Number(opt('--max-budget-usd')) : null, tools: opt('--tools'), cwd: process.cwd(), cost }) + '\\n');
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', result: text, total_cost_usd: cost }));
`;

const MODEL = 'claude-opus-5-5';
const SLUGS = { 'zq-applied-a': true, 'zq-plain': true, 'zq-invalid': true, 'zq-leaky': true, 'zq-applied-control': false };

function rig(t, cost) {
  const v = makeVault(t);
  for (const f of ['at-work.mjs', 'turn.mjs', 'run.mjs', 'grading.md', 'recheck.mjs']) v.write(`bench/${f}`, fs.readFileSync(path.join(import.meta.dirname, '..', 'bench', f), 'utf8'));
  const pages = Object.entries(SLUGS).map(([slug, known]) => {
    const text = page({ kind: 'concept', keywords: [slug], body: [`What ${slug} says.`] });
    v.write(`wiki/glim/code/${slug}.md`, text);
    return { key: `glim/${slug}`, known, state: 'graded', hash: crypto.createHash('sha1').update(parse(text).body).digest('hex') };
  });
  const known = path.join(v.root, '.claude', 'evals', 'recheck', 'known.json');
  fs.mkdirSync(path.dirname(known), { recursive: true });
  fs.writeFileSync(known, JSON.stringify({ model: MODEL, pages }));
  const fake = path.join(v.root, 'fake-claude.mjs');
  fs.writeFileSync(fake, FAKE_CLAUDE);
  const log = path.join(v.root, 'calls.jsonl');
  const env = cleanEnv({ VAULT_BENCH_CLAUDE: fake, FAKE_LOG: log, FAKE_COST: cost ?? '' });
  const out = path.join(v.root, '.claude', 'evals', 'recheck', 'at-work');
  const node = (script, ...args) => spawnSync(process.execPath, [v.at('bench', script), ...args], { env, encoding: 'utf8', cwd: v.root });
  const atWork = (...args) => node('at-work.mjs', 'run', '--vault', v.root, '--known', known, '--out', out, '--pages', Object.keys(SLUGS).map(s => `glim/${s}`).join(','), ...args);
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  return { v, node, atWork, calls, out };
}

test('used.json holds only the recalled pages the off arm applied on both runs, and apply marks just those', t => {
  const { v, node, atWork, calls, out } = rig(t, '0.01');
  const r = atWork('--budget', '5');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const result = JSON.parse(fs.readFileSync(path.join(out, 'at-work.json'), 'utf8'));
  const verdict = Object.fromEntries(result.pages.map(p => [p.key.split('/')[1], p.verdict]));
  assert.deepEqual(verdict, { 'zq-applied-a': 'applied', 'zq-plain': 'not applied', 'zq-invalid': 'invalid', 'zq-leaky': 'leaked', 'zq-applied-control': 'applied' });
  const used = JSON.parse(fs.readFileSync(path.join(out, 'used.json'), 'utf8'));
  assert.deepEqual(used.pages.map(p => p.key), ['glim/zq-applied-a'], 'a control the off arm applies is reported but never used, as it was not recalled');

  const work = calls().filter(c => c.kind === 'work');
  assert.equal(work.length, 3 + 3 + 1 + 3, 'an invalid task stops after its given run, and a leaked one runs nothing');
  assert.equal(work.every(c => c.model === MODEL && c.tools === 'Read,Write,Edit,Glob,Grep' && !path.resolve(c.cwd).startsWith(path.resolve(v.root))), true);
  assert.equal(calls().every(c => c.cap > 0), true, 'every call is capped');

  const before = calls().length;
  assert.equal(atWork('--budget', '5').status, 0);
  assert.equal(calls().length, before, 'a second run of the same folder asks for nothing it already has');

  const applied = node('recheck.mjs', 'apply', path.join(out, 'used.json'));
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(v.read('wiki/glim/code/zq-applied-a.md'), /^known_by: claude-opus-5-5$/m);
  for (const slug of ['zq-plain', 'zq-applied-control', 'zq-invalid']) assert.doesNotMatch(v.read(`wiki/glim/code/${slug}.md`), /known_by/);
});

test('a run never spends past its budget when every call spends its whole cap, counting what the folder spent before', t => {
  const { atWork, calls, out } = rig(t);
  const r = atWork('--budget', '1');
  assert.equal(r.status, 1, 'a run the budget stopped is unfinished');
  assert.match(r.stdout, /budget \$1\.00: .* were not started/);
  const spent = Object.values(JSON.parse(fs.readFileSync(path.join(out, 'spend.json'), 'utf8'))).reduce((s, x) => s + x, 0);
  assert.ok(spent <= 1 + 1e-9, `spent ${spent}`);
  assert.ok(calls().reduce((s, c) => s + c.cost, 0) <= 1 + 1e-9);
  assert.ok(calls().length > 0);

  const before = calls().length;
  assert.equal(atWork('--budget', '1').status, 1);
  assert.equal(calls().length, before, 'a rerun at the same budget starts no call, since the earlier spend counts');
});
