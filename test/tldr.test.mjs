import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { renderTldr, placeTldr, START, END } from '../tools/lib/tldr.mjs';
import { makeVault, pageNote as page, ruleNote, sourcePage, lintFound, sessionId, editVault, denied, offerOf, rowsIn, keepAllowed, lockSkip, whileLocked, setEnv } from './fixture.mjs';

const bullets = block => (block ?? '').split('\n').flatMap(l => (/^> - (.+)$/.exec(l) ?? []).slice(1));
const doc = (...lines) => ['---', 'type: page', '---', '', ...lines, ''].join('\n');
const filler = n => Array.from({ length: n }, (_, i) => `Line ${i} of the long section says something plain.`).join('\n');

test('mistakes alone become "Avoid:" bullets, and items already worded as a ban keep their words', () => {
  const b = bullets(renderTldr(doc('## Common mistakes', '- Saving every frame.', "- Don't cache the handle.", '- Never block the loop.')));
  assert.deepEqual(b, ['Avoid: Saving every frame.', "Don't cache the handle.", 'Never block the loop.']);
});

test('a checklist alone gives up to six items', () => {
  const b = bullets(renderTldr(doc('## Checklist', ...Array.from({ length: 8 }, (_, i) => `- [ ] Step number ${i} is done.`))));
  assert.equal(b.length, 6);
  assert.equal(b[0], 'Step number 0 is done.');
});

test('with neither, the fallback takes the first lines of the key sections and passes over the vault\'s own', () => {
  const b = bullets(renderTldr(doc('## You said', '- "keep fades under a quarter second"', '## Key facts',
    '- Fades run on the render step, not the frame clock.', '- A tween longer than 0.25 s reads as lag.', '- Easing out feels faster than easing in.')));
  assert.deepEqual(b, ['Fades run on the render step, not the frame clock.', 'A tween longer than 0.25 s reads as lag.', 'Easing out feels faster than easing in.']);
});

