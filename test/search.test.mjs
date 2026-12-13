import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { parse } from '../tools/lib/frontmatter.mjs';
import { toolNamed } from '../tools/mcp/tools.mjs';
import * as claudeCode from '../tools/adapters/claude-code/adapter.mjs';
import { makeVault, ruleNote, pageNote as page, sha256, cleanEnv } from './fixture.mjs';

const search = (v, ...args) => v.run('search.mjs', args);
// Each result starts with its rank and key, so the keys in order are the ranking.
const ranked = r => [...r.stdout.matchAll(/^\d+\. (\S+)/gm)].map(m => m[1]);

test('notes rank by where the words are: a name or keyword beats a passing mention in the body', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/fade-easing.md', page({ kind: 'concept', summary: "'How fades ease.'" }));
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['easing'], summary: "'Motion on screens.'" }));
  v.write('wiki/glim/code/layout-grid.md', page({ kind: 'concept', body: ['Cards sit on a grid. Easing is out of scope here.'] }));
  v.write('wiki/glim/code/colors.md', page({ kind: 'concept', body: ['Nothing on the subject.'] }));
  const r = search(v, 'easing');
  assert.equal(r.code, 0, r.stderr);
  const order = ranked(r);
  assert.deepEqual(order.slice(0, 2).sort(), ['glim/fade-easing', 'glim/motion']);
  assert.deepEqual(order.slice(2), ['glim/layout-grid']);
});

test("a rule's Do line counts less than its keywords", t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/alpha.md', ruleNote({ keywords: ['stripes'], doLine: 'Paint zebra.' }));
  v.write('wiki/glim/code/beta.md', ruleNote({ keywords: ['zebra'], doLine: 'Paint stripes.' }));
  assert.deepEqual(ranked(search(v, 'zebra')), ['glim/beta', 'glim/alpha']);
});

test('a result gives its kind, topic, summary or Do line, path, and the section that holds the words', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/lit-types.md', page({ kind: 'concept', summary: "'What the type checker does.'", body: ['Intro.', '', 'The checker runs in strict mode on save.'] }));
  v.write('wiki/glim/code/strict.md', ruleNote({ keywords: ['strict'], doLine: 'Start files with a purpose line.' }));
  const r = search(v, 'strict');
  assert.equal(r.code, 0, r.stderr);
  const path = rel => v.at(...rel.split('/')).replace(/\\/g, '/');
  assert.equal(r.stdout, [
    '1. glim/strict · rule · topic code',
    '   Do: Start files with a purpose line.',
    `   ${path('wiki/glim/code/strict.md')}`,
    '2. glim/lit-types · concept page · topic code',
    '   What the type checker does.',
    `   ${path('wiki/glim/code/lit-types.md')}`,
    '',
    'Intro.',
    '',
    'The checker runs in strict mode on save.',
    '',
    '',
  ].join('\n'));
});

test('words match across case, accents and plurals, and stopwords match nothing', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/cafe.md', page({ kind: 'concept', body: ['The Café menu has three entries.'] }));
  v.write('wiki/glim/code/buttons.md', page({ kind: 'concept', body: ['A button per entry.'] }));
  assert.deepEqual(ranked(search(v, 'CAFE')), ['glim/cafe']);
  assert.deepEqual(ranked(search(v, 'entry')).sort(), ['glim/buttons', 'glim/cafe']);
  assert.deepEqual(ranked(search(v, 'button')), ['glim/buttons']);
  const r = search(v, 'the');
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'No notes match "the".\n');
});

test('--domain, --kind and --topic narrow the results', t => {
  const v = makeVault(t, { domains: { other: { title: 'Other', vaultOnly: true, topics: [] } } });
  v.write('wiki/glim/layout/pad.md', ruleNote({ keywords: ['padding'], topic: 'layout' }));
  v.write('wiki/glim/layout/pad-fact.md', ruleNote({ kind: 'knowledge', basis: 'stated', applies_to: ['src/**'], extra: ['as_of: 2026-10-01'], topic: 'layout', doLine: 'Padding is in pixels.' }));
  v.write('wiki/glim/code/padding.md', page({ kind: 'concept', topic: 'code' }));
  v.write('wiki/other/layout/padding-scale.md', page({ kind: 'concept', domain: 'other', topic: 'layout' }));
  assert.deepEqual(ranked(search(v, 'padding', '--domain', 'other')), ['other/padding-scale']);
  assert.deepEqual(ranked(search(v, 'padding', '--kind', 'rule')).sort(), ['glim/pad', 'glim/pad-fact']);
  assert.deepEqual(ranked(search(v, 'padding', '--kind', 'knowledge')), ['glim/pad-fact']);
  assert.deepEqual(ranked(search(v, 'padding', '--kind', 'concept', '--topic', 'Layout')), ['other/padding-scale']);
  assert.match(search(v, 'padding', '--kind', 'knowledge').stdout, /^1\. glim\/pad-fact · knowledge rule · topic layout$/m);
});

test('superseded rules are left out, and a note the hooks skip says why', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/old.md', ruleNote({ keywords: ['zebra'], extra: ['superseded_by: glim/new'] }));
  v.write('wiki/glim/code/new.md', ruleNote({ keywords: ['zebra'] }));
  v.write('wiki/glim/code/broken.md', ruleNote({ keywords: ['zebra'], notLine: '' }));
  const r = search(v, 'zebra');
  assert.deepEqual(ranked(r).sort(), ['glim/broken', 'glim/new']);
  assert.match(r.stdout, /^\d\. glim\/broken · rule · topic code · not delivered: no \*\*Not:\*\* line$/m);
});

test('--raw also searches the text under raw/refs/, and the filters leave it out', t => {
  const v = makeVault(t);
  v.write('raw/refs/shop-article.md', ['---', 'url: https://example.com/shop', 'fetched: 2026-10-01', '---', '', 'Shop screens need a featured shelf.', ''].join('\n'));
  v.write('raw/refs/shot.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x73, 0x68, 0x65, 0x6c, 0x66]));
  v.write('wiki/glim/code/shop.md', page({ kind: 'concept', body: ['The shop.'] }));
  assert.deepEqual(ranked(search(v, 'shelf')), []);
  const r = search(v, 'shelf', '--raw');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^1\. raw\/refs\/shop-article\.md · raw file\n {3}.*\/raw\/refs\/shop-article\.md\n {3}> Shop screens need a featured shelf\.$/m);
  assert.deepEqual(ranked(r), ['raw/refs/shop-article.md']);
  assert.deepEqual(ranked(search(v, 'shop', '--raw', '--kind', 'concept')), ['glim/shop']);
});

test('--raw searches a binary source through its derived text', t => {
  const v = makeVault(t);
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from([0xff, 0xfe, 0x00])]);
  v.write('raw/refs/paper.pdf', pdf);
  v.write(`derived/${sha256(pdf)}.md`, ['---', 'kind: pdf', 'extractor: fixture', "extractor_version: '1'", 'source: raw/refs/paper.pdf', '---', '[p. 1]', 'The goldfish stuck to a window screen.', ''].join('\n'));
  const r = search(v, 'goldfish window', '--raw');
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(ranked(r), ['raw/refs/paper.pdf']);
  assert.doesNotMatch(r.stdout, /\[p\. 1\]/);
});

