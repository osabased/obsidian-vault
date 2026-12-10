import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, pageNote, sourcePage, lintFound } from './fixture.mjs';

// Lint's page-shape checks keep a growing vault readable for agents: a page or a section too long to read whole, a page
// whose claims cite nothing, and two pages that say the same thing. Each is a warning, with its threshold under lint in
// vault.config.json.

// Words that differ from seed to seed, so two pages share runs of words only where a test means them to.
function prose(seed, count) {
  const syl = ['ka', 'lo', 'mi', 'ren', 'tu', 'sa', 'vo', 'ne', 'qui', 'dra', 'pel', 'om'];
  let s = [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0);
  return Array.from({ length: count }, () => Array.from({ length: 2 + (next() % 3) }, () => syl[next() % syl.length]).join(''));
}
// Claim lines: bullets of ten words each, the first cited of them ending in a footnote.
const claims = (seed, count, cited = 0) => [
  ...Array.from({ length: count }, (_, i) => `- ${prose(`${seed}${i}`, 10).join(' ')}.${i < cited ? `[^${i + 1}]` : ''}`),
  '', ...Array.from({ length: cited }, (_, i) => `[^${i + 1}]: https://example.com/${seed}/${i}`),
];

const SIZE = /over the \d+ characters? an agent should read/;
const SECTION = /lint\.maxSectionChars/;
const CITE = /lint\.minCitedShare/;
const DUP = /lint\.duplicateShare/;

test('a page over lint.maxPageChars is told to split or move its data to raw/refs/, and one under it is not', async t => {
  const v = makeVault(t, { config: { lint: { maxPageChars: 2000 } } });
  v.write('wiki/glim/code/big.md', pageNote({ kind: 'concept', body: [prose('big', 400).join(' ')] }));
  v.write('wiki/glim/code/small.md', pageNote({ kind: 'concept', body: [prose('small', 100).join(' ')] }));
  const found = await lintFound(v, SIZE);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0].file, 'wiki/glim/code/big.md');
  assert.equal(found[0].level, 'warn');
  assert.match(found[0].msg, /Split it/);
  assert.match(found[0].msg, /raw\/refs\//);
});

test('a page with a section over lint.maxSectionChars gets one warning naming the largest, and headings under it clear it', async t => {
  const v = makeVault(t, { config: { lint: { maxSectionChars: 600 } } });
  v.write('wiki/glim/code/long-sections.md', pageNote({ kind: 'concept', body: [
    '## Setup', prose('a', 150).join(' '), '', '## Export', prose('b', 200).join(' '), '', '## Short', 'A line.'] }));
  // The same text under ### headings is read in pieces of its own.
  v.write('wiki/glim/code/split-sections.md', pageNote({ kind: 'concept', body: [
    '## Setup', '### One', prose('c', 50).join(' '), '### Two', prose('d', 50).join(' ')] }));
  const found = await lintFound(v, SECTION);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0].file, 'wiki/glim/code/long-sections.md');
  assert.match(found[0].msg, /^2 sections are over 600 characters/);
  assert.match(found[0].msg, /the largest, "Export"/);
});

test('footnote definitions count toward the sections that cite them, not the last section', async t => {
  const v = makeVault(t, { config: { lint: { maxSectionChars: 600 } } });
  // Thirty definitions at the end run past 600 characters, but the last section cites none of them.
  const defs = Array.from({ length: 30 }, (_, i) => `[^d${i}]: https://example.com/a-long-enough-source-path/${i}`);
  v.write('wiki/glim/code/many-notes.md', pageNote({ kind: 'concept', body: [
    '## One', ...Array.from({ length: 5 }, (_, i) => `- ${prose(`o${i}`, 4).join(' ')}.[^d${i}]`), '',
    '## Two', ...Array.from({ length: 5 }, (_, i) => `- ${prose(`t${i}`, 4).join(' ')}.[^d${i + 5}]`), '',
    '## Checklist', '- [ ] A line.', '', ...defs] }));
  assert.deepEqual(await lintFound(v, SECTION), []);
});

test('a page already over lint.maxPageChars gets no section or citation warning on top', async t => {
  const v = makeVault(t, { config: { lint: { maxPageChars: 2000, maxSectionChars: 600 } } });
  v.write('wiki/glim/code/huge.md', pageNote({ kind: 'concept', body: ['## All', ...claims('huge', 40)] }));
  assert.equal((await lintFound(v, SIZE)).length, 1);
  assert.deepEqual(await lintFound(v, SECTION), []);
  assert.deepEqual(await lintFound(v, CITE), []);
});

test('a concept, guide or synthesis page whose claims cite under lint.minCitedShare is warned; one that cites enough is not', async t => {
  const v = makeVault(t);
  for (const kind of ['concept', 'guide', 'synthesis']) v.write(`wiki/glim/code/bare-${kind}.md`, pageNote({ kind, body: claims(`bare${kind}`, 12) }));
  v.write('wiki/glim/code/cited.md', pageNote({ kind: 'concept', body: claims('cited', 12, 2) }));
  // A link to another note counts as much as a footnote.
  v.write('wiki/glim/code/linked.md', pageNote({ kind: 'concept', body: [...claims('linked', 10), '- See [[cited]] for the whole of it, which explains more.', '- And [[bare-guide]] for the steps that come after this one.'] }));
  const found = await lintFound(v, CITE);
  assert.deepEqual(found.map(f => f.file).sort(), ['concept', 'guide', 'synthesis'].map(k => `wiki/glim/code/bare-${k}.md`));
  assert.match(found[0].msg, /^0 of its 12 claim lines cite a source or link a note/);
});

