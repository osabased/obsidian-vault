import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeVault, sessionId, sha256 } from './fixture.mjs';
import { payload } from './drivers/claude-code.mjs';

// What a hook sent is in .state/sent/<session>/runs.jsonl, and what arrived is in the session's transcript, so each test
// writes the two sides and lets a real Stop judge them and a real session start name what it found.

const NEW = '2.1.345';
const OLD = '2.1.296';
const hash = s => sha256(String(s).replace(/\r\n/g, '\n')).slice(0, 16);
const part = (kind, text) => ({ kind, len: text.length, hash: hash(text), head: hash(text.slice(0, 1000)) });
const long = n => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + (i * 7) % 26)).join('');

const ctx = (event, text, version = NEW) => ({ type: 'attachment', version, attachment: { type: 'hook_additional_context', content: [text], hookEvent: event } });
const typed = (text, extra = {}, version = NEW) => ({ type: 'user', version, message: { role: 'user', content: text }, ...extra });
const use = (id, name, version = NEW) => ({ type: 'assistant', version, message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input: {} }] } });
const result = (id, text, { error = false, version = NEW } = {}) => ({
  type: 'user', version, toolUseResult: text, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, ...(error && { is_error: true }) }] },
});
const reply = (version = NEW) => ({ type: 'assistant', version, message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } });

const ledger = (v, sid) => v.at('.state', 'sent', sid, 'runs.jsonl');
const readLedger = (v, sid) => fs.readFileSync(ledger(v, sid), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
function writeLedger(v, sid, rows) {
  fs.mkdirSync(path.dirname(ledger(v, sid)), { recursive: true });
  fs.writeFileSync(ledger(v, sid), rows.map(r => `${JSON.stringify(r)}\n`).join(''));
}
// The judge leaves a send alone until it is 30 s old, so a test dates its rows back.
const age = (v, sid) => writeLedger(v, sid, readLedger(v, sid).map(r => ({ ...r, at: r.at - 60e3 })));
const row = (file, hook, sent, extra = {}) => ({ at: Date.now() - 60e3, hook, agent: null, call: null, transcript: file, file, size: 0, sent, ...extra });

const transcriptOf = (v, sid) => v.at('.transcripts', `${sid}.jsonl`);
const stop = (v, sid, { file = transcriptOf(v, sid), env } = {}) => v.hook('stop', { ...payload.stop(v, sid), transcript_path: file }, { env });

// One session as the judge sees it: its ledger rows, its transcript, and a Stop.
function session(v, { rows, entries, env, judged }) {
  const sid = sessionId();
  const file = transcriptOf(v, sid);
  writeLedger(v, sid, rows(file));
  if (judged) fs.writeFileSync(v.at('.state', 'sent', sid, 'cursor.json'), JSON.stringify({ judged, offset: 0 }));
  v.transcript(sid, entries);
  stop(v, sid, { env });
  return sid;
}

// The lines a new session's start names, and that session's id, whose Stop counts the lines as told.
function named(v) {
  const sid = sessionId();
  const out = v.hook('session-start', payload.start(v, sid));
  const lines = (out?.hookSpecificOutput?.additionalContext ?? '').split('\n').filter(l => l.startsWith('Vault: the transcript'));
  return { sid, lines };
}

const lineBytes = e => Buffer.byteLength(`${JSON.stringify(e)}\n`);
const PROMPT_SENT = 'Vault pages on this request.\n- glim/zorp (concept page)';

test('a context that arrived between two sessions that missed it names nothing', t => {
  const v = makeVault(t);
  const rows = f => [row(f, 'prompt', [part('context', PROMPT_SENT)])];
  session(v, { rows, entries: [typed('hi'), reply()] });
  session(v, { rows, entries: [typed('hi'), ctx('UserPromptSubmit', PROMPT_SENT), reply()] });
  session(v, { rows, entries: [typed('hi'), reply()] });
  assert.deepEqual(named(v).lines, []);
});

test("the prompt hook's own run is in the ledger, and its context arriving names nothing", t => {
  const v = makeVault(t);
  const sid = sessionId();
  const file = transcriptOf(v, sid);
  const out = v.hook('prompt', { ...payload.prompt(v, sid, 'how do I lay out the grid'), transcript_path: file });
  const sent = out?.hookSpecificOutput?.additionalContext;
  assert.ok(sent, 'the prompt hook sent no context');
  const [r] = readLedger(v, sid);
  assert.equal(r.hook, 'prompt');
  assert.equal(r.transcript, file);
  assert.deepEqual(r.sent, [part('context', sent)]);
  assert.equal(r.prompt.typed, true);
  assert.equal(r.prompt.hash, hash('how do I lay out the grid'));
  v.transcript(sid, [typed('how do I lay out the grid', { origin: { kind: 'human' } }), ctx('UserPromptSubmit', sent), reply()]);
  age(v, sid);
  stop(v, sid);
  assert.deepEqual(named(v).lines, []);
});

test('a read hook run is in the ledger with its call', t => {
  const v = makeVault(t);
  const sid = sessionId();
  v.hook('read-call', { ...payload.toolCall(v, sid, 'Read', { file_path: path.join(v.project, 'a.txt') }), tool_use_id: 'toolu_r1', transcript_path: transcriptOf(v, sid) });
  const [r] = readLedger(v, sid);
  assert.equal(r.hook, 'read-call');
  assert.equal(r.call, 'toolu_r1');
  assert.deepEqual(r.sent, []);
});

test('a context missing in two sessions is named once at start, then counts as told', t => {
  const v = makeVault(t);
  const miss = () => {
    const sid = sessionId();
    const file = transcriptOf(v, sid);
    const out = v.hook('prompt', { ...payload.prompt(v, sid, 'how do I lay out the grid'), transcript_path: file });
    assert.ok(out?.hookSpecificOutput?.additionalContext, 'the prompt hook sent no context');
    v.transcript(sid, [typed('how do I lay out the grid', { origin: { kind: 'human' } }), reply()]);
    age(v, sid);
    stop(v, sid);
  };
  miss();
  assert.deepEqual(named(v).lines, [], 'one session named a miss');
  miss();
  const first = named(v);
  assert.equal(first.lines.length, 1, first.lines.join('\n'));
  assert.match(first.lines[0], /prompt hook/);
  assert.match(first.lines[0], new RegExp(`version ${NEW.replaceAll('.', '\\.')}`));
  assert.match(first.lines[0], /tell the user in your first reply\.$/);
  stop(v, first.sid);
  assert.deepEqual(named(v).lines, []);
});

test('a context cut to a path and a preview is named on first sight, with the key to lower', t => {
  const v = makeVault(t);
  const sent = long(12000);
  const shown = `Output too large (12KB). Full output saved to: C:/x/hook-output.txt\n\nPreview (first 2KB):\n${sent.slice(0, 2000)}`;
  session(v, { rows: f => [row(f, 'session-start', [part('context', sent)])], entries: [ctx('SessionStart', shown), typed('hi'), reply()] });
  const { lines } = named(v);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /session-start hook/);
  assert.match(lines[0], /12000/);
  assert.match(lines[0], /delivery\.maxContextChars/);
});

