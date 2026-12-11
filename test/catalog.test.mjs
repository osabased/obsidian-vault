import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sessionId, pageNote } from './fixture.mjs';

const row = (id, source_file, part_class, name, props = {}, extra = {}) => JSON.stringify({
  id, source_file, creator: null, part_group: part_class === 'KeyframeSequence' ? 'animation' : part_class === 'ModuleScript' ? 'code' : 'effect',
  part_class, name, path: `Model/${name}`, props, attrs: {}, ...extra,
});
const ROWS = [
  row('bolt#1', 'LightningOS.rbxl', 'Beam', 'Beam Slash 1', { Width0: 2, Color: [[0, '#88ccff'], [1, '#ffffff']] }),
  row('copy#4', 'stuff.rbxm', 'Beam', 'Beam Slash copy', { Width0: 2, Color: [[0, '#88ccff'], [1, '#ffffff']] }),
  row('bolt#2', 'LightningOS.rbxl', 'ModuleScript', 'LightningBolt', {}, { derived: { lines: 40 } }),
  row('fire#1', 'fancyslash.rbxl', 'ParticleEmitter', 'Stylized Fire Slash', { Lifetime: [0.2, 0.4] }, { attrs: { EmitCount: 12, Size_Curve: '\u0000\u0000??>\u0014' } }),
  row('walk#1', 'runningwalking.rbxm', 'KeyframeSequence', 'Walk', { Priority: 'Movement' }, { derived: { keyframes: 30 } }),
  row('walk#2', 'runningwalking.rbxm', 'KeyframeSequence', 'Run', { Priority: 'Movement' }, { derived: { keyframes: 24 } }),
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
  assert.match(r.stdout, /^1\. Beam Slash 1 · Beam · LightningOS\.rbxl \(also in stuff\.rbxm\)$/m);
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

const contextOf = out => out?.hookSpecificOutput?.additionalContext ?? '';
const say = (v, sid, prompt) => contextOf(v.hook('prompt', { session_id: sid, cwd: v.project, prompt, hook_event_name: 'UserPromptSubmit' }));

test('a typed prompt that asks for an effect or animation gets the catalog parts it names, fenced, once a session', t => {
  const v = withCatalog(t);
  const sid = sessionId();
  const first = say(v, sid, 'make me a fire slash vfx for the sword');
  assert.match(first, /Parts from the user's parts catalog that this request names/);
  assert.match(first, /<saved-source-[0-9a-f]{8}>\n- Stylized Fire Slash · ParticleEmitter · fancyslash\.rbxl\n {2}id fire#1 · Model\/Stylized Fire Slash\n/);
  assert.doesNotMatch(say(v, sid, 'now make the fire slash vfx brighter please'), /Stylized Fire Slash/, 'a part shown once stays in context');
  assert.match(say(v, sessionId(), 'add a walk animation to the rig'), /- Walk · KeyframeSequence · runningwalking\.rbxm/);
});

test('a prompt that cues no part group, or uses effect in its everyday sense, gets no parts, and catalogParts 0 turns them off', t => {
  const v = withCatalog(t);
  for (const prompt of ['fix the fire slash datastore bug', 'will that effect the slash timing at all', 'the side effect of the slash patch'])
    assert.doesNotMatch(say(v, sessionId(), prompt), /parts catalog/, prompt);
  const off = makeVault(t, { config: { delivery: { catalogParts: 0 } } });
  off.write('catalog/ref.jsonl', `${ROWS.join('\n')}\n`);
  assert.doesNotMatch(say(off, sessionId(), 'make me a fire slash vfx for the sword'), /parts catalog/);
});

test('a refused lookup carries the catalog parts its questions name after the passages', t => {
  const v = withCatalog(t);
  v.write('wiki/glim/code/slashes.md', pageNote({ kind: 'concept', body: ['## Slash timing', 'A slash effect fades over a quarter second.'] }));
  const out = v.hook('lookup-call', { session_id: sessionId(), cwd: v.project, hook_event_name: 'PreToolUse', tool_name: 'Agent',
    tool_input: { subagent_type: 'obsidian-vault:vault-lookup', description: 'vault lookup', prompt: 'how long should a fire slash effect take to fade' } });
  const why = out?.hookSpecificOutput?.permissionDecisionReason ?? '';
  assert.match(why, /A slash effect fades over a quarter second[\s\S]*Parts from the user's parts catalog[\s\S]*- Stylized Fire Slash · ParticleEmitter/, why);
});
