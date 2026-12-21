#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { stage } from './releases.mjs';
import { activate, prepareVault, write } from './activate.mjs';
import { schedule, unschedule, notify } from './schedule.mjs';

const home = os.homedir();
const root = path.join(home, '.osa');

const state = path.join(root, 'state.json');
const failure = path.join(root, 'failure.txt');
const lock = path.join(root, 'updating');
const [command, ...args] = process.argv.slice(2);
const read = file => fs.readFileSync(file, 'utf8');
const repo = name => 'https://github.com/osabased/' + name + '.git';
const run = (exe, ...args) => execFileSync(exe, args, {
  encoding: 'utf8', timeout: 120000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'Never' },
});

function claude(name) {
  const cli = (...args) => run('claude', 'plugin', ...args);
  const installed = JSON.parse(cli('list', '--json'));
  const id = name + '@' + name;
  const market = JSON.parse(cli('marketplace', 'list', '--json')).find(entry => entry.name === name);
  if (market) {
    if (market.repo !== 'osabased/' + name && market.url?.replace(/\.git$/, '') !== repo(name).slice(0, -4))
      throw new Error('Unexpected Claude marketplace source for ' + name);
    cli('marketplace', 'update', name, '--json');
  } else cli('marketplace', 'add', 'osabased/' + name);
  cli(installed.some(item => item.id === id) ? 'update' : 'install', id, '--scope', 'user');
}

function installConfig(prior) {
  const { values: v } = parseArgs({ args, options: {
    vault: { type: 'string' }, only: { type: 'string' }, from: { type: 'string' },
    antigravity: { type: 'boolean' }, claude: { type: 'boolean' }, manual: { type: 'boolean' },
  } });
  const only = v.only ?? prior?.only ?? 'vault';
  if (!['skills','vault','both'].includes(only)) throw new Error('Use --only skills, vault or both');
  const vault = only === 'skills' ? null : path.resolve(v.vault ?? prior?.vault ?? path.join(home, 'vaults', 'vault'));
  if (prior && prior.vault && vault !== prior.vault) throw new Error('Keep the existing vault path when reinstalling');
  if (prior && prior.only !== only && only !== 'both') throw new Error('Reinstall with --only both to add a collection');
  if (vault && !fs.existsSync(vault)) {
    fs.mkdirSync(path.dirname(vault), { recursive: true });
    run('git', 'clone', '--depth', '1', '--branch', 'main', repo('obsidian-vault'), vault);
  }
  if (vault && (!fs.existsSync(path.join(vault, 'vault.config.json')) ||
      !read(path.join(vault, 'hooks', 'live.mjs')).includes('installedCopy')))
    throw new Error('Choose an existing vault supporting managed updates or a new folder');
  return { only, vault, claude: v.claude ?? prior?.claude ?? false,
    antigravity: v.antigravity ?? prior?.antigravity ?? false, from: v.from && path.resolve(v.from) };
}

function sync(before) {
  const installing = command === 'install';
  const config = installing ? installConfig(before?.config) : before.config;
  const migrate = [];
  if (installing && config.from) migrate.push(path.join(config.from, 'skills'));
  if (installing && config.vault) migrate.push(path.join(config.vault, '.claude', 'skills'));
  delete config.from;
  const next = { config, roots: [] };
  for (const [key, name] of [['skills','osaskills'], ['vault','obsidian-vault']]) {
    if (config.only !== 'both' && key !== config.only) continue;
    next[key] = stage(root, name, repo(name));
    next.roots.push(key === 'skills' ? path.join(next[key].dir, 'skills') : prepareVault(config.vault, next[key]));
  }
  const changed = ['skills','vault'].filter(k => before?.[k]?.sha !== next[k]?.sha);
  if (!installing && !changed.length) return;
  if (before && before.config.only !== config.only) before.previous = undefined;
  if (config.claude) {
    for (const key of installing ? ['vault','skills'] : changed)
      if (next[key]) claude(key === 'vault' ? 'obsidian-vault' : 'osaskills');
  }
  next.previous = before && changed.length && before.config.only === config.only ? { ...before, previous: undefined } : before?.previous;
  activate(home, state, before, next, migrate);
  if (installing) {
    for (const file of ['activate.mjs','releases.mjs','schedule.mjs','runner.mjs'])
      write(path.join(root, file), read(path.join(import.meta.dirname, file)));
    if (!args.includes('--manual')) schedule(root);
    if (config.vault) console.log('Vault directory:', config.vault);
    console.log('Installed. Open a new session. Status: node "' + path.join(root, 'runner.mjs') + '" status');
  }
}

function main() {
  const before = fs.existsSync(state) ? JSON.parse(read(state)) : null;
  if (!before && command !== 'install') throw new Error('Run install first');
  if (command === 'status') return console.log(JSON.stringify(before, null, 2), fs.existsSync(failure) ? read(failure) : '');
  if (command === 'stop') return unschedule(root);
  if (command === 'rollback') {
    if (!before.previous) throw new Error('No previous release');
    activate(home, state, before, { ...before.previous, paused: true, previous: { ...before, previous: undefined } });
    return;
  }
  if (command === 'resume') { before.paused = false; write(state, JSON.stringify(before)); }
  else if (command === 'update' && before.paused) return;
  else if (!['install','update'].includes(command)) throw new Error('Use install, status, update, rollback, resume or stop');
  sync(before);
  fs.rmSync(failure, { force: true });
}

if (command === 'native') {
  const { installNative } = await import('./native.mjs');
  installNative(args, run);
  console.log('Review plugin hooks in Codex /hooks. Enable marketplace auto-update in Claude /plugin if installed.');
  process.exit(0);
}

fs.mkdirSync(root, { recursive: true });
if (fs.existsSync(lock) && Date.now() - fs.statSync(lock).mtimeMs > 1800000) fs.unlinkSync(lock);
try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); }
catch (error) { if (error.code === 'EEXIST' && command === 'update') process.exit(0); throw error; }
try { main(); }
catch (error) {
  process.exitCode = 1;
  console.error(error.message);
  if (command === 'update' && !fs.existsSync(failure)) {
    write(failure, error.message);
    notify('Update failed. See ' + failure);
  }
} finally { fs.unlinkSync(lock); }