test('a lookup refusal cut at 10,000 chars is named, with the key to lower', t => {
  const v = makeVault(t);
  const sent = long(27000);
  session(v, {
    rows: f => [row(f, 'lookup-call', [part('deny', sent)], { call: 'toolu_a1' })],
    entries: [typed('hi'), use('toolu_a1', 'Agent'), result('toolu_a1', `PreToolUse:Agent hook error: ${sent.slice(0, 10000)}`, { error: true }), reply()],
  });
  const { lines } = named(v);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /lookup-call hook/);
  assert.match(lines[0], /10000 of 27000/);
  assert.match(lines[0], /delivery\.lookupExcerpts/);
});

test('a lookup refusal that arrived whole between two sessions that missed it names nothing', t => {
  const v = makeVault(t);
  const sent = long(27000);
  const rows = f => [row(f, 'lookup-call', [part('deny', sent)], { call: 'toolu_a1' })];
  session(v, { rows, entries: [typed('hi'), use('toolu_a1', 'Agent'), reply()] });
  session(v, { rows, entries: [typed('hi'), use('toolu_a1', 'Agent'), result('toolu_a1', `PreToolUse:Agent hook error: ${sent}`, { error: true }), reply()] });
  session(v, { rows, entries: [typed('hi'), use('toolu_a1', 'Agent'), reply()] });
  assert.deepEqual(named(v).lines, []);
});

test('a Read the read hook never ran for is named after two sessions', t => {
  const v = makeVault(t);
  const unfired = () => session(v, {
    rows: f => [row(f, 'prompt', [part('context', PROMPT_SENT)])],
    entries: [typed('hi'), ctx('UserPromptSubmit', PROMPT_SENT), use('toolu_r1', 'Read'), result('toolu_r1', 'file text'), reply()],
  });
  unfired();
  assert.deepEqual(named(v).lines, []);
  unfired();
  const { lines } = named(v);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /read-call hook/);
  assert.match(lines[0], /Read/);
});

