import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, pageNote as page, ruleNote, sourcePage, lintFound } from './fixture.mjs';

// A page tracks a fact in its frontmatter: a regex with a capture group and the values the vault agrees on. Lint warns
// on each mention elsewhere in the domain that captures another value.

const HOME = 'wiki/glim/code/movement.md';
const yamlQuote = s => `'${s.replaceAll("'", "''")}'`;
const factLines = facts => ['facts:', ...facts.flatMap(f => [
  `  - name: ${f.name}`, `    match: ${yamlQuote(f.match)}`, `    values: [${f.values.map(yamlQuote).join(', ')}]`,
  ...(f.unless ? [`    unless: ${yamlQuote(f.unless)}`] : []),
])];
const SPEED = { name: 'Default walk speed', match: String.raw`walk ?speed (?:is|of) (\d+(?:\.\d+)?)`, values: ['16'], unless: 'sprint' };
const home = (facts = [SPEED], opts = {}) => page({ kind: 'concept', summary: "'How characters move.'", extra: factLines(facts), body: ['The walk speed is 16.'], ...opts });
const other = (...body) => page({ kind: 'concept', body });
const factWarns = v => lintFound(v, /^line \d+ says |^fact |^facts /);
const lineIn = (v, rel, text) => v.read(rel).split('\n').findIndex(l => l.includes(text)) + 1;

test('the frontmatter parser reads a block list of facts with their regexes unchanged', async t => {
  const v = makeVault(t);
  const match = String.raw`datastore[^.|\n]{0,60}?\b(\d+(?:\.\d+)?) ?MB`;
  v.write(HOME, home([{ name: 'DataStore max value size', match, values: ['4'], unless: 'quota' }, { name: 'Quoted', match: "it's (\\d+)", values: ['5', '5.0'] }]));
  const n = (await v.import('lib/rules.mjs')).loadNotes().find(x => x.rel === HOME);
  assert.deepEqual(n.data.facts, [
    { name: 'DataStore max value size', match, values: ['4'], unless: 'quota' },
    { name: 'Quoted', match: "it's (\\d+)", values: ['5', '5.0'] },
  ]);
});

test('an agreed value passes, and another warns with its line and sentence; values compare as strings', async t => {
  const v = makeVault(t);
  v.write(HOME, home());
  v.write('wiki/glim/code/agrees.md', other('The walk speed is 16 on flat ground.'));
  v.write('wiki/glim/code/differs.md', other('Intro line.', '', 'Here the walk speed is 20. Then more.'));
  v.write('wiki/glim/code/decimal.md', other('A walk speed of 16.0 here.'));
  v.write('wiki/glim/code/table.md', other('| Mode | Note |', '|---|---|', '| Run | The walk speed is 20 | fast |'));
  const w = await factWarns(v);
  assert.deepEqual(w.map(f => [f.file, f.msg]), [
    ['wiki/glim/code/differs.md', `line ${lineIn(v, 'wiki/glim/code/differs.md', 'is 20')} says 20 for "Default walk speed", where glim/movement agrees on 16: Here the walk speed is 20`],
    ['wiki/glim/code/table.md', `line ${lineIn(v, 'wiki/glim/code/table.md', 'is 20')} says 20 for "Default walk speed", where glim/movement agrees on 16: The walk speed is 20`],
    ['wiki/glim/code/decimal.md', `line ${lineIn(v, 'wiki/glim/code/decimal.md', '16.0')} says 16.0 for "Default walk speed", where glim/movement agrees on 16: A walk speed of 16.0 here.`],
  ].sort());
});

test('a long sentence in a warning is cut with a mark', async t => {
  const v = makeVault(t);
  v.write(HOME, home());
  const long = `The walk speed is 20 ${'and then some more words '.repeat(8)}here.`;
  v.write('wiki/glim/code/long.md', other(long));
  const [w] = await factWarns(v);
  const shown = w.msg.slice(w.msg.indexOf(': ') + 2);
  assert.ok(shown.endsWith('…') && shown.length <= 120 && long.startsWith(shown.slice(0, -1)), shown);
});

test('unless passes a mention in its sentence or within 250 characters after it, and no further', async t => {
  const v = makeVault(t);
  v.write(HOME, home());
  v.write('wiki/glim/code/same.md', other('When you sprint the walk speed is 24.'));
  v.write('wiki/glim/code/near.md', other('The walk speed is 24.', 'That is while you sprint.'));
  v.write('wiki/glim/code/far.md', other('The walk speed is 24.', 'x'.repeat(260), 'That is while you sprint.'));
  assert.deepEqual((await factWarns(v)).map(f => f.file), ['wiki/glim/code/far.md']);
});

