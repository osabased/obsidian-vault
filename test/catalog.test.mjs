import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sectionOf } from './fixture.mjs';

const row = (id, source_file, part_class, name, props = {}, extra = {}) => JSON.stringify({
  id, source_file, creator: null, part_group: part_class === 'KeyframeSequence' ? 'animation' : part_class === 'ModuleScript' ? 'code' : 'effect',
  part_class, name, path: `Model/${name}`, props, attrs: {}, ...extra,
});
const ROWS = [
  row('bolt#1', 'ZapStrikeOS.rbxl', 'Beam', 'Beam Slash 1', { Width0: 2, Color: [[0, '#88ccff'], [1, '#ffffff']] }),
  row('copy#4', 'stuff.rbxm', 'Beam', 'Beam Slash copy', { Width0: 2, Color: [[0, '#88ccff'], [1, '#ffffff']] }),
  row('bolt#2', 'ZapStrikeOS.rbxl', 'ModuleScript', 'LightningBolt', {}, { derived: { lines: 40 } }),
  row('fire#1', 'neatslash.rbxl', 'ParticleEmitter', 'Stylized Fire Slash', { Lifetime: [0.2, 0.4] }, { attrs: { EmitCount: 12, Size_Curve: '\u0000\u0000??>\u0014' } }),
  row('walk#1', 'joggingsprinting.rbxm', 'KeyframeSequence', 'Walk', { Priority: 'Movement' }, { derived: { keyframes: 30 } }),
  row('walk#2', 'joggingsprinting.rbxm', 'KeyframeSequence', 'Run', { Priority: 'Movement' }, { derived: { keyframes: 24 } }),
];
const withCatalog = (t, rows = ROWS) => {
  const v = makeVault(t);
  v.write('catalog/ref.jsonl', `${rows.join('\n')}\n`);
  return v;
};
const catalog = (v, input) => v.run('search.mjs', ['--json'], { input: { catalog: true, ...input } });
const names = r => [...r.stdout.matchAll(/^\d+\. (.+?) · /gm)].map(m => m[1]);

test('a catalog search gives each matching part once, with its settings, source file and the other files that hold it', t => {
  const v = withCatalog(t);
  const r = catalog(v, { words: 'beam slash' });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(names(r), ['Beam Slash 1', 'Stylized Fire Slash'], 'a part with every word ranks first, the copy is one entry, and a part with one word fills the list');
  assert.match(r.stdout, /^1\. Beam Slash 1 · Beam · ZapStrikeOS\.rbxl \(also in stuff\.rbxm\)$/m);
  assert.match(r.stdout, /^ {3}id bolt#1 · Model\/Beam Slash 1$/m);
  assert.match(r.stdout, /^ {3}settings \{"Width0":2,"Color":\[\[0,"#88ccff"\],\[1,"#ffffff"\]\]\}$/m);
});

test('a catalog search finds a part by a word its synonyms list, and group keeps to one kind of part', t => {
  const v = withCatalog(t);
  const any = catalog(v, { words: 'thunder' });
  assert.equal(any.code, 0, any.stderr);
  assert.deepEqual(names(any).sort(), ['Beam Slash 1', 'LightningBolt'].sort());
  assert.deepEqual(names(catalog(v, { words: 'thunder', group: 'effect' })), ['Beam Slash 1']);
});

test('a catalog search shows attributes and what a part holds beyond its settings, and keeps parts of one name that differ', t => {
  const v = withCatalog(t);
  const fire = catalog(v, { words: 'fire slash' });
  assert.match(fire.stdout, /^ {3}attributes \{"EmitCount":12,"Size_Curve":"\(binary, 6 chars\)"\}$/m, 'a binary curve shows as its size, not its bytes');
  const walk = catalog(v, { words: 'walk run', group: 'animation' });
  assert.deepEqual(names(walk).sort(), ['Run', 'Walk']);
  assert.match(walk.stdout, /^ {3}holds \{"keyframes":30\}$/m);
});

test('a catalog search with no catalog file names the file it looked for', t => {
  const v = makeVault(t);
  const r = catalog(v, { words: 'slash' });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /catalog\/ref\.jsonl/);
});

test('the catalog file comes from the config, and a bad group is refused', t => {
  const v = makeVault(t, { config: { catalog: { file: 'elsewhere/parts.jsonl' } } });
  v.write('elsewhere/parts.jsonl', `${ROWS.join('\n')}\n`);
  assert.deepEqual(names(catalog(v, { words: 'walk', group: 'animation' })), ['Walk']);
  assert.equal(catalog(v, { words: 'walk', group: 'sounds' }).code, 2);
});

