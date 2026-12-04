import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, pageNote as page } from './fixture.mjs';

const SET = {
  meta: { categories: ['recent', 'gotcha'] },
  tasks: [
    { id: 'T1', category: 'recent', points: 2, prompt: 'What is the upload size limit?', answer_key: [{ text: 'The limit is 25 MB.', exact: String.raw`\b25 ?MB\b` }, 'It applies per file.'] },
    { id: 'T2', category: 'gotcha', points: 4, prompt: 'How long does a session token last?', answer_key: ['It lasts one hour.', 'Refresh it before then.'] },
  ],
};

const setup = (t, { set = SET, answers = {} } = {}) => {
  const v = makeVault(t);
  v.write('bench/sets/s.json', JSON.stringify(set));
  for (const [run, a] of Object.entries(answers)) v.write(`bench/runs/s/${run}.json`, JSON.stringify(a));
  return v;
};
const json = (v, rel) => JSON.parse(v.read(rel));
const grades = (v, g, rows) => v.write(`bench/runs/s/grade_${g}.jsonl`, rows.map(r => JSON.stringify(r)).join('\n'));
const lastLine = out => JSON.parse(out.trim().split('\n').at(-1));

test('blind shuffles the runs the same way for the same set, and graders see no run names', t => {
  const answers = Object.fromEntries(['on_r1', 'on_r2', 'off_r1', 'off_r2'].map(r => [r, { T1: `${r} one`, T2: `${r} two` }]));
  const keys = [0, 1].map(() => {
    const v = setup(t, { answers });
    const r = v.run('bench.mjs', ['blind', 's']);
    assert.equal(r.code, 0, r.stderr);
    const blind = v.read('bench/runs/s/blind.json');
    for (const run of Object.keys(answers)) assert.doesNotMatch(blind.replace(/"[^"]*_r\d one"|"[^"]*_r\d two"/g, ''), new RegExp(run));
    return json(v, 'bench/runs/s/_key.json');
  });
  assert.deepEqual(keys[0], keys[1]);
  assert.deepEqual(Object.keys(keys[0].T1), ['R1', 'R2', 'R3', 'R4']);
  assert.notDeepEqual(Object.values(keys[0].T1), ['off_r1', 'off_r2', 'on_r1', 'on_r2'], 'a shuffle that keeps the sorted order hides nothing');
});

