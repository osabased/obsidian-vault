import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, ruleNote, pageNote, sessionId, cleanEnv, stdinText } from './fixture.mjs';
import { runInWorker } from './inproc.mjs';

// The other tests run the hooks and tools in a worker thread of the test process (test/inproc.mjs), where Claude Code
// runs each in a node process of its own. Here one session goes through every hook and a few tools both ways, in twin
// vaults, and what each prints and leaves in the vault must match.

const NOTES = {
  'wiki/glim/code/zq-names.md': ruleNote({ keywords: ['zqwidget'], applies_to: ['src/**'], doLine: 'Prefix widget names with zq.', notLine: 'Name widgets freely.' }),
  'wiki/glim/code/zq-lib.md': pageNote({ kind: 'entity', keywords: ['zqwidget'], summary: "'The zq-lib widget kit.'", body: ["## Agent's reading", 'Zq-lib builds widgets.'] }),
};

// One session's calls, as Claude Code and an agent would make them, each through run(script, args, input, cwd).
function session(v, sid, run) {
  const hook = (name, event, input) => run(`adapters/claude-code/hooks/${name}.mjs`, [], { session_id: sid, cwd: v.project, hook_event_name: event, ...input }, v.project);
  return [
    hook('session-start', 'SessionStart', { source: 'startup', transcript_path: null }),
    hook('prompt', 'UserPromptSubmit', { prompt: 'Add a zqwidget to the menu.' }),
    hook('subagent-start', 'SubagentStart', { agent_type: 'general-purpose', agent_id: 'agent-1' }),
    hook('lookup-call', 'PreToolUse', { tool_name: 'Agent', tool_input: { subagent_type: 'obsidian-vault:vault-lookup', description: 'vault lookup', prompt: 'How do zqwidget names work?' } }),
    hook('read-call', 'PreToolUse', { tool_name: 'Read', tool_input: { file_path: v.at('wiki', 'glim', 'code', 'zq-lib.md') } }),
    hook('edit', 'PreToolUse', { tool_name: 'Write', tool_input: { file_path: path.join(v.project, 'src', 'widget.lua'), content: 'local w = {}' } }),
    hook('vault-call', 'PreToolUse', { tool_name: 'mcp__plugin_obsidian-vault_vault__search', tool_use_id: 'toolu_1', tool_input: { words: 'zqwidget' } }),
    run('search.mjs', ['zqwidget'], '', v.root),
    run('propose.mjs', [sid], {
      domain: 'glim', slug: 'zq-colors', kind: 'taste', topic: 'code', basis: 'stated', quote: 'make them zq-blue',
      do: 'Color widgets zq-blue.', not: 'Pick widget colors freely.', because: 'The menu is blue.', keywords: ['zqwidget'], applies_to: ['src/**'],
    }, v.root),
    run('build.mjs', [], '', v.root),
    hook('stop', 'Stop', { stop_hook_active: false, last_assistant_message: 'Done.' }),
  ];
}

// What each call printed and the files the vault holds afterward, with the twin's own folders, the times and the random
// ids named alike.
function seen(v, results) {
  const folders = [[v.root, '<vault>'], [v.project, '<project>']]
    .flatMap(([d, name]) => [d, d.replaceAll('\\', '/'), d.replaceAll('\\', '\\\\')].map(form => [form, name]));
  const same = s => folders.reduce((x, [form, name]) => x.replaceAll(form, name), s)
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>').replace(/\b\d{10,}\b/g, '<n>').replace(/\b([a-z]+)-[0-9a-f]{8}\b/g, '$1-<id>');
  const files = fs.readdirSync(v.root, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile() && !/^(tools|\.live)([\\/]|$)/.test(path.relative(v.root, e.parentPath)))
    .map(e => same(path.relative(v.root, path.join(e.parentPath, e.name)).replaceAll('\\', '/'))).sort();
  return { results: results.map(r => ({ code: r.code, stdout: same(r.stdout), stderr: same(r.stderr) })), files };
}

