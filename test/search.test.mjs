import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parse } from '../tools/lib/frontmatter.mjs';
import { toolNamed } from '../tools/mcp/tools.mjs';
import * as claudeCode from '../tools/adapters/claude-code/adapter.mjs';
import { makeVault, ruleNote, pageNote as page } from './fixture.mjs';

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

test('a result gives its kind, topic, summary or Do line, path and the line that matched', t => {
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
    '   > The checker runs in strict mode on save.',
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
const filler = 'Filler words. '.repeat(120);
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
  assert.deepEqual(out.slice(2, -1).map(l => l.replace(/~\d+ tok$/, '~N tok')), ['(top) · ~N tok', '  ## Easing basics · ~N tok', '    ### Curves · ~N tok', '  ## Timing · ~N tok']);
  // The slug alone finds the note when only one note has it.
  assert.equal(search(v, '--note', 'easing').stdout, r.stdout);
});

test('a rule over 400 tokens lists (top), which holds its Do, Not and Because lines, before its sections', t => {
  const v = makeVault(t);
  const examples = Array.from({ length: 60 }, (_, i) => `- Example ${i + 1}: a fade that runs a little too long and hides the button under it.`);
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
  v.write('wiki/glim/motion/long.md', page({ kind: 'concept', topic: 'motion', body: ['## Big', '', 'x'.repeat(4400), '', '## Small', '', 'Short.'] }));
  const r = search(v, '--note', 'glim/long');
  assert.match(r.stdout, /^ {2}## Big · ~1\.1k tok$/m);
  assert.match(r.stdout, /^ {2}## Small · ~10 tok$/m);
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

test('--note prints a note under 400 tokens whole after its head line, and lists a longer one\'s sections', t => {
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
  // At 400 tokens the note lists its sections.
  v.write('wiki/glim/code/under.md', page({ kind: 'concept', body: ['x'.repeat(1599)] }));
  assert.match(search(v, '--note', 'glim/under').stdout, /\n\nx{1599}\n$/);
  v.write('wiki/glim/code/edge.md', page({ kind: 'concept', body: ['x'.repeat(1600)] }));
  assert.match(search(v, '--note', 'glim/edge').stdout, /\n\(top\) · ~400 tok\n$/);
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
  v.write('wiki/glim/code/edge.md', page({ kind: 'concept', body: ['## Big', '', 'x'.repeat(3975), '', '## Small', '', 'S.'] }));
  assert.match(search(v, '--note', 'glim/edge').stdout, /^ {2}## Big · ~1\.0k tok$/m);
  const help = search(v, '--help', '--heading', 'x');
  assert.equal(help.code, 0, help.stderr);
  assert.match(help.stdout, /^usage:/);
  v.write('wiki/glim/code/weird.md', ruleNote({ basis: 'constructor' }));
  assert.ok(!search(v, '--note', 'glim/weird').stdout.includes('function'));
});

test('a commit that changes only the lookup agent runs the tests', () => {
  const hook = fs.readFileSync(path.resolve(import.meta.dirname, '..', '.githooks', 'pre-commit'), 'utf8');
  const [, pattern] = /grep -qE '([^']+)'/.exec(hook);
  assert.match('agents/vault-lookup.md', new RegExp(pattern));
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