test('blind strips each identifying form and lists what it removed apart from what graders see', t => {
  const text = [
    'According to my notes, the limit is 25 MB.',
    'See [[upload-limits|Upload limits]] and [[glim/token-life]].',
    'It is in wiki/glim/code/upload.md and glim/upload-limits.',
    'I called mcp__plugin_obsidian-vault_vault__search and the `search` tool.',
    'The vault plugin (obsidian-vault) and vault-lookup said so.',
  ].join(' ');
  const v = setup(t, { answers: { on_r1: { T1: text, T2: 'plain' } } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const [t1] = json(v, 'bench/runs/s/blind.json');
  const shown = t1.responses.R1;
  for (const gone of [/notes/i, /\[\[/, /wiki\//, /glim\//, /mcp__/, /`search`/, /vault/i, /plugin/i]) assert.doesNotMatch(shown, gone);
  assert.match(shown, /the limit is 25 MB/);
  assert.match(shown, /Upload limits/);
  assert.match(shown, /token-life/);
  const flags = json(v, 'bench/runs/s/_flags.json');
  assert.deepEqual(Object.keys(flags), ['T1']);
  for (const kind of ['notes phrase', 'link', 'path', 'note key', 'tool call', 'tool name', 'plugin name', 'vault', 'plugin', 'lookup agent']) {
    assert.ok(flags.T1.R1.some(f => f.startsWith(`${kind}: `)), `no ${kind} flagged: ${flags.T1.R1.join(' | ')}`);
  }
  assert.doesNotMatch(JSON.stringify(t1), /_flags|stripped/);
});

test('blind leaves a stripped answer readable: a noun stands in for the vault, and code keeps its indentation', t => {
  const text = 'The vault doesn\'t say which.\n```lua\nif ok then\n    grant()\nend\n```';
  const v = setup(t, { answers: { on_r1: { T1: text, T2: 'plain' } } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = json(v, 'bench/runs/s/blind.json')[0].responses.R1;
  assert.match(shown, /^The source doesn't say which\./);
  assert.match(shown, /\n {4}grant\(\)\n/);
});

test('report takes the median grader, grades exact items by regex, caps the outside penalty and counts -1 items', t => {
  const v = setup(t, { answers: { on_r1: { T1: 'It is 25 MB per file.', T2: 'One hour.' }, off_r1: { T1: 'It is 10 MB.', T2: 'A day.' } } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const key = json(v, 'bench/runs/s/_key.json');
  const label = (task, run) => Object.entries(key[task]).find(([, r]) => r === run)[0];
  // The graders give the exact item a wrong score on purpose: the regex overrides it.
  const row = (task, run, items, outside = 0) => ({ task, label: label(task, run), items, outside_penalty: outside, task_score: 99, flag: null, note: '' });
  grades(v, 'a', [row('T1', 'on_r1', [0, 1]), row('T2', 'on_r1', [1, 0.5]), row('T1', 'off_r1', [1, -1]), row('T2', 'off_r1', [-1, 0], 5)]);
  grades(v, 'b', [row('T1', 'on_r1', [0, 1]), row('T2', 'on_r1', [1, 1]), row('T1', 'off_r1', [1, -1]), row('T2', 'off_r1', [-1, 0], 1)]);
  grades(v, 'c', [row('T1', 'on_r1', [0, 0.5]), row('T2', 'on_r1', [1, 1]), row('T1', 'off_r1', [1, -1]), row('T2', 'off_r1', [-1, -1])]);
  v.write('bench/runs/s/usage.json', JSON.stringify({ on_r1: { seconds: 30, tokens: 12000 }, off_r1: { seconds: 20, tokens: 8000 } }));
  const r = v.run('bench.mjs', ['report', 's']);
  assert.equal(r.code, 0, r.stderr);
  // on: T1 items [1 (regex), 1|1|0.5] -> 2, 2, 1.5 -> median 2; T2 [1,0.5|1|1] -> 3, 4, 4 -> 4. Total 6 of 6.
  // off: T1 [0 (regex), -1] -> -1 each; T2 [-1,0] - 2 (capped) -> -4 floor, -3, then [-1,-1] -> -4: median -4. Total -5.
  assert.match(r.stdout, /\| off \| -5\.0 \/ 6 \(±0\.0\) \| -100--50% \| -83\.3% \| 2\.0 \| 1 \| 20 s \| 8k \|/);
  assert.match(r.stdout, /\| on \| 6\.0 \/ 6 \(±0\.0\) \| 100-100% \| 100\.0% \| 0\.0 \| 1 \| 30 s \| 12k \|/);
  assert.match(r.stdout, /\| gotcha \| -4\.0\/4 \| 4\.0\/4 \|/);
  assert.match(r.stdout, /\| recent \| -1\.0\/2 \| 2\.0\/2 \|/);
  // Pairs per run and task, as a share of points: on T1 0,.25,.25; on T2 .25,0,.25; off T1 0,0,0; off T2 .25,0,.25.
  assert.match(r.stdout, /graders differ by 12\.5% of task points/);
  assert.equal(v.read('bench/runs/s/report.md').trim(), r.stdout.trim());
});

test('the report is the same on every run, and its spread is across runs', t => {
  const answers = { on_r1: { T1: 'x', T2: 'x' }, on_r2: { T1: 'x', T2: 'x' } };
  const v = setup(t, { answers });
  v.run('bench.mjs', ['blind', 's']);
  const key = json(v, 'bench/runs/s/_key.json');
  const label = (task, run) => Object.entries(key[task]).find(([, r]) => r === run)[0];
  grades(v, 'a', [
    { task: 'T1', label: label('T1', 'on_r1'), items: [0, 1] }, { task: 'T1', label: label('T1', 'on_r2'), items: [0, 1] },
    { task: 'T2', label: label('T2', 'on_r1'), items: [1, 1] }, { task: 'T2', label: label('T2', 'on_r2'), items: [0, 0] },
  ]);
  const first = v.run('bench.mjs', ['report', 's']).stdout;
  assert.equal(v.run('bench.mjs', ['report', 's']).stdout, first);
  // Per task: T1 0.5, T2 0.5, so every resample's mean is 0.5; the totals differ by run, 1+4 and 1+0.
  assert.match(first, /\| on \| 3\.0 \/ 6 \(±2\.0\) \| 50-50% \|/);
});

test('the outside penalty is capped at 2 and a task score is floored at minus its points', t => {
  const v = setup(t, { answers: { on_r1: { T1: 'x', T2: 'x' } } });
  v.run('bench.mjs', ['blind', 's']);
  // T1: the exact item misses, then 2 x mean(0, -1) = -1, less 2 = -3, floored at -2. T2: 4 x 1 = 4, less 5 capped at 2.
  grades(v, 'a', [{ task: 'T1', label: 'R1', items: [0, -1], outside_penalty: 2 }, { task: 'T2', label: 'R1', items: [1, 1], outside_penalty: 5 }]);
  const out = v.run('bench.mjs', ['report', 's']).stdout;
  assert.match(out, /\| recent \| -2\.0\/2 \|/);
  assert.match(out, /\| gotcha \| 2\.0\/4 \|/);
});

test('a category named like an object built-in is tallied like any other', t => {
  const task = (id, category) => ({ id, category, points: 1, prompt: 'x', answer_key: [{ text: 'y', exact: 'y' }] });
  const v = setup(t, { set: { tasks: [task('A', 'constructor'), task('B', '__proto__'), task('C', 'toString')] } });
  const r = v.run('bench.mjs', ['score', 's', '--level', 'find']);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(lastLine(r.stdout).metrics, { tasks: 3, tokens: 0, find_constructor: 0, find___proto__: 0, find_toString: 0 });
});

test('score --level find hits a task when its top results hold every exact item, and misses on an empty wiki', t => {
  const set = { tasks: [
    { id: 'F1', category: 'recent', points: 2, prompt: 'upload size limit', answer_key: [{ text: '25 MB', exact: String.raw`\b25 ?MB\b` }, { text: 'per file', exact: 'per file' }] },
    { id: 'F2', category: 'gotcha', points: 2, prompt: 'session token lifetime', answer_key: [{ text: 'one hour', exact: String.raw`\bone hour\b|\b60 minutes\b` }, 'Refresh it.'] },
    { id: 'F3', category: 'gotcha', points: 2, prompt: 'no exact items here', answer_key: ['Anything.'] },
    { id: 'F4', category: 'recent', points: 2, prompt: 'upload size limit', answer_key: [{ text: '25 MB', exact: String.raw`\b25 ?MB\b` }, { text: 'per user', exact: 'per user' }] },
  ] };
  const empty = setup(t, { set });
  const none = empty.run('bench.mjs', ['score', 's', '--level', 'find']);
  assert.equal(none.code, 0, none.stderr);
  assert.deepEqual(lastLine(none.stdout), { valid: true, score: 0, metrics: { tasks: 3, tokens: 0, find_recent: 0, find_gotcha: 0 } });

  const v = setup(t, { set });
  v.write('wiki/glim/code/upload-limits.md', page({ kind: 'concept', body: ['Uploads cap at 25 MB per file.'] }));
  v.write('wiki/glim/code/session-token.md', page({ kind: 'concept', body: ['A session token lifetime is one hour.'] }));
  v.write('wiki/glim/code/session-token-lifetime-faq.md', page({ kind: 'concept', body: ['A session token lifetime can be set per app.'] }));
  const r = v.run('bench.mjs', ['score', 's', '--level', 'find', '--verbose']);
  assert.equal(r.code, 0, r.stderr);
  const out = lastLine(r.stdout);
  // F4 finds one of its two exact items, so it misses.
  assert.equal(out.score, 0.67);
  assert.deepEqual([out.metrics.tasks, out.metrics.find_recent, out.metrics.find_gotcha], [3, 0.5, 1]);
  assert.ok(out.metrics.tokens > 0);
  assert.match(r.stdout, /^hit {2}F1 glim\/upload-limits/m);

  const shuffled = lastLine(v.run('bench.mjs', ['score', 's', '--level', 'find', '--shuffle-keys']).stdout);
  assert.equal(shuffled.score, 0);
  // The FAQ page ranks first for F2 and doesn't hold its key.
  assert.equal(lastLine(v.run('bench.mjs', ['score', 's', '--level', 'find', '--limit', '1']).stdout).score, 0.33);
});

test('score ends on valid false with a reason for a set it can\'t score, and exits non-zero on a crash or bad usage', t => {
  const noExact = setup(t, { set: { tasks: [SET.tasks[1]] } });
  const r = noExact.run('bench.mjs', ['score', 's', '--level', 'find']);
  assert.equal(r.code, 0);
  assert.deepEqual(lastLine(r.stdout), { valid: false, reason: 'no task has an exact item' });

  const badRegex = setup(t, { set: { tasks: [{ ...SET.tasks[0], answer_key: [{ text: 'x', exact: '(unclosed' }] }] } });
  const b = lastLine(badRegex.run('bench.mjs', ['score', 's', '--level', 'find']).stdout);
  assert.equal(b.valid, false);
  assert.match(b.reason, /^T1: exact isn't a regex/);

  const v = setup(t);
  v.write('bench/sets/broken.json', '{ not json');
  assert.equal(v.run('bench.mjs', ['score', 'broken', '--level', 'find']).code, 1);
  assert.equal(v.run('bench.mjs', ['score', 's', '--level', 'answer']).code, 2);
  assert.equal(v.run('bench.mjs', ['score', 'missing', '--level', 'find']).code, 2);
  assert.equal(v.run('bench.mjs', ['report', 's']).code, 2);
});

test('blind refuses to relabel runs that are already graded, and blinds the same runs again', t => {
  const v = setup(t, { answers: { on_r1: { T1: 'a', T2: 'b' }, off_r1: { T1: 'c', T2: 'd' } } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const key = v.read('bench/runs/s/_key.json');
  grades(v, 'a', [{ task: 'T1', label: 'R1', items: [1, 1] }]);
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0, 'the same runs get the same labels');
  v.write('bench/runs/s/on_r2.json', JSON.stringify({ T1: 'e', T2: 'f' }));
  const r = v.run('bench.mjs', ['blind', 's']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /grade_a\.jsonl/);
  assert.equal(v.read('bench/runs/s/_key.json'), key);
});

test('report refuses while a run has a task no grader graded, naming each', t => {
  const v = setup(t, { answers: { on_r1: { T1: 'a', T2: 'b' }, off_r1: { T1: 'c', T2: 'd' } } });
  v.run('bench.mjs', ['blind', 's']);
  const key = json(v, 'bench/runs/s/_key.json');
  const label = (task, run) => Object.entries(key[task]).find(([, r]) => r === run)[0];
  grades(v, 'a', [{ task: 'T1', label: label('T1', 'on_r1'), items: [1, 1] }, { task: 'T2', label: label('T2', 'on_r1'), items: [1, 1] }, { task: 'T1', label: label('T1', 'off_r1'), items: [1, 1] }]);
  const r = v.run('bench.mjs', ['report', 's']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /off_r1 T2/);
  assert.doesNotMatch(r.stderr, /on_r1/);
  assert.equal(v.exists('bench/runs/s/report.md'), false);
});

test('blind strips a note key whose slug has a letter outside ASCII', t => {
  const v = setup(t, { answers: { on_r1: { T1: 'See glim/übersicht and glim/настройка-x, or café/glim/no.', T2: 'plain' } } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = json(v, 'bench/runs/s/blind.json')[0].responses.R1;
  assert.doesNotMatch(shown, /bersicht|настройка/);
  assert.deepEqual(json(v, 'bench/runs/s/_flags.json').T1.R1.filter(f => f.startsWith('note key: ')), ['note key: glim/übersicht', 'note key: glim/настройка-x']);
});

test('blind strips only what a note key can be, so a capitalized name after a domain stays', t => {
  const v = setup(t, { answers: { on_r1: { T1: 'Set it under global/Settings, as glim/React does; glim/saving is a key.', T2: 'plain' } } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = json(v, 'bench/runs/s/blind.json')[0].responses.R1;
  assert.match(shown, /global\/Settings/);
  assert.match(shown, /glim\/React/);
  assert.doesNotMatch(shown, /saving/);
});

test('the 95% CI is around the accuracy the report gives, weighted by points', t => {
  const tasks = [...Array.from({ length: 9 }, (_, i) => ({ id: `S${i + 1}`, category: 'small', points: 1, prompt: 'x', answer_key: ['x'] })), { id: 'BIG', category: 'big', points: 20, prompt: 'x', answer_key: ['x'] }];
  const v = setup(t, { set: { tasks }, answers: { on_r1: Object.fromEntries(tasks.map(x => [x.id, 'x'])) } });
  v.run('bench.mjs', ['blind', 's']);
  grades(v, 'a', tasks.map(x => ({ task: x.id, label: 'R1', items: [x.id === 'BIG' ? 0 : 1] })));
  const r = v.run('bench.mjs', ['report', 's']);
  assert.equal(r.code, 0, r.stderr);
  const [, lo, hi, accuracy] = /\| on \| [^|]+\| (-?\d+)-(-?\d+)% \| (-?[\d.]+)% \|/.exec(r.stdout).map(Number);
  assert.equal(accuracy, 31);
  assert.ok(lo <= accuracy && accuracy <= hi, `${lo}-${hi}% doesn't hold ${accuracy}%`);
});

test('an exact holding a backspace, as JSON makes of \\b, is refused before anything is graded', t => {
  const set = { tasks: [{ ...SET.tasks[0], answer_key: [{ text: '25 MB', exact: '\b25 ?MB\b' }] }] };
  const v = setup(t, { set, answers: { on_r1: { T1: '25 MB' } } });
  const found = lastLine(v.run('bench.mjs', ['score', 's', '--level', 'find']).stdout);
  assert.equal(found.valid, false);
  assert.match(found.reason, /^T1: exact holds a backspace/);
  const b = v.run('bench.mjs', ['blind', 's']);
  assert.equal(b.code, 2);
  assert.match(b.stderr, /T1: exact holds a backspace/);
  assert.equal(v.exists('bench/runs/s/blind.json'), false);
});

// The runner copied into the vault. No claude is on PATH, so a run that got past its flags would fail its calls rather
// than spend.
function runnerIn(v) {
  v.write('bench/run.mjs', fs.readFileSync(path.join(import.meta.dirname, '..', 'bench', 'run.mjs'), 'utf8'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'path'));
  return (...args) => spawnSync(process.execPath, [v.at('bench', 'run.mjs'), ...args], { env: { ...env, PATH: v.at('bench') }, encoding: 'utf8' });
}

test('the runner refuses a flag it doesn\'t know or a count that isn\'t one, before it calls anything', t => {
  const v = setup(t);
  const runner = runnerIn(v);
  for (const [flag, value] of [['--jobs', 'abc'], ['--runs', '0'], ['--runs', '1.5'], ['--budget', 'abc'], ['--budget', '-1'], ['--budjet', '5']]) {
    const r = runner('answer', 's', '--arms', 'off', flag, value);
    assert.equal(r.status, 2, `${flag} ${value}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(flag.slice(2)));
  }
  const g = runner('grade', 's', '--graders', 'two');
  assert.equal(g.status, 2);
  assert.match(g.stderr, /graders/);
  for (const args of [['--budget'], ['extra'], ['--vault', 'x', '--graders', '2']]) {
    const r = runner('answer', 's', '--arms', 'off', ...args);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, /usage:/, args.join(' '));
  }
});

test('a commit that changes the benchmark lints it and runs the tests', () => {
  const hook = fs.readFileSync(path.resolve(import.meta.dirname, '..', '.githooks', 'pre-commit'), 'utf8');
  const [, pattern] = /grep -qE '([^']+)'/.exec(hook);
  assert.match('bench/run.mjs', new RegExp(pattern));
  assert.match(hook, /^\s*oxlint --deny-warnings [^\n]*\bbench\b/m);
});

test("an exact that isn't a string is refused before anything is graded, and a tab in one is not", t => {
  for (const exact of [5, true, ['x'], '']) {
    const v = setup(t, { set: { tasks: [{ ...SET.tasks[0], answer_key: [{ text: '25 MB', exact }] }] }, answers: { on_r1: { T1: '25 MB' } } });
    const r = v.run('bench.mjs', ['score', 's', '--level', 'find']);
    assert.equal(r.code, 0, r.stderr);
    const found = lastLine(r.stdout);
    assert.equal(found.valid, false, JSON.stringify(exact));
    assert.match(found.reason, /^T1: exact is a regex in a string/);
  }
  const v = setup(t, { set: { tasks: [{ ...SET.tasks[0], answer_key: [{ text: '25 MB', exact: '25\tMB' }] }] }, answers: { on_r1: { T1: '25\tMB' } } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
});

test('blind refuses to change a response graders already graded', t => {
  const v = setup(t, { answers: { on_r1: { T1: 'a' }, off_r1: { T1: 'c' } } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const blind = v.read('bench/runs/s/blind.json');
  grades(v, 'a', [{ task: 'T2', label: 'R1', items: [0, 0] }]);
  v.write('bench/runs/s/on_r1.json', JSON.stringify({ T1: 'a', T2: 'b' }));
  const r = v.run('bench.mjs', ['blind', 's']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /grade_a\.jsonl/);
  assert.equal(v.read('bench/runs/s/blind.json'), blind);
});

test("the runner refuses an arm that isn't on or off, and more than 10 at once, before it calls anything", t => {
  const v = setup(t);
  const runner = runnerIn(v);
  const arm = runner('answer', 's', '--arms', 'constructor');
  assert.equal(arm.status, 2, arm.stderr);
  assert.match(arm.stderr, /no arm constructor/);
  for (const flag of ['--jobs', '--runs']) {
    const r = runner('answer', 's', '--arms', 'off', flag, '11');
    assert.equal(r.status, 2, `${flag}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(flag.slice(2)));
  }
});
