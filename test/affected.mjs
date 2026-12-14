// Runs the test files a change can reach, or all of them.
//   node test/affected.mjs           the test files that depend on a file changed since each last ran, refreshing their rows
//   node test/affected.mjs --list    print that selection and why, without running it
//   node test/affected.mjs --all     every test file, refreshing the whole map
//   node test/affected.mjs --every   every test file, without recording, leaving the map
// In each, a test file that fails is run once more on its own (see withRetry), and the files run slowest first, by the
// times the map holds, so the longest one doesn't start last. A file that takes more than a share of the run runs as
// several processes at once, each taking some of its tests (see shardsOf), so no one file outlasts the rest.
// The map holds a row per test file: what each of its processes read, listed or checked the existence of in the
// checkout, as test/reads.mjs records it (a fixture vault's tools/ counts as the checkout's tools/), with the file's
// hash, the folder's names, or whether the path existed. A test file runs when any of those differs now, when it has no
// row, or when it failed last time, since a failed run may stop before reading all it depends on. A code file no row
// holds may still be read by a process the recorder can't reach (sh running a git hook), so one that changes runs every
// test file, unless it is JavaScript, which only node runs, where the recorder sees it, or Markdown, which no code runs.
// Hashes ignore line endings, since a worktree checks files out with CRLF. Rows are written after each run but --every,
// so the map follows every commit's selection. A worktree starts from the main checkout's map and then keeps its own in
// its .state/, so its runs never mark main's files as tested.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = path.join(import.meta.dirname, '..');
const RECORDER = path.join(import.meta.dirname, 'reads.mjs');
const SHARDER = path.join(import.meta.dirname, 'shard.mjs');
// A worktree starts from the main checkout's map and keeps its own after its first run, since a branch's rows record
// that branch's files, and a shared map would rerun what the other branch changed on every commit in each.
function mainRoot() {
  try {
    const gitdir = /^gitdir: (.+)$/m.exec(fs.readFileSync(path.join(ROOT, '.git'), 'utf8'))[1].trim();
    const common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim());
    return path.dirname(common);
  } catch {
    return ROOT;
  }
}
const MAP = path.join(ROOT, '.state', 'test-rows.json');
const SEED = fs.existsSync(MAP) ? MAP : path.join(mainRoot(), '.state', 'test-rows.json');
const MAP_VERSION = 3;
const TOPS = ['tools', 'test', 'hooks', 'mcp', 'agents', 'bench', '.githooks', '.claude-plugin'];
// The bench's answers and sets are data no test reads, and the perf group runs outside the default run.
const SKIP = /^(bench\/(runs|sets)|test\/perf)\//;
const UNRUN = /\.([cm]?js|md)$/;

const { values: opts } = parseArgs({ options: { all: { type: 'boolean' }, every: { type: 'boolean' }, list: { type: 'boolean' }, concurrency: { type: 'string' } } });
const conc = Number(opts.concurrency) || Math.max(1, os.availableParallelism() - 1);
const tests = fs.readdirSync(path.join(ROOT, 'test')).filter(f => f.endsWith('.test.mjs')).sort();