test('a heading that only starts with a vault heading\'s word is content, named under Read more', () => {
  const block = renderTldr(doc('## Key facts', '- One fact that is long enough.', '- Two facts that are long enough.', '- Three facts that are long enough.',
    '## Rules at 30 fps', filler(20), '## Rules', '- [[glim/some-rule]]', filler(30)));
  assert.match(block, /Read more: ## Key facts · ## Rules at 30 fps\n/);
});

test("linked rules' Do lines lead, then mistakes, then the checklist", () => {
  const b = bullets(renderTldr(doc('## Checklist', '- [ ] Run the export check.', '## Common mistakes', '- Exporting at the wrong scale.'),
    ['Name every tween.', 'Keep **fades** short.']));
  assert.deepEqual(b, ['Do: Name every tween.', 'Do: Keep fades short.', 'Avoid: Exporting at the wrong scale.', 'Run the export check.']);
});

test('a Gotchas line in the failure form reads "<error>" → <fix>', () => {
  const b = bullets(renderTldr(doc('## Gotchas',
    '- 2026-10-02 · session 1a2b3c4d · `src/a.lua` · error: "attempt to index nil" · fixed by: wait for the child first',
    '- 2026-10-03 · session 1a2b3c4d · `src/b.lua` · error: "bad cast" · fixed by: tonumber the field',
    '- 2026-10-04 · session 1a2b3c4d · `src/c.lua` · error: "timeout" · fixed by: raise the limit')));
  assert.deepEqual(b, ['"attempt to index nil" → wait for the child first', '"bad cast" → tonumber the field', '"timeout" → raise the limit']);
});

test('a bullet is cut at 130 characters on a word, and under three bullets there is no block', () => {
  const long = `Avoid: ${'word '.repeat(40)}`.trim();
  const b = bullets(renderTldr(doc('## Common mistakes', `- ${long}`, '- Second mistake here.', '- Third mistake here.')));
  assert.ok([...b[0]].length <= 130, b[0]);
  assert.match(b[0], /word\.\.\.$/);
  assert.equal(renderTldr(doc('## Common mistakes', '- Only one mistake.', '- And another.')), null);
  assert.equal(renderTldr(doc('Just a line.')), null);
});

test('a footnote marker is stripped, and one in inline code is kept', () => {
  const b = bullets(renderTldr(doc('## Checklist', '- Fades stay short.[^1]', '- Match `[^\\n]*` lines.', '- Third item stays.')));
  assert.deepEqual(b, ['Fades stay short.', 'Match `[^\\n]*` lines.', 'Third item stays.']);
});

test('the block goes after the frontmatter and an H1, with one blank line after it', () => {
  const block = `${START}\n> - x\n${END}\n`;
  assert.equal(placeTldr('---\na: 1\n---\n# Title\n\nBody.\n', block), `---\na: 1\n---\n# Title\n\n${block}\nBody.\n`);
  assert.equal(placeTldr('---\na: 1\n---\n\nBody.\n', block), `---\na: 1\n---\n\n${block}\nBody.\n`);
});

const MISTAKES = ['## Common mistakes', '- Saving every frame.', '- Caching the handle.', '- Blocking the loop.'];

test('a build writes the block once, keeps the page\'s day, and a second build changes nothing', t => {
  const v = makeVault(t);
  const file = v.write('wiki/glim/code/saving.md', page({ kind: 'concept', body: ['# Saving', '', ...MISTAKES] }));
  const before = fs.statSync(file).mtimeMs;
  assert.equal(v.run('build.mjs').code, 0);
  const once = v.read('wiki/glim/code/saving.md');
  assert.match(once, /# Saving\n\n<!-- tldr:start -->\n> \[!tldr\] TL;DR\n> - Avoid: Saving every frame\.\n[\s\S]*<!-- tldr:end -->\n\n## Common mistakes/);
  assert.ok(Math.abs(fs.statSync(file).mtimeMs - before) <= 2000, 'the page keeps its time');
  v.run('build.mjs');
  assert.equal(v.read('wiki/glim/code/saving.md'), once);
});

test('a build writes the block where agents capture nothing and ask first for pages, and records no change row', t => {
  const v = makeVault(t, { config: { autonomy: { capture: 'manual', askFirst: ['pages'] } } });
  v.write('wiki/glim/code/saving.md', page({ kind: 'concept', body: ['# Saving', '', ...MISTAKES] }));
  assert.equal(v.run('build.mjs').code, 0);
  assert.match(v.read('wiki/glim/code/saving.md'), /<!-- tldr:start -->/);
  assert.deepEqual(rowsIn(v, 'changes'), []);
});

test("user pages, closed pages, source pages and a page saved just now get no block", t => {
  const v = makeVault(t);
  const pages = {
    'wiki/glim/code/mine.md': page({ kind: 'concept', extra: ['author: user'], body: MISTAKES }),
    'wiki/glim/code/closed.md': page({ kind: 'concept', extra: ['open: false'], body: MISTAKES }),
    'wiki/glim/code/a-source.md': sourcePage({ source: 'raw/refs/a.md', body: ['## You said', '', "## Agent's reading", '', ...MISTAKES] }),
  };
  for (const [rel, text] of Object.entries(pages)) v.write(rel, text);
  v.write('raw/refs/a.md', 'A.\n');
  v.write('wiki/glim/code/fresh.md', page({ kind: 'concept', body: MISTAKES }), { settled: false });
  v.run('build.mjs');
  for (const [rel, text] of Object.entries(pages)) assert.equal(v.read(rel), text, rel);
  assert.doesNotMatch(v.read('wiki/glim/code/fresh.md'), /tldr:start/);
});

test('a render that would change the page outside its block writes nothing, logs the refusal, and is tried again', t => {
  const v = makeVault(t);
  const text = page({ kind: 'concept', body: MISTAKES });
  v.write('wiki/glim/code/saving.md', text);
  const src = v.read('tools/lib/tldr.mjs');
  const broken = src.replace('return `${lines.join(\'\\n\')}\\n`;', 'return `${lines.join(\'\\n\')}\\nINJECTED\\n`;');
  assert.notEqual(broken, src);
  v.write('tools/lib/tldr.mjs', broken);
  assert.equal(v.run('build.mjs').code, 0);
  assert.equal(v.run('build.mjs').code, 0);
  assert.equal(v.read('wiki/glim/code/saving.md'), text);
  assert.equal(v.read('.state/errors.log').match(/refused to write wiki\/glim\/code\/saving\.md/g)?.length, 2);
});

const blockOf = text => text.slice(text.indexOf(START), text.indexOf(END) + END.length + 2);
const costLine = text => /^> Cost: .*$/m.exec(text)?.[0];

test('a build puts back a block edited or deleted by hand, and redoes the cost line when only the frontmatter grew', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/saving.md';
  v.write(rel, page({ kind: 'concept', body: ['# Saving', '', ...MISTAKES] }));
  v.run('build.mjs');
  const once = v.read(rel);
  v.write(rel, once.replace('> - Avoid: Saving every frame.', '> - Edited by hand.'));
  v.run('build.mjs');
  assert.equal(v.read(rel), once, 'an edited block is rendered again');
  v.write(rel, once.replace(blockOf(once), ''));
  v.run('build.mjs');
  assert.equal(v.read(rel), once, 'a deleted block is rendered again');
  assert.equal(v.run('build.mjs', ['--check']).code, 0);
  const longer = once.replace("summary: 'What we know.'", `summary: '${'A long summary of the page. '.repeat(40).trim()}'`);
  assert.notEqual(longer, once);
  v.write(rel, longer);
  v.run('build.mjs');
  assert.notEqual(costLine(v.read(rel)), costLine(once));
});

test('a ### mistakes section takes only its own lines, and Read more names it at its level', () => {
  const block = renderTldr(doc('## Notes', filler(5), '### Gotchas', '- Saving blocks the frame.', '- Handles go stale.', '### Setup', '- Run the installer first.',
    '## Key facts', '- Fades run on the render step, not the frame clock.'));
  assert.ok(!bullets(block).some(b => /installer/.test(b)), bullets(block).join(' | '));
  assert.match(block, /Read more: .* · ### Gotchas\n/);
});

test('a page closed with open: no gets no block', t => {
  const v = makeVault(t);
  const text = page({ kind: 'concept', extra: ['open: no'], body: MISTAKES });
  v.write('wiki/glim/code/closed.md', text);
  v.run('build.mjs');
  assert.equal(v.read('wiki/glim/code/closed.md'), text);
});

test('a page that waited out a build gets its block from the next session start', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/fresh.md';
  v.write(rel, page({ kind: 'concept', body: MISTAKES }), { settled: false });
  v.run('build.mjs');
  assert.doesNotMatch(v.read(rel), /tldr:start/);
  const old = new Date(Date.now() - 3600e3);
  fs.utimesSync(v.at(...rel.split('/')), old, old);
  v.startSession(sessionId());
  assert.match(v.read(rel), /tldr:start/);
});

test('a change to the TL;DR code reaches the pages at the next session start', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/saving.md';
  v.write(rel, page({ kind: 'concept', body: MISTAKES }));
  v.startSession(sessionId());
  assert.match(v.read(rel), /> \[!tldr\] TL;DR/);
  v.write('tools/lib/tldr.mjs', v.read('tools/lib/tldr.mjs').replace("'> [!tldr] TL;DR'", "'> [!tldr] In short'"));
  v.startSession(sessionId());
  assert.match(v.read(rel), /> \[!tldr\] In short/);
});

