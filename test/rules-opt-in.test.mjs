import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, ruleNote, zqEntityPage, sessionId, userTurn, assistantTurn, recordedCall, keepAllowed, offerOf, denied, editFile as edit } from './fixture.mjs';

// Rules are opt-in per vault: with no "rules": true, no rule reaches a session, none is proposed, and pages still work.
const context = out => out?.hookSpecificOutput?.additionalContext ?? '';
const typed = said => said.flatMap(s => [userTurn(s), assistantTurn('Noted.')]);
const rulesOff = (t, config = {}) => makeVault(t, { config: { rules: undefined, ...config } });

function started(v, { cwd = v.project } = {}) {
  const sid = sessionId();
  const out = v.startSession(sid, { cwd, transcript: v.transcript(sid, typed(['call them by their screen'])) });
  return { sid, out };
}

const rule = (o = {}) => ({
  domain: 'glim', slug: 'tidy-names', kind: 'taste', topic: 'code', basis: 'stated', quote: 'call them by their screen',
  do: 'Name widgets after their screen.', not: 'Leave widget names bare.', keywords: ['widgetz'], ...o,
});

function setConfig(v, change) {
  const c = JSON.parse(v.read('vault.config.json'));
  v.write('vault.config.json', `${JSON.stringify({ ...c, ...change }, null, 2)}\n`);
}

test('with rules off, no rule is delivered: no always block, no edit gate, and the status line says rules off', t => {
  const v = rulesOff(t);
  v.write('wiki/glim/rules/always-rule.md', ruleNote({ always: true, doLine: 'Always do this.' }));
  v.write('wiki/glim/rules/ui-rule.md', ruleNote({ applies_to: ['src/**/*.zq'] }));
  const { sid, out } = started(v);
  assert.doesNotMatch(context(out), /Always do this/);
  assert.doesNotMatch(context(out), /propose/i);
  assert.match(context(out), /rules are off in this vault/);
  assert.match(context(out), /end your final reply with one line naming any vault pages/);
  assert.equal(out.systemMessage, 'vault: glim · rules off');
  assert.equal(denied(edit(v, sid, 'src/ui/main.zq')), null);
  v.run('build.mjs');
  assert.match(v.read('index.md'), /ui-rule]] · not delivered: rules are off/);
  assert.match(v.read('active.md'), /None yet\./);
});

test('with rules off, propose refuses a rule and every rule change, and still takes a page', t => {
  const v = rulesOff(t, { proposals: 'ask' });
  v.write('wiki/glim/rules/ui-rule.md', ruleNote({ applies_to: ['src/**/*.zq'] }));
  const { sid } = started(v);
  for (const input of [rule(), { change: 'reword', key: 'glim/ui-rule', do: 'Do it.' }, { change: 'retire', key: 'glim/ui-rule' }, { change: 'move', key: 'glim/ui-rule', domain: 'global' }]) {
    const r = v.propose(sid, input);
    assert.equal(r.code, 1, JSON.stringify(input));
    assert.match(r.stderr, /Rules are off in this vault/);
  }
  const p = v.propose(sid, { page: 'wiki/glim/entities/zq-lib.md', text: zqEntityPage() });
  assert.equal(p.code, 0, p.stderr);
  assert.ok(v.exists('wiki/glim/entities/zq-lib.md'), p.stdout);
});

test('keep refuses a rule offered while rules were on once they are off', t => {
  const v = makeVault(t, { config: { proposals: 'ask' } });
  const { sid } = started(v);
  const o = offerOf(v.propose(sid, rule()).stdout);
  assert.ok(o);
  setConfig(v, { rules: false });
  const k = keepAllowed(v, sid, o.id, o.text);
  assert.equal(k.code, 1);
  assert.match(k.stderr, /Rules are off in this vault/);
  assert.ok(!v.exists('wiki/glim/rules/tidy-names.md'));
});

test('a session no domain reaches hears it writes pages to global when rules are off', t => {
  const v = rulesOff(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-off-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { out } = started(v, { cwd: dir });
  assert.match(context(out), /this project is in no domain, and rules are off in this vault/);
  assert.doesNotMatch(context(out), /`global` rule/);
});

test('proposals with rules on writes "rules": true once the user allows it, and lint refuses a rules value that is no boolean', t => {
  const v = rulesOff(t);
  const { sid } = started(v);
  const input = { rules: 'on' };
  const r = v.run('autonomy.mjs', [sid, recordedCall(v, sid, { tool: 'autonomy', input })], { input });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /\*\*Rules\*\* on:/);
  assert.equal(JSON.parse(v.read('vault.local.json')).rules, true);
  assert.match(v.startSession(sessionId()).systemMessage, /proposals: corrections$/);

  const both = v.run('autonomy.mjs', [sid, recordedCall(v, sid, { tool: 'autonomy', input: { rules: 'off', mode: 'ask' } })], { input: { rules: 'off', mode: 'ask' } });
  assert.equal(both.code, 1);
  assert.match(both.stderr, /rules goes alone/);

  v.write('vault.local.json', `${JSON.stringify({ ...JSON.parse(v.read('vault.local.json')), rules: 'yes' }, null, 2)}
`);
  assert.match(v.run('lint.mjs').stdout, /error .*rules is "yes"; it must be true or false/);
});
