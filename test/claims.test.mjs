import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, pageNote, sourcePage, sha256, withFields } from './fixture.mjs';

// tools/claims.mjs checks the exact values a page's claims carry, its numbers, quotes and code, against the passage
// each claim cites, so an ingest can tell a value it copied from one it misremembered.

const SOURCE = [
  '---', 'url: https://example.com/tutorial', 'fetched: 2026-11-25', '---', '',
  'Shockwave rings: tween a Disc from small to massive in .2 seconds while Transparency goes from 0 to 1.',
  'Nothing fires at once: the wall launches, then .4 seconds later the dragon appears.',
  'Amateurs parent seventeen emitters with `Rate` set to 200 and LightEmission at 1.',
  'Use only five colours, all of the time, with nothing added.',
  'Textures cost 1,000 draw calls at worst.',
  'By default, `Touched` does **not** fire for anchored parts.',
  'Install with `Invoke-RestMethod https://x.dev/install.ps1 | iex` in PowerShell.',
  'Lune 1.2.3 ships the new task scheduler for everyone.',
].join('\n');
const LINE = n => `raw/refs/tutorial.md#L${n}`;

function vaultWith(t, body, { kind = 'concept', file = 'wiki/glim/code/rings.md' } = {}) {
  const v = makeVault(t);
  v.write('raw/refs/tutorial.md', SOURCE);
  v.write(file, pageNote({ kind, body }));
  return { v, run: () => v.run('claims.mjs', [file]) };
}

test('a number in the cited lines backs a claim, and one the lines lack is named with its source', t => {
  const { run } = vaultWith(t, [
    'A shockwave ring tweens from small to massive in 0.2 s.[^1]',
    'The dragon appears 0.5 s after the wall launches.[^2]',
    '', `[^1]: ${LINE(6)}`, `[^2]: ${LINE(7)}`,
  ]);
  const r = run();
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /0\.5/);
  assert.match(r.stdout, /raw\/refs\/tutorial\.md#L7/);
  assert.doesNotMatch(r.stdout, /"0\.2"/);
  assert.match(r.stdout, /1 unbacked/);
});

test('a value is read as the source writes it: .2 is 0.2, 1,000 is 1000, and five is 5', t => {
  const { run } = vaultWith(t, [
    'Tween the ring in 0.2 s and fade it from 0 to 1.[^1]',
    'Use 5 colours and nothing else in the palette.[^2]',
    'At worst textures cost 1000 draw calls in a frame.[^3]',
    '', `[^1]: ${LINE(6)}`, `[^2]: ${LINE(9)}`, `[^3]: ${LINE(10)}`,
  ]);
  const r = run();
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /0 unbacked/);
});

test('a version is read whole, so 1.2.3 is not read as 1.2', t => {
  const { run } = vaultWith(t, [
    'Lune 1.2.3 ships the new task scheduler.[^1]',
    'Lune 1.2 ships the new task scheduler.[^1]',
    '', `[^1]: ${LINE(13)}`,
  ]);
  const r = run();
  assert.match(r.stdout, /1 unbacked/, r.stdout);
  assert.match(r.stdout, /has 1\.2, which/, r.stdout);
});

test('a value the file holds outside the cited lines is unbacked, and the line that holds it is named', t => {
  const { run } = vaultWith(t, [
    'The dragon appears 0.4 s after the wall launches.[^1]',
    '', `[^1]: ${LINE(6)}`,
  ]);
  const r = run();
  assert.equal(r.code, 1);
  assert.match(r.stdout, /0\.4/);
  assert.match(r.stdout, /line 7/);
});

test('a quote is checked as propose checks one, with … for words left out, and code must appear as written', t => {
  const { run } = vaultWith(t, [
    'The tutorial says to use "only five colours … with nothing added" in a palette.[^1]',
    'Amateurs set `Rate` to 200 on every emitter in the effect.[^2]',
    'The tutorial says to use "only four colours" in each palette of an effect.[^1]',
    'Amateurs set `ParticleEmitter.Rate` high on every emitter they add.[^2]',
    '', `[^1]: ${LINE(9)}`, `[^2]: ${LINE(8)}`,
  ]);
  const r = run();
  assert.equal(r.code, 1);
  assert.match(r.stdout, /only four colours/);
  assert.match(r.stdout, /ParticleEmitter\.Rate/);
  assert.doesNotMatch(r.stdout, /only five colours/);
  assert.match(r.stdout, /2 unbacked/);
});

