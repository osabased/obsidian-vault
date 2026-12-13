import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, cleanEnv } from './fixture.mjs';

// Answers GOOD on the on arm, GOOD on the raw arm's first run only, and plainly on the off arm; grades a GOOD response 1
// on every item. Logs each call's prompt and arm.
const FAKE_CLAUDE = `import fs from 'node:fs';
const args = process.argv.slice(2);
let prompt = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) prompt += c;
let text, kind;
if (prompt.includes('Answer key, in order:')) {
  kind = 'grade';
  const id = /^Task (\\S+) \\(/m.exec(prompt)[1];
  const items = prompt.split('Answer key, in order:\\n')[1].split('\\n\\n')[0].split('\\n').length;
  const responses = [...prompt.matchAll(/--- Response (R\\d+) ---\\n([\\s\\S]*?)(?=\\n\\n---)/g)];
  text = responses.map(([, label, r]) => JSON.stringify({ task: id, label, items: Array(items).fill(r.includes('GOOD') ? 1 : 0), outside_penalty: 0 })).join('\\n');
} else {
  kind = args.includes('--plugin-dir') ? 'on' : args.includes('--add-dir') ? 'raw' : 'off';
  const seen = fs.readFileSync(process.env.FAKE_LOG, 'utf8').split('\\n').filter(l => l.includes('"kind":"raw"')).length;
  text = kind === 'on' || (kind === 'raw' && seen < 2) ? 'local fx = {} -- a GOOD build' : 'local fx = {} -- a plain build';
}
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ kind, prompt }) + '\\n');
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', result: text, total_cost_usd: 0.01, usage: { input_tokens: 100 } }));
`;

const SUFFIX = 'Give the whole build in your reply, in under ~150 lines.';
const SET = {
  meta: { name: 's', suffix: SUFFIX },
  tasks: [
    { id: 'bld-one', category: 'vfx', points: 6, prompt: 'Make a slash effect.', answer_key: [{ text: 'Uses an emitter.', exact: String.raw`\bfx\b` }, 'Cleans up.'] },
    { id: 'bld-two', category: 'design', points: 6, prompt: 'Design a reward loop.', answer_key: ['Has a core loop.', 'Has a schedule.', 'Avoids burnout.'] },
  ],
};

function rig(t, set = SET) {
  const v = makeVault(t);
  for (const f of ['run.mjs', 'turn.mjs', 'call.mjs', 'grading.md']) v.write(`bench/${f}`, fs.readFileSync(path.join(import.meta.dirname, '..', 'bench', f), 'utf8'));
  v.write('bench/sets/s.json', JSON.stringify(set));
  const bench = makeVault(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-bench-build-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sources = path.join(dir, 'sources');
  fs.mkdirSync(path.join(sources, 'refs'), { recursive: true });
  fs.writeFileSync(path.join(sources, 'refs', 'docs.md'), 'ParticleEmitter docs.');
  fs.writeFileSync(path.join(dir, 'claude.mjs'), FAKE_CLAUDE);
  const log = path.join(dir, 'calls.jsonl');
  fs.writeFileSync(log, '');
  const env = cleanEnv({ VAULT_BENCH_CLAUDE: path.join(dir, 'claude.mjs'), FAKE_LOG: log });
  const run = (...args) => spawnSync(process.execPath, [v.at('bench', 'run.mjs'), ...args], { env, encoding: 'utf8' });
  const calls = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  return { v, bench, sources, run, calls };
}

test('a build set runs end to end on the three arms: answer, blind, grade, report and lifts, with its own prompt suffix', t => {
  const { v, bench, sources, run, calls } = rig(t);
  // One job at a time, so the fake's first two raw calls, the good ones, are run 1's two tasks.
  const a = run('answer', 's', '--arms', 'on,raw,off', '--vault', bench.root, '--sources', sources, '--runs', '3', '--jobs', '1', '--budget', '5');
  assert.equal(a.status, 0, a.stderr);
  const answers = calls().filter(c => c.kind !== 'grade');
  assert.equal(answers.length, 18, 'two tasks, three arms, three runs');
  for (const c of answers) assert.ok(c.prompt.endsWith(`\n\n${SUFFIX}`), `the set's suffix ends every prompt: ${c.prompt}`);
  assert.equal(answers.some(c => c.prompt.includes('under ~200 words')), false, 'the question suffix is gone');

  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const g = run('grade', 's', '--graders', '1', '--budget', '5');
  assert.equal(g.status, 0, g.stderr);
  const report = v.run('bench.mjs', ['report', 's']);
  assert.equal(report.code, 0, report.stderr);
  assert.match(report.stdout, /\bon\b/);

  const l = run('lifts', 's');
  assert.equal(l.status, 0, l.stderr);
  const out = JSON.parse(l.stdout.trim().split('\n').at(-1));
  // on scores every point; raw one run in three, but the exact item matches every build; off the exact item alone.
  assert.equal(out['on-off'].mean > 0, true, JSON.stringify(out));
  assert.equal(out['on-raw'].mean > 0, true, JSON.stringify(out));
  const aa = run('lifts', 's', '--aa', 'raw');
  assert.equal(aa.status, 0, aa.stderr);
  assert.equal(JSON.parse(aa.stdout.trim().split('\n').at(-1))['raw-aa'].mean > 0, true, 'the raw arm differs from itself across runs');
});

test('a set with no suffix keeps the question suffix, and one whose suffix is not a string is refused before any call', t => {
  const plain = rig(t, { ...SET, meta: { name: 's' } });
  assert.equal(plain.run('answer', 's', '--arms', 'off', '--runs', '1', '--budget', '1').status, 0);
  assert.ok(plain.calls().every(c => c.prompt.includes('under ~200 words')));

  const bad = rig(t, { ...SET, meta: { name: 's', suffix: 7 } });
  const r = bad.run('answer', 's', '--arms', 'off', '--runs', '1', '--budget', '1');
  assert.equal(r.status, 2);
  assert.match(r.stderr, /meta\.suffix/);
  assert.equal(bad.calls().length, 0);
});
