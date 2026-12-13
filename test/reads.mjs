// Preloaded into every process and worker of a test file's run by test/affected.mjs (NODE_OPTIONS --import, with
// VAULT_TEST_READS naming a folder): records each module the process loads and each path it reads, copies, lists or
// checks the existence of, so the runner knows every file a test file depends on, including fixtures whose names it
// builds at run time and folders it scans. Each new path is appended to the process's record within the event loop turn
// that met it, so a process killed early still leaves what it read.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { threadId } from 'node:worker_threads';

const dir = process.env.VAULT_TEST_READS;
if (dir) {
  const self = `--import=${import.meta.url}`;
  // r: read, loaded or copied, l: listed, L: listed with its subfolders, e: existence or type checked.
  const seen = { r: new Set(), l: new Set(), L: new Set(), e: new Set() };
  const file = path.join(dir, `${process.pid}-${threadId}.txt`);
  const { appendFileSync, readdirSync, statSync } = fs;
  let pending = [];
  const flush = () => {
    if (!pending.length) return;
    const lines = pending.join('');
    pending = [];
    try { appendFileSync(file, lines); } catch {}
  };
  process.on('exit', flush);

  // lint's code check (lintCode in tools/lib/lint.mjs) reads every file in tools/, which would tie every test that lints
  // a fixture vault to all of tools/; the pre-commit hook lints the checkout's own tools/ on every commit, so those reads
  // are left out. So is all the fixture's keepTools does, which lists and checks a finished vault's tools/ to hand it to
  // the next vault, a step no test's outcome depends on. The stack is read only for a path not yet recorded, and only as
  // deep as the call's caller.
  const leftOut = kind => {
    const limit = Error.stackTraceLimit;
    Error.stackTraceLimit = 4;
    const stack = new Error().stack;
    Error.stackTraceLimit = limit;
    return stack.includes('at keepTools ') || (kind === 'r' && stack.includes('at lintCode '));
  };
  const pathOf = p => {
    if (typeof p === 'string') return path.resolve(p.startsWith('file:') ? fileURLToPath(p) : p);
    if (p instanceof URL) return path.resolve(fileURLToPath(p));
    if (Buffer.isBuffer(p)) return path.resolve(p.toString());
    return null;
  };
  const note = (kind, p) => {
    const s = pathOf(p);
    if (s === null || seen[kind].has(s) || leftOut(kind)) return;
    seen[kind].add(s);
    if (!pending.length) setImmediate(flush).unref?.();
    pending.push(`${kind}\t${s}\n`);
  };
  note('r', import.meta.url);

  // A copy of tools/ is read where the copy is (a fixture vault's tools/, .live/<tree>/), which the runner maps back to
  // tools/, so copying it ties a test to nothing. Any other copy reads what it copies, every file of a folder.
  const copied = src => {
    const s = pathOf(src);
    if (s === null || /[\\/]tools([\\/]|$)/.test(s)) return;
    let isDir = false;
    try { isDir = statSync(s).isDirectory(); } catch {}
    if (!isDir) return note('r', s);
    note('L', s);
    for (const e of readdirSync(s, { recursive: true, withFileTypes: true })) if (e.isFile()) note('r', path.join(e.parentPath, e.name));
  };

  // fs calls its own wrapped functions (readFileSync opens through openSync, cpSync stats every file), and only the outer
  // call says who read.
  let inside = 0;
  const wrap = (obj, name, kind) => {
    const orig = obj[name];
    if (typeof orig !== 'function') return;
    const wrapped = { [name](p, ...rest) {
      if (inside) return orig.call(this, p, ...rest);
      const k = kind(rest);
      if (k === 'copy') copied(p);
      else if (k) note(k, p);
      inside++;
      try { return orig.call(this, p, ...rest); } finally { inside--; }
    } }[name];
    // fs.exists carries its own promisified form, and callers may read a function's length.
    Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(orig));
    obj[name] = wrapped;
  };
  const recursive = o => typeof o === 'object' && o !== null && Boolean(o.recursive);
  // Flags that only read: none given (or the callback in their place), an r flag, or a number whose access mode is
  // read-only.
  const reads = f => f === undefined || f === null || typeof f === 'function' || (typeof f === 'number' ? (f & 3) === 0 : String(f).startsWith('r'));
  const read = () => 'r';
  const exist = () => 'e';
  const copy = () => 'copy';
  const list = rest => (recursive(rest[0]) ? 'L' : 'l');
  const open = rest => (reads(rest[0]) ? 'r' : null);
  for (const name of ['readFileSync', 'readFile', 'createReadStream']) wrap(fs, name, read);
  for (const name of ['openSync', 'open']) wrap(fs, name, open);
  for (const name of ['readdirSync', 'readdir', 'opendirSync', 'opendir']) wrap(fs, name, list);
  for (const name of ['existsSync', 'exists', 'statSync', 'stat', 'lstatSync', 'lstat', 'accessSync', 'access']) wrap(fs, name, exist);
  for (const name of ['copyFileSync', 'copyFile', 'cpSync', 'cp']) wrap(fs, name, copy);
  wrap(fs.promises, 'readFile', read);
  wrap(fs.promises, 'open', open);
  for (const name of ['readdir', 'opendir']) wrap(fs.promises, name, list);
  for (const name of ['stat', 'lstat', 'access']) wrap(fs.promises, name, exist);
  for (const name of ['copyFile', 'cp']) wrap(fs.promises, name, copy);

  // A test may give a child its own NODE_OPTIONS (a preload of its own), which would leave the child unrecorded.
  const withSelf = env => {
    if (!env || typeof env !== 'object') return env;
    const opts = env.NODE_OPTIONS ?? '';
    return opts.includes(self) && env.VAULT_TEST_READS ? env : { ...env, VAULT_TEST_READS: dir, NODE_OPTIONS: `${self} ${opts}`.trim() };
  };
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) {
    const orig = childProcess[name];
    childProcess[name] = { [name](...args) {
      const i = args.findIndex((a, j) => j > 0 && typeof a === 'object' && a !== null && !Array.isArray(a));
      if (i > 0 && args[i].env) args[i] = { ...args[i], env: withSelf(args[i].env) };
      return orig.apply(this, args);
    } }[name];
    Object.defineProperties(childProcess[name], Object.getOwnPropertyDescriptors(orig));
  }
  module.syncBuiltinESMExports();
  module.registerHooks({
    load(url, context, next) {
      if (url.startsWith('file:')) note('r', url);
      return next(url, context);
    },
  });
}