// A cache bucket keeps only the files its last call named, so a --raw search sharing lint's would drop the hashes of a
// bundle's files and the next lint would hash them all again.
test("--raw keeps its hashes apart from lint's, so a search drops none of lint's", t => {
  const v = makeVault(t);
  v.write('raw/refs/paper.pdf', Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from([0xff, 0xfe, 0x00])]));
  const files = ['a.bin', 'b.bin'].map(f => `raw/refs/kit/${f}`);
  files.forEach((f, i) => v.write(f, Buffer.from([0xff, 0x00, i])));
  v.write('raw/refs/kit/source.md', ['---', 'url: https://example.com/kit', 'fetched: 2026-10-01', 'sha256:', ...files.map(f => `  - '${sha256(fs.readFileSync(v.at(...f.split('/'))))}  ${f.slice('raw/refs/kit/'.length)}'`), '---', ''].join('\n'));
  v.run('lint.mjs', []);
  const lintHashes = () => Object.keys(JSON.parse(fs.readFileSync(v.at('.state', 'cache', '.hashes.json'), 'utf8')).notes ?? {}).sort();
  const before = lintHashes();
  assert.deepEqual(before, files);
  assert.equal(search(v, 'anything', '--raw').code, 0);
  assert.deepEqual(lintHashes(), before);
});

test('--limit caps the results and says how many more matched', t => {
  const v = makeVault(t);
  for (const s of ['aa', 'bb', 'cc']) v.write(`wiki/glim/code/${s}.md`, page({ kind: 'concept', body: ['Gizmo.'] }));
  const r = search(v, 'gizmo', '--limit', '2');
  assert.equal(ranked(r).length, 2);
  assert.match(r.stdout, /^1 more matched\. Raise --limit to see it\.$/m);
});

test('a bad call prints the usage and exits 2, and --help lists the filters', t => {
  const v = makeVault(t);
  for (const args of [[], ['  '], ['x', '--limit', '0'], ['x', '--limit', 'two'], ['x', '--kind', 'rules'], ['x', '--colour']]) {
    const r = search(v, ...args);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.stderr, /^usage: node tools\/search\.mjs "<words>"/);
  }
  const h = search(v, '--help');
  assert.equal(h.code, 0);
  assert.match(h.stdout, /keywords/);
  assert.match(h.stdout, /--raw/);
});

// Text enough to put a note past the size --note prints whole, so it lists its sections.
const filler = 'Filler words. '.repeat(1200);
// A page with sections at two levels, a heading-shaped line inside a code fence, and a footnote cited above its section.
const easing = (extra = []) => page({
  kind: 'concept', topic: 'motion', summary: "'How fades ease.'", extra,
  body: [
    'Intro line.', '', filler, '', '## Easing basics', '', 'Ease out for entries.[^1]', '', '### Curves', '', 'Use cubic curves.', '',
    '```md', '## Not a heading', '```', '', '## Timing', '', 'Keep it short.', '', '[^1]: measured 2026-10-02 · timed in a trace',
  ],
});
const at = (v, rel) => v.at(...rel.split('/')).replace(/\\/g, '/');

test('--note lists a note\'s sections with their size in tokens, after a head line, and needs no words', t => {
  const v = makeVault(t);
  v.write('wiki/glim/motion/easing.md', easing());
  const r = search(v, '--note', 'glim/easing');
  assert.equal(r.code, 0, r.stderr);
  const out = r.stdout.split('\n');
  assert.deepEqual(out.slice(0, 2), ['glim/easing · concept page · topic motion', `   ${at(v, 'wiki/glim/motion/easing.md')}`]);
  assert.deepEqual(out.slice(2, -1).map(l => l.replace(/~[\d.]+k? tok$/, '~N tok')), ['(top) · ~N tok', '  ## Easing basics · ~N tok', '    ### Curves · ~N tok', '  ## Timing · ~N tok']);
  // The slug alone finds the note when only one note has it.
  assert.equal(search(v, '--note', 'easing').stdout, r.stdout);
});

test('a rule over 4000 tokens lists (top), which holds its Do, Not and Because lines, before its sections', t => {
  const v = makeVault(t);
  const examples = Array.from({ length: 200 }, (_, i) => `- Example ${i + 1}: a fade that runs a little too long and hides the button under it.`);
  const rule = ruleNote({ doLine: 'Keep fades under 200 ms.', notLine: 'Fade a whole screen.', because: 'Long fades hide the controls.' });
  v.write('wiki/glim/code/fades.md', rule.replace('## Examples\n', `## Examples\n${examples.join('\n')}\n`));
  const list = search(v, '--note', 'glim/fades');
  assert.equal(list.code, 0, list.stderr);
  assert.deepEqual(list.stdout.split('\n').slice(2, -1).map(l => l.replace(/~[\d.]+k? tok$/, '~N tok')), ['(top) · ~N tok', '  ## Examples · ~N tok', '  ## Evidence · ~N tok']);
  const top = search(v, '--note', 'glim/fades', '--heading', '(top)');
  assert.match(top.stdout, /\n\n\*\*Do:\*\* Keep fades under 200 ms\.\n\*\*Not:\*\* Fade a whole screen\.\n\*\*Because:\*\* Long fades hide the controls\.\n/);
});

