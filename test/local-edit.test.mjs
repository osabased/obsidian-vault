import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeVault, denied, sessionId } from './fixture.mjs';

const SID = sessionId();
const LOCAL = { privacy: { allow: ['aaaaaaaaaaaaaaaa'] }, autonomy: { capture: 'auto' }, domains: { glim: { autonomy: { capture: 'auto' } } } };

function vault(t) {
  const v = makeVault(t);
  v.write('vault.local.json', `${JSON.stringify(LOCAL, null, 2)}\n`);
  return v;
}
const write = (v, json, { cwd = v.root, agent } = {}) =>
  denied(v.edit(SID, 'Write', { file_path: v.at('vault.local.json'), content: `${JSON.stringify(json, null, 2)}\n` }, { cwd, agent }));

test('a vault-folder session may add a privacy allow id to vault.local.json', t => {
  const v = vault(t);
  assert.equal(write(v, { ...LOCAL, privacy: { allow: ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'] } }), null);
});

test('a vault-folder session may Edit vault.local.json outside the consent keys', t => {
  const v = vault(t);
  const out = v.edit(SID, 'Edit', { file_path: v.at('vault.local.json'), old_string: '"aaaaaaaaaaaaaaaa"', new_string: '"aaaaaaaaaaaaaaaa",\n      "cccccccccccccccc"' }, { cwd: v.root });
  assert.equal(denied(out), null);
});

test('rules, autonomy and proposals, at the top or in a domain, still go through the autonomy tool', t => {
  const v = vault(t);
  for (const json of [
    { ...LOCAL, rules: true },
    { ...LOCAL, autonomy: { capture: 'manual' } },
    { ...LOCAL, proposals: 'off' },
    { ...LOCAL, domains: { glim: { autonomy: { capture: 'manual' } } } },
    { ...LOCAL, domains: { glim: {}, other: { proposals: 'ask' } } },
  ]) assert.match(write(v, json) ?? '', /autonomy` tool/, JSON.stringify(json));
});

test('a project session and a subagent are still refused', t => {
  const v = vault(t);
  const more = { ...LOCAL, privacy: { allow: ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb'] } };
  assert.match(write(v, more, { cwd: v.project }) ?? '', /user's own settings/);
  assert.match(write(v, more, { agent: 'sub1' }) ?? '', /subagent leaves it/);
});