function codeFiles() {
  const out = [];
  for (const top of TOPS) {
    if (!fs.existsSync(path.join(ROOT, top))) continue;
    for (const e of fs.readdirSync(path.join(ROOT, top), { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      const rel = path.relative(ROOT, path.join(e.parentPath, e.name)).replaceAll('\\', '/');
      if (!SKIP.test(rel)) out.push(rel);
    }
  }
  return [...out, ...['.oxlintrc.json', 'setup.mjs'].filter(f => fs.existsSync(path.join(ROOT, f)))];
}
const sha1 = s => crypto.createHash('sha1').update(s, 'latin1').digest('hex');
const at = rel => path.join(ROOT, rel);

// A dependency's state now, by key: r:<file> its hash, l:<folder> its names, L:<folder> the names under it, e:<path>
// whether it is a file or a folder. Each is read once per run.
const states = new Map();
function stateOf(key) {
  if (states.has(key)) return states.get(key);
  const [kind, rel] = [key[0], key.slice(2)];
  let s;
  try {
    const st = fs.statSync(at(rel));
    if (kind === 'e') s = st.isDirectory() ? 'dir' : 'file';
    else if (kind === 'r') s = st.isDirectory() ? 'dir' : sha1(fs.readFileSync(at(rel), 'latin1').replaceAll('\r\n', '\n'));
    else if (!st.isDirectory()) s = 'file';
    else s = sha1(fs.readdirSync(at(rel), { recursive: kind === 'L' }).map(n => String(n).replaceAll('\\', '/')).sort().join('\n'));
  } catch {
    s = '-';
  }
  states.set(key, s);
  return s;
}

// A recorded path as the checkout's relative path, or null for one outside it: a fixture vault's tools/ and .live/<tree>/
// hold copies of tools/, and the checkout's own git and state folders are no test's input.
const rootKey = ROOT.replaceAll('\\', '/').toLowerCase();
function repoRel(abs) {
  const p = abs.replaceAll('\\', '/');
  if (p.toLowerCase().startsWith(`${rootKey}/`) || p.toLowerCase() === rootKey) {
    const rel = p.slice(rootKey.length + 1) || '.';
    return /^(\.git|\.state|node_modules)(\/|$)/.test(rel) ? null : rel;
  }
  const live = /\/\.live\/[^/]+(\/.*)?$/.exec(p);
  if (live) return `tools${live[1] ?? ''}`;
  const i = p.lastIndexOf('/tools/');
  if (i >= 0) return `tools/${p.slice(i + '/tools/'.length)}`;
  return p.endsWith('/tools') ? 'tools' : null;
}

function readMap() {
  try {
    const map = JSON.parse(fs.readFileSync(SEED, 'utf8'));
    if (map.version === MAP_VERSION && map.tests && typeof map.tests === 'object') return map;
  } catch {}
  return null;
}

// A file whose last run took more than a third of a process's share of this run goes as shards, test/shard.mjs, each a
// process with every nth of its top-level tests. Each shard loads the file and its fixture again, so a short file stays
// whole, and past four shards that cost outweighs the time saved.
const SHARD_MS = 20e3;
const MAX_SHARDS = 4;
function shardsOf(files, ms) {
  const share = Math.max(SHARD_MS, files.reduce((sum, t) => sum + (ms[t] ?? 0), 0) / (conc * 3));
  return Object.fromEntries(files.map(t => [t, Math.min(MAX_SHARDS, Math.max(1, Math.ceil((ms[t] ?? 0) / share)))]));
}

// A file's result joins its shards': it passes when they all do, its time is theirs added up, which shardsOf reads next
// run, and its tests and what they read are theirs together.
function runFiles(files, { record, ms = {}, shards = shardsOf(files, ms) }) {
  const base = record ? fs.mkdtempSync(path.join(os.tmpdir(), 'vault-reads-')) : null;
  const queue = files.flatMap(t => Array.from({ length: shards[t] }, (_, i) => ({ t, i, n: shards[t] })))
    .sort((a, b) => (ms[b.t] ?? Infinity) / b.n - (ms[a.t] ?? Infinity) / a.n);
  const results = {};
  const one = () => new Promise(resolve => {
    const job = queue.shift();
    if (!job) return resolve(false);
    const { t, i, n } = job;
    const dir = base && path.join(base, t);
    if (dir) fs.mkdirSync(dir, { recursive: true });
    const env = { ...process.env, ...(dir && { VAULT_TEST_READS: dir }), ...(n > 1 && { VAULT_TEST_SHARD: `${i}/${n}` }) };
    const imports = [dir && RECORDER, n > 1 && SHARDER].filter(Boolean).map(file => `--import=${pathToFileURL(file)}`);
    if (imports.length) env.NODE_OPTIONS = [process.env.NODE_OPTIONS, ...imports].filter(Boolean).join(' ');
    const started = performance.now();
    const child = spawn(process.execPath, ['--test', '--test-reporter=spec', `test/${t}`], { cwd: ROOT, env, windowsHide: true });
    let log = '';
    child.stdout.on('data', d => { log += d; });
    child.stderr.on('data', d => { log += d; });
    child.on('close', code => {
      const r = results[t] ??= { ok: true, ms: 0, tests: 0, shards: n, left: n, deps: new Set([`r:test/${t}`]), log: '' };
      r.ok &&= code === 0;
      r.ms += Math.round(performance.now() - started);
      r.tests += Number(/^ℹ tests (\d+)/m.exec(log)?.[1] ?? 0);
      r.log += n > 1 ? `--- shard ${i + 1} of ${n} ---\n${log}` : log;
      if (--r.left) return resolve(true);
      for (const f of dir ? fs.readdirSync(dir) : []) {
        for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
          const [kind, p] = line.split('\t');
          const rel = p && repoRel(p);
          if (rel) r.deps.add(`${kind}:${rel}`);
        }
      }
      if (dir) fs.rmSync(dir, { recursive: true, force: true });
      r.deps = [...r.deps];
      delete r.left;
      process.stdout.write(r.ok ? '.' : 'F');
      resolve(true);
    });
  });
  return Promise.all(Array.from({ length: conc }, async () => { while (await one()); })).then(() => {
    if (base) fs.rmSync(base, { recursive: true, force: true });
    return results;
  });
}

// Several suites at once on one machine (parallel sessions, each with its own worktree) push the timed tests past their
// budgets, so a file that fails in the parallel pass runs once more on its own, and that result stands. Its first
// failure is kept in the log, so a flake stays visible.
async function withRetry(files, opts) {
  const results = await runFiles(files, opts);
  for (const [t, r] of Object.entries(results).filter(([, r]) => !r.ok)) {
    const again = (await runFiles([t], { ...opts, shards: { [t]: r.shards } }))[t];
    results[t] = { ...again, retried: true, log: `${r.log}\n--- on its own ---\n${again.log}` };
  }
  return results;
}

function report(results) {
  const failed = Object.entries(results).filter(([, r]) => !r.ok);
  for (const [t, r] of failed) process.stdout.write(`\n\n${t} failed:\n${r.log}`);
  const flaky = Object.entries(results).filter(([, r]) => r.ok && r.retried);
  for (const [t, r] of flaky) process.stdout.write(`\n\n${t} failed, then passed on its own:\n${r.log.split('\n--- on its own ---\n')[0]}`);
  if (flaky.length) process.stdout.write(`\npassed only on a rerun on its own: ${flaky.map(([t]) => t).join(', ')}`);
  return failed;
}

// Writes the rows of the files that ran, at the states their dependencies are in now. A row depending on a path changed
// since the run began would record the new state with what the old one did, so it keeps its old row and runs again.
function writeRows(results, began) {
  const map = readMap() ?? { version: MAP_VERSION, tests: {} };
  const touched = rel => { try { return fs.statSync(at(rel)).mtimeMs >= began; } catch { return false; } };
  let kept = 0;
  for (const [t, r] of Object.entries(results)) {
    if (r.deps.some(k => touched(k.slice(2)))) { kept++; continue; }
    map.tests[t] = { ms: r.ms, ...(r.ok ? {} : { failed: true }), deps: Object.fromEntries(r.deps.sort().map(k => [k, stateOf(k)])) };
  }
  for (const t of Object.keys(map.tests)) if (!tests.includes(t)) delete map.tests[t];
  const read = new Set(Object.values(map.tests).flatMap(r => Object.keys(r.deps)).filter(k => k.startsWith('r:')).map(k => k.slice(2)));
  map.loose = Object.fromEntries(codeFiles().filter(f => !read.has(f) && !touched(f)).map(f => [f, stateOf(`r:${f}`)]));
  // Another run may hold the file open on Windows; its rows are only a cache, so a failed write costs a wider selection
  // next time, not this run's result.
  try {
    fs.mkdirSync(path.dirname(MAP), { recursive: true });
    const tmp = `${MAP}.${process.pid}`;
    fs.writeFileSync(tmp, `${JSON.stringify(map)}\n`);
    fs.renameSync(tmp, MAP);
  } catch (e) {
    return `; the map was not written: ${e.message}`;
  }
  return kept ? `; ${kept} row(s) kept, since a file they depend on changed during the run` : '';
}

function select(map) {
  if (!map) return { files: tests, why: 'no test map of this version yet, so every test runs and makes one' };
  const why = new Map();
  for (const t of tests) {
    const row = map.tests[t];
    if (!row) why.set(t, 'new');
    else if (row.failed) why.set(t, 'failed last time');
    else {
      const changed = Object.entries(row.deps ?? {}).filter(([k, s]) => stateOf(k) !== s).map(([k]) => k.slice(2));
      if (changed.length) why.set(t, [...new Set(changed)].join(', '));
    }
  }
  const read = new Set(Object.values(map.tests).flatMap(r => Object.keys(r.deps ?? {})).filter(k => k.startsWith('r:')).map(k => k.slice(2)));
  const loose = codeFiles().filter(f => !UNRUN.test(f) && !read.has(f) && map.loose?.[f] !== stateOf(`r:${f}`));
  if (loose.length) for (const t of tests) if (!why.has(t)) why.set(t, `${loose.join(', ')} (no test reads it)`);
  const files = tests.filter(t => why.has(t));
  const reasons = [...new Set(files.flatMap(t => why.get(t).split(', ')))].slice(0, 8);
  return { files, why: files.length ? `changed: ${reasons.join(', ')}` : 'nothing changed that a test depends on', reasons: why };
}

const slowest = results => Object.entries(results).sort((a, b) => b[1].ms - a[1].ms).slice(0, 5).map(([t, r]) => `${t} ${Math.round(r.ms / 1000)} s`).join(', ');

const map = readMap();
const ms = Object.fromEntries(Object.entries(map?.tests ?? {}).map(([t, r]) => [t, r.ms]));
const { files, why, reasons } = opts.all || opts.every ? { files: tests, why: 'every test file' } : select(map);
console.log(`${files.length}/${tests.length} test files: ${why}`);
if (opts.list) {
  for (const f of files) console.log(`  ${f}${reasons ? `  (${reasons.get(f).slice(0, 120)})` : ''}`);
} else if (files.length) {
  const record = !opts.every;
  const began = Date.now();
  const started = performance.now();
  const results = await withRetry(files, { record, ms });
  const failed = report(results);
  const note = record ? writeRows(results, began) : '';
  const all = Object.values(results);
  const counts = `${all.reduce((sum, r) => sum + r.tests, 0)} tests, ${Math.round(all.reduce((sum, r) => sum + r.ms, 0) / 1000)} s of file time`;
  console.log(`\n${files.length - failed.length}/${files.length} passed in ${Math.round((performance.now() - started) / 1000)} s (${counts})${failed.length ? `; failed: ${failed.map(([t]) => t).join(', ')}` : ''}${note}`);
  if (files.length > 10) console.log(`slowest: ${slowest(results)}`);
  process.exitCode = failed.length ? 1 : 0;
}
