import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { makeVault, pageNote, sessionId } from './fixture.mjs';

// The environment variables of the run the fake logs: a token's or socket's value only as set.
const WATCH = ['CLAUDE_CODE_SESSION_ATTENDED', 'CLAUDE_CODE_MAX_OUTPUT_TOKENS', 'CLAUDE_CODE_MESSAGING_SOCKET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'CLAUDE_CODE_ENTRYPOINT'];

// A stand-in for the claude program the canary runs: it prints the stream the scenario file describes, as claude's
// stream-json does, and logs each run.
const FAKE = `
import fs from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
const [scenarioFile, logFile] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(scenarioFile, 'utf8'));
if (process.argv.includes('--version')) {
  // By default it is the session's own version, as the session's binary would be.
  const asked = JSON.parse(fs.readFileSync(s.state, 'utf8')).runs.findLast(r => r.status === 'running')?.version;
  process.stdout.write((s.binVersion ?? asked) + ' (Claude Code)\\n');
  process.exit(0);
}
const watch = ${JSON.stringify(WATCH)};
fs.appendFileSync(logFile, JSON.stringify({ args: process.argv.slice(4), cwd: process.cwd(),
  env: Object.fromEntries(watch.map(k => [k, process.env[k] === undefined ? null : /MESSAGING_/.test(k) ? 'set' : process.env[k]])) }) + '\\n');
// claude -p runs the plugin's session-start hook with the environment it was given.
if (s.startHook) spawnSync(process.execPath, [s.startHook], { input: JSON.stringify({ session_id: 'b1b2c3d4-0000-4000-8000-000000000999', cwd: process.cwd(), hook_event_name: 'SessionStart', source: 'startup', transcript_path: null }), env: process.env });
if (s.grandchild) spawn(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'], { stdio: ['ignore', 'inherit', 'inherit'] });
if (s.delayMs) await new Promise(r => setTimeout(r, s.delayMs));
const out = e => process.stdout.write(JSON.stringify(e) + '\\n');
const hook = (hook_event, context, exit_code = 0) => out({ type: 'system', subtype: 'hook_response', hook_event, exit_code, stderr: s.stderr ?? '',
  output: context === null ? '' : JSON.stringify({ hookSpecificOutput: { hookEventName: hook_event, additionalContext: context } }) });
if (s.silent) process.exit(s.exit ?? 1);
hook('SessionStart', s.start ?? null, s.startExit);
hook('UserPromptSubmit', s.prompt ?? null);
out({ type: 'system', subtype: 'init', claude_code_version: s.version, model: 'claude-test-1', ...(s.tools ? { tools: s.tools, mcp_servers: [{ name: 'vault', status: 'failed' }] } : {}) });
if (s.apiError) {
  out({ type: 'assistant', parent_tool_use_id: null, message: { model: '<synthetic>', content: [{ type: 'text', text: s.apiError }] } });
  out({ type: 'result', subtype: 'success', is_error: true, total_cost_usd: 0, result: s.apiError });
  process.exit(1);
}
const ask = id => out({ type: 'assistant', parent_tool_use_id: null, message: { model: 'claude-test-1', content: [{ type: 'tool_use', id, name: 'Agent', input: { prompt: s.ask ?? 'What does the vault say about zorp-lib?' } }] } });
if (s.noAsk) out({ type: 'assistant', parent_tool_use_id: null, message: { model: 'claude-test-1', content: [{ type: 'text', text: 'hi' }] } });
else for (let i = 0; i < (s.calls ?? 1); i++) ask('toolu_' + i);
if (!s.noSearch) out({ type: 'assistant', parent_tool_use_id: null, message: { model: 'claude-test-1', content: [{ type: 'tool_use', id: 'toolu_s', name: 'mcp__vault__search', input: { words: 'zorp-lib' } }] } });
if (s.hang) setInterval(() => {}, 1000);
else {
  if (s.ask) out({ type: 'user', parent_tool_use_id: 'toolu_0', message: { content: [{ type: 'text', text: s.ask }] } });
  out({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_0', content: s.answer ?? '' }] } });
  if (!s.noSearch) out({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_s', content: [{ type: 'text', text: s.found }], ...(s.searchError ? { is_error: true } : {}) }] } });
  out({ type: 'result', subtype: s.subtype ?? 'success', is_error: false, ...(s.noCost ? {} : { total_cost_usd: s.nullCost ? null : s.usd ?? 0.1 }), result: s.reply ?? '' });
}
`;

function setUp(t, { scenario = {} } = {}) {
  const v = makeVault(t, { config: {} });
  v.write('wiki/glim/code/zorp.md', pageNote({ kind: 'concept', keywords: ['zorp-lib'], summary: "'How zorp-lib works.'" }));
  const files = { fake: v.at('fake-claude.mjs'), scenario: v.at('scenario.json'), log: v.at('claude-runs.log') };
  fs.writeFileSync(files.fake, FAKE);
  const set = s => fs.writeFileSync(files.scenario, JSON.stringify({ state: v.at('.state/canary.json'), ...s }));
  const passing = { version: '9.1.0', start: `Vault: ${v.root.replaceAll('\\', '/')} is the knowledge base.`, prompt: 'Vault pages on this request.\n- glim/zorp (concept page)', answer: 'glim/zorp (concept page)',
    // As search.mjs --json prints it in this vault.
    found: '1. glim/zorp · concept page · topic code\n   How zorp-lib works.\n   C:/vault/wiki/glim/code/zorp.md' };
  set({ ...passing, ...scenario });
  const config = JSON.parse(fs.readFileSync(v.at('vault.config.json'), 'utf8'));
  fs.writeFileSync(v.at('vault.config.json'), JSON.stringify({ ...config, canary: { on: true, command: [process.execPath, files.fake, files.scenario, files.log] } }));
  const state = () => {
    try { return JSON.parse(v.read('.state/canary.json')).runs; } catch { return []; }
  };
  const runs = () => (fs.existsSync(files.log) ? fs.readFileSync(files.log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  // The run is a detached process, so a test waits for the state to show it finished.
  const settled = async (ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end;) {
      const now = state();
      if (now.length && now.every(r => r.status !== 'running')) return now;
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error(`a run never finished: ${JSON.stringify(state())}\n${v.exists('.state/errors.log') ? v.read('.state/errors.log') : 'no errors logged'}`);
  };
  // Named now: the vault, and the code that names it, may be gone by the time this test's own cleanup runs. A run still
  // going when the test ends would make the folder again after it was removed.
  const scratch = v.import('lib/canary.mjs').then(m => m.scratchDir());
  t.after(async () => {
    if (state().some(r => r.status === 'running')) await settled(20000).catch(() => {});
    fs.rmSync(await scratch, { recursive: true, force: true, maxRetries: 5 });
  });
  const transcript = (sid, version, model = 'claude-test-1') => v.transcript(sid, [
    { type: 'user', version, message: { role: 'user', content: 'hi' } },
    { type: 'assistant', version, message: { role: 'assistant', ...(model ? { model } : {}), content: [{ type: 'text', text: 'hello' }] } },
    { type: 'last-prompt', lastPrompt: 'hi' },
  ]);
  const attended = { CLAUDE_CODE_SESSION_ATTENDED: '1' };
  // The Stop input as https://code.claude.com/docs/en/hooks gives it (read 2026-12-13): no model field.
  const stop = (version, model = 'claude-test-1', { env, cwd = v.project, sid = sessionId() } = {}) => v.hook('stop', {
    session_id: sid, transcript_path: transcript(sid, version, model), cwd, permission_mode: 'default', hook_event_name: 'Stop',
    stop_hook_active: false, last_assistant_message: 'hello', background_tasks: [], session_crons: [],
  }, { env: { ...attended, ...env } });
  const begin = ({ sid = sessionId(), env = attended } = {}) => v.hook('session-start', { session_id: sid, cwd: v.project, hook_event_name: 'SessionStart', source: 'startup', transcript_path: null }, { env });
  const said = out => out?.hookSpecificOutput?.additionalContext ?? '';
  // A session that starts and ends its first turn, which is when what its start showed counts as heard.
  const session = () => {
    const sid = sessionId();
    const heard = said(begin({ sid }));
    stop('9.1.0', 'claude-test-1', { sid });
    return heard;
  };
  return { v, files, set, passing, state, runs, settled, stop, begin, said, session, transcript };
}

test('a new version or model starts one canary run, and the same pair again starts none', async t => {
  const c = setUp(t);
  c.stop('9.1.0');
  await c.settled();
  c.stop('9.1.0');
  c.stop('9.1.0');
  assert.equal(c.state().length, 1);
  c.stop('9.2.0');
  await c.settled();
  c.stop('9.1.0', 'claude-test-2');
  const all = await c.settled();
  assert.deepEqual(all.map(r => r.key).sort(), ['9.1.0|claude-test-1|working', '9.1.0|claude-test-2|working', '9.2.0|claude-test-1|working']);
  assert.equal(c.runs().length, 3);
  assert.ok(c.runs().every(r => r.cwd.toLowerCase().includes('vault-canary')), 'each run starts in the scratch project, outside the vault');
});

test('stops at the same moment ask for one run', async t => {
  const c = setUp(t);
  await Promise.all([1, 2, 3, 4].map(() => c.v.runAsync('adapters/claude-code/hooks/stop.mjs', [], {
    input: { session_id: sessionId(), cwd: c.v.project, hook_event_name: 'Stop', transcript_path: c.transcript(sessionId(), '9.3.0') },
    env: { CLAUDE_CODE_SESSION_ATTENDED: '1' },
  })));
  await c.settled();
  assert.equal(c.state().length, 1);
  assert.equal(c.runs().length, 1);
});

test('the version and model come from the transcript, and a session start says once when they can\'t be read', async t => {
  const c = setUp(t);
  c.stop(undefined);
  c.stop('9.1.0', null);
  assert.equal(c.runs().length, 0);
  assert.match(c.said(c.begin()), /Vault delivery check couldn't run on version unknown with claude-test-1 \([\d-]+\): the session's version couldn't be read from its transcript/);
  c.stop('9.1.0');
  assert.equal((await c.settled()).at(-1).model, 'claude-test-1');
});

test('no run starts where the config doesn\'t turn the canary on, for an unattended session, a scratch project, or while another run is going', async t => {
  const c = setUp(t, { scenario: { delayMs: 1500 } });
  const on = c.v.read('vault.config.json');
  const cfg = JSON.parse(on);
  c.v.write('vault.config.json', JSON.stringify({ ...cfg, canary: { ...cfg.canary, on: false } }));
  c.stop('9.3.0', 'claude-test-1');
  assert.equal(c.state().length, 0, 'a run spends the account of whoever installed the plugin, so it waits for canary.on');
  c.v.write('vault.config.json', on);
  c.stop('9.1.0', 'claude-test-1', { env: { CLAUDE_CODE_SESSION_ATTENDED: '0' } });
  const scratch = (await c.v.import('lib/canary.mjs')).scratchDir();
  fs.mkdirSync(scratch, { recursive: true });
  c.stop('9.4.0', 'claude-test-1', { cwd: scratch });
  assert.equal(c.state().length, 0);
  c.stop('9.1.0');
  c.stop('9.2.0');
  await c.settled();
  assert.equal(c.runs().length, 1, 'two runs at once could pass the month\'s money together');
});

test('the month\'s money caps the runs, counting each at its cap until it reports a cost, and the pair left unchecked is named', async t => {
  // $1 a month, $0.40 a run: runs that report $0.30 leave room for three, and runs that report no cost for two.
  for (const [scenario, allowed] of [[{ usd: 0.3 }, 3], [{ noCost: true }, 2], [{ nullCost: true }, 2]]) {
    const c = setUp(t, { scenario });
    for (const version of ['9.1.0', '9.2.0', '9.3.0', '9.4.0']) {
      c.stop(version);
      await c.settled();
    }
    assert.equal(c.runs().length, allowed, JSON.stringify(scenario));
    assert.match(c.said(c.begin()), new RegExp(`couldn't run on version 9\\.4\\.0 with claude-test-1 \\([\\d-]+\\): this month's \\$1 for these checks is spent`));
  }
});

test('a run stopped after reaching the model is booked at its cap, never repeated, and reports soon after the kill', async t => {
  const c = setUp(t, { scenario: { calls: 6, hang: true, grandchild: true } });
  const began = Date.now();
  c.stop('9.1.0');
  const [run] = await c.settled();
  assert.ok(Date.now() - began < 8000, `reported ${Date.now() - began} ms after it began`);
  assert.equal(run.status, 'inconclusive');
  assert.match(run.problems[0], /more than 3 tool calls/);
  assert.equal(run.usd, 0.4);
  c.stop('9.1.0');
  assert.equal(c.runs().length, 1);
});

test('a state file cut short or deleted doesn\'t pay for a pair again', async t => {
  for (const damage of [f => fs.writeFileSync(f, '{"runs": ['), f => fs.rmSync(f)]) {
    const c = setUp(t);
    c.stop('9.1.0');
    await c.settled();
    damage(c.v.at('.state/canary.json'));
    c.stop('9.1.0');
    // A run is booked before it's launched, so one due would show here at once.
    assert.ok(!c.state().some(r => r.status === 'running'), JSON.stringify(c.state()));
    assert.equal(c.runs().length, 1);
  }
});

test('a pair is checked again once the vault\'s tools change', async t => {
  const c = setUp(t, { scenario: { prompt: 'nothing' } });
  c.v.write('tools/.tree', 'aaaaaaaa\n');
  c.stop('9.1.0');
  assert.equal((await c.settled())[0].status, 'failed');
  c.set(c.passing);
  c.stop('9.1.0');
  assert.equal(c.runs().length, 1);
  c.v.write('tools/.tree', 'bbbbbbbb\n');
  c.stop('9.1.0');
  assert.deepEqual((await c.settled()).map(r => r.status), ['failed', 'passed']);
  const sid = sessionId();
  assert.ok(!c.said(c.begin({ sid })).includes('delivery check'), 'the pass answers the failure');
  assert.ok(!c.v.run('status.mjs', [sid]).stdout.includes('delivery check'));
});

test('a pair that passed is not checked again when the vault\'s tools change', async t => {
  const c = setUp(t);
  c.v.write('tools/.tree', 'aaaaaaaa\n');
  c.stop('9.1.0');
  assert.equal((await c.settled())[0].status, 'passed');
  c.v.write('tools/.tree', 'bbbbbbbb\n');
  c.stop('9.1.0');
  assert.equal(c.state().length, 1);
  assert.equal(c.runs().length, 1);
});

const FAILS = [
  ['gave the session no context', { start: null }, /session-start hook gave the session no context/],
  ['names another vault', { start: 'Vault: C:/elsewhere' }, /doesn't name this vault/],
  ['gave no page pointer', { prompt: 'see glim/zorp-legacy' }, /prompt hook gave no pointer to glim\/zorp/],
  ['let the lookup answer without the page', { answer: 'The vault has nothing on this.', ask: 'Start at glim/zorp.' }, /lookup's answer didn't name glim\/zorp/],
  ['named only a longer key', { answer: '### Zorp legacy (glim/zorp-legacy, concept page)' }, /lookup's answer didn't name glim\/zorp/],
  ['answered with the page in its reply and no lookup', { noAsk: true, answer: '', reply: 'glim/zorp' }, /session never asked the lookup agent/],
  ['exited with an error', { startExit: 1, stderr: 'boom' }, /SessionStart hook exited 1: boom/],
  ['refused the search call', { searchError: true, found: "The vault couldn't tie this call to a session: it came with no call id. Nothing was run." }, /vault's search tool refused or failed: The vault couldn't tie this call/],
  ['answered a search without the page', { found: '1. glim/zorp-legacy · concept page' }, /search tool's answer didn't name glim\/zorp/],
  ['was never searched', { noSearch: true }, /session never called the vault's search tool/],
  ['offered no search tool', { noSearch: true, tools: ['Agent'] }, /vault's search tool wasn't among the run's tools \(\[\{"name":"vault","status":"failed"\}\]\)/],
];
for (const [what, scenario, problem] of FAILS) {
  test(`a delivery path where the vault ${what} is a failed run, told until a session that heard it ends a turn`, async t => {
    const c = setUp(t, { scenario });
    c.stop('9.1.0');
    const [run] = await c.settled();
    assert.equal(run.status, 'failed');
    assert.match(run.problems.join('\n'), problem);
    // A headless session doesn't hear it, and one that starts but never runs a turn doesn't use it up.
    assert.ok(!c.said(c.begin({ env: { CLAUDE_CODE_SESSION_ATTENDED: '0' } })).includes('delivery check'));
    assert.match(c.said(c.begin({ env: { CLAUDE_CODE_SESSION_ATTENDED: '' } })), /delivery check failed/);
    assert.match(c.session(), /Vault delivery check failed on version 9\.1\.0 with claude-test-1/);
    assert.ok(!c.said(c.begin()).includes('delivery check'), 'the next session hears nothing');
    const later = sessionId();
    c.begin({ sid: later });
    assert.match(c.v.run('status.mjs', [later]).stdout, /delivery check failed/, 'the status tool still names it');
  });
}

test('a run that never reached the model, was refused by the API, ran out of budget or used another version is inconclusive', async t => {
  for (const scenario of [{ silent: true, exit: 1 }, { apiError: 'API Error: 529 Overloaded' }, { subtype: 'error_max_budget_usd' }, { binVersion: '9.1.0', version: '1.0.0' }]) {
    const c = setUp(t, { scenario });
    c.stop('9.1.0');
    const [run] = await c.settled();
    assert.equal(run.status, 'inconclusive', JSON.stringify(run));
    assert.ok(run.problems.length);
    assert.ok(!c.said(c.begin()).includes('delivery check failed'));
  }
});

test('with no Claude Code of the session\'s version to run, the run is inconclusive and costs nothing', async t => {
  const c = setUp(t, { scenario: { binVersion: '9.0.0' } });
  c.stop('9.1.0');
  const [run] = await c.settled();
  assert.equal(run.status, 'inconclusive', JSON.stringify(run));
  assert.equal(run.usd, 0);
  assert.match(run.problems[0], /no Claude Code 9\.1\.0 to run .*9\.0\.0.*nothing was spent/);
  assert.equal(c.runs().length, 0, 'the desktop app runs its own copy, so the claude on PATH can be another version');
});

test('a run that fails before it starts is booked at nothing', async t => {
  const c = setUp(t);
  const cfg = JSON.parse(c.v.read('vault.config.json'));
  c.v.write('vault.config.json', JSON.stringify({ ...cfg, canary: { ...cfg.canary, command: ['claude\0'] } }));
  c.stop('9.1.0');
  const [run] = await c.settled();
  assert.equal(run.status, 'inconclusive', JSON.stringify(run));
  assert.equal(run.usd, 0, 'two such failures would use up the month');
});

test('the session\'s own Claude Code is the nearest claude process above the hook, past processes that aren\'t claude', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canary-bin-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const exe = process.platform === 'win32' ? '.exe' : '';
  // The desktop app is Claude.exe, so case decides; a folder with characters outside the console's code page must survive.
  const binary = name => {
    const at = path.join(dir, name);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    try { fs.linkSync(process.execPath, at); } catch { fs.copyFileSync(process.execPath, at); }
    return at;
  };
  const app = binary(`app/Claude${exe}`), session = binary(`José 日本/claude${exe}`), outer = binary(`outer/claude${exe}`);
  const node = JSON.stringify(process.execPath);
  const lookup = `const { sessionBinary } = await import(${JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, '../tools/adapters/claude-code/canary.mjs')).href)}); process.stdout.write(String(sessionBinary(process.ppid)));`;
  // Each level runs the next and passes its output up: outer claude, the session's claude, node (not claude), the lookup.
  const run = (program, code) => `const r = require('node:child_process').spawnSync(${JSON.stringify(program)}, ${code}, { encoding: 'utf8' }); process.stdout.write(r.stdout + r.stderr);`;
  const inNode = run(process.execPath, JSON.stringify(['--input-type=module', '-e', lookup]));
  const inSession = run(process.execPath, JSON.stringify(['-e', inNode]));
  const inOuter = run(session, JSON.stringify(['-e', inSession]));
  assert.equal(path.resolve(spawnSync(outer, ['-e', inOuter], { encoding: 'utf8', timeout: 90000 }).stdout), path.resolve(session));
  const fromApp = `const r = require('node:child_process').spawnSync(${node}, ['--input-type=module', '-e', ${JSON.stringify(lookup)}], { encoding: 'utf8' }); process.stdout.write(r.stdout + r.stderr);`;
  assert.notEqual(path.resolve(spawnSync(app, ['-e', fromApp], { encoding: 'utf8', timeout: 60000 }).stdout), path.resolve(app), 'the desktop app is never run with --version');
});

test('a passing run records its cost, and runs bounded and apart from the session that started it', async t => {
  const c = setUp(t, { scenario: { usd: 0.07 } });
  c.stop('9.1.0', 'claude-test-1', { env: { CLAUDE_CODE_MESSAGING_SOCKET: 'x', CLAUDE_CODE_MESSAGING_TOKEN: 'x', CLAUDE_CODE_ENTRYPOINT: 'claude-desktop' } });
  const [run] = await c.settled();
  assert.equal(run.status, 'passed', JSON.stringify(run));
  assert.equal(run.usd, 0.07);
  const [{ args, env }] = c.runs();
  assert.match(args.join(' '), /--max-budget-usd 0\.4 .*--output-format stream-json.*--tools Agent .*--strict-mcp-config.*--setting-sources project,local/);
  assert.deepEqual(env, { CLAUDE_CODE_SESSION_ATTENDED: '0', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '4096', CLAUDE_CODE_MESSAGING_SOCKET: null, CLAUDE_CODE_MESSAGING_TOKEN: null, CLAUDE_CODE_ENTRYPOINT: null });
  const settings = JSON.parse(args[args.indexOf('--settings') + 1]);
  assert.ok(settings.claudeMdExcludes.some(p => p.endsWith('/.claude/CLAUDE.md')), 'the user\'s own CLAUDE.md is left out');
  // --strict-mcp-config skips a plugin's servers, so the vault's is passed by name, as the plugin starts it.
  const { mcpServers } = JSON.parse(args[args.indexOf('--mcp-config') + 1]);
  assert.deepEqual(Object.keys(mcpServers), ['vault']);
  const same = (a, b) => assert.equal(path.resolve(a).toLowerCase(), path.resolve(b).toLowerCase());
  same(mcpServers.vault.args[0], c.v.at('mcp/launch.mjs'));
  same(mcpServers.vault.args[1], c.v.root);
  assert.deepEqual(args.slice(args.indexOf('--allowedTools') + 1, args.indexOf('--allowedTools') + 4), ['Agent', 'mcp__vault__search', '--strict-mcp-config']);
  assert.match(c.v.read('.state/canary-last.jsonl'), /"type":"result"/);
});

test('the canary\'s own session start doesn\'t use up a failure meant for the user', async t => {
  const c = setUp(t, { scenario: { start: null } });
  c.stop('9.1.0');
  await c.settled();
  c.set({ ...c.passing, startHook: c.v.at('tools/adapters/claude-code/hooks/session-start.mjs') });
  c.stop('9.1.0', 'claude-test-2', { env: { CLAUDE_CODE_SESSION_ATTENDED: '1' } });
  await c.settled();
  assert.match(c.session(), /delivery check failed on version 9\.1\.0/);
});

test('a pair with no verdict is tried once more, and then left', async t => {
  const c = setUp(t, { scenario: { silent: true, exit: 1 } });
  for (let i = 0; i < 3; i++) {
    c.stop('9.1.0');
    if (i < 2) await c.settled();
  }
  assert.equal(c.state().length, 2);
  assert.ok(c.state().every(r => r.status === 'inconclusive'));
  assert.equal(c.runs().length, 2);
});

test('a run that hit its budget is not repeated, and the next session start says it checked nothing', async t => {
  const c = setUp(t, { scenario: { subtype: 'error_max_budget_usd', usd: 0.4 } });
  c.stop('9.1.0');
  await c.settled();
  c.stop('9.1.0');
  assert.equal(c.state().length, 1);
  assert.match(c.session(), /Vault delivery check couldn't run on version 9\.1\.0 with claude-test-1 \([\d-]+\): the run hit its budget/);
  assert.ok(!c.said(c.begin()).includes('delivery check'));
});

test('a turn ends inside the hook\'s timeout while another process holds the canary\'s lock', async t => {
  const c = setUp(t);
  fs.mkdirSync(c.v.at('.state'), { recursive: true });
  fs.writeFileSync(c.v.at('.state/canary.lock'), `${process.pid}:held`);
  const began = Date.now();
  c.stop('9.1.0');
  assert.ok(Date.now() - began < 9000, `the Stop hook took ${Date.now() - began} ms`);
  assert.equal(c.runs().length, 0);
});
