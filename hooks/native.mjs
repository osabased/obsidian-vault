import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fail, vaultFolder } from './live.mjs';

const [provider, hook, argument] = process.argv.slice(2);
const tools = path.resolve(import.meta.dirname, '../tools');

function dataRoot() {
  const config = path.join(os.homedir(), '.config', 'obsidian-vault', 'config.json');
  const given = provider === 'claude-code'
    ? (hook === 'mcp' ? argument : process.env.CLAUDE_PLUGIN_OPTION_VAULT)
    : JSON.parse(fs.readFileSync(config, 'utf8')).vault;
  const root = typeof given === 'string' && vaultFolder(given);
  if (!root || !fs.statSync(path.join(root, 'vault.config.json'), { throwIfNoEntry: false })?.isFile())
    throw new Error('Set the absolute path of an existing vault folder');
  if (fs.realpathSync(root) === fs.realpathSync(path.dirname(tools)))
    throw new Error('Keep the vault folder separate from the installed plugin');
  return root;
}

async function launch() {
  if (!['claude-code', 'codex', 'antigravity'].includes(provider)) throw new Error('Unknown vault provider');
  if (provider === 'claude-code' && process.env.CLAUDE_CODE_SAFE_MODE === '1') return;
  const root = dataRoot();
  process.env.OBSIDIAN_VAULT_ROOT = root;
  if (hook === 'mcp') {
    const { serveVault } = await import('../mcp/launch.mjs');
    return serveVault(root, tools, provider);
  }
  if (!/^[a-z-]+$/.test(hook ?? '') || !/^\d+$/.test(argument ?? '')) throw new Error('Invalid vault hook');
  process.env.VAULT_HOOK_TIMEOUT = argument;
  const file = path.join(tools, 'adapters', provider, 'hooks', hook + '.mjs');
  await import(pathToFileURL(file).href);
}

launch().catch(error => fail(hook, error));