test('a claim with no exact value is left to read, a URL or label is not checked, and none of them fails the run', t => {
  const { run } = vaultWith(t, [
    'Stagger the layers so the move reads as cause and effect.[^1]',
    'Rings are cheap to render on every device we tried.[^2]',
    'A ring reads best at around 12 studs across in a duel.[^3]',
    'Neon rings read as energy against grey smoke and debris.',
    '', `[^1]: ${LINE(7)}`, '[^2]: https://example.com/rings-2', '[^3]: rule of thumb',
  ]);
  const r = run();
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /4 claim lines/);
  assert.match(r.stdout, /1 to read/);
  assert.match(r.stdout, /1 cite only a URL/);
  assert.match(r.stdout, /1 labelled/);
  assert.match(r.stdout, /1 uncited/);
});

test('footnote marks, note links and URLs on a claim line are not values', t => {
  const { run } = vaultWith(t, [
    'The ring tweens in 0.2 s, as [[wiki/glim/code/ring-2|ring 2]] and https://example.com/v3/9 show.[^12]',
    '', `[^12]: ${LINE(6)}`,
  ]);
  const r = run();
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /0 unbacked/);
});

test('list numbers, line locators, vault paths and placeholders in code are not values', t => {
  const { run } = vaultWith(t, [
    '4. **Rings** (lines 6-7, 9): a Disc tweens in 0.2 s, per line 6 of `raw/refs/tutorial.md`, as `### <path>` blocks.[^1]',
    '', `[^1]: ${LINE(6)}`,
  ]);
  const r = run();
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /1 backed/);
});

test('a quote may hold code, and code may leave words out with …; dates and L-locators are not values', t => {
  const { run } = vaultWith(t, [
    'Seen 2026-11-25 (L11-L12): "By default, `Touched` does **not** fire", and `Invoke-RestMethod … | iex` installs it.[^1]',
    '', '[^1]: raw/refs/tutorial.md#L11-L12',
  ]);
  const r = run();
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /1 backed/);
});

test('a URL inside code is part of the code; years and code with no letter or digit are not values', t => {
  const { run } = vaultWith(t, [
    'Per Smith (2019), `Invoke-RestMethod https://x.dev/install.ps1 | iex` installs it; the `<` and `|` are shell.[^1]',
    '', '[^1]: raw/refs/tutorial.md#L12',
  ]);
  const r = run();
  assert.equal(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /1 backed/);
});

test('a number in the years range that is not a year is still a value', t => {
  const { run } = vaultWith(t, ['Amateurs set `Rate` to 2000 since 2019.[^1]', '', `[^1]: ${LINE(8)}`]);
  const r = run();
  assert.equal(r.code, 1);
  assert.match(r.stdout, /unbacked: .* has 2000,/);
});

test("a source page's uncited lines are checked against its own source", t => {
  const v = makeVault(t);
  v.write('raw/refs/tutorial.md', SOURCE);
  const file = 'wiki/glim/code/source-tutorial.md';
  v.write(file, sourcePage({ source: 'raw/refs/tutorial.md', body: [
    "## Agent's reading", '- Amateurs set Rate to 200 and LightEmission to 1 on every emitter.', '- Rings fade over 0.3 s in the worked example.', '', '## Rules'] }));
  const r = v.run('claims.mjs', [file]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /0\.3/);
  assert.match(r.stdout, /1 unbacked/);
});

test('a page locator reads that page of the derived text', t => {
  const v = makeVault(t);
  const pdf = Buffer.from('%PDF-1.4 not really');
  v.write('raw/refs/talk.pdf', pdf);
  v.write(`derived/${sha256(pdf)}.md`, withFields({ kind: 'pdf', extractor: 'pdftotext', extractor_version: '1', source: 'raw/refs/talk.pdf' },
    '[p. 1]\nThe hitstop lasts 6 frames.\n[p. 2]\nThe shake lasts 9 frames.\n'));
  const file = 'wiki/glim/code/hitstop.md';
  v.write(file, pageNote({ kind: 'concept', body: [
    'A light hit holds the frame for 6 frames of hitstop.[^1]',
    'A heavy hit shakes the camera for 6 frames as well.[^2]',
    '', '[^1]: raw/refs/talk.pdf#page=1', '[^2]: raw/refs/talk.pdf#page=2'] }));
  const r = v.run('claims.mjs', [file]);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /#page=2/);
  assert.match(r.stdout, /1 unbacked/);
});

test('no page, or a page that is not there, is a usage error', t => {
  const v = makeVault(t);
  assert.equal(v.run('claims.mjs', []).code, 2);
  assert.equal(v.run('claims.mjs', ['wiki/glim/code/none.md']).code, 2);
});