test('a section\'s size counts its subsections, in tens of tokens below a thousand and in thousands past it', t => {
  const v = makeVault(t);
  v.write('wiki/glim/motion/long.md', page({ kind: 'concept', topic: 'motion', body: ['## Big', '', 'x'.repeat(16400), '', '## Small', '', 'Short.'] }));
  const r = search(v, '--note', 'glim/long');
  assert.match(r.stdout, /^ {2}## Big · ~4\.1k tok$/m);
  assert.match(r.stdout, /^ {2}## Small · ~10 tok$/m);
});

test('the three best results print the section holding the most of the words, cut past 1200 tokens, with its footnotes', t => {
  const v = makeVault(t);
  v.write('wiki/glim/motion/easing.md', easing());
  const r = search(v, 'ease', 'entries');
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /\n\n## Easing basics\n\nEase out for entries\.\[\^1\]\n\[\^1\]: measured 2026-10-02 · timed in a trace\n/);
  assert.ok(!r.stdout.includes('Use cubic curves.'), r.stdout);
  // One word of two is too few to stand for the question.
  v.write('wiki/glim/motion/drift.md', page({ kind: 'concept', topic: 'motion', body: ['## Drift', '', 'Entries drift.'] }));
  assert.ok(!search(v, 'drift', 'zebra').stdout.includes('## Drift'));
  v.write('wiki/glim/motion/huge.md', page({ kind: 'concept', topic: 'motion', body: ['## Huge zebra', '', ...Array.from({ length: 400 }, (_, i) => `zebra line ${i} of the long section`)] }));
  const big = search(v, 'huge', 'zebra').stdout;
  assert.match(big, /\n\[… section continues; read it with note and heading\]\n/);
  assert.ok(Buffer.byteLength(big) / 4 < 1300, String(Buffer.byteLength(big)));
  // A paragraph longer than the cap on one line is cut, not dropped.
  v.write('wiki/glim/motion/wide.md', page({ kind: 'concept', topic: 'motion', body: ['## Wide quagga', '', `Quagga wide ${'stripes run on '.repeat(600)}`] }));
  assert.match(search(v, 'wide', 'quagga').stdout, /\n\nQuagga wide stripes run on [^\n]*…\n\[… section continues/);
  // Past the third result, and with --raw, a result keeps its one line.
  for (const n of [1, 2, 3, 4]) v.write(`wiki/glim/motion/z${n}.md`, page({ kind: 'concept', topic: 'motion', keywords: ['zebra', 'huge'], body: ['Zebra huge one.'] }));
  const many = search(v, 'huge', 'zebra').stdout;
  assert.equal(many.split('\n\n').length - 1, 3 * 2, many);
});

test('--note with --heading prints the first section whose heading holds the words, to the next heading of its level or higher', t => {
  const v = makeVault(t);
  v.write('wiki/glim/motion/easing.md', easing());
  const r = search(v, '--note', 'glim/easing', '--heading', 'BASICS');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, [
    'glim/easing · concept page · topic motion', `   ${at(v, 'wiki/glim/motion/easing.md')}`, '',
    '## Easing basics', '', 'Ease out for entries.[^1]', '', '### Curves', '', 'Use cubic curves.', '', '```md', '## Not a heading', '```',
    '', '[^1]: measured 2026-10-02 · timed in a trace', '',
  ].join('\n'));
  // A ### section ends at the next ##, and a heading-shaped line in a fence ends nothing.
  const c = search(v, '--note', 'glim/easing', '--heading', 'curves');
  assert.equal(c.stdout.split('\n').slice(3).join('\n'), ['### Curves', '', 'Use cubic curves.', '', '```md', '## Not a heading', '```', ''].join('\n'));
});

test('the head line says how far the note can be trusted: a rule\'s basis, a knowledge rule\'s date, a page the user wrote', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/said.md', ruleNote({ basis: 'pick', always: true }));
  v.write('wiki/glim/code/guess.md', ruleNote({ basis: 'inferred', always: true }));
  v.write('wiki/glim/code/seen.md', ruleNote({ basis: 'reading', kind: 'practice', always: true }));
  v.write('wiki/glim/code/fact.md', ruleNote({ kind: 'knowledge', basis: 'stated', applies_to: ['src/**'], extra: ['as_of: 2026-10-01'] }));
  v.write('wiki/glim/code/mine.md', page({ kind: 'concept', extra: ['author: user'] }));
  const head = key => search(v, '--note', key).stdout.split('\n')[0];
  assert.equal(head('glim/said'), "glim/said · rule · topic code · trust: the user's");
  assert.equal(head('glim/guess'), "glim/guess · rule · topic code · trust: agent's generalization");
  assert.equal(head('glim/seen'), "glim/seen · rule · topic code · trust: agent's reading");
  assert.equal(head('glim/fact'), 'glim/fact · knowledge rule · topic code · trust: as of 2026-10-01');
  assert.equal(head('glim/mine'), 'glim/mine · concept page · topic code · trust: you said');
});

test('an unknown note, a slug two notes share, and a missing heading each refuse with what there is', t => {
  const v = makeVault(t, { domains: { other: { title: 'Other', vaultOnly: true, topics: [] } } });
  v.write('wiki/glim/motion/easing.md', easing());
  v.write('wiki/other/motion/easing.md', page({ kind: 'concept', domain: 'other', topic: 'motion' }));
  v.write('wiki/glim/motion/easing-curves.md', page({ kind: 'concept', topic: 'motion' }));
  const unknown = search(v, '--note', 'glim/eas');
  assert.equal(unknown.code, 1);
  assert.match(unknown.stderr, /^Refused: no note is glim\/eas\. Notes whose name holds it: glim\/easing, glim\/easing-curves\./);
  const none = search(v, '--note', 'zebra');
  assert.equal(none.code, 1);
  assert.match(none.stderr, /^Refused: no note is zebra\. Search for it by its words\./);
  const shared = search(v, '--note', 'easing');
  assert.equal(shared.code, 1);
  assert.match(shared.stderr, /^Refused: easing names glim\/easing and other\/easing; give the one you mean\./);
  const heading = search(v, '--note', 'glim/easing', '--heading', 'springs');
  assert.equal(heading.code, 1);
  assert.match(heading.stderr, /^Refused: glim\/easing has no heading holding "springs"\. Its headings: \(top\), Easing basics, Curves, Timing\./);
});

test('the json form takes note and heading, and with note ignores the search fields a model sends along', t => {
  const v = makeVault(t);
  v.write('wiki/glim/motion/easing.md', easing());
  const r = v.run('search.mjs', ['--json'], { input: { note: 'glim/easing', heading: 'timing' } });
  assert.equal(r.code, 0, r.stderr);
  // The last section holds the page's footnote definitions, which it doesn't cite, so they stay out.
  assert.equal(r.stdout.split('\n').slice(3).join('\n'), '## Timing\n\nKeep it short.\n');
  // Haiku sent words with note in the live check even when told not to, so note reads the section regardless.
  const extra = v.run('search.mjs', ['--json'], { input: { note: 'glim/easing', heading: 'timing', words: 'x', kind: 'rule', limit: 'many' } });
  assert.equal(extra.stdout, r.stdout, extra.stderr);
  assert.equal(search(v, '--note', 'glim/easing', '--raw', 'words').stdout, search(v, '--note', 'glim/easing').stdout);
  for (const input of [{ heading: 'timing', words: 'x' }, { note: ' ' }, {}]) {
    const bad = v.run('search.mjs', ['--json'], { input });
    assert.equal(bad.code, 2, JSON.stringify(input));
  }
  assert.equal(search(v, '--heading', 'timing', 'x').code, 2);
});

test('a footnote-shaped line inside a code fence stays in the section that holds it', t => {
  const v = makeVault(t);
  v.write('wiki/glim/motion/notes.md', page({ kind: 'concept', topic: 'motion', body: ['## Syntax', '', '```md', '[^1]: a footnote looks like this', '```', '', '## Other', '', 'Text.'] }));
  assert.ok(search(v, '--note', 'glim/notes', '--heading', 'syntax').stdout.includes('```md\n[^1]: a footnote looks like this\n```'));
});

test('the vault-lookup agent names the search tool as the plugin\'s server exposes it', () => {
  const repo = path.resolve(import.meta.dirname, '..');
  const plugin = JSON.parse(fs.readFileSync(path.join(repo, '.claude-plugin', 'plugin.json'), 'utf8'));
  const agent = parse(fs.readFileSync(path.join(repo, 'agents', 'vault-lookup.md'), 'utf8')).data;
  const [server] = Object.keys(plugin.mcpServers);
  assert.ok(toolNamed('search'));
  assert.equal(agent.tools, `mcp__plugin_${plugin.name}_${server}__search`);
  // Claude Code names a plugin's agent <plugin>:<agent>, which the session start tells the main session to ask.
  assert.equal(claudeCode.capabilities.lookupAgent, `${plugin.name}:${agent.name}`);
});

test('--note reads a superseded note, and its head line says what replaced it', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/old.md', ruleNote({ keywords: ['zebra'], extra: ['superseded_by: glim/new'] }));
  v.write('wiki/glim/code/new.md', ruleNote({ keywords: ['zebra'] }));
  assert.equal(search(v, '--note', 'glim/old').stdout.split('\n')[0], "glim/old · rule · topic code · trust: the user's · superseded by glim/new");
});

test('--note finds a moved note by the key it had before the move', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/new.md', ruleNote({ keywords: ['zebra'], extra: ['moved_from: other/old'] }));
  assert.match(search(v, '--note', 'other/old').stdout, /^glim\/new · rule/);
});

test('--note prints a note under 4000 tokens whole after its head line, and lists a longer one\'s sections', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/rule.md', ruleNote({ doLine: 'Paint zebra.', notLine: 'Paint stripes.', because: 'Zebras.' }));
  const short = search(v, '--note', 'glim/rule');
  assert.equal(short.code, 0, short.stderr);
  const out = short.stdout.split('\n');
  assert.match(out[0], /^glim\/rule · rule/);
  assert.equal(out[2], '');
  assert.match(short.stdout, /\*\*Do:\*\* Paint zebra\.\n\*\*Not:\*\* Paint stripes\.\n\*\*Because:\*\* Zebras\.\n/);
  assert.match(short.stdout, /\n## Evidence\n/);
  assert.ok(!/ · ~\d+ tok$/m.test(short.stdout), short.stdout);
  assert.equal(v.run('search.mjs', ['--json'], { input: { note: 'glim/rule', heading: null } }).stdout, short.stdout);
  v.write('wiki/glim/code/code.md', page({ kind: 'concept', body: ['    code line', '', 'Tail.'] }));
  assert.match(search(v, '--note', 'glim/code').stdout, /\n\n {4}code line\n\nTail\.\n$/);
  // At 4000 tokens the note lists its sections.
  v.write('wiki/glim/code/under.md', page({ kind: 'concept', body: ['x'.repeat(15999)] }));
  assert.match(search(v, '--note', 'glim/under').stdout, /\n\nx{15999}\n$/);
  v.write('wiki/glim/code/edge.md', page({ kind: 'concept', body: ['x'.repeat(16000)] }));
  assert.match(search(v, '--note', 'glim/edge').stdout, /\n\(top\) · ~4\.0k tok\n$/);
});