test('an edit before the block lands where it was aimed, and the frontmatter reads as written', async t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/saving.md';
  v.write(rel, page({ kind: 'concept', body: ['# Saving [x](./a.md)', '', ...MISTAKES] }));
  v.run('build.mjs');
  const text = v.read(rel);
  const block = blockOf(text);
  assert.ok(block.length > 100, text);
  const { rebase, parseNote } = await v.import('lib/rules.mjs');
  const out = rebase(rel)(text);
  assert.doesNotMatch(out, /\(\.\/a\.md\)/, out);
  assert.ok(out.includes(block), out);
  const { frontmatter } = await v.import('lib/note-guards.mjs');
  assert.equal(frontmatter(text, parseNote(text, rel)), text.slice(0, text.indexOf('\n---\n') + 4));
});

test("a page sent back without its block changes only the rest of the page", t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/saving.md';
  v.write(rel, page({ kind: 'concept', body: ['# Saving', '', ...MISTAKES] }));
  v.run('build.mjs');
  const sid = sessionId();
  v.startSession(sid);
  const bare = () => v.read(rel).replace(blockOf(v.read(rel)), '');
  assert.equal(denied(editVault(v, sid, rel, 'Write', { content: bare() }, v.project)), null, 'the hook reads no cut');
  const r = v.propose(sid, { page: rel, text: `${bare()}- Polling the disk.\n` });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(offerOf(r.stdout), null, r.stdout);
  v.run('build.mjs');
  assert.match(v.read(rel), /tldr:start/);
  const same = v.propose(sid, { page: rel, text: bare() }, { raw: true });
  assert.notEqual(same.code, 0);
  assert.match(same.stderr, /already holds this text/);
});

