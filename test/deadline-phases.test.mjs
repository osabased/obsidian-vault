import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, sessionId, setEnv } from './fixture.mjs';

// A deadline error's stack names the loop that ran out of time, not the step that spent it, so the log also says when
// each step of the hook finished.
test("a deadline error's log entry says when each phase the hook reached finished, and its message stays the same", async t => {
  const v = makeVault(t);
  const { armDeadline, checkDeadline, markPhase } = await v.import('lib/deadline.mjs');
  setEnv(t, 'VAULT_HOOK_TIMEOUT', '0.001');
  armDeadline();
  markPhase('notes');
  markPhase('build');
  let e;
  try { checkDeadline(); } catch (err) { e = err; }
  assert.equal(e?.code, 'EDEADLINE');
  assert.equal(e.message, 'stopped at its deadline, 0.0002 s before the 0.001 s hook timeout');
  assert.match(e.stack, /\n {4}reached: notes \d+ ms, build \d+ ms \(since the process started\)$/);
});

test('a session start past its deadline logs how long the hook took to read its input', t => {
  const v = makeVault(t);
  const r = v.run('hooks/session-start.mjs', [], {
    input: { session_id: sessionId(), cwd: v.project, hook_event_name: 'SessionStart', source: 'startup' },
    cwd: v.project, env: { VAULT_HOOK_TIMEOUT: '0.001' },
  });
  assert.equal(r.code, 1);
  assert.equal(r.stderr, 'vault session-start failed: stopped at its deadline, 0.0002 s before the 0.001 s hook timeout; see .state/errors.log\n');
  assert.match(v.read('.state/errors.log'), /session-start: Error: stopped at its deadline[^]*\n {4}reached: input \d+ ms/);
});