test("a subagent's second SubagentStart send, which the agent already holds, is not judged", t => {
  const v = makeVault(t);
  const sent = 'Vault: pages for the subagent.';
  for (let i = 0; i < 2; i++) {
    const sid = sessionId();
    const file = transcriptOf(v, sid);
    const agentFile = path.join(file.replace(/\.jsonl$/, ''), 'subagents', 'agent-ag1.jsonl');
    writeLedger(v, sid, [
      row(file, 'subagent-start', [part('context', sent)], { agent: 'ag1', file: agentFile }),
      row(file, 'subagent-start', [part('context', `${sent} And one more page.`)], { agent: 'ag1', file: agentFile }),
    ]);
    // An earlier turn's end judged the first send.
    fs.writeFileSync(v.at('.state', 'sent', sid, 'cursor.json'), JSON.stringify({ judged: 1, offset: 0 }));
    v.transcript(sid, [typed('hi'), reply()]);
    fs.mkdirSync(path.dirname(agentFile), { recursive: true });
    fs.writeFileSync(agentFile, [ctx('SubagentStart', sent), typed('the task'), reply()].map(e => `${JSON.stringify(e)}\n`).join(''));
    stop(v, sid);
  }
  assert.deepEqual(named(v).lines, []);
});

test("a fork's copied history names no hook that didn't run and no prompt without its origin", t => {
  const v = makeVault(t);
  const before = { timestamp: new Date(Date.now() - 3600e3).toISOString() };
  for (let i = 0; i < 2; i++) {
    session(v, {
      // The fork's first hook ran before its file existed.
      rows: f => [row(f, 'prompt', [part('context', PROMPT_SENT)], { prompt: { hash: hash('go on'), typed: true } })],
      entries: [
        { ...typed('the first ask', {}, NEW), ...before }, { ...use('toolu_old', 'Agent'), ...before }, { ...result('toolu_old', 'the answer'), ...before },
        typed('go on', { origin: { kind: 'human' } }), ctx('UserPromptSubmit', PROMPT_SENT), reply(),
      ],
    });
  }
  assert.deepEqual(named(v).lines, []);
});

test('a start context that never arrived, beside a shorter one that begins the same, is not named as cut', t => {
  const v = makeVault(t);
  const sent = long(985);
  session(v, { rows: f => [row(f, 'session-start', [part('context', sent)])], entries: [ctx('SessionStart', `${sent.slice(0, 300)}${long(566).toUpperCase()}`), typed('hi'), reply()] });
  assert.deepEqual(named(v).lines, []);
});

test("a Read is judged by the matchers of the plugin Claude Code loaded, which can lag the vault's", t => {
  const v = makeVault(t);
  const plugin = v.at('.plugin');
  const hooks = JSON.parse(fs.readFileSync(new URL('../hooks/hooks.json', import.meta.url), 'utf8'));
  hooks.hooks.PreToolUse = hooks.hooks.PreToolUse.filter(h => h.matcher !== '^Read$');
  fs.mkdirSync(path.join(plugin, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(plugin, 'hooks', 'hooks.json'), JSON.stringify(hooks));
  for (let i = 0; i < 2; i++) {
    session(v, {
      rows: f => [row(f, 'prompt', [part('context', PROMPT_SENT)])],
      entries: [typed('hi'), ctx('UserPromptSubmit', PROMPT_SENT), use('toolu_r1', 'Read'), result('toolu_r1', 'file text'), reply()],
      env: { CLAUDE_PLUGIN_ROOT: plugin },
    });
  }
  assert.deepEqual(named(v).lines, []);
});

test("a Stop hook's send is not judged, as no transcript has yet shown where its context lands", async t => {
  const v = makeVault(t);
  const { trace } = await v.import('adapters/claude-code/adapter.mjs');
  assert.equal(trace('stop', { session_id: 's', transcript_path: transcriptOf(v, 's') }).checkable, false);
});

test('a send younger than 30 s, or one the transcript has not grown past, is left unjudged', t => {
  const v = makeVault(t);
  for (let i = 0; i < 2; i++) {
    session(v, { rows: f => [{ ...row(f, 'prompt', [part('context', PROMPT_SENT)]), at: Date.now() }], entries: [typed('hi'), reply()] });
    const sid = sessionId();
    const file = transcriptOf(v, sid);
    v.transcript(sid, [typed('hi'), reply()]);
    writeLedger(v, sid, [row(file, 'prompt', [part('context', PROMPT_SENT)], { size: fs.statSync(file).size })]);
    stop(v, sid);
  }
  assert.deepEqual(named(v).lines, []);
});

test('an unattended session judges nothing', t => {
  const v = makeVault(t);
  for (let i = 0; i < 2; i++) {
    session(v, { rows: f => [row(f, 'prompt', [part('context', PROMPT_SENT)])], entries: [typed('hi'), reply()], env: { CLAUDE_CODE_SESSION_ATTENDED: '0' } });
  }
  assert.deepEqual(named(v).lines, []);
  assert.equal(v.exists('.state/arrivals.json'), false);
});

test('a typed prompt the transcript shows without its origin is named on a version that writes one, and not on an older one', t => {
  const v = makeVault(t);
  // The typed prompt's line is in the transcript before the hook runs, so the row's size is past it, and the session's start
  // came before it, judged at an earlier turn's end.
  const prompt = (version, extra = {}) => session(v, {
    rows: f => [row(f, 'session-start', []), row(f, 'prompt', [part('context', PROMPT_SENT)], { prompt: { hash: hash('lay out the grid'), typed: true }, size: lineBytes(typed('lay out the grid', extra, version)) })],
    entries: [typed('lay out the grid', extra, version), ctx('UserPromptSubmit', PROMPT_SENT, version), reply(version)],
    judged: 1,
  });
  prompt(OLD);
  prompt(NEW, { turnOrigin: 'sdk' });
  assert.deepEqual(named(v).lines, []);
  prompt(NEW);
  const { lines } = named(v);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], new RegExp(NEW.replaceAll('.', '\\.')));
  assert.match(lines[0], /typed prompts/);
});