test('--note lists the text above the first heading as (top), and headings at every level', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/rule.md', ruleNote({ doLine: 'Paint zebra.', notLine: 'Paint stripes.', because: 'Zebras.' }));
  v.write('wiki/glim/code/flat.md', page({ kind: 'concept', body: ['The cap is 12.', '', filler] }));
  v.write('wiki/glim/code/deep.md', page({ kind: 'concept', body: ['# Title', '', 'Lead.', '', filler, '', '## A', '', '#### Deep', '', 'Deep text.'] }));
  const list = key => search(v, '--note', key).stdout.split('\n').slice(2, -1).map(l => l.replace(/~[\d.]+k? tok$/, '~N tok'));
  assert.deepEqual(list('glim/flat'), ['(top) · ~N tok']);
  assert.deepEqual(list('glim/deep'), ['# Title · ~N tok', '  ## A · ~N tok', '      #### Deep · ~N tok']);
  const top = search(v, '--note', 'glim/rule', '--heading', 'top');
  assert.equal(top.code, 0, top.stderr);
  assert.match(top.stdout, /\n\n\*\*Do:\*\* Paint zebra\.\n\*\*Not:\*\* Paint stripes\.\n\*\*Because:\*\* Zebras\.\n$/);
  assert.match(search(v, '--note', 'glim/flat', '--heading', '(top)').stdout, /\n\nThe cap is 12\.\n\n(Filler words\. ?)+\n$/);
  assert.match(search(v, '--note', 'glim/deep', '--heading', 'deep').stdout, /\n\n#### Deep\n\nDeep text\.\n$/);
});

test('--heading takes the heading that is the words before one that holds them all, in any order, and reads each heading of that name', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/guide.md', page({
    kind: 'guide', body: [
      '## Ground rules', '', 'G.', '', '## Rules', '', 'R.', '', '## Common mistakes and gotchas', '', 'M.', '',
      '## Part one', '', '### Gotchas', '', 'One.', '', '## Part two', '', '### Gotchas', '', 'Two.',
    ],
  }));
  const read = words => {
    const r = search(v, '--note', 'glim/guide', '--heading', words);
    assert.equal(r.code, 0, `${words}: ${r.stderr}`);
    return r.stdout.split('\n').slice(3).join('\n');
  };
  assert.equal(read('rules'), '## Rules\n\nR.\n');
  assert.equal(read('ground'), '## Ground rules\n\nG.\n');
  assert.equal(read('gotchas mistakes'), '## Common mistakes and gotchas\n\nM.\n');
  assert.equal(read('Gotchas'), '### Gotchas\n\nOne.\n\n### Gotchas\n\nTwo.\n');
  // A heading copied from the listing, marks and size included, reads its section.
  assert.equal(read('## Rules · ~10 tok'), '## Rules\n\nR.\n');
});

test('a section brings only the footnotes its prose cites, and footnote-shaped lines the user said stay in their section', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/cites.md', page({
    kind: 'concept', body: [
      '## Syntax', '', 'Write `[^1]` to cite.', '', '## You said', '', '[^9]: the user typed this', '', '## Notes', '', 'Real.[^1]', '',
      '[^1]: measured 2026-10-02 · timed in a trace',
    ],
  }));
  const read = h => search(v, '--note', 'glim/cites', '--heading', h).stdout;
  assert.ok(!read('syntax').includes('measured'), read('syntax'));
  assert.ok(read('you said').includes('[^9]: the user typed this'), read('you said'));
  assert.ok(read('notes').includes('[^1]: measured 2026-10-02'), read('notes'));
  // A footnote defined twice reads as its first definition, as Markdown renders it.
  v.write('wiki/glim/code/twice.md', page({ kind: 'concept', body: ['## Notes', '', 'Real.[^1]', '', '[^1]: measured 2026-10-02 · first', '[^1]: measured 2026-10-03 · second'] }));
  assert.match(search(v, '--note', 'glim/twice', '--heading', 'notes').stdout, /\[\^1\]: measured 2026-10-02 · first\n?$/);
  const ranked = search(v, 'twice', 'real').stdout;
  assert.match(ranked, /measured 2026-10-02 · first/, ranked);
  assert.doesNotMatch(ranked, /second/);
});

test('--note takes a key or slug in any case, with spaces or underscores, or the note\'s path', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/Upper.md', page({ kind: 'concept' }));
  v.write('wiki/glim/code/My Note.md', page({ kind: 'concept' }));
  v.write('wiki/glim/code/snake_case.md', page({ kind: 'concept' }));
  for (const ref of ['Upper', 'upper', 'glim/Upper', 'glim/upper', 'My Note', 'glim/my note', 'snake_case', 'glim/snake_case',
    'wiki/glim/code/Upper.md', at(v, 'wiki/glim/code/Upper.md'), v.at('wiki', 'glim', 'code', 'Upper.md')]) {
    const r = search(v, '--note', ref);
    assert.equal(r.code, 0, `${ref}: ${r.stderr}`);
    assert.match(r.stdout, /^glim\/\S.* · concept page/, ref);
  }
});

test('two notes of one key name their files, and each file reads by its path', t => {
  const v = makeVault(t);
  v.write('wiki/glim/motion/dup.md', page({ kind: 'concept', topic: 'motion', body: ['Motion.'] }));
  v.write('wiki/glim/code/dup.md', page({ kind: 'concept', topic: 'code', body: ['Code.'] }));
  for (const ref of ['dup', 'glim/dup']) {
    const r = search(v, '--note', ref);
    assert.equal(r.code, 1, ref);
    assert.match(r.stderr, /wiki\/glim\/code\/dup\.md and wiki\/glim\/motion\/dup\.md/, ref);
  }
  assert.match(search(v, '--note', 'wiki/glim/motion/dup.md', '--heading', 'top').stdout, /\n\nMotion\.\n$/);
});

test('an empty or null note or heading counts as not given', t => {
  const v = makeVault(t);
  v.write('wiki/glim/motion/easing.md', easing());
  for (const input of [{ words: 'zebra', note: '' }, { words: 'zebra', heading: '' }, { words: 'zebra', note: null, heading: null }]) {
    const r = v.run('search.mjs', ['--json'], { input });
    assert.equal(r.code, 0, `${JSON.stringify(input)}: ${r.stderr}`);
    assert.match(r.stdout, /^No notes match "zebra"/);
  }
  const list = v.run('search.mjs', ['--json'], { input: { note: 'glim/easing', heading: null } });
  assert.equal(list.stdout, search(v, '--note', 'glim/easing').stdout, list.stderr);
});

test('Han, kana and Hangul count by each character and each pair, so a word inside a run without spaces finds it', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/text.md', page({ kind: 'concept', body: ['日本語のテキストとデータ and C言語, 한국어 문서.'] }));
  v.write('wiki/glim/code/other.md', page({ kind: 'concept', body: ['Plain English only.'] }));
  for (const q of ['日本語', 'テキスト', 'データ', '言語', '한국어', '語']) assert.deepEqual(ranked(search(v, q)), ['glim/text'], q);
  const { words } = await v.import('lib/search.mjs');
  // A kana's voicing mark makes another word, so it stays where an accent goes, and Hangul stays in syllables.
  assert.deepEqual(words('デ café 한'), ['デ', 'cafe', '한']);
});

