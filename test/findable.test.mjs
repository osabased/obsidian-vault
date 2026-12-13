import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeVault, pageNote as page, ruleNote, prompt, sessionId, denied } from './fixture.mjs';

const context = out => out?.hookSpecificOutput?.additionalContext ?? '';
// The pages a prompt hook's output points to or shows an excerpt of.
const reached = out => [...context(out).matchAll(/^- (\S+) \(\w+ page\)|^### .*\(([\w-]+\/[\w-]+), /gm)].map(m => m[1] ?? m[2]);
const hookPoints = (v, text, opts) => reached(prompt(v, sessionId(), text, opts));
const findable = (v, ...args) => v.run('findable.mjs', args);
const entity = (v, slug, keywords, summary, more = {}) => v.write(`wiki/glim/code/${slug}.md`, page({ kind: 'entity', keywords, summary: `'${summary}'`, ...more }));
const advised = out => (/keywords that would make the hook point[^:]*: (.*)/.exec(out)?.[1] ?? '').split(', ').filter(Boolean);

const files = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(e => e.isFile()).map(e => {
  const f = path.join(e.parentPath, e.name);
  return `${path.relative(dir, f)}|${fs.statSync(f).mtimeMs}`;
});

test('a prompt passes when the hook points to the page, and fails with the keywords that would make it', t => {
  const v = makeVault(t);
  entity(v, 'toast-states', ['notification'], 'How a toast shows while a save runs.');
  entity(v, 'save-queue', [], 'Saves wait in a queue.');
  for (let i = 0; i < 4; i++) entity(v, `queue-notes-${i}`, [], 'Queue lengths while many saves wait, queue limits, queue delays and a retry.');
  const ok = findable(v, 'glim/toast-states', 'show a notification when it saves');
  assert.equal(ok.code, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /pass {2}"show a notification when it saves" {2}hook: points \(glim project, #1 of 1\) · lookup: not first · search: #\d+ of \d+/);
  assert.match(ok.stdout, /prompts 1 · pass 1\/1 · hook points 1\/1/);

  const bad = findable(v, 'glim/save-queue', 'why does a queue retry delay stall everything');
  assert.equal(bad.code, 1, bad.stdout);
  assert.match(bad.stdout, /FAIL .*hook: no \(glim project: no keyword matches\)/);
  assert.deepEqual(advised(bad.stdout), ['queue']);
  assert.match(bad.stdout, /prompts 1 · pass 0\/1 · hook points 0\/1/);
});

test('the printed keywords make the hook point, in the form the matcher compares, and leave out words that name nothing', t => {
  const v = makeVault(t);
  entity(v, 'toast-states', ['notification'], 'How a toast shows while a save runs.');
  for (let i = 0; i < 4; i++) entity(v, `show-saves-notifications-${i}`, ['saved banner'], 'Show notifications; saves show notifications.');
  const q = 'show notifications when it saves';
  const r = findable(v, 'glim/toast-states', q);
  assert.equal(r.code, 1, r.stdout);
  assert.deepEqual(hookPoints(v, q), [], 'precondition: "notification" does not match "notifications"');
  const words = advised(r.stdout);
  assert.ok(words.includes('notifications'), r.stdout);
  assert.ok(!words.some(w => ['when', 'it'].includes(w)), r.stdout);
  entity(v, 'toast-states', ['notification', ...words], 'How a toast shows while a save runs.');
  assert.deepEqual(hookPoints(v, q), ['glim/toast-states']);

  const w = makeVault(t);
  entity(w, 'particle-emitters', ['emitter'], 'How a particle emitter spawns sparks.');
  const none = findable(w, 'glim/particle-emitters', 'why does my effect lag after everything else when the rate is high');
  assert.deepEqual(advised(none.stdout), [], 'no word of the prompt is one the page holds');
  assert.match(none.stdout, /no word of this prompt would make the hook point: add a keyword for what it asks, in the user's own words\. The hook reads keywords; a summary doesn't move it\./);
  assert.doesNotMatch(none.stdout, /other pages outrank/);
});

test('a prompt made only of the page\'s own words is flagged and does not pass', t => {
  const v = makeVault(t);
  entity(v, 'toast-states', ['toast states'], 'How a toast shows while a save runs.');
  const r = findable(v, 'glim/toast-states', 'toast states');
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stdout, /made of the page's own words/);
});

test('a vault-only page is checked from the vault folder, whose pointers are stricter than a project\'s', t => {
  const v = makeVault(t, { domains: { lore: { title: 'Lore', topics: ['papers'], vaultOnly: true } } });
  v.write('wiki/lore/papers/counting-rules.md', page({ domain: 'lore', kind: 'concept', topic: 'papers', keywords: ['glimmer'], summary: "'How the index is counted.'" }));
  const lone = 'how is glimmer worked out twice';
  const named = 'how is glimmer worked out in the counting rules';
  assert.deepEqual(hookPoints(v, lone, { cwd: v.root }), [], 'precondition: one keyword in passing is not pointed to in the vault folder');
  assert.deepEqual(hookPoints(v, named, { cwd: v.root }), ['lore/counting-rules']);
  const a = findable(v, 'lore/counting-rules', lone);
  assert.match(a.stdout, /hook: no \(vault folder/);
  assert.equal(a.code, 1, a.stdout);
  const b = findable(v, 'lore/counting-rules', named);
  assert.match(b.stdout, /hook: points \(vault folder, #1 of 1\)/);
  assert.equal(b.code, 0, b.stdout);
});

test('a global page is checked from a session in each domain, where it competes with that domain\'s pages', t => {
  const v = makeVault(t);
  v.write('wiki/global/save-basics.md', page({ domain: 'global', kind: 'concept', keywords: ['save'], summary: "'Saving basics.'" }), { misplaced: true });
  const q = 'why does the save queue stall';
  assert.deepEqual(hookPoints(v, q), ['global/save-basics'], 'precondition: a glim session is pointed to it');
  const alone = findable(v, 'global/save-basics', q);
  assert.match(alone.stdout, /hook: points \(glim project, #1 of 1\)/);
  for (let i = 0; i < 3; i++) entity(v, `save-queue-${i}`, ['save', 'queue'], 'Why the save queue stalls: save queue, save queue stalls.');
  assert.ok(!hookPoints(v, q).includes('global/save-basics'), 'precondition: three pages with two keywords each crowd it out of a glim session');
  const crowded = findable(v, 'global/save-basics', q);
  assert.doesNotMatch(crowded.stdout, /hook: points/);
});

test('when excerpts replace pointers, a page passes by showing its excerpt', t => {
  const v = makeVault(t, { config: { delivery: { promptExcerpts: 6000 } } });
  const body = ['## Shockwave timing', 'A shockwave ring loops smoothly at 24 fps when its flipbook has 12 frames.'];
  entity(v, 'shockwave-loops', ['shockwave'], 'Shockwave timing.', { body });
  entity(v, 'sparks', ['shockwave'], 'Sparks.');
  const q = 'make the shockwave loop smoothly at 24 fps';
  const real = hookPoints(v, q);
  assert.ok(real.includes('glim/shockwave-loops'), `precondition: the hook shows the excerpt ${JSON.stringify(real)}`);
  assert.ok(!real.includes('glim/sparks'), 'precondition: the other page is neither pointed to nor excerpted');
  const a = findable(v, 'glim/shockwave-loops', q);
  assert.match(a.stdout, /hook: excerpt \(glim project/);
  const b = findable(v, 'glim/sparks', q);
  assert.doesNotMatch(b.stdout, /hook: (excerpt|points)/);
});

test('a page the project\'s version rules out is not pointed to from that project', t => {
  const v = makeVault(t, { presets: ['almanac'] });
  const requires = "requires: [{ package: { ecosystem: fixture, name: pkg }, ranges: [{ type: SEMVER, events: [{ introduced: '3.0.0' }] }] }]";
  v.write('wiki/almanac/ledger/ledger-options.md', page({ domain: 'almanac', topic: 'ledger', kind: 'entity', keywords: ['openLedger'], summary: "'openLedger takes an options object.'", extra: [requires] }));
  const q = 'how do I call openLedger';
  assert.ok(!hookPoints(v, q, { cwd: v.projects.almanac }).includes('almanac/ledger-options'), 'precondition: pkg 2.4.0 rules it out');
  const inProject = findable(v, '--cwd', v.projects.almanac, 'almanac/ledger-options', q);
  assert.doesNotMatch(inProject.stdout, /hook: points/);
  const unknown = findable(v, 'almanac/ledger-options', q);
  assert.match(unknown.stdout, /hook: points/, 'with no project folder the version is unknown, and the hook still points');
});

test('the hook\'s own limits decide: the page cap, rules off, a closed page', t => {
  const v = makeVault(t, { config: { rules: false } });
  const slugs = ['a-grid', 'b-grid', 'c-grid', 'd-grid', 'e-grid'];
  for (const s of slugs) entity(v, s, ['grid'], `${s}.`, s === 'b-grid' ? { extra: ['open: false'] } : {});
  v.write('wiki/glim/code/strict.md', ruleNote({ keywords: ['grid'] }));
  const q = 'lay out the grid';
  const real = hookPoints(v, q);
  assert.ok(real.length > 0 && real.length < slugs.length, `precondition: the cap leaves pages out ${JSON.stringify(real)}`);
  const said = Object.fromEntries(slugs.map(s => [s, /hook: points/.test(findable(v, `glim/${s}`, q).stdout)]));
  assert.deepEqual(said, Object.fromEntries(slugs.map(s => [s, real.includes(`glim/${s}`)])));
});

test('a page written seconds ago counts, since ingest asks right after writing', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/fresh-toast.md', page({ kind: 'entity', keywords: ['toast'], summary: "'Toasts.'" }), { settled: false });
  const q = 'how should a toast look';
  assert.deepEqual(hookPoints(v, q), [], 'precondition: the hook waits out the settle window');
  assert.match(findable(v, 'glim/fresh-toast', q).stdout, /hook: points/);
});

test('a page the lookup hands a project session first passes, though other domains outrank it in a vault-wide search', t => {
  const v = makeVault(t, { config: { delivery: { lookupSeed: false } }, domains: { lore: { title: 'Lore', topics: ['papers'], vaultOnly: true } } });
  entity(v, 'toast-states', [], 'Toast timing.', { body: ['## Timing', 'A banner fades after the autosave finishes, four seconds later.'] });
  for (let i = 0; i < 4; i++) v.write(`wiki/lore/papers/banner-fades-autosave-${i}.md`, page({ domain: 'lore', kind: 'concept', topic: 'papers', keywords: ['banner fades', 'autosave'], summary: "'Banner fades after autosave.'" }));
  const q = 'when does the banner fade after an autosave';
  const out = v.hook('lookup-call', {
    session_id: sessionId(), cwd: v.project, hook_event_name: 'PreToolUse', tool_name: 'Agent',
    tool_input: { subagent_type: 'obsidian-vault:vault-lookup', description: 'vault lookup', prompt: q },
  });
  const why = denied(out) ?? '';
  assert.match(why, /### [^\n]*\(glim\/toast-states, /, 'precondition: the lookup hands the page over first');
  const r = findable(v, 'glim/toast-states', q);
  assert.equal(r.code, 0, r.stdout);
  assert.match(r.stdout, /lookup: first \(glim project\)/);
  assert.match(r.stdout, /search: #[5-9]/, 'search ranks it below the lore pages');
});

test('findable writes only the caches a search writes and the prompts it keeps', t => {
  const v = makeVault(t);
  entity(v, 'toast-states', ['notification'], 'How a toast shows while a save runs.');
  const before = new Set(files(v.root));
  const r = findable(v, 'glim/toast-states', 'show a notification when it saves');
  assert.equal(r.code, 0, r.stdout);
  const changed = files(v.root).filter(f => !before.has(f)).map(f => f.split('|')[0].replaceAll('\\', '/'));
  assert.deepEqual(changed.filter(f => !/^\.state\/(cache|index|findable)\//.test(f)), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(v.root, '.state', 'findable', 'glim.json'), 'utf8')), { 'glim/toast-states': ['show a notification when it saves'] });
});

const BEAM = 'my beam effect flickers at a high rate';
const RATE = 'why does my effect lag when the rate is high';

function beamAndEmitters(v) {
  entity(v, 'beam-trails', ['beam'], 'How a beam draws between two attachments.');
  entity(v, 'particle-emitters', ['emitter'], 'How a particle emitter spawns sparks.');
  assert.equal(findable(v, 'glim/beam-trails', BEAM).code, 0);
  assert.deepEqual(hookPoints(v, BEAM), ['glim/beam-trails']);
}

test('a keyword that makes another page\'s kept prompt point to this page fails the check, naming both', t => {
  const v = makeVault(t);
  beamAndEmitters(v);
  assert.deepEqual(advised(findable(v, 'glim/particle-emitters', RATE).stdout), [], 'the advice offers no word of this prompt');
  entity(v, 'particle-emitters', ['emitter', 'rate'], 'How a particle emitter spawns sparks.');
  const r = findable(v, 'glim/particle-emitters', RATE);
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stdout, /pass {2}"why does my effect lag/, 'its own prompt passes');
  assert.match(r.stdout, /FAIL {2}glim\/particle-emitters now matches "my beam effect flickers at a high rate", kept for glim\/beam-trails, as well as glim\/beam-trails does\. Narrow glim\/particle-emitters's keywords\./);
  entity(v, 'particle-emitters', ['emitter', 'emitter rate'], 'How a particle emitter spawns sparks.');
  const narrowed = findable(v, 'glim/particle-emitters', 'my particle emitter rate drops when many spawn');
  assert.equal(narrowed.code, 0, narrowed.stdout);
});

test('three pages whose keywords were widened each fail against the page they would crowd', t => {
  const v = makeVault(t);
  beamAndEmitters(v);
  const widened = [['particle-emitters', ['emitter', 'rate'], RATE], ['spark-sheets', ['flipbook', 'effect'], 'what keeps my effect sharp at a high rate'], ['trail-widths', ['trail', 'high'], 'how wide should my effect be at a high frame rate']];
  const codes = widened.map(([slug, keywords, q]) => {
    entity(v, slug, keywords, `${slug}.`);
    const r = findable(v, `glim/${slug}`, q);
    return [r.code, /kept for glim\//.test(r.stdout)];
  });
  assert.deepEqual(codes, [[1, true], [1, true], [1, true]]);
});

test('the words findable prints do not bring a page up for an unrelated prompt', t => {
  const v = makeVault(t);
  entity(v, 'save-queue', [], 'Saves wait in a queue.');
  for (let i = 0; i < 4; i++) entity(v, `queue-notes-${i}`, [], 'Queue lengths while many saves wait, queue limits, queue delays and a retry.');
  const r = findable(v, 'glim/save-queue', 'why does a queue retry delay stall everything');
  const words = advised(r.stdout);
  assert.deepEqual(words, ['queue']);
  entity(v, 'save-queue', words, 'Saves wait in a queue.');
  assert.equal(findable(v, 'glim/save-queue', 'why does a queue retry delay stall everything').code, 0);
  assert.deepEqual(hookPoints(v, 'rename everything in the shop module to camelCase'), []);
});

test('a kept prompt that stops reaching its page fails the check of another page', t => {
  const v = makeVault(t, { config: { delivery: { lookupExcerpts: 0 } } });
  beamAndEmitters(v);
  entity(v, 'beam-trails', [], 'How a beam draws between two attachments.');
  entity(v, 'particle-emitters', ['emitter'], 'How a particle emitter spawns sparks.');
  const r = findable(v, 'glim/particle-emitters', 'my emitter spawns too slowly');
  assert.equal(r.code, 1, r.stdout);
  assert.match(r.stdout, /FAIL {2}glim\/beam-trails: "my beam effect flickers at a high rate" no longer reaches it\./);
});

test('probes.json counts each prompt, follows a moved page, and refuses what it can\'t read', t => {
  const v = makeVault(t);
  entity(v, 'toast-states', ['notification'], 'How a toast shows while a save runs.');
  entity(v, 'save-queue', [], 'Saves wait in a queue.');
  v.write('wiki/glim/code/toast-banner.md', page({ kind: 'entity', keywords: ['banner'], summary: "'Banners.'", extra: ['moved_from: glim/old-toast'] }));
  const file = path.join(v.root, 'probes.json');
  const probes = o => { fs.writeFileSync(file, JSON.stringify(o)); return findable(v, '--probes', file); };

  const good = probes({ 'glim/toast-states': [{ q: 'show a notification when it saves', a: 'x' }, 'add a notification toast to the autosave'], 'glim/save-queue': [] });
  assert.equal(good.code, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /prompts 2 · pass 2\/2/);

  const moved = probes({ 'glim/old-toast': ['show a banner when it saves'] });
  assert.equal(moved.code, 0, moved.stdout + moved.stderr);
  assert.match(moved.stdout, /glim\/old-toast \(now glim\/toast-banner\)/);

  const notList = probes({ 'glim/toast-states': ['add a notification toast to the autosave'], 'glim/save-queue': 'why does a queue retry delay stall everything' });
  assert.equal(notList.code, 1, notList.stdout);
  assert.match(notList.stdout, /FAIL {2}glim\/save-queue: not a list of prompts/);
  assert.match(notList.stdout, /prompts 1 · pass 1\/1/, 'the page that is a list is still checked');

  const missing = findable(v, 'glim/nope', 'q');
  assert.equal(missing.code, 2);
  assert.match(missing.stdout, /no page glim\/nope in this vault/);
});

test('the usage names no script that isn\'t there', t => {
  const v = makeVault(t);
  const usage = v.run('findable.mjs', ['--help']).stdout;
  assert.match(usage, /probes\.json/);
  assert.doesNotMatch(usage, /bench\//);
});

test('the ingest skill asks for task prompts, keeps them as probes and says to narrow a keyword', () => {
  const skill = fs.readFileSync(path.join(import.meta.dirname, '..', '.claude', 'skills', 'ingest', 'SKILL.md'), 'utf8');
  const step = skill.split('\n').find(l => l.includes('**Findable.**')) ?? '';
  assert.match(step, /task prompts/);
  assert.match(step, /probes/);
  assert.match(step, /narrow/);
  assert.match(step, /never add/);
});
