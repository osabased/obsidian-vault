import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeVault, pageNote } from './fixture.mjs';

// The loop's contract, on a fixture vault with a stub fixer: no reason, no spend; changed inputs run the free replay,
// and a drop in it is red; a fix that lowers the holdout never lands. Revert of a landed change is tested with the land
// step (test/improve-land.test.mjs).
const improve = (v, args, env = {}) => {
  const r = v.run('improve.mjs', [...args, '--json'], { env, timeout: 60000 });
  assert.equal(r.code, 0, r.stdout + r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').pop());
};
const page = (v, slug, body) => v.write(`wiki/glim/code/${slug}.md`, pageNote({ kind: 'entity', summary: `'${slug} notes.'`, body }));
const exams = (v, rows) => {
  fs.mkdirSync(v.at('.state', 'improve'), { recursive: true });
  fs.writeFileSync(v.at('.state', 'improve', 'exams.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
};
const spent = v => (fs.existsSync(v.at('.state', 'improve', 'spend.jsonl')) ? fs.readFileSync(v.at('.state', 'improve', 'spend.jsonl'), 'utf8').trim() : '');

// A stub fixer: a node script the round runs in place of claude -p, with the working copy's root as its argument.
const fixer = (v, name, js) => {
  const f = v.at(`${name}.mjs`);
  fs.writeFileSync(f, `import fs from 'node:fs'; import path from 'node:path'; const root = process.argv[2];\n${js}\n`);
  return `node "${f.replace(/\\/g, '/')}"`;
};

test('a quiet vault has no reason to run, and a check spends nothing', t => {
  const v = makeVault(t);
  page(v, 'ledger', ['The ledger flushes every 30 seconds.']);
  improve(v, ['due']);
  const again = improve(v, ['due']);
  assert.equal(again.due, false);
  assert.deepEqual(again.reasons, []);
  assert.equal(spent(v), '');
});

test('pages added or edited outside the loop are a reason, and the replay runs on it', async t => {
  const v = makeVault(t);
  page(v, 'ledger', ['The ledger flushes every 30 seconds to slot_7.']);
  page(v, 'saves', ['A save retries 4 times.']);
  exams(v, [{ id: 'e1', q: 'How often does the ledger flush, and to which slot?', a: '30 seconds, slot_7' }]);
  improve(v, ['due']);
  for (let i = 0; i < 3; i++) page(v, `queue-${i}`, [`Queue ${i} holds ${i * 7} items.`]);
  page(v, 'ledger', ['The ledger flushes every 30 seconds to slot_7, and on shutdown.']);
  // A page the loop landed, through the journal, is not the loop's reason to run again.
  const file = v.at('wiki', 'glim', 'code', 'saves.md');
  const was = v.read('wiki/glim/code/saves.md');
  page(v, 'saves', ['A save retries 5 times.']);
  const { journal } = await v.import('lib/changes.mjs');
  journal({ kind: 'improve', key: 'glim/saves', name: 'improve', sid: 'improve', files: [{ rel: 'wiki/glim/code/saves.md', before: was, after: fs.readFileSync(file, 'utf8') }] });
  const d = improve(v, ['due']);
  assert.equal(d.due, true);
  const pages = d.reasons.find(r => r.name === 'pages-changed');
  assert.match(pages?.detail ?? '', /^3 added, 1 edited: /, JSON.stringify(d.reasons));
  assert.doesNotMatch(pages.detail, /saves/);
  assert.equal(d.replay?.metrics.n, 1, JSON.stringify(d));
  const night = improve(v, ['nightly']);
  assert.equal(night.action, 'quiet');
  assert.match(night.refresh, /^0 sources: /, 'nightly refreshes the sources due first');
});

test('a replay that drops an exam that passed is a red reason, and spends nothing', t => {
  const v = makeVault(t);
  page(v, 'ledger', ['The ledger flushes every 30 seconds to slot_7.']);
  exams(v, [
    { id: 'e1', q: 'How often does the ledger flush, and to which slot?', a: '30 seconds, slot_7' },
    { id: 'e2', q: 'How often does the ledger flush?', a: '30 seconds', must_not: ['slot_7'] },
  ]);
  const first = improve(v, ['due']).replay;
  assert.deepEqual([first.per.e1.pass, first.per.e2.pass], [true, false], 'a must-not token beside the answer fails its exam');
  page(v, 'ledger', ['The ledger flushes often.']);
  const r = improve(v, ['nightly']);
  const drop = r.reasons.find(x => x.name === 'exam-drop');
  assert.ok(drop?.red, JSON.stringify(r.reasons));
  assert.match(drop.detail, /e1/);
  assert.equal(r.action, 'round not built');
  assert.equal(spent(v), '');
});

test('a fix that lowers the holdout is not landed', { todo: 'round not built' }, t => {
  const v = makeVault(t);
  page(v, 'ledger', ['The ledger flushes every 30 seconds to slot_7.']);
  page(v, 'saves', ['A save retries 4 times.']);
  exams(v, [
    { id: 'h1', kind: 'page', key: 'glim/ledger', q: 'How often does the ledger flush, and to which slot?', a: '30 seconds, slot_7', split: 'holdout' },
    { id: 's1', kind: 'page', key: 'glim/saves', q: 'How many times does a save retry?', a: '4 times', split: 'search' },
  ]);
  const before = v.read('wiki/glim/code/ledger.md');
  const bad = fixer(v, 'bad', `const f = path.join(root, 'wiki/glim/code/ledger.md'); fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(/30 seconds to slot_7/, 'often'));`);
  const r = improve(v, ['round', '--reason', 'exam-regression'], { VAULT_IMPROVE_FIXER: bad, VAULT_IMPROVE_WRITER: 'none' });
  assert.equal(r.landed.length, 0, JSON.stringify(r));
  assert.equal(v.read('wiki/glim/code/ledger.md'), before);
});