test("a word of one letter or digit is found, and a contraction's tail is no word", async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/lang.md', page({ kind: 'concept', body: ['Written in C or D, with a 5 second save on the S key.'] }));
  v.write('wiki/glim/code/other.md', page({ kind: 'concept', body: ["It's plain, and the rest don't say what I'm or you'll do, or what I'd known they've done."] }));
  for (const q of ['C', '5', 'D', 'S']) assert.deepEqual(ranked(search(v, q)), ['glim/lang'], q);
  const { words } = await v.import('lib/search.mjs');
  assert.deepEqual(words("a C it's don't I'm I'd you'll we're they've IT’S 's' T"), ['c', 'don', 's', 't']);
  assert.deepEqual(words("it´s don‘t it′s it`s it''s IT＇S re-render we ll"), ['don', 'render']);
});

test('a blank or null search field counts as not given', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/saving.md', page({ kind: 'concept', summary: "'How saving works.'" }));
  const plain = v.run('search.mjs', ['--json'], { input: { words: 'saving' } });
  assert.match(plain.stdout, /^1\. glim\/saving /);
  for (const field of ['domain', 'kind', 'topic', 'raw', 'limit']) {
    for (const value of ['', ' ', null]) {
      const r = v.run('search.mjs', ['--json'], { input: { words: 'saving', [field]: value } });
      assert.equal(r.stdout, plain.stdout, `${field}: ${JSON.stringify(value)} ${r.stderr}`);
    }
  }
});

test('heading-shaped lines inside comments, and a fence closed only by a bare fence line, hide no heading', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/hidden.md', page({ kind: 'concept', body: ['## One', '<!--', '## hidden', '-->', 'a', '%%', '## also hidden', '%%', '## Two', 'b', filler] }));
  v.write('wiki/glim/code/fences.md', page({ kind: 'concept', body: ['## A', '```md', '```js', '## Inside', '```', '## B', 'c', filler] }));
  const heads = key => [...search(v, '--note', key).stdout.matchAll(/^ *#+ (.*?) · /gm)].map(m => m[1]);
  assert.deepEqual(heads('glim/hidden'), ['One', 'Two']);
  assert.deepEqual(heads('glim/fences'), ['A', 'B']);
});

test('a heading keeps its inline code and loses its comments, in the list and in a read by it', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/coded.md', page({ kind: 'concept', body: ['## Exporting `.rbxm` safely <!-- old -->', 'Export it.', '## Mode: `Atomic`', filler] }));
  const list = search(v, '--note', 'glim/coded').stdout;
  assert.match(list, /^ *## Exporting `\.rbxm` safely · /m);
  assert.match(list, /^ *## Mode: `Atomic` · /m);
  assert.match(search(v, '--note', 'glim/coded', '--heading', 'exporting rbxm').stdout, /Export it\./);
});

test('comments are hidden from what search prints and ranks, as Obsidian hides them, but stay inside code', t => {
  const v = makeVault(t);
  const body = ['Seen.', '<!--', 'DRAFT: cap is 99', '-->', 'Kept <!-- aside --> line. %%inline%%', '', '```html', '<!-- in code -->', '```', 'Use `<!-- tick -->`.'];
  v.write('wiki/glim/code/drafty.md', page({ kind: 'concept', body }));
  const whole = search(v, '--note', 'glim/drafty').stdout;
  assert.match(whole, /\n\nSeen\.\nKept line\.\n\n```html\n<!-- in code -->\n```\nUse `<!-- tick -->`\.\n$/);
  v.write('wiki/glim/code/drafty.md', page({ kind: 'concept', body: ['## Caps', ...body, filler] }));
  const read = search(v, '--note', 'glim/drafty', '--heading', 'caps').stdout;
  assert.doesNotMatch(read, /DRAFT|aside|inline/);
  assert.match(read, /<!-- in code -->/);
  assert.match(search(v, 'draft aside').stdout, /No notes match/);
});

test('sizes round up to the next unit, --help wins over the other options, and a basis that is no basis earns no trust', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/edge.md', page({ kind: 'concept', body: ['## Big', '', 'x'.repeat(3975), '', '## Small', '', 'S.', '', '## Rest', '', filler] }));
  assert.match(search(v, '--note', 'glim/edge').stdout, /^ {2}## Big · ~1\.0k tok$/m);
  const help = search(v, '--help', '--heading', 'x');
  assert.equal(help.code, 0, help.stderr);
  assert.match(help.stdout, /^usage:/);
  v.write('wiki/glim/code/weird.md', ruleNote({ basis: 'constructor' }));
  assert.ok(!search(v, '--note', 'glim/weird').stdout.includes('function'));
});

test('the hook runs the test selection on every commit, and gates only oxlint on the code paths', () => {
  // The hook gates only oxlint on the paths it names; the test selection runs on every commit.
  const hook = fs.readFileSync(path.resolve(import.meta.dirname, '..', '.githooks', 'pre-commit'), 'utf8');
  const gated = /if git diff[^\n]*grep -qE[\s\S]*?\nfi\b/.exec(hook)[0];
  assert.doesNotMatch(gated, /affected\.mjs/);
  assert.match(hook, /node test\/affected\.mjs/);
});

test('a blank filter or limit on the command line counts as not given, as it does in JSON', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/zebra.md', page({ kind: 'concept', body: ['## Zebra', '', 'A zebra crossing.'] }));
  for (const flag of ['--domain', '--kind', '--topic', '--limit']) {
    const r = search(v, 'zebra', flag, '');
    assert.equal(r.code, 0, `${flag}: ${r.stderr}`);
    assert.deepEqual(ranked(r), ['glim/zebra'], flag);
  }
});

const ON = { env: { VAULT_INDEX: '1' } };
test('with the index built, search ranks as it does in memory, and sees a note the vault writes before any rebuild', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/fade-easing.md', page({ kind: 'concept', summary: "'How fades ease.'" }));
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['easing'], summary: "'Motion on screens.'" }));
  v.write('wiki/glim/code/layout-grid.md', page({ kind: 'concept', body: ['Cards sit on a grid. Easing is out of scope here.'] }));
  const built = v.run('index-watch.mjs', ['--build'], ON);
  assert.equal(built.code, 0, built.stderr);
  assert.ok(fs.readdirSync(v.at('.state', 'index')).some(f => /^index-.+\.db$/.test(f)));
  const memory = search(v, 'easing grid');
  const indexed = v.run('search.mjs', ['easing grid'], ON);
  assert.equal(indexed.code, 0, indexed.stderr);
  assert.equal(indexed.stdout, memory.stdout);
  // The index served: a same-size edit that keeps the file's old mtime is one only a stat could miss.
  const file = v.at('wiki', 'glim', 'code', 'motion.md');
  fs.utimesSync(file, new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
  v.run('index-watch.mjs', ['--build'], ON);
  const { mtime } = fs.statSync(file);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('easing', 'zqzqzq'));
  fs.utimesSync(file, mtime, mtime);
  assert.deepEqual(ranked(search(v, 'zqzqzq')), ['glim/motion']);
  assert.deepEqual(ranked(v.run('search.mjs', ['zqzqzq'], ON)), []);
  // A note added after the build is found from the listing; no watcher runs here.
  v.write('wiki/glim/code/grid-gaps.md', page({ kind: 'concept', keywords: ['grid'], summary: "'Gaps between cards.'" }));
  assert.ok(ranked(v.run('search.mjs', ['grid'], ON)).includes('glim/grid-gaps'));
});

