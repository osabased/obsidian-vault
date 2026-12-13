import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, ruleNote, pageNote, sessionId, cleanEnv } from './fixture.mjs';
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
  const folders = [v.root, v.project].flatMap(d => [d, d.replaceAll('\\', '/'), d.replaceAll('\\', '\\\\')]);
  const same = s => folders.reduce((x, d, i) => x.replaceAll(d, `<${i < 3 ? 'vault' : 'project'}>`), s)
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
  const text = input => (typeof input === 'string' ? input : JSON.stringify(input));
  const twin = run => {
    const v = makeVault(t);
    for (const [rel, note] of Object.entries(NOTES)) v.write(rel, note);
    return seen(v, session(v, sid, (script, args, input, cwd) => run(v.at('tools', ...script.split('/')), args, text(input), cwd)));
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
