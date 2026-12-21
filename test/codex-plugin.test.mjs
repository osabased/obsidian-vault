import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { hookNames } from '../tools/adapters/codex/adapter.mjs';

const root = path.resolve(import.meta.dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, '.codex-plugin', 'plugin.json'), 'utf8'));

test('Codex plugin hooks call the native wrapper once for each adapter hook', () => {
  const hooks = manifest.hooks.hooks;
  const entries = Object.entries(hooks).flatMap(([event, groups]) => groups.flatMap(group => group.hooks.map(hook => ({ event, matcher: group.matcher, ...hook }))));
  const commands = entries.map(entry => entry.command);
  assert.deepEqual(commands.map(command => command.match(/ codex ([\w-]+) 10$/)?.[1]).sort(), [...hookNames].sort());
  assert.equal(entries.length, hookNames.length, 'vault-call has its own narrow PreToolUse matcher');
  for (const entry of entries) {
    assert.match(entry.command, /^node "\$\{PLUGIN_ROOT\}\/hooks\/native\.mjs" codex /);
    assert.equal(entry.timeout, 10);
  }
  assert.deepEqual(entries.filter(entry => entry.matcher).map(entry => [entry.event, entry.matcher]), [
    ['PreToolUse', 'apply_patch|mcp__.*'],
    ['PreToolUse', '^mcp__vault__[a-z]+$'],
  ]);
  assert.deepEqual(entries.filter(entry => entry.command.endsWith(' prompt 10')).map(entry => entry.additionalContextLimit), [4000]);
  assert.deepEqual(entries.filter(entry => entry.command.endsWith(' subagent-start 10')).map(entry => entry.additionalContextLimit), [4000]);
});

test('Codex plugin starts the vault MCP server through the native wrapper with the adapter server name', () => {
  assert.deepEqual(manifest.mcpServers.vault, {
    command: 'node',
    cwd: './',
    args: ['./hooks/native.mjs', 'codex', 'mcp'],
  });
});
