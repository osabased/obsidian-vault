import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { makeVault, ruleNote, pageNote, sessionId, cleanEnv, denied, editFile as edit, prompt, lintFound, setEnv } from './fixture.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const context = out => out?.hookSpecificOutput?.additionalContext ?? '';

function hookIn(root, name, input, env = {}) {
  const r = spawnSync(process.execPath, [path.join(root, 'tools', 'hooks', `${name}.mjs`)], { input: JSON.stringify(input), env: cleanEnv(env), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const log = path.join(root, '.state', 'errors.log');
  assert.ok(!fs.existsSync(log), fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
  return r.stdout.trim() ? JSON.parse(r.stdout) : null;
}

test('6.6d: on a fresh clone with an empty .state/, every committed note applies at once', t => {
  const v = makeVault(t, { presets: ['glim'] });
  v.write('wiki/glim/code/quartz.md', pageNote({ kind: 'concept', keywords: ['quartz'] }));
  v.write('wiki/glim/layout/layout.md', pageNote({ topic: 'layout', keywords: ['prism'] }));
  v.checkout();
  const clone = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-clone-'));
  t.after(() => fs.rmSync(clone, { recursive: true, force: true }));
  execFileSync('git', ['clone', '-q', v.root, clone], { env: cleanEnv({ GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' }), stdio: 'pipe' });
  assert.ok(!fs.existsSync(path.join(clone, '.state')));

  const sid = sessionId();
  const start = hookIn(clone, 'session-start', { session_id: sid, cwd: v.project, hook_event_name: 'SessionStart', source: 'startup' });
  assert.match(context(start), /glim\/always-rule: Do: Open each glim file with a purpose line\./);
  const gated = hookIn(clone, 'edit', { session_id: sid, cwd: v.project, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(v.project, 'src', 'a.zq'), old_string: 'a', new_string: 'set x to 1' } });
  assert.match(denied(gated), /glim\/zq-trigger: Do: Set values through a named step\./);
  assert.match(denied(gated), /glim\/zq-files \(concept page\)/);
  const said = context(hookIn(clone, 'prompt', { session_id: sid, cwd: v.project, hook_event_name: 'UserPromptSubmit', prompt: 'the shimmer, the quartz and the prism' }));
  assert.match(said, /glim\/keyword-rule: Do: Fade a shimmer in over two frames\./);
  assert.match(said, /glim\/quartz \(concept page\)/);
  assert.match(said, /glim\/layout \(topic page\)/);
});

// A 3-second window: under the load of parallel suites a hook can take over a second to start, so a 1-second window
// had passed before the first prompt could see the note waiting.
test('6.6d: a note dated in the future is delivered once its text has held for settleSeconds, and lint warns on it', async t => {
  const v = makeVault(t, { presets: ['glim'], config: { delivery: { settleSeconds: 3 } } });
  const rel = 'wiki/glim/code/keyword-rule.md';
  v.write(rel, v.read(rel), { saved: new Date(Date.now() + 86400e3) });
  const sid = sessionId();
  v.startSession(sid);
  assert.equal(prompt(v, sid, 'the shimmer'), null, 'its text has only just been seen');
  await sleep(3200);
  assert.match(context(prompt(v, sid, 'the shimmer')), /glim\/keyword-rule: Do: Fade a shimmer in over two frames\./);
  assert.equal((await lintFound(v, /in the future, so the hooks wait until its text has gone 3 seconds unchanged/)).length, 1);
});

test('a note saved again with new text waits for settleSeconds, however old its last text was', async t => {
  const v = makeVault(t, { config: { delivery: { settleSeconds: 3 } } });
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'], doLine: 'Mind the zebra.' }));
  assert.match(context(prompt(v, sessionId(), 'the zebra')), /Mind the zebra\./);
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'], doLine: 'Feed the zebra.' }), { settled: false });
  assert.equal(prompt(v, sessionId(), 'the zebra'), null);
  await sleep(3200);
  assert.match(context(prompt(v, sessionId(), 'the zebra')), /Feed the zebra\./);
});

test("the hooks walk only the session's domains and wiki/global/", t => {
  const v = makeVault(t, { domains: { other: { title: 'Other', markers: ['other.project'] } } });
  v.write('wiki/glim/code/gate.md', ruleNote({ applies_to: ['src/**'] }));
  v.write('wiki/global/code/word.md', ruleNote({ domain: 'global', keywords: ['zebra'] }));
  v.write('wiki/other/code/far.md', ruleNote({ domain: 'other', applies_to: ['**'] }));
  // Each domain's notes sit in a file per topic folder under .shards/<domain>/.
  const shards = v.at('.state', 'cache', '.shards');
  const cached = () => [
    ...(fs.existsSync(v.at('.state', 'cache')) ? fs.readdirSync(v.at('.state', 'cache')).filter(f => f.endsWith('.json')) : []),
    ...(fs.existsSync(shards) ? fs.readdirSync(shards).map(d => `${d}/`) : []),
  ].sort();
  assert.ok(denied(edit(v, sessionId(), 'src/a.txt')));
  const sid = sessionId();
  prompt(v, sid, 'the zebra');
  assert.deepEqual(cached(), ['glim/', 'global/']);
  // The first session start builds, which reads every note; the next, with nothing changed, walks its own domains.
  v.startSession(sessionId());
  fs.rmSync(v.at('.state', 'cache', '.shards', 'other'), { recursive: true });
  v.startSession(sessionId());
  assert.deepEqual(cached(), ['.built.json', 'glim/', 'global/']);
});

test('session start builds only when a note changed since the last build', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'], doLine: 'Mind the zebra.' }));
  v.startSession(sessionId());
  assert.match(v.read('index.md'), /Mind the zebra|glim\/word|word/);
  fs.rmSync(v.at('index.md'));
  v.startSession(sessionId());
  assert.ok(!v.exists('index.md'), 'nothing changed, so nothing was built');
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'], doLine: 'Feed the zebra.' }));
  v.startSession(sessionId());
  assert.ok(v.exists('index.md'), 'a changed note builds again');
  fs.rmSync(v.at('index.md'));
  fs.rmSync(v.at('wiki', 'glim', 'code', 'word.md'));
  v.startSession(sessionId());
  assert.ok(v.exists('index.md'), 'a deleted note builds again');
});

test('a session start whose build passes its budget goes on without it, and a later start builds once the notes change or an hour passes', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'], doLine: 'Mind the zebra.' }));
  setEnv(t, 'VAULT_BUILD_BUDGET_MS', '0');
  const r = v.startSession(sessionId());
  assert.ok(!v.exists('index.md'), 'the build stopped at its budget');
  assert.ok(!v.exists('.state/errors.log') || !/session-start/.test(v.read('.state/errors.log')), 'and the start did not fail');
  assert.match(JSON.stringify(r), /zebra|glim/);
  delete process.env.VAULT_BUILD_BUDGET_MS;
  v.startSession(sessionId());
  assert.ok(!v.exists('index.md'), 'a start on the same notes skips the build that stopped');
  const stopped = v.at('.state', 'cache', '.stopped.json');
  const hourAgo = new Date(Date.now() - 3601_000);
  fs.utimesSync(stopped, hourAgo, hourAgo);
  v.startSession(sessionId());
  assert.match(v.read('index.md'), /wiki\/glim\/code\/word/, 'an hour on, a start tries again');
  assert.ok(!fs.existsSync(stopped), 'and a finished build drops the record');

  setEnv(t, 'VAULT_BUILD_BUDGET_MS', '0');
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'], doLine: 'Feed the zebra.' }));
  v.startSession(sessionId());
  assert.doesNotMatch(v.read('index.md'), /Feed the zebra/);
  delete process.env.VAULT_BUILD_BUDGET_MS;
  v.write('wiki/glim/code/other.md', ruleNote({ keywords: ['yak'], doLine: 'Mind the yak.' }));
  v.startSession(sessionId());
  assert.match(v.read('index.md'), /Feed the zebra/, 'a changed note builds again');
});

test('a hook past its deadline stops and logs why', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/gate.md', ruleNote({ applies_to: ['src/**'] }));
  const r = v.run('hooks/edit.mjs', [], {
    input: { session_id: sessionId(), cwd: v.project, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(v.project, 'src', 'a.txt'), old_string: 'a', new_string: 'b' } },
    cwd: v.project, env: { VAULT_HOOK_TIMEOUT: '0.001' },
  });
  assert.equal(r.code, 1);
  assert.equal(r.stderr, 'vault edit failed: stopped at its deadline, 0.0002 s before the 0.001 s hook timeout; see .state/errors.log\n');
  assert.match(v.read('.state/errors.log'), /edit: Error: stopped at its deadline, 0\.0002 s before the 0\.001 s hook timeout/);
});

test('lint refuses node:child_process anywhere but lib/git.mjs, an extractor and an adapter\'s canary.mjs and radar.mjs', async t => {
  const v = makeVault(t);
  const runner = "import { execFileSync } from 'node:child_process';\nexport const run = () => execFileSync('ls');\n";
  for (const rel of ['tools/lib/runner.mjs', 'tools/ext/readers/runner.mjs', 'tools/ext/extractors/runner.mjs', 'tools/adapters/claude-code/canary.mjs', 'tools/adapters/claude-code/radar.mjs', 'tools/adapters/claude-code/runner.mjs']) v.write(rel, runner);
  const { lint } = await v.import('lib/lint.mjs');
  const found = lint().filter(f => f.file.startsWith('tools/') && /child_process/.test(f.msg));
  const msg = 'imports node:child_process; only lib/git.mjs, the extractors in ext/extractors/ and an adapter\'s canary.mjs and radar.mjs run another program, and hooks call only changedFiles from lib/git.mjs';
  assert.deepEqual(found.map(f => [f.file, f.msg]).sort(), [['tools/adapters/claude-code/runner.mjs', msg], ['tools/ext/readers/runner.mjs', msg], ['tools/lib/runner.mjs', msg]]);
});

test('lint refuses a hook that imports anything but changedFiles from lib/git.mjs, and network modules in ext/', async t => {
  const v = makeVault(t);
  v.write('tools/hooks/cloner.mjs', "import { runHook } from '../lib/vault.mjs';\nimport { changedFiles, clone } from '../lib/git.mjs';\nrunHook('cloner', () => changedFiles('.') && clone);\n");
  v.write('tools/ext/readers/remote.mjs', "import https from 'node:https';\nexport const read = () => https;\n");
  const { lint } = await v.import('lib/lint.mjs');
  const found = lint().filter(f => ['tools/hooks/cloner.mjs', 'tools/ext/readers/remote.mjs'].includes(f.file)).map(f => [f.file, f.msg]);
  assert.deepEqual(found, [
    ['tools/ext/readers/remote.mjs', 'imports node:https; hooks, lib/ and ext/ stay off the network'],
    ['tools/hooks/cloner.mjs', 'imports clone from lib/git.mjs; hooks call only changedFiles from it'],
  ].sort());
});

test('guarded rethrows a deadline error, and git stops at the time left', async t => {
  const v = makeVault(t);
  v.checkout();
  const { guarded } = await v.import('lib/vault.mjs');
  const { armDeadline, checkDeadline, remaining } = await v.import('lib/deadline.mjs');
  const { changedFiles } = await v.import('lib/git.mjs');
  assert.equal(remaining(), Infinity, 'an unarmed process has no deadline');
  assert.equal(guarded('x', () => { throw new Error('plain'); }, 'fell back'), 'fell back');
  setEnv(t, 'VAULT_HOOK_TIMEOUT', '0.001');
  armDeadline();
  assert.ok(remaining() <= 0);
  assert.throws(() => guarded('x', checkDeadline, 'fell back'), /stopped at its deadline/);
  assert.throws(() => changedFiles(v.root), /stopped at its deadline/);
});

test('a domain named built keeps its cache apart from the build record', t => {
  const v = makeVault(t, { domain: 'built' });
  v.write('wiki/built/code/word.md', ruleNote({ domain: 'built', keywords: ['zebra'] }));
  v.startSession(sessionId());
  fs.rmSync(v.at('index.md'));
  v.startSession(sessionId());
  assert.ok(!v.exists('index.md'), 'nothing changed, so nothing was built');
});

test('a domain folder stored NFD is walked by its NFC name in vault.config.json', async t => {
  const name = 'café';
  const v = makeVault(t, { domain: name });
  v.write(`wiki/${name.normalize('NFD')}/code/word.md`, ruleNote({ domain: name, keywords: ['zebra'] }));
  const { loadNotes } = await v.import('lib/rules.mjs');
  assert.deepEqual(loadNotes([name]).map(n => n.key), [`${name}/word`]);
  assert.deepEqual(loadNotes().map(n => n.key), [`${name}/word`]);
  assert.equal(fs.readdirSync(v.at('.state', 'cache'), { recursive: true }).filter(f => f.endsWith('.json')).length, 1, 'the scoped and the full walk share one cache file');
});

test('a topic whose cache would pass the size cap is split into parts, which later calls read without rereading notes', async t => {
  const v = makeVault(t);
  for (let i = 0; i < 24; i++) v.write(`wiki/glim/code/r${i}.md`, ruleNote({ keywords: [`k${i}`], doLine: `Do ${i}. ${'word '.repeat(40)}` }));
  setEnv(t, 'VAULT_SHARD_CHARS', '6000');
  const { loadNotes } = await v.import('lib/rules.mjs');
  const keys = loadNotes().map(n => n.key).sort();
  assert.equal(keys.length, 24);
  const dir = v.at('.state', 'cache', '.shards', 'glim');
  const files = fs.readdirSync(dir).sort();
  const parts = files.filter(f => f.endsWith('.json'));
  assert.ok(parts.length > 1 && parts.every(f => /^code~\d+-\d+\.json$/.test(f)), files.join(', '));
  assert.ok(files.every(f => /^code~\d+-\d+\.(json|[0-9a-f]+\.body)$/.test(f)), files.join(', '));
  for (const f of parts) {
    const { bodies } = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const size = fs.statSync(path.join(dir, f)).size + (bodies ? fs.statSync(path.join(dir, bodies)).size : 0);
    assert.ok(size <= 6000, `${f} and its bodies are within the cap`);
  }
  const times = parts.map(f => fs.statSync(path.join(dir, f)).mtimeMs);
  await sleep(20);
  assert.deepEqual(loadNotes().map(n => n.key).sort(), keys);
  assert.deepEqual(parts.map(f => fs.statSync(path.join(dir, f)).mtimeMs), times, 'nothing was read again');
  v.write('wiki/glim/code/r3.md', ruleNote({ keywords: ['k3'], doLine: 'Do three.' }));
  assert.match(JSON.stringify(loadNotes().find(n => n.key === 'glim/r3')), /Do three./);
});

test('a note dated in the future is read once, not on every call', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'] }), { saved: new Date(Date.now() + 3600e3) });
  const { loadNotes } = await v.import('lib/rules.mjs');
  loadNotes();
  const before = v.read('.state/cache/.shards/glim/code.json');
  await sleep(20);
  loadNotes();
  assert.equal(v.read('.state/cache/.shards/glim/code.json'), before);
});

test('a cache that cannot be written leaves the hooks working, and is logged once', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/gate.md', ruleNote({ applies_to: ['src/**'], doLine: 'Gate it.' }));
  v.write('wiki/global/code/word.md', ruleNote({ domain: 'global', keywords: ['zebra'] }));
  for (const b of ['glim', 'global']) fs.mkdirSync(v.at('.state', 'cache', '.shards', b, 'code.json'), { recursive: true });
  const r = v.run('hooks/edit.mjs', [], {
    input: { session_id: sessionId(), cwd: v.project, hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(v.project, 'src', 'a.txt'), old_string: 'a', new_string: 'b' } },
    cwd: v.project,
  });
  assert.equal(r.code, 0, r.stderr);
  assert.match(denied(JSON.parse(r.stdout)), /glim\/gate: Do: Gate it\./);
  assert.equal(v.read('.state/errors.log').match(/^\S+ note cache: /gm).length, 1);
});

test('a note that cannot be read for a moment keeps its last entry, and a note never read fails the call', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/a.md', ruleNote({ keywords: ['x'], doLine: 'Do a.' }));
  v.write('wiki/glim/code/b.md', ruleNote({ keywords: ['y'], doLine: 'Do b.' }));
  const { loadNotes } = await v.import('lib/rules.mjs');
  const seen = loadNotes().find(n => n.key === 'glim/b').seen;
  const halfHourAgo = new Date(Date.now() - 1800e3);
  fs.utimesSync(v.at('wiki', 'glim', 'code', 'b.md'), halfHourAgo, halfHourAgo);
  v.write('wiki/glim/code/c.md', ruleNote({ keywords: ['z'], doLine: 'Do c.' }));
  const read = fs.readFileSync;
  const busy = new Set(['b.md', 'c.md']);
  t.mock.method(fs, 'readFileSync', function (p, ...rest) {
    if (busy.has(path.basename(String(p)))) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    return read.call(this, p, ...rest);
  });
  assert.throws(() => loadNotes(), { code: 'EBUSY' });
  busy.delete('c.md');
  const notes = loadNotes();
  assert.deepEqual(notes.map(n => n.key), ['glim/a', 'glim/b', 'glim/c']);
  assert.equal(notes.find(n => n.key === 'glim/b').seen, seen);
});

test('loadNotesAsync gives the notes loadNotes does, for some domains and for all', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/a.md', pageNote({ topic: 'layout' }));
  v.write('wiki/glim/code/b.md', ruleNote({ keywords: ['y'], doLine: 'Do b.' }), { settled: false });
  v.write('wiki/global/c.md', pageNote({}));
  const { loadNotes, loadNotesAsync } = await v.import('lib/rules.mjs');
  for (const domains of [['glim'], null, ['glim', 'absent', 'global']]) {
    loadNotes(domains);
    assert.deepEqual(await loadNotesAsync(domains), loadNotes(domains), JSON.stringify(domains));
  }
});

test('a walk stopped at the deadline keeps the notes it read', async t => {
  const v = makeVault(t);
  for (let i = 0; i < 5; i++) v.write(`wiki/glim/code/r${i}.md`, ruleNote({ keywords: [`k${i}`], doLine: `Do ${i}.` }));
  const { cachedNotes } = await v.import('lib/cache.mjs');
  const { armDeadline } = await v.import('lib/deadline.mjs');
  setEnv(t, 'VAULT_HOOK_TIMEOUT', '0.001');
  let reads = 0;
  // The third read arms the deadline, which has long passed, so the walk stops at the fourth note.
  const read = () => { if (++reads === 3) armDeadline(); return {}; };
  assert.throws(() => cachedNotes(['glim'], read, 'stamp'), /stopped at its deadline/);
  assert.equal(Object.keys(JSON.parse(v.read('.state/cache/.shards/glim/code.json')).notes).length, 3);
});

test('a change to cache.mjs reads every note again', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'] }));
  const stamp = () => JSON.parse(v.read('.state/cache/.shards/glim/code.json')).stamp;
  prompt(v, sessionId(), 'the zebra');
  const before = stamp();
  v.write('tools/lib/cache.mjs', `${v.read('tools/lib/cache.mjs')}\n// another shape\n`, { saved: null });
  prompt(v, sessionId(), 'the zebra');
  assert.notEqual(stamp(), before);
});

test('session start builds when vault.config.json changed, and not after another tool built', t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'] }));
  v.startSession(sessionId());
  const cfg = JSON.parse(v.read('vault.config.json'));
  cfg.domains.glim.title = 'Renamed';
  cfg.domains.more = { title: 'More', topics: ['x'] };
  v.write('vault.config.json', JSON.stringify(cfg, null, 2));
  v.startSession(sessionId());
  const check = v.run('build.mjs', ['--check']);
  assert.equal(check.code, 0, check.stdout + check.stderr);

  v.write('wiki/glim/code/other.md', ruleNote({ keywords: ['okapi'], doLine: 'Mind the okapi.' }));
  assert.equal(v.run('build.mjs').code, 0);
  fs.rmSync(v.at('index.md'));
  v.startSession(sessionId());
  assert.ok(!v.exists('index.md'), 'build.mjs recorded its build');
});

test('a build waits for one already running, and session start skips its build rather than wait long', async t => {
  const v = makeVault(t);
  v.write('wiki/glim/code/word.md', ruleNote({ keywords: ['zebra'] }));
  fs.mkdirSync(v.at('.state'), { recursive: true });
  fs.writeFileSync(v.at('.state', 'build.lock'), `${process.pid}:0123456789ab`);
  const { build } = await v.import('lib/build.mjs');
  assert.throws(() => build({ waitMs: 100 }), e => e.code === 'ELOCKED' && /build\.lock is held by another process/.test(e.message));
  v.startSession(sessionId());
  assert.ok(!v.exists('index.md'));
  fs.rmSync(v.at('.state', 'build.lock'));
  v.startSession(sessionId());
  assert.ok(v.exists('index.md'), 'the next start builds');
});

test('lint refuses more of lib/git.mjs than changedFiles in lib/ and ext/ too, re-exported or through import()', async t => {
  const v = makeVault(t);
  const run = "import { runHook } from '../lib/vault.mjs';\nrunHook('x', () => null);\n";
  const cases = {
    'tools/hooks/p-dynamic.mjs': `${run}const { fetchOrigin } = await import('../lib/git.mjs');\nexport const go = () => fetchOrigin;\n`,
    'tools/hooks/p-reexport.mjs': `export { fetchOrigin } from '../lib/git.mjs';\n${run}`,
    'tools/hooks/p-ns.mjs': `import * as g from '../lib/git.mjs';\n${run}export const go = () => g;\n`,
    'tools/lib/p-wrap.mjs': "import { fetchOrigin } from './git.mjs';\nexport const pull = d => fetchOrigin(d, {});\n",
    'tools/lib/p-all.mjs': "export * from './git.mjs';\n",
    'tools/ext/readers/p-reader.mjs': "import { changedFiles, clone } from '../../lib/git.mjs';\nexport const read = () => [changedFiles, clone];\n",
    'tools/lib/p-ok.mjs': "import { changedFiles } from './git.mjs';\nexport { changedFiles } from './git.mjs';\nexport const dirty = d => changedFiles(d);\n",
  };
  for (const [rel, src] of Object.entries(cases)) v.write(rel, src);
  const { lint } = await v.import('lib/lint.mjs');
  const found = lint().filter(f => f.file in cases && /lib\/git\.mjs/.test(f.msg)).map(f => [f.file, f.msg]).sort();
  assert.deepEqual(found, [
    ['tools/ext/readers/p-reader.mjs', 'imports clone from lib/git.mjs; hooks call only changedFiles from it'],
    ['tools/hooks/p-dynamic.mjs', 'imports lib/git.mjs with import(); hooks call only changedFiles from it, through a static import'],
    ['tools/hooks/p-ns.mjs', 'imports g from lib/git.mjs; hooks call only changedFiles from it'],
    ['tools/hooks/p-reexport.mjs', 'exports fetchOrigin from lib/git.mjs; hooks call only changedFiles from it'],
    ['tools/lib/p-all.mjs', 'exports * from lib/git.mjs; hooks call only changedFiles from it'],
    ['tools/lib/p-wrap.mjs', 'imports fetchOrigin from lib/git.mjs; hooks call only changedFiles from it'],
  ]);
});

test("refStats changes when raw/refs gains or loses a file, the way a source changes in an append-only raw/", async t => {
  const v = makeVault(t);
  v.write('raw/refs/a.md', '---\nurl: https://example.com/a\nfetched: 2026-12-01\n---\nA');
  const { refStats } = await v.import('lib/cache.mjs');
  const before = refStats();
  v.write('raw/refs/bundle/b.md', 'B');
  assert.notEqual(refStats(), before, 'a new copy, even in a subfolder, counts as a change');
  fs.rmSync(v.at('raw', 'refs', 'bundle'), { recursive: true });
  assert.equal(refStats(), before);
});

const cacheFiles = v => fs.readdirSync(v.at('.state', 'cache'), { recursive: true }).map(f => v.at('.state', 'cache', f)).filter(f => fs.statSync(f).isFile());
const THING = 'wiki/glim/code/the-thing.md';
const thingPage = (said = 'quokka-lantern') => pageNote({ kind: 'synthesis', body: [`Why the thing, said only here: ${said}.`, '', '## Rules', '- [[wiki/glim/code/the-thing|the-thing]]'] });

test('a hook served from the note cache reads no note body, so the cache files it parses hold none', t => {
  const v = makeVault(t);
  v.write(THING, ruleNote({ keywords: ['thingz'] }));
  v.write('wiki/glim/code/thing-notes.md', thingPage());
  const more = `More: ${v.at('wiki', 'glim', 'code', 'thing-notes.md').replace(/\\/g, '/')}`;
  const input = () => ({ session_id: sessionId(), cwd: v.project, prompt: 'about thingz', hook_event_name: 'UserPromptSubmit' });
  assert.ok(context(v.hook('prompt', input())).includes(more), 'the rule names the page its Rules section links it from');
  const parsed = cacheFiles(v).filter(f => f.endsWith('.json'));
  assert.ok(parsed.length);
  for (const f of parsed) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /quokka-lantern/, `${f} holds a body`);
  const log = v.at('reads.log');
  const preload = pathToFileURL(path.join(import.meta.dirname, 'count-reads.mjs')).href;
  const r = v.run('adapters/claude-code/hooks/prompt.mjs', [], { input: input(), cwd: v.project, env: { NODE_OPTIONS: `--import ${preload}`, READS_LOG: log, READS_MATCH: '/wiki/.*\\.md$|/\\.state/cache/.*\\.body$' } });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(context(JSON.parse(r.stdout)).includes(more), r.stdout);
  assert.equal(fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '', '', 'the hook read a body');
});

test('notes with empty bodies keep their cache entries when a note beside them changes', async t => {
  const v = makeVault(t);
  const bare = summary => ['---', 'domain: glim', 'type: page', 'kind: concept', 'topic: code', `summary: ${summary}`, '---', ''].join('\n');
  v.write('wiki/glim/code/bare-a.md', bare('First.'));
  v.write('wiki/glim/code/bare-b.md', bare('Second.'));
  const { loadNotes } = await v.import('lib/rules.mjs');
  loadNotes();
  await sleep(20);
  v.write('wiki/glim/code/bare-b.md', bare('Second, reworded.'));
  loadNotes();
  const { notes } = JSON.parse(v.read('.state/cache/.shards/glim/code.json'));
  assert.deepEqual(Object.keys(notes).sort(), ['wiki/glim/code/bare-a.md', 'wiki/glim/code/bare-b.md']);
  assert.equal(loadNotes().find(n => n.key === 'glim/bare-a').body, '');
});

test('a note from the cache reads its body when asked, a copy with another body links from its own, and a lost body file falls back to the note', async t => {
  const v = makeVault(t);
  v.write(THING, ruleNote({ keywords: ['thingz'] }));
  v.write('wiki/glim/code/thing-notes.md', thingPage());
  v.run('build.mjs');
  const rules = await v.import('lib/rules.mjs');
  const page = () => rules.loadNotes().find(n => n.key === 'glim/thing-notes');
  assert.match(page().body, /quokka-lantern/);
  assert.deepEqual(rules.linksUnder(page(), 'Rules'), ['glim/code/the-thing']);
  const copy = { ...page(), body: '## Rules\n- [[glim/other]]\n' };
  assert.deepEqual(rules.linksUnder(copy, 'Rules'), ['glim/other'], 'a copy with another body read the cached links');
  const n = page();
  for (const f of cacheFiles(v).filter(f => f.endsWith('.body'))) fs.rmSync(f);
  assert.match(n.body, /quokka-lantern/, 'a note whose body file is gone reads its body from the note');
});
