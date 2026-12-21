import fs from 'node:fs';
import path from 'node:path';

const exists = p => fs.lstatSync(p, { throwIfNoEntry: false });
const read = p => fs.readFileSync(p, 'utf8');
const link = (src, dest) => fs.symlinkSync(src, dest, process.platform === 'win32' ? 'junction' : 'dir');

export function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const next = file + '.tmp-' + process.pid;
  fs.writeFileSync(next, data, { flag: 'wx', mode: 0o600 });
  try { fs.renameSync(next, file); }
  finally { fs.rmSync(next, { force: true }); }
}

export function prepareVault(vault, release) {
  const { dir, sha } = release;
  const parent = path.join(vault, '.live', 'installed');
  const dest = path.join(parent, sha);
  if (!exists(dest)) {
    fs.mkdirSync(parent, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(parent, '.new-'));
    try {
      fs.cpSync(path.join(dir, 'tools'), tmp, { recursive: true });
      fs.cpSync(path.join(dir, '.claude', 'skills'), path.join(tmp, '.claude', 'skills'), { recursive: true });
      fs.writeFileSync(path.join(tmp, '.tree'), sha + '\n');
      fs.renameSync(tmp, dest);
    } finally { fs.rmSync(tmp, { force: true, recursive: true }); }
  }
  if (read(path.join(dest, '.tree')).trim() !== sha || !exists(path.join(dest, 'search.mjs')))
    throw new Error('Invalid installed vault snapshot');
  return path.join(dest, '.claude', 'skills');
}

function inventory(roots) {
  const result = new Map();
  for (const root of roots) {
    for (const item of fs.readdirSync(root, { withFileTypes: true })) {
      if (!item.isDirectory() || item.name.startsWith('.')) continue;
      const dir = path.join(root, item.name);
      if (!exists(path.join(dir, 'SKILL.md'))) continue;
      if (result.has(item.name)) throw new Error('Duplicate skill: ' + item.name);
      result.set(item.name, dir);
    }
  }
  return result;
}

export function activate(home, stateFile, previous, next, migrate = []) {
  const target = path.join(home, '.agents', 'skills');
  const old = inventory(previous?.roots ?? []);
  const desired = inventory(next.config.nativeCodex ? [] : next.roots);
  const changes = [];
  for (const name of new Set([...old.keys(), ...desired.keys()])) {
    const file = path.join(target, name);
    const info = exists(file);
    const before = info?.isSymbolicLink() ? path.resolve(target, fs.readlinkSync(file)) : null;
    const after = desired.get(name);
    if (info && (!before || (before !== old.get(name) && before !== after &&
      !migrate.some(root => before === path.join(root, name))))) {
      throw new Error('Unmanaged skill at ' + file);
    }
    if (before !== after) changes.push({ file, before, after });
  }
  const undo = [];
  function replace(file, data) {
    const before = exists(file) ? read(file) : null;
    if (data === before) return;
    write(file, data);
    undo.push(() => before === null ? fs.unlinkSync(file) : write(file, before));
  }
  try {
    fs.mkdirSync(target, { recursive: true });
    for (const { file, before, after } of changes) {
      if (before) fs.unlinkSync(file);
      undo.push(() => { if (before) link(before, file); });
      if (after) {
        link(after, file);
        undo.push(() => fs.unlinkSync(file));
      }
    }
    if (next.config.antigravity) {
      const file = path.join(home, '.gemini', 'config', 'skills.json');
      const settings = exists(file) ? JSON.parse(read(file)) : {};
      const owned = new Set([...migrate, ...previous?.roots ?? [], ...next.roots]);
      settings.entries = (settings.entries ?? []).filter(e => !owned.has(e.path));
      settings.entries.push(...next.roots.map(p => ({ path: p })));
      replace(file, JSON.stringify(settings, null, 2) + '\n');
    }
    if (next.vault) replace(path.join(next.config.vault, '.live', 'managed'), next.vault.sha + '\n');
    replace(stateFile, JSON.stringify(next, null, 2) + '\n');
  } catch (error) {
    for (const revert of undo.reverse()) revert();
    throw error;
  }
}