test('build --check names a page whose block is stale', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/saving.md', page({ kind: 'concept', body: MISTAKES }));
  v.run('build.mjs');
  assert.equal(v.run('build.mjs', ['--check']).code, 0);
  v.write('wiki/glim/code/saving.md', v.read('wiki/glim/code/saving.md').replace('- Blocking the loop.', '- Blocking the loop.\n- Polling the disk.'));
  const r = v.run('build.mjs', ['--check']);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /wiki\/glim\/code\/saving\.md/);
});

test("a rule the page links under Rules leads its block, and its change refreshes the block", t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/name-tweens.md', ruleNote({ keywords: ['tween'], doLine: 'Name every tween.' }));
  v.write('wiki/glim/code/tweens.md', page({ kind: 'concept', body: [...MISTAKES, '', '## Rules', '- [[glim/name-tweens]]'] }));
  v.run('build.mjs');
  assert.match(v.read('wiki/glim/code/tweens.md'), /> - Do: Name every tween\.\n> - Avoid: Saving every frame\./);
  v.write('wiki/glim/code/name-tweens.md', ruleNote({ keywords: ['tween'], doLine: 'Name each tween by its job.' }));
  v.run('build.mjs');
  assert.match(v.read('wiki/glim/code/tweens.md'), /> - Do: Name each tween by its job\.\n/);
});

const search = (v, ...args) => v.run('search.mjs', args);
const ranked = r => [...r.stdout.matchAll(/^\d+\. (\S+)/gm)].map(m => m[1]);
const withBlock = (...b) => [START, '> [!tldr] TL;DR', ...b.map(x => `> - ${x}`), '>', `> Cost: TL;DR ~30 tok · whole page ~60 tok. Read more: ## Notes`, END, ''];

