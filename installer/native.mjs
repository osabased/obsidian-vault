import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { write } from './activate.mjs';

export function installNative(args, run, home = os.homedir()) {
  const { values } = parseArgs({ args, options: {
    only: { type: 'string', default: 'vault' }, vault: { type: 'string' }, claude: { type: 'boolean' }, antigravity: { type: 'boolean' },
  } });
  const { only, claude, antigravity } = values;
  if (!['vault', 'skills', 'both'].includes(only)) throw new Error('Use --only vault, skills or both');
  const names = ['obsidian-vault', 'osaskills'].filter((_, i) => only === 'both' || only === ['vault', 'skills'][i]);
  const vault = path.resolve(values.vault ?? path.join(home, 'vaults', 'vault'));
  const binding = path.join(home, '.config', 'obsidian-vault', 'config.json');
  const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  const wanted = ['codex', ...(antigravity ? ['antigravity'] : [])];
  if (only !== 'skills') {
    if (fs.existsSync(binding) && path.resolve(read(binding).vault) !== vault)
      throw new Error('Codex/Antigravity is already configured for another vault in ' + binding);
    if (!fs.existsSync(vault)) {
      fs.mkdirSync(path.dirname(vault), { recursive: true });
      run('git', 'clone', '--depth', '1', '--branch', 'main', 'https://github.com/osabased/obsidian-vault.git', vault);
    }
    const config = read(path.join(vault, 'vault.config.json'));
    const local = path.join(vault, 'vault.local.json');
    const agents = (fs.existsSync(local) && read(local).agents) || config.agents;
    const missing = wanted.filter(a => !agents?.includes(a));
    if (missing.length) {
      if (fs.existsSync(local) || agents) throw new Error('Add ' + missing.join(', ') + ' to agents in ' + local + ' before installing');
      write(local, JSON.stringify({ agents: ['claude-code', ...wanted] }, null, 2) + '\n');
    }
    if (!fs.existsSync(binding)) write(binding, JSON.stringify({ vault }, null, 2) + '\n');
  }
  const codex = (...argv) => process.platform === 'win32'
    ? run('cmd.exe', '/d', '/c', 'codex', 'plugin', ...argv)
    : run('codex', 'plugin', ...argv);
  for (const name of names) {
    const url = 'https://github.com/osabased/' + name + '.git';
    const id = name + '@' + name;
    const market = JSON.parse(codex('marketplace', 'add', url, '--ref', 'main', '--json'));
    if (market.marketplaceName !== name) throw new Error('Unexpected Codex marketplace for ' + name);
    codex('add', id, '--json');
    if (claude) {
      const cli = (...argv) => run('claude', 'plugin', ...argv);
      const existing = JSON.parse(cli('marketplace', 'list', '--json')).find(m => m.name === name);
      if (!existing) cli('marketplace', 'add', url);
      else if (existing.repo !== 'osabased/' + name && existing.url?.replace(/\.git$/, '') !== url.slice(0, -4))
        throw new Error('Unexpected Claude marketplace for ' + name);
      if (!JSON.parse(cli('list', '--json')).some(p => p.id === id))
        cli('install', id, '--scope', 'user', ...name === 'obsidian-vault' ? ['--config', 'vault=' + vault] : []);
    }
    if (antigravity) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `agy-${name}-`));
      try {
        const clone = path.join(tmp, name);
        run('git', 'clone', '--depth', '1', '--branch', 'main', url, clone);
        run('agy', 'plugin', 'install', clone);
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    }
  }
}