test("--raw finds a page's readable copy when a baseline copy of it names it as replaced, and the baseline stays out as its twin", t => {
  const v = makeVault(t);
  const head = (...more) => ['---', 'url: https://example.com/n', 'fetched: 2026-12-06', ...more, '---', ''];
  v.write('raw/refs/notes-739.md', [...head(), '- Live: The first tool would be dropped on the client.'].join('\n'));
  v.write('raw/refs/notes-739.2c24cadf.md', [...head("replaces: 'raw/refs/notes-739.md'", 'baseline: true'), 'The first tool would be dropped on the client, in the raw page.'].join('\n'));
  v.write('raw/refs/notes-739.4d5e6f70.md', [...head("replaces: 'raw/refs/notes-739.2c24cadf.md'"), 'A later change adds a zebra.'].join('\n'));
  const memory = search(v, 'tool dropped client', '--raw');
  assert.deepEqual(ranked(memory), ['raw/refs/notes-739.md']);
  assert.deepEqual(ranked(search(v, 'zebra', '--raw')), ['raw/refs/notes-739.4d5e6f70.md']);
  const built = v.run('index-watch.mjs', ['--build'], ON);
  assert.equal(built.code, 0, built.stderr);
  assert.equal(v.run('search.mjs', ['tool dropped client', '--raw'], ON).stdout, memory.stdout);
  assert.deepEqual(ranked(v.run('search.mjs', ['zebra', '--raw'], ON)), ['raw/refs/notes-739.4d5e6f70.md']);
});

test('with the index built, a search of raw/refs/ ranks as it does in memory, and leaves out a copy a newer one replaces', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/fade-easing.md', page({ kind: 'concept', summary: "'How fades ease.'" }));
  v.write('raw/refs/easing-guide.md', ['---', 'url: https://example.com/e', 'fetched: 2026-01-01', '---', '', 'Easing curves and the grid.'].join('\n'));
  v.write('raw/refs/easing-guide.0a1b2c3d.md', ['---', 'url: https://example.com/e', 'fetched: 2026-02-01', "replaces: 'raw/refs/easing-guide.md'", '---', '', 'Easing curves, newer.'].join('\n'));
  v.write('raw/refs/grid-notes.md', ['---', 'url: https://example.com/g', 'fetched: 2026-01-01', '---', '', 'A grid of cards, with easing.'].join('\n'));
  const memory = search(v, 'easing grid', '--raw');
  const built = v.run('index-watch.mjs', ['--build'], ON);
  assert.equal(built.code, 0, built.stderr);
  const indexed = v.run('search.mjs', ['easing grid', '--raw'], ON);
  assert.equal(indexed.stdout, memory.stdout);
  assert.match(indexed.stdout, /raw\/refs\/easing-guide\.0a1b2c3d\.md/);
  assert.doesNotMatch(indexed.stdout, /raw\/refs\/easing-guide\.md /);
  assert.doesNotMatch(v.run('search.mjs', ['easing grid'], ON).stdout, /raw\/refs/, 'without raw, sources stay out');
});

test('the watcher builds the generated files once the notes stop changing', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
  const watching = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 60e3 });
  try {
    await until(() => v.exists('index.md') && v.read('index.md').includes('wiki/glim/code/motion'), 'the first build');
    v.write('wiki/glim/code/zebra-gaps.md', page({ kind: 'concept', summary: "'Gaps between zebras.'" }));
    await until(() => v.read('index.md').includes('zebra-gaps'), 'a build after the new note');
  } finally {
    // The vault is removed after the test, which Windows refuses while the watcher holds its files.
    v.run('index-watch.mjs', ['--stop'], ON);
    await watching;
  }
});

test('the watcher indexes a source saved under raw/refs/ after it started', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
  v.write('raw/refs/old-guide.md', ['---', 'url: https://example.com/o', 'fetched: 2026-01-01', '---', '', 'Nothing here.'].join('\n'));
  const watching = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 60e3 });
  // Read the index itself: a search with no index ranks in memory and would find the source anyway.
  const indexed = rel => {
    const dir = v.at('.state', 'index');
    const dbs = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^index-.+\.db$/.test(f)) : [];
    return dbs.some(f => {
      const db = new DatabaseSync(path.join(dir, f), { readOnly: true });
      try { return !!db.prepare('select 1 from notes where rel = ?').get(rel); } catch { return false; } finally { db.close(); }
    });
  };
  const found = () => indexed('raw/refs/new-guide.md');
  try {
    await until(() => indexed('raw/refs/old-guide.md'), 'the first build');
    v.write('raw/refs/new-guide.md', ['---', 'url: https://example.com/n', 'fetched: 2026-01-01', '---', '', 'The zqwarp flag.'].join('\n'));
    await until(found, 'the new source in the index');
  } finally {
    v.run('index-watch.mjs', ['--stop'], ON);
    await watching;
  }
});

test('with no watcher, a search indexes a source saved under raw/refs/ since the index was built, a bundle\'s file included', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
  v.write('raw/refs/kit/a.md', ['---', 'url: https://example.com/a', 'fetched: 2026-01-01', '---', '', 'Nothing here.'].join('\n'));
  v.run('index-watch.mjs', ['--build'], ON);
  assert.doesNotMatch(v.run('search.mjs', ['zqwarp', '--raw'], ON).stdout, /zq-guide/);
  v.write('raw/refs/zq-guide.md', ['---', 'url: https://example.com/z', 'fetched: 2026-01-01', '---', '', 'The zqwarp flag.'].join('\n'));
  assert.match(v.run('search.mjs', ['zqwarp', '--raw'], ON).stdout, /zq-guide/);
  v.write('raw/refs/kit/b.md', 'The vexilloid curve.');
  assert.match(v.run('search.mjs', ['vexilloid', '--raw'], ON).stdout, /kit\/b\.md/);
});

test("a watcher whose copy of tools/ a commit replaced hands over to the current copy's, which builds its index and the generated files", async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
  const now = v.makeLive({ tree: 'b'.repeat(40) });
  // A copy whose code stamps the index differently, made current only once the old copy's watcher has built its own.
  fs.appendFileSync(v.at('.live', now, 'lib', 'tldr.mjs'), '\n// changed\n');
  const old = v.makeLive({ tree: 'a'.repeat(40) });
  const ready = () => indexFiles(v).filter(f => metaOf(v, f, 'ready')).length;
  const watching = v.runAsync(`../.live/${old}/index-watch.mjs`, [], { ...ON, timeout: 90e3 });
  try {
    await until(() => fs.existsSync(v.at('.state', 'index')) && ready() === 1, "the old copy's index");
    // A copy whose index-watch.mjs can't be read for a beat, as one held open by a virus scan, is tried again.
    const file = v.at('.live', now, 'index-watch.mjs');
    fs.renameSync(file, `${file}.away`);
    fs.writeFileSync(v.at('.live', 'current'), now);
    await new Promise(r => setTimeout(r, 7000));
    fs.renameSync(`${file}.away`, file);
    await until(() => ready() === 2, "the current copy's index");
    // Leased, so a hook doesn't prune it once a later checkout leaves it behind.
    assert.ok(fs.existsSync(v.at('.live', now, `.lease.${watcherRow(v).pid}`)), 'the copy it runs is leased');
    v.write('wiki/glim/code/zqwarp.md', page({ kind: 'concept', summary: "'The zqwarp flag.'" }));
    await until(() => fs.existsSync(v.at('index.md')) && v.read('index.md').includes('zqwarp'), 'the generated files');
  } finally {
    v.run(`../.live/${now}/index-watch.mjs`, ['--stop'], ON);
    v.run(`../.live/${old}/index-watch.mjs`, ['--stop'], ON);
    await watching;
  }
});

test("a watcher keeps running when a checkout makes current a copy whose watcher can't run on a worker, or fails as it starts", async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
  const before = v.makeLive({ tree: 'b'.repeat(40) });
  fs.writeFileSync(v.at('.live', before, 'index-watch.mjs'), "import { isMainThread } from 'node:worker_threads';\nif (!isMainThread) process.exit(0);\n");
  const broken = v.makeLive({ tree: 'c'.repeat(40) });
  fs.writeFileSync(v.at('.live', broken, 'index-watch.mjs'), "// workerData?.role\nthrow new Error('boom');\n");
  const old = v.makeLive({ tree: 'a'.repeat(40) });
  let exited = false;
  const watching = v.runAsync(`../.live/${old}/index-watch.mjs`, [], { ...ON, timeout: 60e3 }).finally(() => { exited = true; });
  try {
    await until(() => watcherRow(v)?.beat, 'the first beat');
    fs.writeFileSync(v.at('.live', 'current'), before);
    await new Promise(r => setTimeout(r, 8000));
    assert.ok(!exited, 'the watcher exited');
    fs.writeFileSync(v.at('.live', 'current'), broken);
    await new Promise(r => setTimeout(r, 8000));
    assert.ok(!exited, 'the watcher exited with the copy it swapped in');
    const t = Date.now();
    await until(() => watcherRow(v).beat > t, 'a beat from the watcher it went back to');
  } finally {
    v.run(`../.live/${old}/index-watch.mjs`, ['--stop'], ON);
    await watching;
  }
});