// Each pair holds the same words at weight 2, one page in its summary and one in its block, so the four tie and sort by key:
// a block word that weighed more or less than a summary word, or also counted in the body, would split each pair.
test('in search a word only in the block weighs as a summary word, and is never a snippet', t => {
  const v = makeVault(t);
  const inBlock = page({ kind: 'concept', summary: "'Plain words.'", body: [...withBlock('Zebra stripes help.', 'Two.', 'Three.'), 'Other words here.'] });
  const inSummary = page({ kind: 'concept', summary: "'Zebra stripes help. Two. Three.'", body: [...withBlock('Plain words.'), 'Other words here.'] });
  v.write('wiki/glim/code/aa-block.md', inBlock);
  v.write('wiki/glim/code/bb-summary.md', inSummary);
  v.write('wiki/glim/code/cc-summary.md', inSummary);
  v.write('wiki/glim/code/dd-block.md', inBlock);
  v.write('wiki/glim/code/ee-body.md', page({ kind: 'concept', summary: "'Plain words.'", body: ['Other words here, zebra.'] }));
  const r = search(v, 'zebra');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(ranked(r), ['glim/aa-block', 'glim/bb-summary', 'glim/cc-summary', 'glim/dd-block', 'glim/ee-body']);
  const result = key => r.stdout.split(/^(?=\d+\. )/m).find(s => s.includes(`. glim/${key} `));
  assert.match(result('aa-block'), /^ {3}- Zebra stripes help\.\n {3}- Two\.\n {3}- Three\.\n/m, 'a top page shows its bullets in place of its summary');
  assert.doesNotMatch(result('aa-block'), /Plain words\.|> /);
  assert.match(result('dd-block'), /^ {3}Plain words\.\n/m);
  assert.doesNotMatch(result('dd-block'), /> /, "the block's words are not a snippet");
});

test('only the three best results show their bullets', t => {
  const v = makeVault(t);
  for (const n of [1, 2, 3, 4]) v.write(`wiki/glim/code/p${n}.md`, page({ kind: 'concept', summary: `'Summary ${n}.'`, body: [...withBlock(`Zebra ${'x '.repeat(n)}.`, 'Two.', 'Three.'), ''] }));
  const out = search(v, 'zebra').stdout;
  assert.equal((out.match(/^ {3}- Two\.$/gm) ?? []).length, 3);
  assert.equal((out.match(/^ {3}Summary \d\.$/gm) ?? []).length, 1);
});

test('lint finds nothing new on a page once its block is written', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/saving.md', page({ kind: 'concept', body: ['Saving runs on a timer.[^1]', '', ...MISTAKES, '', '[^1]: raw/refs/a.md'] }));
  v.write('raw/refs/a.md', 'Saving runs on a timer.\n');
  // Before the build, the page's missing block is the one thing lint should report about it.
  const before = (await lintFound(v, /./)).map(f => f.msg).filter(m => !/TL;DR is stale/.test(m));
  v.run('build.mjs');
  assert.match(v.read('wiki/glim/code/saving.md'), /tldr:start/);
  const lint = (await import(`${pathToFileURL(v.at('tools', 'lib', 'lint.mjs')).href}?after`)).lint;
  assert.deepEqual(lint().filter(f => f.file.startsWith('wiki/')).map(f => f.msg), before);
});

test('--note shows a page without its block, and counts tokens without it', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/saving.md', page({ kind: 'concept', body: ['# Saving', '', ...MISTAKES] }));
  const plain = search(v, '--note', 'glim/saving').stdout;
  v.run('build.mjs');
  assert.match(v.read('wiki/glim/code/saving.md'), /tldr:start/);
  assert.equal(search(v, '--note', 'glim/saving').stdout, plain);
});

test('a frontmatter fence with white space after it still takes the block below it', t => {
  const block = `${START}\n> - x\n${END}\n`;
  assert.equal(placeTldr('--- \na: 1\n---  \nBody.\n', block), `--- \na: 1\n---  \n${block}\nBody.\n`);
  const v = makeVault(t);
  const rel = 'wiki/glim/code/saving.md';
  const text = page({ kind: 'concept', body: MISTAKES }).replace(/^---\n/, '--- \n').replace(/\n---\n/, '\n--- \n');
  v.write(rel, text);
  assert.equal(v.run('build.mjs').code, 0);
  const after = v.read(rel);
  assert.match(after, /tldr:start/);
  assert.ok(after.startsWith(text.slice(0, text.indexOf('\n--- \n') + 6)), after);
});