test("three sends from two hooks of which none arrived give one line that the transcript no longer shows them; from one hook, that hook's miss", t => {
  const blind = makeVault(t);
  session(blind, {
    rows: f => [row(f, 'session-start', [part('context', `${PROMPT_SENT} start`)]), ...['first', 'second'].map(w => row(f, 'prompt', [part('context', `${PROMPT_SENT} ${w}`)]))],
    entries: [typed('hi'), ctx('UserPromptSubmit', 'something else entirely'), reply()],
  });
  const { lines } = named(blind);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /no longer shows the vault's hook output/);

  const one = makeVault(t);
  for (let i = 0; i < 2; i++) {
    session(one, {
      rows: f => ['first', 'second', 'third'].map(w => row(f, 'prompt', [part('context', `${PROMPT_SENT} ${w}`)])),
      entries: [typed('hi'), ctx('UserPromptSubmit', 'something else entirely'), reply()],
    });
  }
  const missed = named(one).lines;
  assert.equal(missed.length, 1, missed.join('\n'));
  assert.match(missed[0], /no context from the prompt hook/);
});

test('a Read the user interrupted before its hook ran names nothing', t => {
  const v = makeVault(t);
  for (let i = 0; i < 2; i++) {
    session(v, {
      rows: f => [row(f, 'prompt', [part('context', PROMPT_SENT)])],
      entries: [typed('hi'), ctx('UserPromptSubmit', PROMPT_SENT), use('toolu_r1', 'Read'), result('toolu_r1', '[Request interrupted by user for tool use]', { error: true }), reply()],
    });
  }
  assert.deepEqual(named(v).lines, []);
});

test("a subagent's send whose transcript stopped growing holds back the sends after it only for a while", t => {
  const v = makeVault(t);
  for (let i = 0; i < 2; i++) {
    const sid = sessionId();
    const file = transcriptOf(v, sid);
    const agentFile = path.join(file.replace(/\.jsonl$/, ''), 'subagents', 'agent-ag1.jsonl');
    fs.mkdirSync(path.dirname(agentFile), { recursive: true });
    fs.writeFileSync(agentFile, [ctx('SubagentStart', 'Vault: pages for the subagent.'), typed('the task')].map(e => `${JSON.stringify(e)}\n`).join(''));
    writeLedger(v, sid, [
      { ...row(file, 'subagent-start', [part('context', 'Vault: pages for the subagent.')], { agent: 'ag1', file: agentFile, size: fs.statSync(agentFile).size }), at: Date.now() - 15 * 60e3 },
      row(file, 'prompt', [part('context', PROMPT_SENT)]),
    ]);
    v.transcript(sid, [typed('hi'), reply()]);
    stop(v, sid);
  }
  const { lines } = named(v);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /prompt hook/);
});
