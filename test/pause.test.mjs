import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, cleanEnv, sessionId, recordedCall } from './fixture.mjs';

const entry = path.resolve(import.meta.dirname, '../hooks/native.mjs');

for (const provider of ['claude-code', 'codex', 'antigravity']) {
  test(`${provider}: paused disables automatic pulls and pushes while explicit vault calls still work`, t => {
    const v = makeVault(t, { presets: ['glim'], config: { rules: true, paused: true, agents: [provider] } });
    const home = v.at('home');
    v.write('home/.config/obsidian-vault/config.json', JSON.stringify({ vault: v.root }));
    v.write('wiki/glim/code/sapphire.md', '---\ntype: page\ndomain: glim\ntopic: code\nkind: concept\n---\n# Sapphire\n\nThe sea is violet.\n');
    const env = cleanEnv({ HOME: home, USERPROFILE: home, CLAUDE_PLUGIN_OPTION_VAULT: v.root });
    const run = (args, input) => {
      const child = spawnSync(process.execPath, [entry, provider, ...args], { input, env, cwd: v.project, encoding: 'utf8', timeout: 15000 });
      assert.equal(child.status, 0, child.stderr || child.error?.message);
      return child.stdout;
    };
    const sid = sessionId();
    const call = 'call-' + sid;
    const isAgy = provider === 'antigravity';
    const isClaude = provider === 'claude-code';
    const hook = (name, payload) => run([name, '10'], JSON.stringify(payload));

    // Automatic pull/push hooks produce zero output and do not register a session when paused.
    if (isAgy) {
      assert.equal(hook('session-start', { conversationId: sid, cwd: v.project }), '');
      assert.equal(hook('prompt', { conversationId: sid, cwd: v.project, invocationNum: 0, lastUserInput: 'shimmer' }), '');
      assert.equal(hook('edit', { conversationId: sid, cwd: v.project, toolCall: { id: 'e1', name: 'write_file', args: { Path: path.join(v.project, 'src/a.zq'), Content: 'x' } } }), '');
      assert.equal(hook('stop', { conversationId: sid, cwd: v.project }), '');
    } else {
      assert.equal(hook('session-start', { session_id: sid, cwd: v.project, source: 'startup' }), '');
      assert.equal(hook('prompt', { session_id: sid, cwd: v.project, prompt: 'shimmer' }), '');
      assert.equal(hook('stop', { session_id: sid, cwd: v.project }), '');
    }
    assert.equal(fs.existsSync(v.at('.state/sessions/' + sid + '.json')), false);

    // Explicit vault-call still records the call, lazily registers the session, and lets MCP search + status work.
    const args = { note: 'glim/sapphire' };
    const statusCall = 'status-' + sid;
    if (isAgy) {
      hook('vault-call', { conversationId: sid, cwd: v.project, toolCall: { id: call, name: 'mcp_obsidian-vault_vault_search', args } });
      hook('vault-call', { conversationId: sid, cwd: v.project, toolCall: { id: statusCall, name: 'call_mcp_tool', args: { ServerName: 'obsidian-vault_vault', ToolName: 'status', Arguments: {} } } });
    } else {
      const prefix = isClaude ? 'mcp__plugin_obsidian-vault_vault__' : 'mcp__vault__';
      hook('vault-call', { session_id: sid, cwd: v.project, tool_name: prefix + 'search', tool_use_id: call, tool_input: args });
      hook('vault-call', { session_id: sid, cwd: v.project, tool_name: prefix + 'status', tool_use_id: statusCall, tool_input: {} });
    }
    const clientInfo = isClaude ? { name: 'claude-code', version: '2.1.353' }
      : isAgy ? { name: 'antigravity-client', version: '1.6.1' }
        : { name: 'codex-mcp-client', version: '0.179.0' };
    const metaFor = id => (isClaude ? { 'claudecode/toolUseId': id }
      : isAgy ? { 'antigravity.google/conversation_id': sid }
        : { callId: id, threadId: sid });
    const messages = [
      ['initialize', { clientInfo }],
      ['tools/call', { name: 'search', arguments: args, _meta: metaFor(call) }],
      ['tools/call', { name: 'status', arguments: {}, _meta: metaFor(statusCall) }],
    ].map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', method, params, id }));
    const out = run(['mcp', v.root], messages.join('\n') + '\n').trim().split('\n').map(line => JSON.parse(line));
    assert.match(out.find(m => m.id === 1).result.content[0].text, /sea is violet/);
    assert.match(out.find(m => m.id === 2).result.content[0].text, /paused \(manual only/);
  });
}

test('autonomy tool toggles paused on and off in vault.local.json', t => {
  const v = makeVault(t, { presets: ['glim'], config: { rules: false } });
  const sid = sessionId();
  v.startSession(sid);
  const callOn = recordedCall(v, sid, { tool: 'autonomy', input: { paused: 'on' } });
  const rOn = v.run('autonomy.mjs', [sid, callOn], { input: { paused: 'on' } });
  assert.equal(rOn.code, 0, rOn.stderr);
  assert.match(rOn.stdout, /\*\*Vault\*\* paused:/);
  assert.equal(JSON.parse(fs.readFileSync(v.at('vault.local.json'), 'utf8')).paused, true);

  const callOff = recordedCall(v, sid, { tool: 'autonomy', input: { paused: 'off' } });
  const rOff = v.run('autonomy.mjs', [sid, callOff], { input: { paused: 'off' } });
  assert.equal(rOff.code, 0, rOff.stderr);
  assert.match(rOff.stdout, /\*\*Vault\*\* resumed:/);
  assert.equal(JSON.parse(fs.readFileSync(v.at('vault.local.json'), 'utf8')).paused, false);
});