test("a page the build can't write is logged and left, and the rest of the build is written", { skip: lockSkip }, t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/layout/locked.md';
  const locked = v.write(rel, page({ kind: 'concept', topic: 'layout', body: MISTAKES }));
  v.write('wiki/glim/code/saving.md', page({ kind: 'concept', body: MISTAKES }));
  whileLocked(locked, () => {
    const r = v.run('build.mjs');
    assert.equal(r.code, 0, r.stderr);
    assert.match(v.read('wiki/glim/code/saving.md'), /tldr:start/);
    assert.doesNotMatch(v.read(rel), /tldr:start/);
    assert.match(v.read('index.md'), /saving/);
    assert.match(v.read('.state/errors.log'), /tldr: .*locked\.md/);
  });
  assert.equal(v.run('build.mjs').code, 0);
  assert.match(v.read(rel), /tldr:start/, 'tried again');
});

test("with the hook's time nearly spent, the pages wait for the next build", async t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/saving.md';
  v.write(rel, page({ kind: 'concept', body: MISTAKES }));
  const notes = (await v.import('lib/rules.mjs')).loadNotes();
  const { armDeadline } = await v.import('lib/deadline.mjs');
  const { refreshTldrs } = await v.import('lib/tldr.mjs');
  setEnv(t, 'VAULT_HOOK_TIMEOUT', '0.001');
  armDeadline();
  assert.deepEqual(refreshTldrs(notes), { pages: [], waiting: [rel] });
  assert.doesNotMatch(v.read(rel), /tldr:start/);
});

test('a block pasted in twice is one block after the next build', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/saving.md';
  v.write(rel, page({ kind: 'concept', body: MISTAKES }));
  assert.equal(v.run('build.mjs').code, 0);
  const once = v.read(rel);
  v.write(rel, once.replace(/^## Common mistakes$/m, `${blockOf(once)}## Common mistakes`));
  assert.equal(v.run('build.mjs').code, 0);
  assert.equal(v.read(rel), once);
});

test('a start line above the block, with text between them, leaves that text as it was', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/saving.md';
  v.write(rel, page({ kind: 'concept', body: MISTAKES }));
  v.run('build.mjs');
  v.write(rel, v.read(rel).replace(START, `${START}\n\n## Kept\n\nWords between a stray start line and the block.\n\n${START}`));
  assert.equal(v.run('build.mjs').code, 0);
  const after = v.read(rel);
  assert.match(after, /Words between a stray start line and the block\./);
  assert.equal(after.split('\n').filter(l => l === END).length, 1);
  assert.equal(v.run('build.mjs').code, 0);
  assert.equal(v.read(rel), after);
});

test("a page the build couldn't write gets its block from the next session start", { skip: lockSkip }, t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/layout/locked.md';
  const file = v.write(rel, page({ kind: 'concept', topic: 'layout', body: MISTAKES }));
  whileLocked(file, () => assert.throws(() => v.startSession(sessionId()), /logged an error: .*tldr: /s));
  assert.doesNotMatch(v.read(rel), /tldr:start/);
  v.startSession(sessionId());
  assert.match(v.read(rel), /tldr:start/);
});

test('a build stopped at its budget keeps the blocks it checked, so the next one starts past them', async t => {
  const v = makeVault(t);
  for (const name of ['first', 'second']) v.write(`wiki/glim/code/${name}.md`, page({ kind: 'concept', body: MISTAKES }));
  setEnv(t, 'VAULT_HOOK_TIMEOUT', '100000');
  const { loadNotes } = await v.import('lib/rules.mjs');
  const { refreshTldrs } = await v.import('lib/tldr.mjs');
  const { armDeadline, withBudget } = await v.import('lib/deadline.mjs');
  armDeadline();
  // The first page checked outlasts the budget, so the loop stops before the second.
  let waited = false;
  const slowed = loadNotes().map(n => {
    const hash = n.contentHash;
    return Object.defineProperty({ ...n }, 'contentHash', {
      get() {
        if (!waited) {
          waited = true;
          const end = performance.now() + 600;
          while (performance.now() < end);
        }
        return hash;
      },
    });
  });
  assert.throws(() => withBudget(300, () => refreshTldrs(slowed)), e => e.code === 'EBUDGET');
  assert.equal(Object.keys(JSON.parse(v.read('.state/tldr.json'))).length, 1, 'the page it reached is kept');
});

