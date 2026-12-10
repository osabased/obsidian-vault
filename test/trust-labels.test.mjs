import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, pageNote as page, lintFound, userTurn } from './fixture.mjs';

const labelled = (...defs) => page({ kind: 'concept', body: [defs.map((_, i) => `Claim ${i + 1}.[^${i + 1}]`).join(' '), '', ...defs.map((d, i) => `[^${i + 1}]: ${d}`)] });

test('a footnote may give a trust label in place of a source, and lint takes the three forms', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/beam.md', labelled('measured 2026-12-03 · Studio MCP', 'measured 2026-11-10 · frame by frame · 4K capture', 'rule of thumb', 'unverified'));
  // A page no note links is warned on whatever it cites.
  assert.deepEqual((await lintFound(v, /./)).filter(f => f.file.endsWith('/beam.md') && !/no other note links/.test(f.msg)), []);
});

test('a measured label without its date errors, one without how it was measured warns, and a footnote naming nothing gives the label forms', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/beam.md', labelled('measured', 'measured 2026-13-40 · Studio MCP', 'measured 2026-12-03', 'guessed', 'Measured 2026-11-10 · Studio MCP', 'measured by hand, raw/refs/gone.md'));
  const found = await lintFound(v, /footnote/);
  assert.deepEqual(found.map(f => [f.level, f.msg]), [
    ['error', 'footnote [^1] is a measured label without its date. Write it as measured <YYYY-MM-DD> · <how it was measured>'],
    ['error', "footnote [^2] is a measured label whose date 2026-13-40 isn't a day. Write it as measured <YYYY-MM-DD> · <how it was measured>"],
    ['warn', 'footnote [^3] is a measured label without how it was measured. Add it: measured 2026-12-03 · <how>'],
    ['warn', 'footnote [^4] names guessed. Cite a URL or a file under raw/ that exists, or give a label: measured <date> · <how>, rule of thumb or unverified'],
    ['warn', 'footnote [^5] names Measured 2026-11-10. Cite a URL or a file under raw/ that exists, or give a label: measured <date> · <how>, rule of thumb or unverified'],
    // Words after measured name a source, so the footnote is read as one.
    ['warn', 'footnote [^6] names measured by hand, raw/refs/gone.md. Cite a URL or a file under raw/ that exists, or give a label: measured <date> · <how>, rule of thumb or unverified'],
  ]);
});

test('the index counts the claims citing a measured label beside sources, and a label is no source', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/beam.md', labelled('measured 2026-12-03 · Studio MCP', 'measured 2026-12-04 · Studio MCP', 'https://example.com/beam', 'unverified'));
  v.write('wiki/glim/trail.md', labelled('measured 2026-12-03 · Studio MCP', 'rule of thumb'));
  v.write('wiki/glim/aura.md', labelled('unverified', 'measured · no date'));
  v.write('wiki/glim/glow.md', page({ kind: 'concept', body: ['Bright.[^m] Brighter.[^m]', '', '[^m]: measured 2026-12-03 · Studio MCP'] }));
  const rules = await v.import('lib/rules.mjs');
  const lines = rules.renderIndex(rules.loadNotes()).split('\n').filter(l => l.startsWith('- ')).map(l => l.split(' · ').slice(0, -1).join(' · '));
  assert.deepEqual(lines, [
    '- [[wiki/glim/aura|aura]] · concept page · no sources',
    '- [[wiki/glim/beam|beam]] · concept page · 1 source · 2 measured',
    '- [[wiki/glim/glow|glow]] · concept page · 2 measured',
    '- [[wiki/glim/trail|trail]] · concept page · 1 measured',
  ]);
});

test("search shows a claim's trust label in the line that matched", t => {
  const v = makeVault(t);
  v.write('wiki/glim/beam.md', page({ kind: 'concept', body: ['Beam segments run 14 to 28 in waterfalls.[^1]', '', '[^1]: measured 2026-11-10 · Studio MCP'] }));
  const r = v.run('search.mjs', ['waterfalls', 'zebra']);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^ {3}> Beam segments run 14 to 28 in waterfalls\. \(measured 2026-11-10 · Studio MCP\)$/m);
  // A section printed in the results carries the footnotes it cites, so its claims keep their labels.
  assert.match(v.run('search.mjs', ['waterfalls']).stdout, /\nBeam segments run 14 to 28 in waterfalls\.\[\^1\]\n[\s\S]*\[\^1\]: measured 2026-11-10 · Studio MCP\n/);
  const long = `${'Waterfall beams '.repeat(12)}use more segments.`;
  v.write('wiki/glim/long.md', page({ kind: 'concept', body: [`${long}[^1]`, '', '[^1]: unverified'] }));
  assert.match(v.run('search.mjs', ['segments', 'zebra']).stdout, /^ {3}> Waterfall beams .*… \(unverified\)$/m);
  // The label's own line is shown as written.
  assert.match(v.run('search.mjs', ['studio', 'zebra']).stdout, /^ {3}> \[\^1\]: measured 2026-11-10 · Studio MCP$/m);
});

test('a label backs no rule: a source rule citing one is refused', t => {
  const v = makeVault(t);
  const sid = '9f8e7d6c-0000-4000-8000-000000000011';
  v.startSession(sid, { transcript: v.transcript(sid, [userTurn('hi')]) });
  const r = v.propose(sid, {
    domain: 'glim', slug: 'beam-segments', topic: 'code', kind: 'knowledge', basis: 'source', source: 'measured 2026-12-03 · Studio MCP',
    source_date: '2026-12-03', quote: 'segments run 14 to 28', do: 'Use 14 to 28 beam segments for waterfalls.', not: 'Guess the segment count.', because: '', applies_to: ['src/**'],
  });
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stderr, /source must be a URL or a file under raw\/refs\//);
  assert.equal(v.exists('wiki/glim/code/beam-segments.md'), false);
});

test('a search snippet gives each claim its own label, and a [^id] in code gets none', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/beam.md', page({ kind: 'concept', body: [
    'Waterfalls need many segments.[^1] Trails need few segments.[^2] Other text.', '',
    'Footnote syntax for cascades is written `[^1]` here.', '',
    '```', 'rapids cite [^1] here', '```', '',
    '[^1]: measured 2026-11-10 · Studio MCP', '[^2]: unverified'] }));
  const snip = q => v.run('search.mjs', [q, 'zebra']).stdout.split('\n').map(l => l.trim()).find(l => l.startsWith('> ')) ?? '';
  assert.equal(snip('trails'), '> Trails need few segments. (unverified)');
  assert.equal(snip('waterfalls'), '> Waterfalls need many segments. (measured 2026-11-10 · Studio MCP)');
  assert.equal(snip('cascades'), '> Footnote syntax for cascades is written `[^1]` here.');
  assert.equal(snip('rapids'), '> rapids cite [^1] here');
});