test('the home page passes, another domain is not scanned, and a fact on a global page scans every domain', async t => {
  const v = makeVault(t, { domains: { zed: { title: 'Zed', topics: ['code'], markers: ['zed.project'] } } });
  v.write(HOME, page({ kind: 'concept', extra: factLines([SPEED]), body: ['Once the walk speed is 20 in old notes.'] }));
  v.write('wiki/zed/code/zed-move.md', page({ domain: 'zed', kind: 'concept', body: ['The walk speed is 30.'] }));
  assert.deepEqual(await factWarns(v), []);
  v.write('wiki/global/general/speeds.md', page({ domain: 'global', topic: 'general', kind: 'concept', extra: factLines([{ ...SPEED, name: 'Global speed', values: ['16', '20'] }]), body: ['Speeds.'] }));
  assert.deepEqual((await factWarns(v)).map(f => f.file), ['wiki/zed/code/zed-move.md']);
});

test('the value is the first group that captured, and a match whose groups all missed is skipped, not thrown', async t => {
  const v = makeVault(t);
  v.write(HOME, home([{ name: 'Optional', match: String.raw`speed(?: is (\d+)(?: to (\d+))?)?`, values: ['16'] }]));
  v.write('wiki/glim/code/a.md', other('The speed limit is high, and the speed is 9 to 16.'));
  assert.deepEqual((await factWarns(v)).map(f => f.msg), [
    `line ${lineIn(v, 'wiki/glim/code/a.md', 'speed is 9')} says 9 for "Optional", where glim/movement agrees on 16: The speed limit is high, and the speed is 9 to 16.`,
  ]);
});

test('a broken fact warns once on its page and the others still run', async t => {
  const v = makeVault(t);
  v.write(HOME, home([
    { name: 'Bad regex', match: '(unclosed', values: ['1'] },
    { name: 'No group', match: 'walk speed', values: ['1'] },
    SPEED,
  ]));
  v.write('wiki/glim/other/no-values.md', page({ topic: 'other', kind: 'concept', extra: ['facts:', '  - name: No values', "    match: '(\\d+)'"], body: ['B.'] }));
  v.write('wiki/glim/other/quoted.md', page({ topic: 'other', kind: 'concept', extra: ['facts:', '  - name: Quoted', '    match: "walk\\b(\\d+)"', "    values: ['1']"], body: ['B.'] }));
  v.write('wiki/glim/code/differs.md', other('The walk speed is 20.'));
  const w = (await factWarns(v)).map(f => `${f.file}: ${f.msg.replace(/: Invalid regular expression.*/, ': <js error>')}`);
  assert.deepEqual(w.sort(), [
    `wiki/glim/code/differs.md: line ${lineIn(v, 'wiki/glim/code/differs.md', 'is 20')} says 20 for "Default walk speed", where glim/movement agrees on 16: The walk speed is 20.`,
    `${HOME}: fact "Bad regex": match isn't a regex JavaScript reads: <js error>`,
    `${HOME}: fact "No group": match has no capture group, so it captures no value`,
    'wiki/glim/other/no-values.md: fact "No values": values isn\'t a list of the agreed values, each a string',
    'wiki/glim/other/quoted.md: fact "Quoted": has a backspace where \\b was meant; put the regex in single quotes',
  ].sort());
});

test('facts on a rule or a source page warn and are skipped, and a name used twice in a domain warns on each page and is skipped', async t => {
  const v = makeVault(t);
  v.write(HOME, home());
  v.write('wiki/glim/code/a-rule.md', ruleNote({ keywords: ['speed'], extra: factLines([{ ...SPEED, name: 'On a rule' }]) }));
  v.write('wiki/glim/code/a-source.md', page({ kind: 'source', extra: ['source: https://example.com/x', ...factLines([{ ...SPEED, name: 'On a source' }])] }));
  v.write('wiki/glim/other/again.md', page({ topic: 'other', kind: 'concept', extra: factLines([{ ...SPEED, values: ['20'] }]), body: ['B.'] }));
  v.write('wiki/glim/code/differs.md', other('The walk speed is 25.'));
  const w = (await factWarns(v)).map(f => `${f.file}: ${f.msg}`).sort();
  assert.deepEqual(w, [
    "wiki/glim/code/a-rule.md: facts go on a page that isn't a source page, so these are skipped",
    "wiki/glim/code/a-source.md: facts go on a page that isn't a source page, so these are skipped",
    `${HOME}: fact "Default walk speed": glim has more than one fact by that name, on glim/again, glim/movement, so none is checked`,
    'wiki/glim/other/again.md: fact "Default walk speed": glim has more than one fact by that name, on glim/again, glim/movement, so none is checked',
  ].sort());
});