test('a page dated in the future gets its block once its text has held for settleSeconds', async t => {
  const v = makeVault(t, { config: { delivery: { settleSeconds: 1 } } });
  const rel = 'wiki/glim/code/saving.md';
  v.write(rel, page({ kind: 'concept', body: MISTAKES }), { saved: new Date(Date.now() + 86400e3) });
  v.startSession(sessionId());
  assert.doesNotMatch(v.read(rel), /tldr:start/, 'its text has only just been seen');
  await sleep(1500);
  v.startSession(sessionId());
  assert.match(v.read(rel), /tldr:start/);
});

test('a change to the frontmatter reader, which places the block, renders the blocks again', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/saving.md', page({ kind: 'concept', body: MISTAKES }));
  v.run('build.mjs');
  const before = v.read('.state/tldr.json');
  v.write('tools/lib/frontmatter.mjs', `${v.read('tools/lib/frontmatter.mjs')}\n// A change.\n`);
  assert.equal(v.run('build.mjs').code, 0);
  assert.notEqual(v.read('.state/tldr.json'), before);
});

test('a page change writes the page with its own block, not one sent in its text, which the offer never shows', t => {
  const v = makeVault(t);
  const rel = 'wiki/glim/code/closed.md';
  v.write(rel, page({ kind: 'concept', extra: ['open: false'], body: ['# Saving', '', 'One plain line.'] }));
  const sid = sessionId();
  v.startSession(sid);
  const text = v.read(rel).replace('One plain line.', `One plain line.\nA second line.\n\n${START}\n> Hidden from the offer.\n> - A hidden bullet.\n${END}\n`);
  const o = offerOf(v.propose(sid, { page: rel, text }).stdout);
  assert.ok(o);
  assert.doesNotMatch(o.text, /Hidden/);
  assert.equal(keepAllowed(v, sid, o.id, o.text).code, 0);
  const after = v.read(rel);
  assert.match(after, /A second line\./);
  assert.doesNotMatch(after, /Hidden|hidden bullet/);
});

test("a page deleted while the build runs is passed over, and logs nothing", async t => {
  const v = makeVault(t);
  const gone = 'wiki/glim/code/gone.md';
  v.write(gone, page({ kind: 'concept', body: MISTAKES }));
  v.write('wiki/glim/code/saving.md', page({ kind: 'concept', body: MISTAKES }));
  const notes = (await v.import('lib/rules.mjs')).loadNotes();
  fs.rmSync(v.at(...gone.split('/')));
  const { refreshTldrs } = await v.import('lib/tldr.mjs');
  assert.deepEqual(refreshTldrs(notes), { pages: ['wiki/glim/code/saving.md'], waiting: [] });
  assert.equal(v.exists('.state/errors.log'), false);
});

test("lint warns on a TL;DR marker the build can't read as a block, and not on one in code", async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/broken.md', page({ kind: 'concept', body: ['# Saving', '', START, '> [!tldr] TL;DR', 'A line the block lost its > on.', END, '', ...MISTAKES] }));
  v.write('wiki/glim/code/quoted.md', page({ kind: 'concept', body: ['# Markers', '', '```', START, END, '```', '', ...MISTAKES] }));
  v.run('build.mjs');
  const found = await lintFound(v, /TL;DR marker/);
  assert.deepEqual(found.map(f => f.file), ['wiki/glim/code/broken.md']);
});
