import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { makeVault, cleanEnv, sessionId } from './fixture.mjs';

const entry = path.resolve(import.meta.dirname, '../hooks/native.mjs');
for (const provider of ['claude-code', 'codex', 'antigravity']) {
  test(`${provider} captures and searches the configured vault using only packaged code`, t => {
    const v = makeVault(t, { config: { rules: false, agents: [provider] } });
    const home = v.at('home');
    v.write('home/.config/obsidian-vault/config.json', JSON.stringify({ vault: v.root }));
    v.write('wiki/glim/code/sapphire.md', '---\ntype: page\ndomain: glim\ntopic: code\nkind: concept\n---\n# Sapphire\n\nThe sea is violet.\n');
    v.write('.live/managed', 'unusable');
    v.write('tools/search.mjs', 'throw new Error("ran data folder code");');
    const env = cleanEnv({ HOME: home, USERPROFILE: home, CLAUDE_PLUGIN_OPTION_VAULT: v.root });
    const run = (args, input) => {
      const child = spawnSync(process.execPath, [entry, provider, ...args], { input, env, cwd: v.project, encoding: 'utf8', timeout: 15000 });
      assert.equal(child.status, 0, child.stderr || child.error?.message);
      return child.stdout;
    };
    const sid = sessionId();
    const call = 'lookup-' + sid;
    const agy = provider === 'antigravity';
    const claude = provider === 'claude-code';
    const hook = (name, values) => run([name, '10'], JSON.stringify(agy ? { conversationId: sid, cwd: v.root, ...values } : { session_id: sid, cwd: v.root, ...values }));
    hook('session-start', agy ? { hookEventName: 'SessionStart' } : { source: 'startup', hook_event_name: 'SessionStart' });
    hook('prompt', agy ? { lastUserInput: 'sapphire', invocationNum: 0, hookEventName: 'PreInvocation' } : { prompt: 'sapphire', hook_event_name: 'UserPromptSubmit' });
    const record = JSON.parse(fs.readFileSync(v.at('.state/sessions/' + sid + '.json')));
    assert.equal(record.agent, provider);
    const args = { note: 'glim/sapphire' };
    hook('vault-call', agy
      ? { hookEventName: 'PreToolUse', toolCall: { id: call, name: 'mcp_obsidian-vault_vault_search', args } }
      : { hook_event_name: 'PreToolUse', tool_name: claude ? 'mcp__plugin_obsidian-vault_vault__search' : 'mcp__vault__search', tool_use_id: call, tool_input: args });
    const meta = claude ? { 'claudecode/toolUseId': call } : agy ? { 'antigravity.google/conversation_id': sid } : { callId: call, threadId: sid };
    const clientInfo = claude ? { name: 'claude-code', version: '2.1.353' } : agy ? { name: 'antigravity-client', version: '1.6.1' } : { name: 'codex-mcp-client', version: '0.179.0' };
    const messages = [
      ['initialize', { clientInfo }],
      ['tools/call', { name: 'search', arguments: args, _meta: meta }],
      ['tools/call', { name: 'search', arguments: args, _meta: {} }],
    ].map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', method, params, id }));
    const output = run(['mcp', v.root], messages.join('\n') + '\n').trim().split('\n').map(line => JSON.parse(line));
    assert.match(output.find(m => m.id === 1).result.content[0].text, /sea is violet/);
    assert.equal(output.find(m => m.id === 2).result.isError, true);
    hook('stop', agy ? { hookEventName: 'Stop' } : { hook_event_name: 'Stop' });
  });
}