test('a number inside the TL;DR block is not scanned, and lines below it keep their numbers', async t => {
  const v = makeVault(t);
  v.write(HOME, home());
  const { START, END } = await v.import('lib/tldr.mjs');
  const rel = 'wiki/glim/code/with-block.md';
  v.write(rel, page({ kind: 'concept', body: [START, '> [!tldr]', '> - The walk speed is 20 in the summary.', END, '', 'The walk speed is 30 below.'] }));
  const w = await factWarns(v);
  assert.deepEqual(w.map(f => f.msg.slice(0, f.msg.indexOf(' for '))), [`line ${lineIn(v, rel, 'is 30')} says 30`]);
});

test('a stamp goes stale the day after staleAfterDays past its month\'s last day, and a domain\'s own limit wins', async t => {
  // The days from a day to today, as lint counts them. A stamp counts from its month's last day, here the month two
  // back, so each domain's limit sits a day either side of the count.
  const now = new Date();
  const since = d => Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
  const monthOf = d => `${d.toLocaleString('en-US', { month: 'long' })} ${d.getFullYear()}`;
  const end = new Date(now.getFullYear(), now.getMonth() - 1, 0);
  const days = since(end);
  const knows = staleAfterDays => ({ title: 'X', topics: ['code'], markers: [`x${staleAfterDays}.project`], knowledge: { staleAfterDays } });
  const v = makeVault(t, { domains: { zed: knows(days - 1), yon: knows(days) } });
  v.write('wiki/zed/code/zed-stamped.md', page({ domain: 'zed', kind: 'concept', body: [`Verified ${monthOf(end)}.`] }));
  v.write('wiki/yon/code/yon-stamped.md', page({ domain: 'yon', kind: 'concept', body: [`Verified ${monthOf(end)}.`] }));
  v.write('wiki/glim/code/stamped.md', other(`Limits hold as of ${monthOf(end)}, as of ${monthOf(now)}, and as of March 2020, checked in 3 March 2020 too.`));
  v.write('wiki/glim/code/a-source.md', sourcePage({ source: 'https://example.com/x', body: ['As of January 2020 it said so.'] }));
  const { staleStamps } = await v.import('lib/facts.mjs');
  const { loadNotes } = await v.import('lib/rules.mjs');
  const old = since(new Date(2020, 2, 31));
  assert.deepEqual(staleStamps(loadNotes()).map(s => `${s.file} ${s.stamp} ${s.days}`).sort(), [
    `wiki/glim/code/stamped.md as of March 2020 ${old}`, `wiki/glim/code/stamped.md checked in 3 March 2020 ${old}`,
    `wiki/zed/code/zed-stamped.md Verified ${monthOf(end)} ${days}`,
  ]);
  const w = await lintFound(v, /days old; check the claim again$/);
  assert.ok(w.some(f => f.file === 'wiki/glim/code/stamped.md' && f.msg.startsWith(`line ${lineIn(v, 'wiki/glim/code/stamped.md', 'as of March')}: "as of March 2020" is `)), JSON.stringify(w));
});