test('--stop run with the current copy ends a watcher that swaps to that copy afterward', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
  const now = v.makeLive({ tree: 'b'.repeat(40) });
  fs.appendFileSync(v.at('.live', now, 'lib', 'tldr.mjs'), '\n// changed\n');
  v.run(`../.live/${now}/index-watch.mjs`, ['--build'], ON);
  const old = v.makeLive({ tree: 'a'.repeat(40) });
  const watching = v.runAsync(`../.live/${old}/index-watch.mjs`, [], { ...ON, timeout: 30e3 });
  await until(() => indexFiles(v).some(f => JSON.parse(metaOf(v, f, 'watcher') ?? 'null')?.beat), 'the first beat');
  v.run(`../.live/${now}/index-watch.mjs`, ['--stop'], ON);
  fs.writeFileSync(v.at('.live', 'current'), now);
  const r = await watching;
  assert.equal(r.code, 0, 'the watcher exits once it swaps');
});

// A watcher started before the watcher ran on a worker builds the generated files on a worker of this file, with no role.
test('a worker of index-watch.mjs given no role builds the generated files and ends', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
  const url = JSON.stringify(pathToFileURL(v.at('tools', 'index-watch.mjs')).href);
  execFileSync(process.execPath, ['--input-type=module', '-e',
    `const { Worker } = await import('node:worker_threads'); new Worker(new URL(${url}), { execArgv: [] }).on('exit', c => process.exit(c));`,
  ], { cwd: v.root, env: cleanEnv(ON.env), timeout: 20e3 });
  assert.ok(fs.existsSync(v.at('index.md')));
});

// A meta value of the index file f, or null while it has none.
function metaOf(v, f, key) {
  const db = new DatabaseSync(v.at('.state', 'index', f), { readOnly: true });
  try { return db.prepare('select v from meta where k = ?').get(key)?.v ?? null; } catch { return null; } finally { db.close(); }
}

// The watcher's row in its index, as a hook reads it to tell whether a watcher keeps the index current.
function watcherRow(v) {
  const f = fs.existsSync(v.at('.state', 'index')) && indexFiles(v)[0];
  return f ? JSON.parse(metaOf(v, f, 'watcher') ?? 'null') : null;
}

const until = async (ok, what) => {
  for (const end = Date.now() + 30e3; Date.now() < end; await new Promise(r => setTimeout(r, 200))) if (ok()) return;
  assert.fail(`timed out waiting for ${what}`);
};

test('--stop ends a watcher waiting on standby too, rather than handing it the index', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion on screens.'" }));
  const active = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 40e3 });
  await until(() => watcherRow(v)?.pid, 'the first watcher');
  // The standby looks every 5 s, so one still running 20 s after the stop has taken over.
  const standby = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 25e3 });
  await new Promise(r => setTimeout(r, 1000));
  v.run('index-watch.mjs', ['--stop'], ON);
  const [a, s] = await Promise.all([active, standby]);
  assert.equal(a.signal, null, 'the active watcher exits');
  assert.equal(s.signal, null, 'the standby exits rather than taking over');
});

test('the watcher keeps its heartbeat while it builds the generated files', async t => {
  const v = makeVault(t);
  // Enough text that the build holds build.lock past a beat (BEAT_MS, 5 s): about 6 s here (2026-12-09).
  const lines = i => Array.from({ length: 200 }, (_, j) => `Line ${j} on page ${i}, zebra ${j % 7}, with a [[link-${j}]] and more words.`);
  for (let i = 0; i < 3000; i++) v.write(`wiki/glim/code/p${i}.md`, page({ kind: 'concept', summary: `'Page ${i}.'`, body: ["## Agent's reading", ...lines(i)] }));
  const watching = v.runAsync('index-watch.mjs', [], { ...ON, timeout: 120e3 });
  const lock = v.at('.state', 'build.lock');
  let since = null;
  let beat = false;
  try {
    for (const end = Date.now() + 90e3; Date.now() < end && !beat; await new Promise(r => setTimeout(r, 100))) {
      if (!fs.existsSync(lock)) {
        if (since) break;
        continue;
      }
      since ??= Date.now();
      // A beat newer than the first sight of the lock, read while the lock is still held, came during the build.
      beat = watcherRow(v)?.beat > since && fs.existsSync(lock);
    }
    assert.ok(since, 'the watcher built the generated files');
    assert.ok(beat, `no beat in the ${Date.now() - since} ms the build held its lock`);
  } finally {
    v.run('index-watch.mjs', ['--stop'], ON);
    await watching;
  }
});

test('VAULT_INDEX=0 turns the index off: --build refuses and nothing is written', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['easing'] }));
  const r = v.run('index-watch.mjs', ['--build']);
  assert.equal(r.code, 1);
  assert.ok(!fs.existsSync(v.at('.state', 'index')) || !fs.readdirSync(v.at('.state', 'index')).some(f => f.endsWith('.db')));
});

test('with no watcher running, a search sees a note edited after the index was built, as a stat finds it', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['easing'], summary: "'Motion.'" }));
  v.run('index-watch.mjs', ['--build'], ON);
  // Past the window in which a note indexed just after its save is checked again anyway.
  await new Promise(r => setTimeout(r, 2500));
  const file = v.at('wiki', 'glim', 'code', 'motion.md');
  fs.writeFileSync(file, `${fs.readFileSync(file, 'utf8').replace('easing', 'zqzqzq')}\nMore text.\n`);
  assert.deepEqual(ranked(v.run('search.mjs', ['zqzqzq'], ON)), ['glim/motion']);
  assert.deepEqual(ranked(v.run('search.mjs', ['easing'], ON)), []);
});

test('a note renamed only in case is one note in the index, on a file system that ignores case too', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/Motion.md', page({ kind: 'concept', keywords: ['easing'], summary: "'Motion.'" }));
  v.run('index-watch.mjs', ['--build'], ON);
  fs.renameSync(v.at('wiki', 'glim', 'code', 'Motion.md'), v.at('wiki', 'glim', 'code', 'motion.md'));
  assert.deepEqual(ranked(v.run('search.mjs', ['easing'], ON)), ['glim/motion']);
  v.run('index-watch.mjs', ['--build'], ON);
  assert.deepEqual(ranked(v.run('search.mjs', ['easing'], ON)), ['glim/motion'], 'after a full build too');
});

test("a hook's catch-up of the index stops at its budget and serves what the index holds, and a call with time catches up", t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['easing'], summary: "'Motion.'" }));
  v.run('index-watch.mjs', ['--build'], ON);
  for (let i = 0; i < 20; i++) v.write(`wiki/glim/code/zq-${i}.md`, page({ kind: 'concept', keywords: ['zqwarp'], summary: `'Warp ${i}.'` }));
  // In a process of its own, which holds the index open until it exits.
  const lib = name => JSON.stringify(pathToFileURL(v.at('tools', 'lib', name)).href);
  const inHook = (timeout, body) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `const { indexRanker } = await import(${lib('index.mjs')}); const d = await import(${lib('deadline.mjs')}); d.armDeadline(); ${body}`,
  ], { cwd: v.root, env: cleanEnv({ VAULT_INDEX: '1', VAULT_HOOK_TIMEOUT: timeout }) }).toString());
  const stale = 'const rank = indexRanker(); console.log(JSON.stringify(rank && [rank("easing").hits.length, rank("zqwarp").hits.length]));';
  assert.deepEqual(inHook('0.001', stale), [1, 0], 'a hook with no time left ranks in the index as it was');
  const out = inHook('100000', `const late = d.withBudget(0, () => indexRanker()); const rank = indexRanker();
    console.log(JSON.stringify({ late: late && late('zqwarp').hits.length, hits: rank && rank('zqwarp').hits.length }));`);
  assert.equal(out.late, 0, 'past its budget, the index serves without the notes it had no time for');
  assert.equal(out.hits, 20, 'a later call with time catches up');
  assert.match(fs.readFileSync(v.at('.state', 'errors.log'), 'utf8'), /budget ran out before its stat of the notes/, 'and the stat cut short is logged');
});