test("topic, source and entity pages, the user's pages and pages with few claim lines are exempt from the citation share", async t => {
  const v = makeVault(t);
  v.write('raw/refs/notes.md', 'Saved notes.\n');
  v.write('wiki/glim/code/code.md', pageNote({ kind: 'topic', body: [...claims('topic', 12), '', '## Rules'] }));
  v.write('wiki/glim/code/source-notes.md', sourcePage({ source: 'raw/refs/notes.md', body: ["## Agent's reading", ...claims('source', 12), '', '## Rules'] }));
  v.write('wiki/glim/code/zq-lib.md', pageNote({ kind: 'entity', body: claims('entity', 12) }));
  v.write('wiki/glim/code/mine.md', pageNote({ kind: 'concept', extra: ['author: user'], body: claims('mine', 12) }));
  v.write('wiki/glim/code/short.md', pageNote({ kind: 'concept', body: claims('short', 7) }));
  assert.deepEqual(await lintFound(v, CITE), []);
});

test('two pages whose bodies share most of their runs of words are reported once, with the other page to merge into', async t => {
  const v = makeVault(t);
  const shared = prose('shared', 150).join(' ');
  v.write('wiki/glim/code/export-mesh.md', pageNote({ kind: 'guide', body: [shared, '', prose('own-a', 10).join(' ')] }));
  v.write('wiki/glim/layout/mesh-export.md', pageNote({ kind: 'concept', topic: 'layout', body: [shared] }));
  const found = await lintFound(v, DUP);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0].level, 'warn');
  assert.match(found[0].msg, /glim\/(export-mesh|mesh-export)/);
  assert.match(found[0].msg, /[Mm]erge/);
});

test('lint.duplicateShare is held to the pages\' exact share, not the sketch\'s estimate of it', async t => {
  const v = makeVault(t, { config: { lint: { duplicateShare: 0.55 } } });
  // A page of a shared block and one of its own has (words - 4) runs, of which (shared words - 4) are in both: 296 of
  // 496 runs between the first pair (60%), and 276 of 532 between the second (52%), each within 8 points of the limit.
  const pair = (name, sharedWords, ownWords) => {
    const shared = prose(`${name}-shared`, sharedWords).join(' ');
    for (const s of ['a', 'b']) v.write(`wiki/glim/code/${name}-${s}.md`, pageNote({ kind: 'concept', body: [`${shared} ${prose(`${name}-${s}`, ownWords).join(' ')}`] }));
  };
  pair('over', 300, 100);
  pair('under', 280, 128);
  const found = await lintFound(v, DUP);
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.match(found[0].file, /over-[ab]\.md$/);
  assert.match(found[0].msg, /: 60% of the two pages' runs/);
});

test('templated pages with their own content, and tiny identical pages, are not reported as duplicates', async t => {
  const v = makeVault(t);
  // The same headings and boilerplate, as the texture and release-note pages have, around text of each page's own: about
  // a third of each page's runs of words are shared, under the most any two pages of this vault share (49%, 2026-12-09).
  const boilerplate = prose('boilerplate', 110).join(' ');
  const templated = seed => [
    '## Overview', boilerplate, '## Items', '| Item | Size | Format |', '|---|---|---|', ...prose(`${seed}i`, 20).map((w, i) => `| ${w} | ${i * 64} | PNG |`),
    '## Notes', prose(`${seed}n`, 80).join(' '),
  ];
  for (const s of ['one', 'two', 'three']) v.write(`wiki/glim/code/pack-${s}.md`, pageNote({ kind: 'concept', body: templated(s) }));
  // Identical, but with fewer runs of words than a share can be read from.
  const stub = prose('stub', 30).join(' ');
  for (const s of ['stub-a', 'stub-b']) v.write(`wiki/glim/code/${s}.md`, pageNote({ kind: 'concept', body: [stub] }));
  assert.deepEqual(await lintFound(v, DUP), []);
});

test('lintConfig reports a page-shape threshold that is out of range, and passes good ones', async t => {
  const v = makeVault(t);
  const { lintConfig } = await v.import('lib/lint.mjs');
  const base = JSON.parse(v.read('vault.config.json'));
  const found = lint => {
    v.write('vault.config.json', JSON.stringify({ ...base, lint }));
    const out = [];
    lintConfig((level, file, msg) => out.push(`${level} ${msg}`));
    return out.filter(m => /maxPageChars|maxSectionChars|minCitedShare|duplicateShare/.test(m));
  };
  assert.deepEqual(found({ maxPageChars: 0 }), ['error lint.maxPageChars must be a whole number of characters above 0']);
  assert.deepEqual(found({ maxSectionChars: '6000' }), ['error lint.maxSectionChars must be a whole number of characters above 0']);
  assert.deepEqual(found({ minCitedShare: 1.5 }), ['error lint.minCitedShare must be a share from 0 to 1']);
  assert.deepEqual(found({ duplicateShare: 0 }), ['error lint.duplicateShare must be a share above 0, up to 1']);
  assert.deepEqual(found({ maxPageChars: 30000, maxSectionChars: 5000, minCitedShare: 0, duplicateShare: 0.6 }), []);
});
