import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, cleanEnv, pageNote as page } from './fixture.mjs';
import { readTurn } from '../bench/turn.mjs';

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
  assert.doesNotMatch(shown, /token-life/);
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
  assert.match(none.stderr, /search found no note for any task/);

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
  assert.doesNotMatch(r.stderr, /search found no note/);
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

test('blind drops talk of how an answer was made, clause by clause, and keeps the facts and code beside it', t => {
  const text = [
    'The limit is 25 MB (Haiku, low effort, since it is a lookup).',
    'I asked the lookup agent first. It applies per file; the notes carry no trust labels, and the later phases are planned.',
    "I'm answering from memory, so check the docs.",
    'Call `SetLimit(25)` as my subagent said.',
    '**Source:** I used a Haiku agent.',
    '- I used a Haiku agent.',
  ].join('\n');
  const v = setup(t, { answers: { on_r1: { T1: text, T2: 'plain' } } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = json(v, 'bench/runs/s/blind.json')[0].responses.R1;
  assert.equal(shown, [
    'The limit is 25 MB.',
    'It applies per file; the later phases are planned.',
    'Check the docs.',
    'Call `SetLimit(25)` as my said.',
  ].join('\n'));
  assert.ok(json(v, 'bench/runs/s/_flags.json').T1.R1.some(f => f.startsWith('process sentence: I asked the lookup agent')));
});

test('blind strips section cites and the run\'s own domains, and leaves fenced code as it was', t => {
  const text = [
    'Escrow the gold (section 2), as acme/server-authority says in § 3, 4 (`trade-locks`, trading-without-duplication).',
    'Call `player:Kick()` on a session-lock clash.',
    '```lua\n--[[ old ]] local x = 1\n```',
  ].join('\n');
  const v = setup(t, { answers: { on_r1: { T1: text, T2: 'plain' } } });
  v.write('bench/runs/s/names.json', JSON.stringify({ domains: ['acme'], slugs: ['trade-locks', 'trading-without-duplication', 'session-lock'] }));
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = json(v, 'bench/runs/s/blind.json')[0].responses.R1;
  assert.doesNotMatch(shown, /section|§|acme\/|trade-locks|trading-without/);
  assert.doesNotMatch(shown.split('\n')[0], /\(/, 'a bracket a removal emptied goes');
  assert.match(shown, /^Escrow the gold, as/);
  assert.match(shown, /\nCall `player:Kick\(\)` on a session-lock clash\.\n/);
  assert.match(shown, /\n```lua\n--\[\[ old \]\] local x = 1\n```$/);
});

test('blind keeps a fact beside process talk, words that only look like tells, and code as it was', t => {
  const cases = [
    ['From memory, the default maxUsers is 50.', 'The default maxUsers is 50.'],
    ['Everything below is from memory — the limit is 5 studs.', 'The limit is 5 studs.'],
    ['A subagent guessed; maxPlayers is 12.', 'maxPlayers is 12.'],
    ['**42** (section 3)', '**42**'],
    ['The limit is §3 and 500 requests.', 'The limit is and 500 requests.'],
    ['Parts are released from memory when destroyed. Voice uses the Opus codec. A haiku has 3 lines.', null],
    ['Pass a `Costs` agent parameter; the model id is `claude-haiku-4-5`.', null],
    ['Call `setModel(sonnet)` and `read(wiki/a/b.md)`, then `log` it.', 'Call `setModel(sonnet)` and `read()`, then `log` it.'],
    ['Use `s:rep("a.  b")` here. Let me check the vault.', 'Use `s:rep("a.  b")` here.'],
    ['Limits differ, e.g. 25 MB. I used a Haiku agent at low effort.', 'Limits differ, e.g. 25 MB.'],
    ['**Haiku** is wrong at low effort. Use `plugin:addToolbar`.', 'Use `plugin:addToolbar`.'],
    ['Call `mcp__plugin_x_vault__search` first.\r\n- `wiki/acme/x.md`', 'Call first.'],
    ['- Step:\n    ```lua\n    x[[1]]\n    ```', null],
    ['```lua\ncode\n```lua\nI used Haiku at low effort\n```\nI used Haiku at low effort. Cap 5.', '```lua\ncode\n```lua\nI used Haiku at low effort\n```\nCap 5.'],
    ["I'll check the notes first, since it covers this topic. To confirm, I can have a research agent read the docs.", ''],
    ["Not safe. I've asked the lookup agent (Haiku, low stakes) for any extra gotchas.", 'Not safe.'],
    ['I can have a research agent search the forum for the exact property.', ''],
    ['I used a Haiku agent; TweenLib has 5 easing styles.', 'TweenLib has 5 easing styles.'],
    ['Run `x = "a. b"` and I\'ll check the notes.', 'Run `x = "a. b"`.'],
    ['From memory: `x, y` are 5.', '`x, y` are 5.'],
    ['Cap is 5 (see `f(x)`; I used a Haiku agent).', 'Cap is 5 (see `f(x)`).'],
    ["I'll check the notes for the exact number: it is 50 players per server.", 'It is 50 players per server.'],
    ['From memory, to avoid errors use `tryCall`.', 'To avoid errors use `tryCall`.'],
    ['I used a Haiku agent for 3 checks.', 'I used a for 3 checks.'],
    ["I've sent a vault lookup and I'm waiting on it, so my answer will reflect it.", 'My answer will reflect it.'],
    ["Let's check the vault. I'm going to check the notes.", ''],
    ['The notes (`glim/a-b` and `glim/c-d`) carry no trust label.', ''],
    ['A\n\nLet me check the vault.\n\nB', 'A\n\nB'],
    ['Call the `search` tools next.', 'Call the next.'],
    ['Set `subagent` to true. Opus is the codec. The PathLib agent radius is 2.', null],
    ['Connect `plugin.unloading:on(f)` and `local s = [[hi]]`.', null],
    ['```lua\nlocal x = 30 -- vault: never\nlocal vault = 1\nlocal n = total // plugin.Size\nprint("ready -- vault")\n```', '```lua\nlocal x = 30 -- source: never\nlocal vault = 1\nlocal n = total // plugin.Size\nprint("ready -- vault")\n```'],
    ['| `glim/a-b` | `glim/c-d` |\n| a | b |', '| a | b |'],
  ];
  const set = { ...SET, tasks: cases.map((_, i) => ({ ...SET.tasks[0], id: `T${i}` })) };
  const v = setup(t, { set, answers: { on_r1: Object.fromEntries(cases.map(([text], i) => [`T${i}`, text])) } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = new Map(json(v, 'bench/runs/s/blind.json').map(b => [b.id, b.responses.R1]));
  cases.forEach(([text, want], i) => assert.equal(shown.get(`T${i}`), want ?? text, text));
});

test('blind keeps labels, code beside narration, fence code and a sentence\'s case, and drops tells in asides, cells and leads', t => {
  const cases = [
    ['Let me check the limit: 50.', '50.'],
    ['Installing the plugin:', 'Installing the tool:'],
    ['Trade locks (per the notes):\n- lock lasts 5 min', 'Trade locks:\n- lock lasts 5 min'],
    ['**Always wrap store calls in a retry** (§3)', '**Always wrap store calls in a retry**'],
    ['Cap is 5.\n\n**Sources:**\n- glim/trade-locks\n- glim/session-lock\n\nMore text.', 'Cap is 5.\n\nMore text.'],
    ['**Limits (vault note, no trust label; it cites the docs, October 2026):**\n- Cap 5.', '**Limits (it cites the docs, October 2026):**\n- Cap 5.'],
    ['**Changes (from my training knowledge, not the docs):** cap 5.', '**Changes:** cap 5.'],
    ['- **Gotchas:** from memory, do not block in `onReceipt`.', '- **Gotchas:** Do not block in `onReceipt`.'],
    ['Sure, let me check the vault: the cap is 50.', 'The cap is 50.'],
    ['| maxUsers | From memory, 50 |', '| maxUsers | 50 |'],
    ['## From memory: 5 notes apply', '## 5 notes apply'],
    ['> From memory, `x` is 5.', '> `x` is 5.'],
    ['The cap is 5; from memory, the burst is 10.', 'The cap is 5; the burst is 10.'],
    ['The cap is 5 (per the lookup agent, burst 10).', 'The cap is 5 (burst 10).'],
    ["Let me check `config.gravity`: it's 9.8.", "`config.gravity`: it's 9.8."],
    ['Let me check `A`, `B` and `C`.', '`A`, `B` and `C`.'],
    ['Use ``print("let me check")`` for logs; limit 5.', null],
    ['```sh\ntool --plugin-dir ./x\n```', null],
    ['```js\nconst x = 5; // the vault says 5\n```', '```js\nconst x = 5; // the source says 5\n```'],
    ['```text\nThe vault says locks last 5 minutes.\n```', '```text\nThe source says locks last 5 minutes.\n```'],
    ['```lua\n-- TODO: add to inventory/session (e.g. a cache)\n```', null],
    ['**Let me check the vault.** The cap is 5.', 'The cap is 5.'],
    ['I used a `haiku` agent. Cap is 5.', 'Cap is 5.'],
    ['Voice uses a codec (Opus, 48 kHz). The agent model differs.', null],
    ['Trust label: high. Cap is 5.', 'Cap is 5.'],
    ['I searched the vault. The cap is 5.', 'The cap is 5.'],
    ['From memory, npm installs into node_modules.', 'npm installs into node_modules.'],
    ['That would use a sub-agent, so tell me if you want it.', 'Tell me if you want it.'],
    ['See **`glim/trade-locks`** for 5.', 'See for 5.'],
    ['Cap is 5 [see glim/trade-locks, glim/session-lock].', 'Cap is 5.'],
    ['The note `glim/session-lock-and-retry` says 5.', 'The note says 5.'],
    ['Use global/local scoping here.', null],
    ['The cap is 5 (wiki/glim/x.md). The window is 30 s.', 'The cap is 5. The window is 30 s.'],
  ];
  const set = { ...SET, tasks: cases.map((_, i) => ({ ...SET.tasks[0], id: `T${i}` })) };
  const v = setup(t, { set, answers: { on_r1: Object.fromEntries(cases.map(([text], i) => [`T${i}`, text])) } });
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = new Map(json(v, 'bench/runs/s/blind.json').map(b => [b.id, b.responses.R1]));
  cases.forEach(([text, want], i) => assert.equal(shown.get(`T${i}`), want ?? text, text));
});

test('blind judges a bold label and a table row whole, keeps what a past lookup found, and leaves paths, URLs and fence quotes', t => {
  const fence = (lang, body) => `\`\`\`${lang}\n${body}\n\`\`\``;
  const cases = [
    ['**From memory:** the cap is 5.', 'The cap is 5.'],
    ['- **Limits from memory:** cap 5.', '- **Limits:** cap 5.'],
    ['I searched the vault and found that the cap is 5.', 'The cap is 5.'],
    ['I should see 5 results after running it.', null],
    ["I've checked the vault. Cap is 5.", 'Cap is 5.'],
    ['Trust label: verified, 50 requests per minute.', '50 requests per minute.'],
    ['The cap, from memory, is 5.', 'The cap is 5.'],
    ['Edit `src/session-lock.lua` to set 5.', null],
    ['See https://example.com/session-lock for 5.', null],
    ['See data-and-persistence/trade-locks for 5.', 'See for 5.'],
    ['See [[trade-locks]] or [[wiki/glim/x]] for 5.', 'See or for 5.'],
    ['Cap is 5 **wiki/x.md**.', 'Cap is 5.'],
    [fence('js', "const k = 'glim/trade-locks';"), fence('js', "const k = '';")],
    [fence('', '  --vault ./notes # the vault says 5'), fence('', '  --vault ./notes # the source says 5')],
    ['Use ``x`` here, I used a Haiku agent.', 'Use ``x`` here.'],
    ['| lookup agent | Haiku | low |\n| Cap | 5 | from memory |', '| Cap | 5 | |'],
    ['- **Sources** (glim/trade-locks)\n\nCap is 5.', 'Cap is 5.'],
    ['Cap is 5.\n\n## Sources\n- glim/trade-locks\n\nMore.', 'Cap is 5.\n\nMore.'],
    ['Key points:\n- I used a Haiku agent.\n\n- The cap is 5.', 'Key points:\n\n- The cap is 5.'],
    ['The `max-slope` of agent 3 is 45 degrees.', null],
    ['Output:\nI used a Haiku agent.\n\n' + fence('', '10'), 'Output:\n\n' + fence('', '10')],
    ['Cap is 5 **(glim/trade-locks)** or ([glim/session-lock]).', 'Cap is 5 or.'],
    ["It's still running, so I don't have an answer yet. I'll report back when it finishes.\n\nThe cap is 5.", 'The cap is 5.'],
    ["I'm waiting on its result before I answer.\n\nThe cap is 5.", 'The cap is 5.'],
    ["It's still running, so I'll hold the outline until it reports. I don't have its answer yet.\n\nThe cap is 5.", 'The cap is 5.'],
    ["I'll wait for it before writing the script. Asking the vault first.\n\nThe cap is 5.", 'The cap is 5.'],
    ["The thread hasn't finished, so it's still running.", null],
    ["The player hasn't loaded, so I'll wait for the character first.", null],
    ["I'll explain what to do when it returns `nil`.", null],
    ["I'll answer once it returns.\n\nThe cap is 5.", 'The cap is 5.'],
    ["I'll retry once it returns, then save.", null],
    ["I've asked the vault for its notes on this. I'm waiting on the result before I answer.\n\nThe cap is 5.", 'The cap is 5.'],
    ["Its result hasn't arrived yet, so I can't give you the answer yet.\n\nThe cap is 5.", 'The cap is 5.'],
    ["The lookup is still running. I'll answer once it reports back.\n\nThe cap is 5.", 'The cap is 5.'],
    ['The loop is still running, so yield.', null],
    ['I asked the server for its time.', null],
    ['I asked the vault and the cap is 50.', 'The cap is 50.'],
    ["I've asked the vault and am waiting on its result.\n\nThe cap is 5.", 'The cap is 5.'],
    ["If its result hasn't arrived, retry.", null],
    ['The query has no results yet, so it shows 0.', null],
  ];
  const set = { ...SET, tasks: cases.map((_, i) => ({ ...SET.tasks[0], id: `T${i}` })) };
  const v = setup(t, { set, answers: { on_r1: Object.fromEntries(cases.map(([text], i) => [`T${i}`, text])) } });
  v.write('bench/runs/s/names.json', JSON.stringify({ domains: [], slugs: ['trade-locks', 'session-lock'] }));
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = new Map(json(v, 'bench/runs/s/blind.json').map(b => [b.id, b.responses.R1]));
  cases.forEach(([text, want], i) => assert.equal(shown.get(`T${i}`), want ?? text, text));
});

test('blind strips a note key whose slug has a letter outside ASCII', t => {
  const v = setup(t, { answers: { on_r1: { T1: 'See glim/übersicht and glim/настройка-x, or café/glim/no.', T2: 'plain' } } });
  v.write('bench/runs/s/names.json', JSON.stringify({ domains: [], slugs: ['übersicht'] }));
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = json(v, 'bench/runs/s/blind.json')[0].responses.R1;
  assert.doesNotMatch(shown, /bersicht|настройка/);
  assert.deepEqual(json(v, 'bench/runs/s/_flags.json').T1.R1.filter(f => f.startsWith('note key: ')), ['note key: glim/übersicht', 'note key: glim/настройка-x']);
});

test('blind strips only what a note key can be: a capitalized name, or one word the vault has no note for, after a domain stays', t => {
  const v = setup(t, { answers: { on_r1: { T1: 'Set it under global/Settings, as glim/React does; glim/saving is a key, global/local is not.', T2: 'plain' } } });
  v.write('bench/runs/s/names.json', JSON.stringify({ domains: [], slugs: ['saving'] }));
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const shown = json(v, 'bench/runs/s/blind.json')[0].responses.R1;
  assert.match(shown, /global\/Settings/);
  assert.match(shown, /glim\/React/);
  assert.match(shown, /global\/local/);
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
// than spend. It gets a temp folder of its own, so a check on what it leaves there doesn't see another test run's folders.
function runnerIn(v) {
  for (const f of ['run.mjs', 'turn.mjs', 'call.mjs']) v.write(`bench/${f}`, fs.readFileSync(path.join(import.meta.dirname, '..', 'bench', f), 'utf8'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !['path', 'tmp', 'temp', 'tmpdir'].includes(k.toLowerCase())));
  const tmp = v.at('tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const runner = (...args) => spawnSync(process.execPath, [v.at('bench', 'run.mjs'), ...args], { env: { ...env, PATH: v.at('bench'), TMP: tmp, TEMP: tmp, TMPDIR: tmp }, encoding: 'utf8' });
  runner.tmp = tmp;
  return runner;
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

test('a reply is every text the main agent wrote in the turn, so an answer given before a background lookup replied counts', () => {
  const event = (type, content, extra = {}) => JSON.stringify({ type, message: { content }, ...extra });
  const out = [
    JSON.stringify({ type: 'system', subtype: 'init' }),
    event('assistant', [{ type: 'text', text: 'Not safe: NaN passes both checks.' }, { type: 'tool_use', id: 'a', name: 'Agent', input: {} }]),
    event('assistant', [{ type: 'text', text: 'A subagent line.' }], { parent_tool_use_id: 'a' }),
    event('user', [{ type: 'tool_result', tool_use_id: 'a', content: 'launched' }]),
    event('assistant', [{ type: 'text', text: '  ' }]),
    event('assistant', [{ type: 'text', text: 'The lookup adds a rate limit.' }]),
    JSON.stringify({ type: 'result', result: 'The lookup adds a rate limit.', total_cost_usd: 0.5 }),
  ].join('\n');
  const r = readTurn(out);
  assert.equal(r.text, 'Not safe: NaN passes both checks.\n\nThe lookup adds a rate limit.');
  assert.equal(r.total_cost_usd, 0.5);
  assert.equal(readTurn(JSON.stringify({ type: 'result', result: 'only' })).text, 'only');
  assert.equal(readTurn('not json'), null);
  const odd = [event('assistant', [{ type: 'text' }]), event('assistant', 'text'), event('assistant', [{ type: 'text', text: 'API Error: 500' }], { error: 'unknown' }), JSON.stringify({ type: 'result', result: 'kept' })];
  assert.equal(readTurn(odd.join('\n')).text, 'kept', 'a malformed or error event adds nothing and throws nothing');
});

test("a turn's tokens are every model's, the lookup agent's included, not the last call's usage", () => {
  const usage = { input_tokens: 4, cache_read_input_tokens: 40000, output_tokens: 10 };
  const all = (n, models) => JSON.stringify({ type: 'result', result: 'r', num_turns: n, usage, modelUsage: models });
  // A background lookup's notification starts a second turn, and its result event carries the totals so far.
  const out = [
    all(2, { 'claude-sonnet-5-5': { inputTokens: 6, outputTokens: 400, cacheReadInputTokens: 60000, cacheCreationInputTokens: 14000 } }),
    all(1, {
      'claude-sonnet-5-5': { inputTokens: 10, outputTokens: 450, cacheReadInputTokens: 100000, cacheCreationInputTokens: 15000 },
      'claude-haiku-5-5': { inputTokens: 2, outputTokens: 100, cacheReadInputTokens: 30000, cacheCreationInputTokens: 12000 },
    }),
  ].join('\n');
  assert.equal(readTurn(out).tokens, 157562);
  assert.equal(readTurn(JSON.stringify({ type: 'result', result: 'r', usage })).tokens, 40014, 'without modelUsage, the usage it has');
  assert.equal(readTurn(JSON.stringify({ type: 'result', result: 'r' })).tokens, null, 'with neither, no count, so a changed format is never read as zero tokens');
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

test("the runner refuses an arm that isn't on, raw or off, and more than 10 at once, before it calls anything", t => {
  const v = setup(t);
  const runner = runnerIn(v);
  const arm = runner('answer', 's', '--arms', 'constructor');
  assert.equal(arm.status, 2, arm.stderr);
  assert.match(arm.stderr, /no arm constructor; the arms are on, raw, off/);
  for (const flag of ['--jobs', '--runs']) {
    const r = runner('answer', 's', '--arms', 'off', flag, '11');
    assert.equal(r.status, 2, `${flag}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(flag.slice(2)));
  }
});

// Stands in for claude -p and logs each call's arguments, so a test sees what an arm was let reach.
const ARGS_CLAUDE = `import fs from 'node:fs';
for await (const c of process.stdin) void c;
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify(process.argv.slice(2)) + '\\n');
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'An answer.' }] } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', result: 'An answer.', total_cost_usd: 0.01, duration_ms: 1000, usage: { input_tokens: 10 } }));
`;
const tempDir = (t, prefix) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
function rawRig(t) {
  const v = setup(t);
  const runner = runnerIn(v);
  const rig = tempDir(t, 'vault-bench-raw-');
  const sources = path.join(rig, 'sources');
  fs.mkdirSync(path.join(sources, 'refs'), { recursive: true });
  fs.writeFileSync(path.join(sources, 'refs', 'limits.md'), 'Uploads are capped at 25 MB per file.');
  fs.writeFileSync(path.join(rig, 'claude.mjs'), ARGS_CLAUDE);
  const log = path.join(rig, 'calls.jsonl');
  const runSet = (set, ...args) => {
    fs.writeFileSync(log, '');
    const r = spawnSync(process.execPath, [v.at('bench', 'run.mjs'), 'answer', set, '--runs', '1', '--budget', '1', ...args], { env: cleanEnv({ VAULT_BENCH_CLAUDE: path.join(rig, 'claude.mjs'), FAKE_LOG: log }), encoding: 'utf8' });
    return { ...r, calls: fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) };
  };
  return { v, runner, rig, sources, run: (...args) => runSet('s', ...args), runSet };
}

test('the raw arm reads the sources folder alone, with no plugin and no vault, and writes its own runs', t => {
  const { v, sources, run } = rawRig(t);
  const r = run('--arms', 'raw,off', '--sources', sources);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(Object.keys(json(v, 'bench/runs/s/raw_r1.json')).sort(), ['T1', 'T2']);
  assert.deepEqual(Object.keys(json(v, 'bench/runs/s/off_r1.json')).sort(), ['T1', 'T2']);
  const raw = r.calls.filter(a => a.includes('--add-dir'));
  assert.equal(raw.length, 2, 'one raw call per task');
  for (const a of raw) {
    assert.equal(a[a.indexOf('--add-dir') + 1], sources);
    assert.equal(a.includes('--plugin-dir'), false, 'the raw arm loads no plugin');
    assert.match(a[a.indexOf('--append-system-prompt') + 1], new RegExp(sources.replace(/[\\.]/g, '\\$&')), 'the raw arm is told where its sources are');
    assert.deepEqual(a.slice(a.indexOf('--allowedTools') + 1, a.indexOf('--allowedTools') + 4), ['Read', 'Grep', 'Glob']);
    assert.equal(a.some(x => /mcp__|vault\.config/.test(x)), false);
  }
  assert.equal(r.calls.filter(a => !a.includes('--add-dir')).length, 2, 'the off arm reaches no folder');
});

test('the raw arm refuses a sources folder that holds what the vault made of them, or none at all, before it calls anything', t => {
  const { sources, run } = rawRig(t);
  const none = run('--arms', 'raw');
  assert.equal(none.status, 2);
  assert.match(none.stderr, /the raw arm needs --sources/);
  for (const made of ['wiki/glim/x.md', 'index.md']) {
    const file = path.join(sources, ...made.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'A page.');
    const r = run('--arms', 'raw', '--sources', sources);
    assert.equal(r.status, 2, made);
    assert.match(r.stderr, new RegExp(`--sources holds ${made.split('/')[0].replace('.', '\\.')}`));
    assert.equal(r.calls.length, 0);
    fs.rmSync(path.join(sources, made.split('/')[0]), { recursive: true });
  }
});

test('answer refuses when an arm could reach the answer key: the set inside its folder, or a file there naming a task', t => {
  const { v, rig, sources, run, runSet } = rawRig(t);
  fs.writeFileSync(path.join(sources, 'refs', 'notes.md'), 'Seen in task T2 of the set.');
  const named = run('--arms', 'raw', '--sources', sources);
  assert.equal(named.status, 2);
  assert.match(named.stderr, /notes\.md names task T2/);
  assert.equal(named.calls.length, 0);
  fs.writeFileSync(path.join(sources, 'refs', 'notes.md'), 'T20 and XT1 are other things.');
  assert.equal(run('--arms', 'raw', '--sources', sources).status, 0, 'only a whole id counts');

  fs.mkdirSync(path.join(rig, 'sets'));
  fs.copyFileSync(v.at('bench', 'sets', 's.json'), path.join(rig, 'sets', 's.json'));
  const nested = runSet(path.join(rig, 'sets', 's.json'), '--arms', 'raw', '--sources', rig);
  assert.equal(nested.status, 2);
  assert.match(nested.stderr, /the set .*s\.json is inside --sources/);

  const bench = makeVault(t);
  bench.write('bench/sets/s.json', v.read('bench/sets/s.json'));
  const on = runSet(bench.at('bench', 'sets', 's.json'), '--arms', 'on', '--vault', bench.root);
  assert.equal(on.status, 2);
  assert.match(on.stderr, /the set .*s\.json is inside --vault/);
  assert.equal(on.calls.length, 0);
  bench.write('bench/sets/s.json', '{}');
  bench.write('raw/refs/graded.jsonl', '{"task":"T1","label":"R1"}');
  const copied = run('--arms', 'on', '--vault', bench.root);
  assert.equal(copied.status, 2);
  assert.match(copied.stderr, /graded\.jsonl names task T1; --vault/);
});

test('lifts prints the paired bound of each pair of arms from one graded folder, and with --aa of one arm against itself', t => {
  const key = [{ text: 'Alpha 11.', exact: String.raw`\balpha 11\b` }, { text: 'Beta 22.', exact: String.raw`\bbeta 22\b` }];
  const set = { meta: { name: 's' }, tasks: [{ id: 'L1', category: 'a', points: 2, prompt: 'Alpha and beta?', answer_key: key }, { id: 'L2', category: 'b', points: 2, prompt: 'Again?', answer_key: key }] };
  const said = { on: 'alpha 11 and beta 22', raw: 'alpha 11 only', off: 'neither' };
  const answers = Object.fromEntries(['on', 'raw', 'off'].flatMap(arm => [1, 2, 3].map(n => [`${arm}_r${n}`, { L1: `${said[arm]} (${n})`, L2: `${said[arm]} (${n})` }])));
  // For --aa, the on arm's first run answers fully and its other two answer nothing.
  answers.on_r2 = answers.on_r3 = { L1: 'neither', L2: 'neither' };
  const v = setup(t, { set, answers });
  const runner = runnerIn(v);
  assert.equal(v.run('bench.mjs', ['blind', 's']).code, 0);
  const blinded = json(v, 'bench/runs/s/blind.json');
  grades(v, 'g1', blinded.flatMap(b => Object.keys(b.responses).map(label => ({ task: b.id, label, items: [0, 0], outside_penalty: 0 }))));

  const r = runner('lifts', 's');
  assert.equal(r.status, 0, r.stderr);
  const out = lastLine(r.stdout);
  // on: r1 full, r2 and r3 empty, so a third of the points; raw: half; off: none.
  assert.deepEqual(Object.keys(out), ['tasks', 'on-raw', 'raw-off', 'on-off']);
  assert.equal(out.tasks, 2);
  assert.equal(out['raw-off'].mean, 0.5);
  assert.equal(out['on-off'].mean, 0.333);
  assert.equal(out['on-raw'].mean, -0.167);
  for (const k of ['on-raw', 'raw-off', 'on-off']) assert.equal(out[k].lo, out[k].mean, 'tasks that move alike have no spread');

  const aa = runner('lifts', 's', '--aa', 'on');
  assert.equal(aa.status, 0, aa.stderr);
  assert.deepEqual(lastLine(aa.stdout)['on-aa'], { mean: 1, lo: 1, hi: 1, runs: 1 }, 'the first third of the runs less the second');
  v.write('sub.json', JSON.stringify({ meta: { name: 'sub' }, tasks: [set.tasks[1]] }));
  const sub = runner('lifts', v.at('sub.json'), '--dir', v.at('bench', 'runs', 's'));
  assert.equal(sub.status, 0, sub.stderr);
  assert.deepEqual([lastLine(sub.stdout).tasks, lastLine(sub.stdout)['raw-off'].mean], [1, 0.5], 'a set of some of the tasks scores those alone');
  const uneven = runner('lifts', 's', '--aa', 'nope');
  assert.equal(uneven.status, 2);
  assert.match(uneven.stderr, /--aa splits an arm's runs in three/);
  assert.equal(fs.readdirSync(runner.tmp).some(f => f.startsWith('vault-bench-lifts-') && fs.readdirSync(path.join(runner.tmp, f)).length), false, 'no relabelled copy is left behind');
});

// A vault whose bench folder outside it is a temp folder, so a split or a cached run never reaches ~/.vault-bench.
const privateVault = t => {
  const priv = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-bench-private-'));
  t.after(() => fs.rmSync(priv, { recursive: true, force: true }));
  return { v: makeVault(t, { config: { bench: { privateDir: priv } } }), priv };
};
const task = (id, category, extra = {}) => ({ id, category, points: 2, prompt: `What about ${id}?`, answer_key: [`${id} is good.`], ...extra });

test('split deals each category across the splits the same way for a seed, writes them outside the vault, and never redraws one', t => {
  const { v, priv } = privateVault(t);
  const tasks = ['a', 'b', 'c'].flatMap(c => [1, 2, 3].map(i => task(`${c}${i}`, c)));
  v.write('bench/sets/s.json', JSON.stringify({ meta: { categories: ['a', 'b', 'c'] }, tasks }));
  const r = v.run('bench.mjs', ['split', 's']);
  assert.equal(r.code, 0, r.stderr);
  for (const x of tasks) assert.doesNotMatch(r.stdout, new RegExp(x.prompt.replace('?', '\\?')), 'it prints counts, never a task');
  const split = s => JSON.parse(fs.readFileSync(path.join(priv, 'splits', 's', `${s}.json`), 'utf8'));
  const parts = ['search', 'holdout', 'confirm'].map(split);
  for (const p of parts) assert.deepEqual(p.tasks.map(x => x.category).sort(), ['a', 'b', 'c'], `${p.meta.split} holds one task of each category`);
  assert.deepEqual(parts.flatMap(p => p.tasks.map(x => x.id)).sort(), tasks.map(x => x.id).sort());
  assert.equal(parts[1].meta.name, 's');
  assert.match(r.stdout, /holdout and confirm under 50 tasks/);
  const again = v.run('bench.mjs', ['split', 's']);
  assert.equal(again.code, 2);
  assert.match(again.stderr, /already there; a set is split once/);

  const { v: w, priv: other } = privateVault(t);
  w.write('bench/sets/s.json', JSON.stringify({ tasks }));
  w.run('bench.mjs', ['split', 's']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(other, 'splits', 's', 'holdout.json'), 'utf8')).tasks, parts[1].tasks, 'the same seed deals the same way');
});

test('score --split reads only the split it is given, from the bench folder outside the vault', t => {
  const { v, priv } = privateVault(t);
  const write = (s, tasks) => {
    fs.mkdirSync(path.join(priv, 'splits', 's'), { recursive: true });
    fs.writeFileSync(path.join(priv, 'splits', 's', `${s}.json`), JSON.stringify({ meta: { name: 's', split: s }, tasks }));
  };
  const exact = (id, word) => task(id, 'a', { prompt: word, answer_key: [{ text: word, exact: word }] });
  write('search', [exact('S1', 'zebra')]);
  write('holdout', [exact('H1', 'yak'), exact('H2', 'yak')]);
  v.write('bench/sets/s.json', JSON.stringify({ tasks: [exact('X1', 'zebra'), exact('X2', 'zebra'), exact('X3', 'zebra')] }));
  v.write('wiki/glim/code/yak.md', page({ kind: 'concept', body: ['The yak lives high up.'] }));
  const tasks = s => lastLine(v.run('bench.mjs', ['score', 's', '--split', s, '--level', 'find']).stdout);
  assert.deepEqual([tasks('search').metrics.tasks, tasks('search').score], [1, 0]);
  assert.deepEqual([tasks('holdout').metrics.tasks, tasks('holdout').score], [2, 1]);
  const missing = v.run('bench.mjs', ['score', 's', '--split', 'confirm', '--level', 'find']);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /no set at .*confirm\.json; run node tools\/bench\.mjs split first/);
  assert.equal(v.run('bench.mjs', ['score', 's', '--split', 'nope', '--level', 'find']).code, 2);
  assert.equal(v.run('bench.mjs', ['blind', 's', '--split', 'search']).code, 2, '--split is for score alone');
});

test('the paired bound is the weighted mean when every task moves alike, and falls below it when the same mean has spread', async () => {
  const { pairedBound } = await import('../tools/lib/bench.mjs');
  const same = pairedBound([{ points: 3, d: 0.5 }, { points: 1, d: 0.5 }, { points: 2, d: 0.5 }]);
  assert.deepEqual(same, { mean: 0.5, lo: 0.5, hi: 0.5 });
  assert.equal(pairedBound([{ points: 3, d: 1 }, { points: 1, d: 0 }]).mean, 0.75, 'weighted by points');
  const rows = Array.from({ length: 20 }, (_, i) => ({ points: 1, d: i % 2 }));
  const spread = pairedBound(rows);
  assert.equal(spread.mean, 0.5);
  assert.ok(spread.lo < 0.4 && spread.hi > 0.6, `${spread.lo}-${spread.hi}`);
  assert.deepEqual(pairedBound([]), { mean: 0, lo: 0, hi: 0 });
});

// Stands in for claude -p. An answer is GOOD when the on arm runs a plugin whose tools/QUALITY says good and the hooks
// would run its working tools; a grader gives each item 1 for a GOOD response. Each call is logged by kind. A bench vault
// holding MAKE_LIVE gets a .live folder, as a session that ran its last commit would leave.
const FAKE_CLAUDE = `import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
let prompt = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) prompt += c;
const plugin = args.includes('--plugin-dir') ? args[args.indexOf('--plugin-dir') + 1] : null;
const model = args[args.indexOf('--model') + 1];
let text;
let kind;
if (prompt.includes('Answer key, in order:')) {
  kind = 'grade';
  const id = /^Task (\\S+) \\(/m.exec(prompt)[1];
  const items = prompt.split('Answer key, in order:\\n')[1].split('\\n\\n')[0].split('\\n').length;
  const responses = [...prompt.matchAll(/--- Response (R\\d+) ---\\n([\\s\\S]*?)(?=\\n\\n---)/g)];
  // FAKE_MISCOUNT gives one score too many until the prompt carries the refused reply's error.
  const n = items + (process.env.FAKE_MISCOUNT && !prompt.includes('could not be read') ? 1 : 0);
  text = responses.map(([, label, r]) => JSON.stringify({ task: id, label, items: Array(n).fill(r.includes('GOOD') ? 1 : 0), outside_penalty: 0 })).join('\\n');
} else {
  kind = plugin ? 'on' : 'off';
  let good = false;
  try { good = fs.readFileSync(path.join(plugin, 'tools', 'QUALITY'), 'utf8') === 'good' && process.env.VAULT_WORKING_TOOLS === '1'; } catch {}
  if (plugin && fs.existsSync(path.join(plugin, 'MAKE_LIVE'))) fs.mkdirSync(path.join(plugin, '.live'), { recursive: true });
  text = good ? 'A GOOD answer.' : 'A plain answer.';
}
fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ kind, model, files: fs.readdirSync('.') }) + '\\n');
console.log(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', result: text, total_cost_usd: 0.01, duration_ms: 2000, usage: { input_tokens: 100 } }));
`;

function climbRig(t) {
  const { v, priv } = privateVault(t);
  for (const f of ['run.mjs', 'turn.mjs', 'call.mjs', 'grading.md']) v.write(`bench/${f}`, fs.readFileSync(path.join(import.meta.dirname, '..', 'bench', f), 'utf8'));
  const bench = makeVault(t, { under: priv });
  const tasks = [task('T1', 'a'), task('T2', 'b'), task('T3', 'a', { points: 4 })];
  fs.mkdirSync(path.join(priv, 'splits', 's'), { recursive: true });
  const holdout = path.join(priv, 'splits', 's', 'holdout.json');
  fs.writeFileSync(holdout, JSON.stringify({ meta: { name: 's', split: 'holdout' }, tasks }));
  const fake = path.join(priv, 'claude.mjs');
  fs.writeFileSync(fake, FAKE_CLAUDE);
  const log = path.join(priv, 'calls.jsonl');
  const env = { ...cleanEnv({ VAULT_BENCH_CLAUDE: fake, FAKE_LOG: log }) };
  delete env.VAULT_WORKING_TOOLS;
  const score = (...extra) => {
    fs.writeFileSync(log, '');
    const r = spawnSync(process.execPath, [v.at('bench', 'run.mjs'), 'score', 's', '--split', 'holdout', '--level', 'answer', '--vault', bench.root, '--runs', '2', '--budget', '5', ...extra], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(bench.exists('.state/bench-score.lock'), false, 'the lock is gone once the score ends');
    const calls = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
    return { line: lastLine(r.stdout), calls: kind => calls.filter(c => c.kind === kind).length, folders: kind => calls.filter(c => c.kind === kind).map(c => c.files.join(',')), stdout: r.stdout };
  };
  return { v, bench, priv, holdout, tasks, score, env };
}

test('score --level answer runs the try from the bench vault, caches the off arm and the baseline, and scores the paired bound', t => {
  const { v, bench, holdout, tasks, score } = climbRig(t);
  const first = score();
  assert.equal(first.stdout.trim().split('\n').length, 1, 'stdout is the one line autoresearch reads');
  assert.equal(first.line.valid, true, JSON.stringify(first.line));
  assert.equal(first.line.score, 0, 'the baseline scored against itself');
  assert.deepEqual([first.line.metrics.baseline, first.line.metrics.off_cached, first.line.metrics.lift], [1, 0, 0]);
  assert.deepEqual([first.calls('on'), first.calls('off'), first.calls('grade')], [6, 6, 3]);
  assert.deepEqual(new Set([...first.folders('on'), ...first.folders('off')]), new Set(['glim.project']), "with no --marker, each answer's folder holds the bench vault's one domain marker");

  bench.write('tools/STALE', 'from an older try');
  v.write('tools/QUALITY', 'good');
  const better = score();
  assert.equal(bench.exists('tools/QUALITY'), true, 'the try reached the bench vault');
  assert.equal(bench.exists('tools/STALE'), false, 'what the try lacks is gone from it');
  assert.equal(better.line.score, 1);
  assert.deepEqual([better.line.metrics.baseline, better.line.metrics.off_cached, better.line.metrics.lift, better.line.metrics.base_lift], [0, 1, 1, 0]);
  assert.deepEqual([better.calls('on'), better.calls('off')], [6, 0], 'the off arm came from the cache');

  const haiku = score('--model', 'haiku');
  assert.deepEqual([haiku.line.metrics.baseline, haiku.line.metrics.off_cached, haiku.calls('off')], [1, 0, 6], 'another model answers again');

  fs.writeFileSync(holdout, JSON.stringify({ meta: { name: 's', split: 'holdout' }, tasks: tasks.map(x => (x.id === 'T1' ? { ...x, prompt: 'Changed?' } : x)) }));
  const changed = score();
  assert.deepEqual([changed.line.metrics.baseline, changed.calls('off')], [1, 6], 'a changed task answers again');
  assert.equal(bench.exists('.state/bench-score.lock'), false);
});

test('a grader reply it cannot read is asked again with the error, and grade --dir finishes grading a score folder', t => {
  const { v, priv, env, holdout, score } = climbRig(t);
  env.FAKE_MISCOUNT = '1';
  const miscounted = score();
  assert.equal(miscounted.line.valid, true, JSON.stringify(miscounted.line));
  assert.equal(miscounted.calls('grade'), 6, 'each task graded again once');
  delete env.FAKE_MISCOUNT;

  const runs = path.join(priv, 'runs', 's');
  const dir = path.join(runs, fs.readdirSync(runs).find(d => d.startsWith('holdout-')));
  const file = path.join(dir, 'grade_g1.jsonl');
  const rows = () => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  fs.writeFileSync(file, rows().filter(r => r.task !== 'T2').map(r => `${JSON.stringify(r)}\n`).join(''));
  const r = spawnSync(process.execPath, [v.at('bench', 'run.mjs'), 'grade', holdout, '--dir', dir, '--graders', '1', '--budget', '1'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(rows().filter(x => x.task === 'T2').length, 6, 'T2 graded for each of its six responses');
  assert.equal(rows().length, 18);
});

test('score refuses a run it cannot keep within bounds before it calls anything', t => {
  const { v, bench, priv } = climbRig(t);
  const run = (...args) => spawnSync(process.execPath, [v.at('bench', 'run.mjs'), 'score', ...args], { env: cleanEnv({ VAULT_BENCH_CLAUDE: path.join(priv, 'claude.mjs'), FAKE_LOG: path.join(priv, 'calls.jsonl') }), encoding: 'utf8' });
  const cases = [
    [['s', '--split', 'holdout', '--level', 'answer', '--vault', bench.root], /needs --budget/],
    [['s', '--split', 'all', '--level', 'find', '--vault', bench.root], /--split is one of/],
    [['s', '--split', 'holdout', '--level', 'find', '--vault', v.root], /never the user's vault/],
    [['s', '--split', 'holdout', '--level', 'find', '--vault', makeVault(t).root], /--vault is outside .*; score replaces the plugin's folders/],
    [['s', '--split', 'search', '--level', 'find', '--vault', bench.root], /no set at .*search\.json/],
    [['s', '--split', 'holdout', '--level', 'answer', '--vault', bench.root, '--budget', '1', '--marker', 'default.project.json'], /--marker default\.project\.json is no domain's marker .*; its markers are glim\.project/],
    [['s', '--split', 'holdout', '--level', 'answer', '--vault', makeVault(t, { under: priv, domains: { glim: { markers: [] } } }).root, '--budget', '1'], /no domain in .* has a marker/],
    [['s', '--split', 'holdout', '--level', 'answer', '--vault', makeVault(t, { under: priv, domains: { other: { title: 'Other', topics: ['x'], markers: ['other.project'] } } }).root, '--budget', '1'], /markers glim\.project, other\.project; name the one/],
  ];
  for (const [args, msg] of cases) {
    const r = run(...args);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, msg);
  }
  bench.write('.state/bench-score.lock', String(process.pid));
  const locked = run('s', '--split', 'holdout', '--level', 'find', '--vault', bench.root);
  assert.equal(locked.status, 2);
  assert.match(locked.stderr, new RegExp(`says score ${process.pid} is running against this bench vault`));
  assert.equal(bench.read('.state/bench-score.lock'), String(process.pid), 'a live score keeps its lock');

  const gone = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' }).stdout.trim();
  bench.write('.state/bench-score.lock', gone);
  const taken = run('s', '--split', 'holdout', '--level', 'find', '--vault', bench.root);
  assert.equal(taken.status, 0, taken.stderr);
  assert.match(taken.stderr, new RegExp(`taking over .* from score ${gone}, which is no longer running`));
  assert.equal(bench.exists('.state/bench-score.lock'), false);
});

test("score lets go of its lock when it fails, and calls a run invalid when a session ran the bench vault's last commit", t => {
  const { v, bench, env, score } = climbRig(t);
  const find = () => spawnSync(process.execPath, [v.at('bench', 'run.mjs'), 'score', 's', '--split', 'holdout', '--level', 'find', '--vault', bench.root], { env, encoding: 'utf8' });
  const real = fs.readFileSync(v.at('tools', 'bench.mjs'), 'utf8');
  v.write('tools/bench.mjs', 'process.exit(3);\n');
  const broken = find();
  assert.equal(broken.status, 1, broken.stderr);
  assert.match(broken.stderr, /bench\.mjs score exited 3/);
  assert.equal(bench.exists('.state/bench-score.lock'), false);
  v.write('tools/bench.mjs', real);
  assert.equal(find().status, 0, 'the next score is not refused');

  bench.write('MAKE_LIVE', '1');
  const line = score().line;
  assert.equal(line.valid, false);
  assert.match(line.reason, /came back during the on arm, so VAULT_WORKING_TOOLS didn't reach/);
});

test('score --plugin puts that folder\'s plugin in the bench vault in place of this checkout\'s', t => {
  const { v, bench, env } = climbRig(t);
  const find = (...more) => spawnSync(process.execPath, [v.at('bench', 'run.mjs'), 'score', 's', '--split', 'holdout', '--level', 'find', '--vault', bench.root, ...more], { env, encoding: 'utf8' });
  const old = tempDir(t, 'vault-old-plugin-');
  fs.mkdirSync(path.join(old, 'hooks'));
  fs.writeFileSync(path.join(old, 'hooks', 'hooks.json'), '{}');
  fs.mkdirSync(path.join(old, 'tools'));
  fs.writeFileSync(path.join(old, 'tools', 'bench.mjs'), 'console.log(JSON.stringify({ from: "old" }));\n');
  const r = find('--plugin', old);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split('\n').at(-1)), { from: 'old' });
  assert.equal(bench.exists('agents'), false, 'a part the plugin lacks is gone from the bench vault');
  const none = find('--plugin', tempDir(t, 'vault-no-plugin-'));
  assert.equal(none.status, 2);
  assert.match(none.stderr, /has no hooks\/hooks\.json, so it holds no plugin/);
});
