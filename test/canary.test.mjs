import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeVault, pageNote, sessionId } from './fixture.mjs';

// A stand-in for the claude program the canary runs: it prints the stream the scenario file describes, as claude's
// stream-json does, and logs each run.
const FAKE = `
import fs from 'node:fs';
const [scenarioFile, logFile] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(scenarioFile, 'utf8'));
fs.appendFileSync(logFile, JSON.stringify({ args: process.argv.slice(4), cwd: process.cwd() }) + '\\n');
const out = e => process.stdout.write(JSON.stringify(e) + '\\n');
const hook = (hook_event, context, exit_code = 0) => out({ type: 'system', subtype: 'hook_response', hook_event, exit_code, stderr: s.stderr ?? '',
  output: context === null ? '' : JSON.stringify({ hookSpecificOutput: { hookEventName: hook_event, additionalContext: context } }) });
if (s.silent) process.exit(s.exit ?? 1);
hook('SessionStart', s.start ?? null, s.startExit);
hook('UserPromptSubmit', s.prompt ?? null);
out({ type: 'system', subtype: 'init', claude_code_version: s.version, model: s.model });
if (!s.noAsk) out({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Agent', input: {} }] } });
else out({ type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } });
out({ type: 'user', message: { content: [{ type: 'tool_result', content: s.answer ?? '' }] } });
out({ type: 'result', subtype: s.subtype ?? 'success', is_error: false, total_cost_usd: s.usd ?? 0.1, result: s.reply ?? '' });
`;

