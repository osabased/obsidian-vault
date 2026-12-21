import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installNative } from './native.mjs';

test('native install binds Codex to existing notes and leaves settings and other installs alone', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vault profile '));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const vault = path.join(home, 'my notes');
  fs.mkdirSync(vault);
  fs.writeFileSync(path.join(vault, 'vault.config.json'), '{}');
  const settings = path.join(vault, 'vault.local.json');
  const original = '{"agents":["claude-code","codex"],"rules":false}';
  fs.writeFileSync(settings, original);
  const calls = [];
  const run = (...args) => {
    calls.push(args);
    if (args[0] === 'claude') return '[]';
    const url = args.find(s => s.startsWith('https:'));
    return JSON.stringify({ marketplaceName: url?.split('/').pop().replace('.git', '') });
  };
  installNative(['--vault', vault, '--claude'], run, home);
  assert.ok(calls.some(c => c.includes('vault=' + vault)));
  assert.ok(calls.every(c => !c.join(' ').includes('osaskills')));
  assert.equal(fs.readFileSync(settings, 'utf8'), original);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, '.config/obsidian-vault/config.json'))), { vault });
  assert.equal(fs.existsSync(path.join(home, '.osa')), false);
  assert.throws(() => installNative(['--vault', home], run, home), /another vault/);
});

test('native install with --antigravity requires antigravity in agents and installs via agy plugin install', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-agy-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const vault = path.join(home, 'notes');
  fs.mkdirSync(vault);
  fs.writeFileSync(path.join(vault, 'vault.config.json'), '{}');
  fs.writeFileSync(path.join(vault, 'vault.local.json'), '{"agents":["claude-code","codex","antigravity"]}');
  const calls = [];
  const run = (...args) => {
    calls.push(args);
    const url = args.find(s => s.startsWith('https:'));
    return JSON.stringify({ marketplaceName: url?.split('/').pop().replace('.git', '') });
  };
  installNative(['--vault', vault, '--only', 'both', '--antigravity'], run, home);
  const agyInstalls = calls.filter(c => c[0] === 'agy' && c[1] === 'plugin' && c[2] === 'install');
  assert.equal(agyInstalls.length, 2);
});