test('a session runs the same in node processes of its own as in worker threads of the test', t => {
  const sid = sessionId();
  // A hook that runs out of its time hands its build on to the next call, and under load one twin may where the other
  // doesn't, so neither runs short here.
  const env = cleanEnv({ VAULT_HOOK_TIMEOUT: '600' });
  const twin = run => {
    const v = makeVault(t);
    for (const [rel, note] of Object.entries(NOTES)) v.write(rel, note);
    return seen(v, session(v, sid, (script, args, input, cwd) => run(v.at('tools', ...script.split('/')), args, stdinText(input), cwd)));
  };
  const spawned = twin((file, args, input, cwd) => {
    const r = spawnSync(process.execPath, [file, ...args], { cwd, input, env, encoding: 'utf8' });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr };
  });
  const inWorker = twin((file, args, input, cwd) => runInWorker(file, args, { input, env, cwd }));
  assert.deepEqual(spawned.results.slice(0, 7).map(r => r.code), [0, 0, 0, 0, 0, 0, 0], JSON.stringify(spawned.results.slice(0, 7)));
  assert.match(spawned.results[1].stdout, /zq-names/, 'the prompt hook reached the notes');
  assert.deepEqual(inWorker, spawned);
});

test('a script ends in its worker as in a process of its own: its exit listeners run, with the same exit code and output', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-exit-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cases = {
    'end': '',
    'exit': 'process.exit(3);',
    'throwing listener': "process.on('exit', () => { throw new Error('a listener failed'); });",
    'exit in a listener': "process.on('exit', () => process.exit(2));",
    'exit code set in a listener': "process.on('exit', () => { process.exitCode = 5; });",
    'unsettled top-level await': 'await new Promise(() => {});',
    'home folder': 'console.log(os.homedir());',
  };
  const env = cleanEnv({ USERPROFILE: dir, HOME: dir });
  for (const [name, body] of Object.entries(cases)) {
    const script = path.join(dir, `${name.replaceAll(' ', '-')}.mjs`);
    fs.writeFileSync(script, ["import fs from 'node:fs';", "import os from 'node:os';", "process.on('exit', () => fs.writeFileSync(process.argv[2], 'ran'));", body].join('\n'));
    const [pm, wm] = ['process', 'worker'].map(how => path.join(dir, `${name}-${how}`));
    const p = spawnSync(process.execPath, [script, pm], { cwd: dir, env, encoding: 'utf8' });
    const w = runInWorker(script, [wm], { env, cwd: dir });
    assert.equal(w.code, p.status, `${name}: ${w.stderr}`);
    assert.equal(w.stdout, p.stdout, name);
    assert.equal(/a listener failed/.test(w.stderr), /a listener failed/.test(p.stderr), name);
    assert.ok(fs.existsSync(wm) && fs.existsSync(pm), `${name}: an exit listener hadn't run when the call returned`);
  }
  const gone = runInWorker(path.join(dir, 'end.mjs'), [], { env, cwd: path.join(dir, 'gone') });
  assert.equal(gone.code, null);
  assert.equal(gone.error?.code, 'ENOENT', 'a missing cwd gives an error, as spawnSync does');
});

test('a tool given a time zone runs in it, as a process of its own would', t => {
  const v = makeVault(t);
  v.write('tools/zone.mjs', 'console.log(new Date(Date.UTC(2026, 0, 1)).getTimezoneOffset());\n');
  for (const [TZ, offset] of [['Pacific/Kiritimati', '-840'], ['Pacific/Pago_Pago', '660']]) {
    assert.equal(v.run('zone.mjs', [], { env: { TZ } }).stdout.trim(), offset, TZ);
  }
});

test("a finished vault's tools/ goes to the next vault, unless a test changed it", async t => {
  const dirId = v => fs.statSync(v.at('tools'), { bigint: true }).ino;
  const original = fs.readFileSync(path.join(import.meta.dirname, '..', 'tools', 'lib', 'vault.mjs'), 'utf8');
  let first;
  await t.test('an untouched vault', st => { first = dirId(makeVault(st)); });
  await t.test('the next vault, which changes a file in a folder under tools/', st => {
    const v = makeVault(st);
    assert.equal(dirId(v), first, "the untouched vault's tools/ wasn't handed on");
    v.write('tools/lib/vault.mjs', '// changed\n');
  });
  await t.test('the vault after it', st => {
    assert.equal(fs.readFileSync(makeVault(st).at('tools', 'lib', 'vault.mjs'), 'utf8'), original);
  });
});