// Six of LihFolk's facts, chosen to cover a lookbehind, several alternatives each with a group, a word value, unless
// and comma removal. The expected values are what their consistency.py reported for each text, run once in Python.
const PARITY = [
  { name: 'Default Humanoid.WalkSpeed', match: 'default[^.|\\n]{0,30}walk ?speed[^.|\\n]{0,12}?\\b(\\d+)\\b|walk ?speed`? (?:defaults? to|of|is) (\\d+)', values: ['16'], unless: 'sprint|run speed|set|custom|pixel',
    cases: [
      ['The default WalkSpeed is 16.', []],
      ['WalkSpeed defaults to 20 in this game.', ['20']],
      ['The default walk speed is 24 when you sprint.', []],
      ['WalkSpeed is 30. Sprinting is custom.', []],
    ] },
  { name: 'HttpService request budget per server', match: '(?:httpservice|http requests?)[^.|\\n]{0,60}?\\b(\\d[\\d,]*) (?:http )?requests? (?:per|a|/) ?min', values: ['500'], unless: 'backend|servers|TextGenerator|Open Cloud|API key',
    cases: [
      ['HttpService allows 500 requests per minute.', []],
      ['HttpService allows 1,000 requests per minute.', ['1000']],
      ['HTTP requests are 600 requests per min on a backend.', []],
    ] },
  { name: 'DataStore key name length', match: 'key\\b[^.|\\n]{0,30}?(?<![\\d,.])\\b(\\d+) characters', values: ['50'],
    cases: [
      ['The key can be up to 50 characters long.', []],
      ['A key may hold 60 characters here.', ['60']],
      ['Each key holds 1,200 characters at most.', []],
    ] },
  { name: 'Max collision groups per world', match: '(?:max(?:imum)?|up to|limit(?: of)?|cap(?: of)?)[^.|\\n]{0,15}?\\b(\\d+) collision groups|collision groups?[^.|\\n]{0,30}?(?:max(?:imum)?|limit|cap(?:ped)?|up to)[^.|\\n]{0,10}?\\b(\\d+)\\b(?! ?char)|collision groups?[^.|\\n]{0,60}?\\b(\\d+) per world|collision groups (\\d+)\\b', values: ['32'],
    cases: [
      ['You can have up to 32 collision groups.', []],
      ['Collision groups are capped at 24 here.', ['24']],
      ['Collision groups 16 is the old number.', ['16']],
      ['There are 20 per world of collision groups.', []],
    ] },
  { name: 'Raycast max length', match: '(?:\\bray(?:cast)?s?\\b|direction)[^.|\\n]{0,60}?(?:max(?:imum)?|at most|up to|limit(?:ed)?|longer than|cap(?:ped)?)[^.|\\n]{0,20}?\\b(\\d{1,3}(?:,\\d{3})+|\\d{4,6}) studs|max(?:imum)? ray(?:cast)? (?:length|distance)[^.|\\n]{0,10}?\\b(\\d{1,3}(?:,\\d{3})+|\\d{4,6}) studs', values: ['15000'],
    cases: [
      ['Raycasts are limited to 15,000 studs.', []],
      ['A ray is capped at 5,000 studs in old builds.', ['5000']],
      ['The maximum raycast length is 10000 studs.', ['10000']],
    ] },
  { name: 'Default TweenInfo EasingStyle', match: '(?:defaults?|TweenInfo\\.new\\(\\))[^.|\\n]{0,30}?(?:EasingStyle|easing style)`?(?:\\.| is| of|:)? ?`?(?:Enum\\.EasingStyle\\.)?(Linear|Quad|Sine|Cubic|Quart|Quint|Exponential|Back|Bounce|Elastic|Circular)\\b', values: ['Quad'],
    cases: [
      ['TweenInfo.new() defaults to EasingStyle Quad.', []],
      ['The default easing style is Sine for tweens.', ['Sine']],
      ['By default the EasingStyle is Enum.EasingStyle.Linear here.', ['Linear']],
    ] },
];

test('six of LihFolk\'s facts, read from frontmatter, flag the same values their script does', async t => {
  const v = makeVault(t);
  v.write(HOME, home(PARITY.map(({ cases, ...f }) => f), { body: ['Facts.'] }));
  const want = [];
  PARITY.forEach((f, i) => f.cases.forEach(([text, values], j) => {
    const rel = `wiki/glim/code/case-${i}-${j}.md`;
    v.write(rel, other(text));
    for (const value of values) want.push(`${rel} ${f.name} ${value}`);
  }));
  const { contradictions } = await v.import('lib/facts.mjs');
  const { loadNotes } = await v.import('lib/rules.mjs');
  const got = contradictions(loadNotes()).map(c => `${c.file} ${c.fact} ${c.value}`);
  assert.deepEqual(got.sort(), want.sort());
});

test('a sentence starts after a ". " that ends before the match, as the Python it ports reads it', async t => {
  const { sentenceAt } = await makeVault(t).import('lib/facts.mjs');
  assert.equal(sentenceAt('a. b', 2), 'a. b');
  assert.equal(sentenceAt('a. b', 3), 'b');
});

test('a match reads Unicode property escapes', async t => {
  const v = makeVault(t);
  v.write(HOME, home([{ ...SPEED, match: String.raw`walk ?speed (?:is|of) (\p{N}+)` }]));
  v.write('wiki/glim/code/differs.md', other('Here the walk speed is 20.'));
  assert.deepEqual((await factWarns(v)).map(f => f.file), ['wiki/glim/code/differs.md']);
});

test('a source page holds what its source says, so a value there that disagrees is not flagged', async t => {
  const v = makeVault(t);
  v.write(HOME, home());
  v.write('wiki/glim/code/old-docs.md', sourcePage({ source: 'https://example.com/old', body: ['The walk speed is 20 in this old release.'] }));
  v.write('wiki/glim/code/notes.md', other('The walk speed is 20 here.'));
  assert.deepEqual((await factWarns(v)).map(f => f.file), ['wiki/glim/code/notes.md']);
});

test('a TL;DR block between a mention and its unless word leaves the word in reach', async t => {
  const v = makeVault(t);
  v.write(HOME, home());
  v.write('wiki/glim/code/other.md', other('# Walk speed is 20', '', '## Common mistakes', '- Saving every frame.', '- Caching the handle.', '- Blocking the loop.', '', 'That is while you sprint.'));
  assert.deepEqual(await factWarns(v), []);
  assert.equal(v.run('build.mjs').code, 0);
  assert.match(v.read('wiki/glim/code/other.md'), /tldr:start/);
  assert.deepEqual(await factWarns(v), []);
});