function setUp(t, { canary = {}, scenario = {} } = {}) {
  const v = makeVault(t, { config: {} });
  v.write('wiki/glim/code/zorp.md', pageNote({ kind: 'concept', keywords: ['zorp-lib'], summary: "'How zorp-lib works.'" }));
  const files = { fake: v.at('fake-claude.mjs'), scenario: v.at('scenario.json'), log: v.at('claude-runs.log') };
  fs.writeFileSync(files.fake, FAKE);
  const set = s => fs.writeFileSync(files.scenario, JSON.stringify(s));
  const passing = { start: `Vault: ${v.root.replaceAll('\\', '/')} is the knowledge base.`, prompt: 'Vault pages on this request.\n- glim/zorp (concept page)', answer: 'glim/zorp (concept page)', ...scenario };
  set(passing);
  const config = JSON.parse(fs.readFileSync(v.at('vault.config.json'), 'utf8'));
  fs.writeFileSync(v.at('vault.config.json'), JSON.stringify({ ...config, canary: { command: [process.execPath, files.fake, files.scenario, files.log], timeoutSeconds: 20, ...canary } }));
  let scratch;
  t.after(async () => { try { fs.rmSync((scratch ??= (await v.import('lib/canary.mjs')).scratchDir()), { recursive: true, force: true }); } catch {} });
  const state = () => (v.exists('.state/canary.json') ? JSON.parse(v.read('.state/canary.json')).runs : []);
  const runs = () => (fs.existsSync(files.log) ? fs.readFileSync(files.log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  // The run is a detached process, so a test waits for the state to show it finished.
  const settled = async () => {
    for (let i = 0; i < 200; i++) {
      if (state().length && state().every(r => r.status !== 'running')) return state();
      await new Promise(r => setTimeout(r, 50));
    }
    throw new Error(`a run never finished: ${JSON.stringify(state())}`);
  };
  const stop = (version, model = 'claude-test-1', { env, cwd = v.project, sid = sessionId() } = {}) => {
    const transcript = v.transcript(sid, [
      { type: 'user', version, message: { role: 'user', content: 'hi' } },
      { type: 'assistant', version, message: { role: 'assistant', content: [{ type: 'text', text: 'hello' }] } },
      { type: 'last-prompt', lastPrompt: 'hi' },
    ]);
    return v.hook('stop', { session_id: sid, cwd, hook_event_name: 'Stop', transcript_path: transcript, model }, { env: { CLAUDE_CODE_SESSION_ATTENDED: '1', ...env } });
  };
  return { v, files, set, passing, state, runs, settled, stop, begin: () => v.hook('session-start', { session_id: sessionId(), cwd: v.project, hook_event_name: 'SessionStart', source: 'startup', transcript_path: null }, { env: { CLAUDE_CODE_SESSION_ATTENDED: '1' } }) };
}

test('a new version or model starts one canary run, and the same pair again starts none', async t => {
  const c = setUp(t);
  c.stop('9.1.0');
  await c.settled();
  c.stop('9.1.0');
  c.stop('9.1.0');
  assert.equal(c.state().length, 1);
  c.stop('9.2.0');
  c.stop('9.1.0', 'claude-test-2');
  const all = await c.settled();
  assert.deepEqual(all.map(r => r.key).sort(), ['9.1.0|claude-test-1', '9.1.0|claude-test-2', '9.2.0|claude-test-1']);
  assert.equal(c.runs().length, 3);
  assert.ok(c.runs().every(r => r.cwd.toLowerCase().includes('vault-canary')), 'each run starts in the scratch project, outside the vault');
});

test('stops at the same moment ask for one run', async t => {
  const c = setUp(t);
  await Promise.all([1, 2, 3, 4].map(() => c.v.runAsync('adapters/claude-code/hooks/stop.mjs', [], {
    input: { session_id: sessionId(), cwd: c.v.project, hook_event_name: 'Stop', transcript_path: c.v.transcript(sessionId(), [{ type: 'user', version: '9.3.0', message: { role: 'user', content: 'hi' } }]), model: 'claude-test-1' },
    env: { CLAUDE_CODE_SESSION_ATTENDED: '1' },
  })));
  await c.settled();
  assert.equal(c.state().length, 1);
  assert.equal(c.runs().length, 1);
});

test('no run starts for an unattended session, a transcript with no version, a scratch project or a spent month', async t => {
  const c = setUp(t, { canary: { monthlyUsd: 0.45, runUsd: 0.3 } });
  c.stop('9.1.0', 'claude-test-1', { env: { CLAUDE_CODE_SESSION_ATTENDED: '0' } });
  c.stop(undefined);
  assert.equal(c.state().length, 0);
  c.stop('9.1.0');
  const [first] = await c.settled();
  assert.equal(first.status, 'passed');
  // The first run cost $0.10, so a second at its $0.30 cap would pass the $0.45 month, and a third would not.
  c.stop('9.2.0');
  await c.settled();
  c.stop('9.3.0');
  assert.equal(c.state().length, 2, 'the month has no room for a third run at its cap');
  assert.equal(c.runs().length, 2);
  c.stop('9.4.0', 'claude-test-1', { cwd: (await c.v.import('lib/canary.mjs')).scratchDir() });
  assert.equal(c.state().length, 2);
});

const FAILS = [
  ['gave the session no context', { start: null }, /session-start hook gave the session no context/],
  ['names another vault', { start: 'Vault: C:/elsewhere' }, /doesn't name this vault/],
  ['gave no page pointer', { prompt: null }, /prompt hook gave no pointer to glim\/zorp/],
  ['let the lookup answer without the page', { answer: 'nothing found' }, /lookup's answer didn't name glim\/zorp/],
  ['answered with the page in its reply and no lookup', { noAsk: true, answer: '', reply: 'glim/zorp' }, /session never asked the lookup agent/],
  ['exited with an error', { startExit: 1, stderr: 'boom' }, /SessionStart hook exited 1: boom/],
];
for (const [what, scenario, problem] of FAILS) {
  test(`a delivery path where the vault ${what} is a failed run, told once at the next session start`, async t => {
    const c = setUp(t, { scenario });
    c.stop('9.1.0');
    const [run] = await c.settled();
    assert.equal(run.status, 'failed');
    assert.match(run.problems.join('\n'), problem);
    // A headless session neither hears it nor uses up the telling.
    const headless = c.v.hook('session-start', { session_id: sessionId(), cwd: c.v.project, hook_event_name: 'SessionStart', source: 'startup', transcript_path: null }, { env: { CLAUDE_CODE_SESSION_ATTENDED: '0' } });
    assert.ok(!JSON.stringify(headless).includes('delivery check failed'));
    const heard = c.begin();
    assert.match(heard.hookSpecificOutput.additionalContext, /Vault delivery check failed on version 9\.1\.0 with claude-test-1/);
    assert.ok(!JSON.stringify(c.begin()).includes('delivery check failed'), 'the next session hears nothing');
  });
}

test('a run that never reached the model, ran out of budget or used another version is inconclusive and never reported as a failure', async t => {
  for (const scenario of [{ silent: true, exit: 1 }, { subtype: 'error_max_budget_usd' }, { version: '1.0.0' }]) {
    const c = setUp(t, { scenario: { ...scenario, version: scenario.version ?? '9.1.0' } });
    c.stop('9.1.0');
    const [run] = await c.settled();
    assert.equal(run.status, 'inconclusive', JSON.stringify(run));
    assert.ok(run.problems.length);
    assert.ok(!JSON.stringify(c.begin()).includes('delivery check failed'));
  }
});

test('a run that is passing records its cost and time', async t => {
  const c = setUp(t, { scenario: { usd: 0.07 } });
  c.stop('9.1.0');
  const [run] = await c.settled();
  assert.equal(run.status, 'passed', JSON.stringify(run));
  assert.equal(run.usd, 0.07);
  assert.deepEqual(run.problems, []);
  assert.match(c.runs()[0].args.join(' '), /--max-budget-usd 0\.4 .*--output-format stream-json.*--tools Agent .*--strict-mcp-config/);
  assert.match(c.v.read('.state/canary-last.jsonl'), /"type":"result"/);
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

test('a session is read once for each model it runs on', async t => {
  const c = setUp(t);
  const sid = sessionId();
  c.stop('9.1.0', 'claude-test-1', { sid });
  await c.settled();
  c.stop('9.5.0', 'claude-test-1', { sid });
  assert.equal(c.state().length, 1, 'the later turns of a session don\'t read its transcript again');
  c.stop('9.5.0', 'claude-test-2', { sid });
  assert.equal((await c.settled()).length, 2);
});

test('a run that hit its budget is not repeated, and the next session start says it checked nothing', async t => {
  const c = setUp(t, { scenario: { subtype: 'error_max_budget_usd', usd: 0.4 } });
  c.stop('9.1.0');
  await c.settled();
  c.stop('9.1.0');
  assert.equal(c.state().length, 1);
  assert.match(c.begin().hookSpecificOutput.additionalContext, /Vault delivery check couldn't run on version 9\.1\.0 with claude-test-1 \([\d-]+\): the run hit its budget/);
  assert.ok(!JSON.stringify(c.begin()).includes('delivery check'));
});
