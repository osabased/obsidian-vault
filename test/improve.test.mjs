import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeVault, pageNote, gitIn } from './fixture.mjs';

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
});

test('a replay that drops an exam that passed is a red reason naming the page that made it fail, and spends nothing', t => {
  const v = makeVault(t);
  page(v, 'ledger', ['The ledger flushes every 30 seconds to slot_7.']);
  page(v, 'saves', ['A save retries 4 times.']);
  exams(v, [
    { id: 'e1', q: 'How often does the ledger flush, and to which slot?', a: '30 seconds, slot_7' },
    { id: 'e2', q: 'How often does the ledger flush?', a: '30 seconds', must_not: ['slot_7'] },
  ]);
  assert.equal(v.run('backup.mjs').code, 0);
  const first = improve(v, ['due']).replay;
  assert.deepEqual([first.per.e1.pass, first.per.e2.pass], [true, false], 'a must-not token beside the answer fails its exam');
  page(v, 'ledger', ['The ledger flushes often.']);
  page(v, 'saves', ['A save retries 5 times.']);
  const r = improve(v, ['due']);
  const drop = r.reasons.find(x => x.name === 'exam-drop');
  assert.ok(drop?.red, JSON.stringify(r.reasons));
  assert.match(drop.detail, /by cause: page glim\/code\/ledger: e1$/);
  assert.equal(r.action, 'replayed');
  assert.equal(spent(v), '');
});

test('a drop that a commit to the tools made names that commit, inside the merge that brought it', t => {
  const v = makeVault(t);
  page(v, 'ledger', ['The ledger flushes every 30 seconds to slot_7.']);
  exams(v, [{ id: 'e1', q: 'How often does the ledger flush, and to which slot?', a: '30 seconds, slot_7' }]);
  v.checkout();
  improve(v, ['due']);
  const git = gitIn(v.root);
  const harmless = n => {
    v.write(`tools/lib/harmless-${n}.mjs`, `export const n = ${n};\n`);
    git('add', '-A', 'tools');
    git('commit', '-q', '-m', `harmless ${n}`);
  };
  harmless(1);
  git('checkout', '-q', '-b', 'side');
  harmless(2);
  const lookup = 'tools/lib/handlers/lookup-call.mjs';
  v.write(lookup, v.read(lookup).replace('export async function lookupCall(event) {', 'export async function lookupCall(event) {\n  if (event) return null;'));
  git('commit', '-q', '-am', 'lookups find nothing');
  git('checkout', '-q', '-');
  git('merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  harmless(3);
  const drop = improve(v, ['due']).reasons.find(x => x.name === 'exam-drop');
  assert.match(drop?.detail ?? '', /by cause: commit [0-9a-f]{7} \(lookups find nothing\): e1$/);
  assert.match(drop.causes.e1, /^commit [0-9a-f]{7} \(lookups find nothing\)$/);
});

test('a drop that needs the old tools and the old pages both says so', t => {
  const v = makeVault(t);
  page(v, 'ledger', ['The ledger flushes every 30 seconds to slot_7.']);
  exams(v, [{ id: 'e1', q: 'How often does the ledger flush, and to which slot?', a: '30 seconds, slot_7' }]);
  v.checkout();
  assert.equal(v.run('backup.mjs').code, 0);
  improve(v, ['due']);
  const lookup = 'tools/lib/handlers/lookup-call.mjs';
  v.write(lookup, v.read(lookup).replace('export async function lookupCall(event) {', 'export async function lookupCall(event) {\n  if (event) return null;'));
  gitIn(v.root)('commit', '-q', '-am', 'lookups find nothing');
  page(v, 'ledger', ['The ledger flushes often.']);
  const drop = improve(v, ['due']).reasons.find(x => x.name === 'exam-drop');
  assert.equal(drop?.causes?.e1, "the last replay's tools and pages together", JSON.stringify(drop));
});

test('the grader takes a paraphrase of the answer, but not a sheet row id for a value', async t => {
  const { hit } = await makeVault(t).import('lib/improve/replay.mjs');
  const yes = [
    ['The splash sheet is 8×8, asset 10000000001.', '8x8 splash, asset id 10000000001'],
    ['Beam2 is tipped 30 degrees; its Width is 40.', '30 tilt; widths 40'],
    ['The smoke uses a Grid8x8 flipbook with nine particles.', 'smoke 8x8 flipbook, 9 particles'],
    ['The smoke flipbook is 8 x 8.', 'smoke Grid8x8 flipbook'],
    ['Orbit radius 45 studs.', 'orbit radius 44.9979'],
    ['| Embers | #16 | Color #232323 |', 'Embers #232323'],
    ['The root is read from Collection.Root.', 'Datatype.Collection.Root'],
  ];
  for (const [text, answer] of yes) assert.ok(hit(text, answer), `${answer} in ${text}`);
  assert.ok(!hit('| Rock | #15 | Embers #16 EmitCount 5 |', 'Embers EmitCount 15'), 'a row id is not a value');
  assert.ok(!hit('Orbit radius 4 studs.', 'orbit radius 4.4'), 'one significant digit is not a match');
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