test("a catalog search ignores the notes' filters a model sends along", t => {
  const v = withCatalog(t);
  const r = catalog(v, { words: 'walk', group: 'animation', raw: false, kind: 'rule', domain: '', topic: null, limit: 1 });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(names(r), ['Walk']);
});

test("the search tool's schema offers catalog and group only where a catalog file exists", t => {
  const schema = v => JSON.parse(v.run('search.mjs', ['--schema']).stdout).inputSchema.properties;
  const { catalog: c, group } = schema(withCatalog(t));
  assert.equal(c.type, 'boolean');
  assert.deepEqual(group.enum, ['effect', 'animation', 'code', 'ui', 'model', 'texture']);
  const none = schema(makeVault(t));
  assert.equal(none.catalog, undefined);
  assert.equal(none.group, undefined);
});

// A part named with more words ranks lower on the same match, so these rank A, B, C before dates reorder them.
const dated = (id, source_file, name, dates, extra = {}) => row(id, source_file, 'Beam', name, { Width0: name.length }, { file_type: source_file.split('.').pop(), file_class: 'effect', ...dates, ...extra });

test('among parts that match every word, a newer file comes first, and a file dated only by its arrival keeps its place among files of one batch', t => {
  const v = withCatalog(t, [
    dated('a#1', 'Older.rbxl', 'Glow Beam', { added: '2026-12-10', made: '2024-01-01' }),
    dated('b#1', 'Batch.rbxm', 'Glow Beam Trail', { added: '2026-12-10' }),
    dated('c#1', 'Newer.rbxl', 'Glow Beam Trail Tip', { added: '2026-12-10', made: '2026-10-01' }),
    dated('d#1', 'Legacy.rbxm', 'Glow Beam Trail Tip End', {}),
  ]);
  const r = catalog(v, { words: 'glow beam', limit: 4 });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(names(r), ['Glow Beam Trail Tip', 'Glow Beam Trail', 'Glow Beam', 'Glow Beam Trail Tip End'],
    'the place made later swaps with the older one; the model, dated only by its batch, and the undated part keep their places');
  assert.match(r.stdout, /^1\. Glow Beam Trail Tip · Beam · Newer\.rbxl\n {3}id c#1 · Model\/Glow Beam Trail Tip\n {3}made 2026-10-01, added 2026-12-10$/m);
  assert.match(r.stdout, /^ {3}id b#1 · Model\/Glow Beam Trail\n {3}added 2026-12-10\n {3}settings/m);
  const later = withCatalog(t, [dated('a#1', 'First.rbxm', 'Glow Beam', { added: '2026-11-01' }), dated('b#1', 'Second.rbxm', 'Glow Beam Trail', { added: '2026-12-01' })]);
  assert.deepEqual(names(catalog(later, { words: 'glow beam' })), ['Glow Beam Trail', 'Glow Beam'], 'of two files dated by arrival alone, the later one');
  assert.deepEqual(names(catalog(later, { words: 'glow beam smoke' })), ['Glow Beam Trail', 'Glow Beam'], 'and so among parts that match the same words of a longer query');
  const shared = withCatalog(t, [
    dated('a#1', 'Kit.rbxl', 'Glow Beam', { added: '2026-12-10', made: '2024-01-01' }),
    dated('a#2', 'Kit.rbxl', 'Glow Beam Trail', { added: '2026-12-10', made: '2024-01-01' }),
    dated('a#3', 'Kit.rbxl', 'Glow Beam Trail Tip', { added: '2026-12-10', made: '2024-01-01' }),
    dated('b#1', 'Later.rbxl', 'Glow Beam Trail Tip', { added: '2026-12-10', made: '2026-10-01' }),
  ]);
  assert.deepEqual(names(catalog(shared, { words: 'glow beam' })), ['Glow Beam', 'Glow Beam Trail'],
    "a file's best parts on words stand for it, though another file dates one of its others later");
});

test('a newer file of the same kind replaces a part it holds one of the same class and kind of: the part stays found, labelled, and ranked after the dated rest', t => {
  const v = withCatalog(t, [
    dated('o#1', 'slash old.rbxl', 'Edge Beam', { added: '2026-12-01', made: '2024-01-01' }),
    row('o#2', 'slash old.rbxl', 'ModuleScript', 'Edge Beam Driver', {}, { file_type: 'rbxl', file_class: 'effect', added: '2026-12-01', made: '2024-01-01' }),
    dated('n#1', 'slash new.rbxl', 'Edge Beam Trail Tip', { added: '2026-12-01', made: '2026-10-01' }),
    dated('f#1', 'neatslash.rbxl', 'Edge Beam Trail', { added: '2026-12-01', made: '2023-01-01' }),
    dated('u#1', 'slash ui.rbxm', 'Edge Beam Trail Ends', { added: '2026-12-01', made: '2023-01-01', file_class: 'ui' }),
    dated('l#1', 'Legacy.rbxm', 'Edge Beam Trail Tip Ends Old', {}),
  ]);
  const r = catalog(v, { words: 'edge beam', limit: 6 });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(names(r), ['Edge Beam Trail Tip', 'Edge Beam Driver', 'Edge Beam Trail', 'Edge Beam Trail Ends', 'Edge Beam', 'Edge Beam Trail Tip Ends Old'],
    'never below the undated part, whose age is unknown');
  assert.match(r.stdout, /^5\. Edge Beam · Beam · slash old\.rbxl\n {3}id o#1 · Model\/Edge Beam\n {3}made 2024-01-01, added 2026-12-01\n {3}newer beam reference: slash new\.rbxl \(made 2026-10-01\)$/m);
  assert.equal([...r.stdout.matchAll(/reference: /g)].length, 1,
    'not the script, as the newer file holds none; not neatslash, which no word names a slash; not the UI file, another class');
  const both = withCatalog(t, [
    dated('o#1', 'slash old.rbxl', 'Edge Beam', { added: '2026-12-01', made: '2024-01-01' }),
    dated('n#1', 'slash new.rbxl', 'Edge Beam Tip', { added: '2026-12-01', made: '2026-10-01' }),
    dated('k#1', 'Kept.rbxl', 'Edge Beam', { added: '2026-12-01', made: '2023-01-01' }),
  ]);
  assert.doesNotMatch(catalog(both, { words: 'edge beam' }).stdout, /reference: /, 'a part another file holds too is replaced only if that file is');
  const kinds = withCatalog(t, [
    dated('o#1', 'fire beam old.rbxl', 'Edge Beam', { added: '2026-12-01', made: '2024-01-01' }),
    dated('s#1', 'fire slash.rbxl', 'Edge Beam Tip', { added: '2026-12-01', made: '2026-10-01' }),
  ]);
  assert.doesNotMatch(catalog(kinds, { words: 'edge beam' }).stdout, /reference: /, 'a newer file replaces only one that names no kind it lacks');
  const parts = withCatalog(t, [
    dated('o#1', 'slash old.rbxl', 'Edge Splash', { added: '2026-12-01', made: '2024-01-01' }),
    dated('o#2', 'slash old.rbxl', 'Edge Glow', { added: '2026-12-01', made: '2024-01-01' }),
    dated('n#1', 'slash new.rbxl', 'Edge Beam', { added: '2026-12-01', made: '2026-10-01' }),
  ]);
  assert.doesNotMatch(catalog(parts, { words: 'edge' }).stdout, /reference: /,
    'not a splash, which the newer slash holds no part of, nor a glow, whose name says no kind');
  const two = withCatalog(t, [
    dated('o#1', 'slash old.rbxl', 'Edge Beam', { added: '2026-12-01', made: '2024-01-01' }),
    dated('o#2', 'slash old.rbxl', 'Edge Splash', { added: '2026-12-01', made: '2024-01-01' }),
    dated('n#1', 'slash new.rbxl', 'Edge Beam Tip', { added: '2026-12-01', made: '2026-10-01' }),
    dated('m#1', 'slash mid.rbxl', 'Edge Splash Tip', { added: '2026-12-01', made: '2025-06-01' }),
  ]);
  assert.deepEqual(sectionOf(two.run('review.mjs', ['status']).stdout, 'Catalog parts a newer reference of the same kind replaced, by file'), [
    '- slash old.rbxl (made 2024-01-01): 1 part, by slash mid.rbxl, a newer slash reference (made 2025-06-01)',
    '- slash old.rbxl (made 2024-01-01): 1 part, by slash new.rbxl, a newer slash reference (made 2026-10-01)',
  ], '/lint names each newer file with the parts it replaced');
});

test('a part listed under its bare file name, from before rows were dated, gives way to the dated copy of that file', t => {
  const v = withCatalog(t, [
    dated('l#1', 'Glow.rbxl', 'Glow Beam', {}),
    dated('l#2', 'Glow.rbxl', 'Glow Beam Gone', {}),
    dated('r#1', 'raw/refs/vfx/Glow.rbxl', 'Glow Beam', { added: '2026-12-01' }, { props: { Width0: 9, Parent: 'Attachment' } }),
    dated('k#1', 'Kept.rbxl', 'Glow Beam Kept', {}),
  ]);
  const r = catalog(v, { words: 'glow beam', limit: 5 });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(names(r), ['Glow Beam', 'Glow Beam Kept']);
  assert.match(r.stdout, /Glow Beam · Beam · raw\/refs\/vfx\/Glow\.rbxl/);
});

const classPage = (name, body) => `---\nfetched: 2026-12-09\n---\n# ${name} (class)\n\n${body}\n`;

test("a catalog part shows what it uses that the engine's API reference deprecates or doesn't list, and /lint lists the files", t => {
  const v = makeVault(t, { config: { extractors: ['roblox'] } });
  const parts = [
    row('m#1', 'Mover.rbxl', 'BodyVelocity', 'Push Force', { MaxForce: 1 }, { file_type: 'rbxl' }),
    row('m#2', 'Mover.rbxl', 'ParticleEmitter', 'Push Dust', { VelocitySpread: 5, Rate: 3, Parent: 'Attachment' }, { file_type: 'rbxl' }),
    row('d#1', 'Driver.rbxl', 'Script', 'Push Driver', {}, { file_type: 'rbxl', derived: { creates: ['BodyVelocity', 'Part'] } }),
    row('d#2', 'Driver.rbxl', 'Beam', 'Push Line', { Bogus: 1 }, { file_type: 'rbxl' }),
  ];
  v.write('catalog/ref.jsonl', `${parts.join('\n')}\n`);
  const plain = catalog(v, { words: 'push', limit: 4 });
  assert.equal(plain.code, 0, plain.stderr);
  assert.doesNotMatch(plain.stdout, /outdated/, 'with no API reference saved, nothing is flagged');
  const docs = 'raw/refs/creator-docs/reference--engine--classes--';
  v.write(`${docs}Instance.md`, classPage('Instance', '## Instance.Parent (propertie)\n\nTags: NotReplicated'));
  v.write(`${docs}BodyVelocity.md`, classPage('BodyVelocity', 'Inherits: Instance\n\nTags: Deprecated\n\nDeprecated: Use `LinearVelocity` instead.\n\n## BodyVelocity.MaxForce (propertie)'));
  v.write(`${docs}ParticleEmitter.md`, classPage('ParticleEmitter', 'Inherits: Instance\n\n## ParticleEmitter.VelocitySpread (propertie)\n\nTags: Hidden, Deprecated\n\nDeprecated: This property is\nsuperseded by `ParticleEmitter.SpreadAngle`.\n\n## ParticleEmitter.Rate (propertie)'));
  v.write(`${docs}Script.md`, classPage('Script', 'Inherits: Instance'));
  v.write(`${docs}Part.md`, classPage('Part', 'Inherits: Instance'));
  v.write(`${docs}Beam.md`, classPage('Beam', 'Inherits: Instance'));
  const r = catalog(v, { words: 'push', limit: 4 });
  assert.equal(r.code, 0, r.stderr);
  const flags = [...r.stdout.matchAll(/^ {3}outdated: (.+)$/gm)].map(m => m[1]).sort();
  assert.deepEqual(flags, [
    "Beam.Bogus isn't in the API reference",
    'BodyVelocity is deprecated: use LinearVelocity',
    'ParticleEmitter.VelocitySpread is deprecated: use ParticleEmitter.SpreadAngle',
    'makes BodyVelocity, which is deprecated: use LinearVelocity',
  ]);
  const lint = sectionOf(v.run('review.mjs', ['status']).stdout, "Catalog parts that use what the engine's API reference deprecates or doesn't list");
  assert.deepEqual(lint, [
    "- Driver.rbxl: 2 parts: Beam.Bogus isn't in the API reference; makes BodyVelocity, which is deprecated: use LinearVelocity",
    '- Mover.rbxl: 2 parts: BodyVelocity is deprecated: use LinearVelocity; ParticleEmitter.VelocitySpread is deprecated: use ParticleEmitter.SpreadAngle',
  ]);
  v.write(`${docs}Beam.0a1b2c3d.md`, classPage('Beam', 'Inherits: Instance\n\n## Beam.Bogus (propertie)').replace('2026-12-09', '2026-12-12'));
  assert.doesNotMatch(catalog(v, { words: 'push', limit: 4 }).stdout, /Beam\.Bogus isn't/, 'a later saved copy of a page is the one read');
});
