import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hookNames, matcher, vaultMatcher, readMatcher } from '../tools/adapters/antigravity/adapter.mjs';

const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, '.antigravity-plugin', 'plugin.json'), 'utf8'));
const hooksJson = JSON.parse(fs.readFileSync(path.join(root, 'hooks.json'), 'utf8'));
const mcpConfig = JSON.parse(fs.readFileSync(path.join(root, 'mcp_config.json'), 'utf8'));

test('Antigravity plugin manifest declares name, skills and hooks matching the adapter', () => {
  assert.equal(manifest.name, 'obsidian-vault');
  assert.equal(manifest.skills, './.claude/skills');
  const group = hooksJson['obsidian-vault'];
  assert.ok(group);
  const entries = [
    ...group.SessionStart.map(h => ({ event: 'SessionStart', ...h })),
    ...group.PreInvocation.map(h => ({ event: 'PreInvocation', ...h })),
    ...group.PreToolUse.flatMap(g => g.hooks.map(h => ({ event: 'PreToolUse', matcher: g.matcher, ...h }))),
    ...group.Stop.map(h => ({ event: 'Stop', ...h })),
  ];
  const hooks = entries.map(e => e.command.match(/^node \.\/hooks\/native\.mjs antigravity ([\w-]+) \d+$/)?.[1]);
  assert.deepEqual([...hooks].sort(), [...hookNames].sort());
  assert.deepEqual(
    entries.filter(e => e.matcher).map(e => [e.event, e.matcher]),
    [
      ['PreToolUse', matcher],
      ['PreToolUse', vaultMatcher],
      ['PreToolUse', readMatcher],
    ],
  );
});

test('Antigravity mcp_config starts the vault MCP server through the native wrapper with eager search', () => {
  assert.deepEqual(mcpConfig.mcpServers.vault, {
    command: 'node',
    args: ['${PLUGIN_ROOT}/hooks/native.mjs', 'antigravity', 'mcp'],
    tools: { search: { eager: true } },
  });
});