test("notes a hook's budget leaves out of a search are counted in errors.log", t => {
  // The index can't be written, so the notes added since rank from their files, which this search has no time to read.
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['easing'], summary: "'Motion.'" }));
  v.run('index-watch.mjs', ['--build'], ON);
  for (let i = 0; i < 20; i++) v.write(`wiki/glim/code/zq-${i}.md`, page({ kind: 'concept', keywords: ['zqwarp'], summary: `'Warp ${i}.'` }));
  const lock = new DatabaseSync(v.at('.state', 'index', indexFiles(v)[0]));
  lock.exec('begin immediate');
  const lib = name => JSON.stringify(pathToFileURL(v.at('tools', 'lib', name)).href);
  let hits;
  try {
    hits = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `const i = await import(${lib('index.mjs')}); const d = await import(${lib('deadline.mjs')}); d.armDeadline();
    await i.warmIndex(); const rank = d.withBudget(0, () => i.indexRanker());
    console.log(JSON.stringify(rank && rank('zqwarp').hits.length));`,
    ], { cwd: v.root, env: cleanEnv({ VAULT_INDEX: '1', VAULT_HOOK_TIMEOUT: '100000' }) }).toString());
  } finally {
    lock.exec('rollback');
    lock.close();
  }
  assert.equal(hits, 0);
  assert.match(fs.readFileSync(v.at('.state', 'errors.log'), 'utf8'), /left 20 of 20 changed notes out/);
});

// The index a child process serves after warmIndex(), as the rels of a query's hits, or null when it serves none.
function servedHits(v, query) {
  const lib = JSON.stringify(pathToFileURL(v.at('tools', 'lib', 'index.mjs')).href);
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    `const { warmIndex, indexRanker } = await import(${lib}); await warmIndex(); const rank = indexRanker();
    console.log(JSON.stringify(rank && rank(${JSON.stringify(query)}).hits.map(h => h.rel)));`,
  ], { cwd: v.root, env: cleanEnv({ VAULT_INDEX: '1' }) }).toString());
}
const indexFiles = v => fs.readdirSync(v.at('.state', 'index')).filter(f => /^index-.*\.db$/.test(f));
test("a catch-up that can't write the index ranks what it couldn't index from the files", t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['easing'], summary: "'Motion.'" }));
  v.run('index-watch.mjs', ['--build'], ON);
  const [mine] = indexFiles(v);
  for (let i = 0; i < 3; i++) v.write(`wiki/glim/code/zq-${i}.md`, page({ kind: 'concept', keywords: ['zqwarp'], summary: `'Warp ${i}.'` }));
  fs.rmSync(v.at('wiki', 'glim', 'code', 'motion.md'));
  const lock = new DatabaseSync(v.at('.state', 'index', mine));
  lock.exec('begin immediate');
  try {
    assert.deepEqual(servedHits(v, 'zqwarp').sort(), [0, 1, 2].map(i => `wiki/glim/code/zq-${i}.md`));
    assert.deepEqual(servedHits(v, 'easing'), [], 'and a note deleted since is gone');
  } finally {
    lock.exec('rollback');
    lock.close();
  }
});

test("this version's index is not served while it builds: a search ranks in memory", t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['easing'], summary: "'Motion.'" }));
  v.run('index-watch.mjs', ['--build'], ON);
  // Emptied and unmarked, as one mid-build is.
  const m = new DatabaseSync(v.at('.state', 'index', indexFiles(v)[0]));
  m.exec("delete from nt; delete from notes; delete from meta where k = 'ready'");
  m.close();
  assert.equal(servedHits(v, 'easing'), null);
  assert.deepEqual(ranked(v.run('search.mjs', ['easing'], ON)), ['glim/motion']);
});

test('the index ranks the sources of a vault whose pages name hundreds of them', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', summary: "'Motion.'" }));
  v.write('raw/refs/zq-guide.md', ['---', 'url: https://example.com/z', 'fetched: 2026-01-01', '---', '', 'Zqwarp curves.'].join('\n'));
  v.run('index-watch.mjs', ['--build'], ON);
  const sources = [...Array.from({ length: 300 }, (_, i) => `raw/refs/other-${i}.md`), 'raw/refs/zq-guide.md'];
  const lib = JSON.stringify(pathToFileURL(v.at('tools', 'lib', 'index.mjs')).href);
  const out = execFileSync(process.execPath, ['--input-type=module', '-e',
    `const { indexRanker } = await import(${lib}); const rank = indexRanker({ pool: 40, sources: ${JSON.stringify(sources)} });
    console.log(JSON.stringify(rank('zqwarp').hits.map(h => h.rel)));`,
  ], { cwd: v.root, env: cleanEnv({ VAULT_INDEX: '1' }) }).toString();
  assert.deepEqual(JSON.parse(out), ['raw/refs/zq-guide.md']);
});

test('--limit above the pool the index ranks shows as many results as the in-memory ranker', t => {
  const v = makeVault(t);
  for (let i = 0; i < 410; i++) v.write(`wiki/glim/code/n${i}.md`, page({ kind: 'concept', keywords: ['easing'], summary: `'Note ${i}.'` }));
  v.run('index-watch.mjs', ['--build'], ON);
  const indexed = v.run('search.mjs', ['easing', '--limit', '405'], ON).stdout;
  assert.equal(ranked({ stdout: indexed }).length, 405);
  assert.match(indexed, /5 more matched/);
});

test('a build deletes index files of other versions a day old, and a search trims a pending file grown past its cap', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['easing'] }));
  const old = v.at('.state', 'index', 'index-0123456789abcdef.db');
  v.write('.state/index/index-0123456789abcdef.db', '');
  const dayAgo = new Date(Date.now() - 25 * 3600e3);
  fs.utimesSync(old, dayAgo, dayAgo);
  const pending = v.at('.state', 'index', 'pending');
  v.write('.state/index/pending', `${Date.now() - 3600e3}\twiki/glim/code/motion.md\n`.repeat(40000));
  assert.ok(fs.statSync(pending).size > 1 << 20);
  assert.equal(v.run('search.mjs', ['easing'], ON).code, 0);
  assert.ok(!fs.existsSync(pending) || fs.statSync(pending).size < 1 << 10, 'the marks older than the window go');
  v.run('index-watch.mjs', ['--build'], ON);
  assert.ok(!fs.existsSync(old), 'the old version is deleted');
});

test('with no index of this version built, a search of saved sources ranks them from their files, and builds nothing', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/motion.md', page({ kind: 'concept', keywords: ['zqwarp'], summary: "'Motion.'" }));
  v.write('raw/refs/zq-guide.md', ['---', 'url: https://example.com/z', 'fetched: 2026-01-01', '---', '', 'Zqwarp curves.'].join('\n'));
  const out = v.run('search.mjs', ['zqwarp', '--raw'], ON).stdout;
  assert.match(out, /motion/);
  assert.match(out, /zq-guide/);
  assert.deepEqual(fs.existsSync(v.at('.state', 'index')) ? indexFiles(v) : [], []);
});
