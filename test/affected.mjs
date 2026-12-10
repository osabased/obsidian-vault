// Runs the test files a change can reach, or all of them while recording what each reaches.
//   node test/affected.mjs           the test files whose processes loaded a file changed since the map was made
//   node test/affected.mjs --list    print that selection and why, without running it
//   node test/affected.mjs --all     every test file, each with NODE_V8_COVERAGE, rewriting the map
//   node test/affected.mjs --every   every test file, without coverage, leaving the map; the pre-commit hook runs this
// In each, a test file that fails is run once more on its own (see withRetry).
// The map records, per test file, every source file any of its processes loaded (child processes inherit the coverage
// variable, so the tool scripts a test spawns count), and the hash of each source file when the map was made. A file
// whose hash differs, or that the map has no hash for, is changed. Coverage sees only JavaScript a process loaded, so a
// changed file under the code paths that no test loaded (a prompt template, an agent, the pre-commit hook) runs
// everything, as does a missing or unreadable map. A test file that failed while the map was made may have stopped
// before loading all it reaches, so it runs on every selection until a later map records it passing. The pre-commit
// hook runs --every, which slows a session start by 15 to 25% and a full run from about 220 s
// to about 240 s, so the map is as fresh as the last --all; an older map selects more, never less.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

const ROOT = path.join(import.meta.dirname, '..');
// A worktree has no .state/ of its own, so it reads the main checkout's map: the hashes still decide what changed.
function mainRoot() {
  try {
    const gitdir = /^gitdir: (.+)$/m.exec(fs.readFileSync(path.join(ROOT, '.git'), 'utf8'))[1].trim();
    const common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim());
    return path.dirname(common);
  } catch {
    return ROOT;
  }
}
const OWN_MAP = path.join(ROOT, '.state', 'test-map.json');
const MAP = fs.existsSync(OWN_MAP) ? OWN_MAP : path.join(mainRoot(), '.state', 'test-map.json');
// The paths whose change makes the pre-commit hook run the tests.
const CODE = /^((tools|test|hooks|mcp|agents|bench|\.githooks|\.claude-plugin)\/|\.oxlintrc\.json$|setup\.mjs$)/;
// The bench's answers and sets are data no test reads, and the perf group runs outside the default run.
const SKIP = /^(bench\/(runs|sets)|test\/perf)\//;

const { values: opts } = parseArgs({ options: { all: { type: 'boolean' }, every: { type: 'boolean' }, list: { type: 'boolean' }, concurrency: { type: 'string' } } });
const conc = Number(opts.concurrency) || Math.max(1, os.availableParallelism() - 1);
const tests = fs.readdirSync(path.join(ROOT, 'test')).filter(f => f.endsWith('.test.mjs')).sort();

function codeFiles() {
  const out = [];
  for (const top of ['tools', 'test', 'hooks', 'mcp', 'agents', 'bench', '.githooks', '.claude-plugin']) {
    if (!fs.existsSync(path.join(ROOT, top))) continue;
    for (const e of fs.readdirSync(path.join(ROOT, top), { recursive: true, withFileTypes: true })) {
      if (!e.isFile()) continue;
      const rel = path.relative(ROOT, path.join(e.parentPath, e.name)).replaceAll('\\', '/');
      if (!SKIP.test(rel)) out.push(rel);
    }
  }
  return [...out, ...['.oxlintrc.json', 'setup.mjs'].filter(f => fs.existsSync(path.join(ROOT, f)))];
}
const hashes = () => Object.fromEntries(codeFiles().map(f => [f, crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, f))).digest('hex')]));

// A loaded file's path under the repo: fixture vaults hard-link tools/ into a temp folder, and .live/<tree>/ is a copy
// of tools/.
function repoRel(url) {
  if (!url.startsWith('file:')) return null;
  const p = decodeURIComponent(url.replace(/^file:\/\/\/?/, '')).replaceAll('\\', '/');
  const live = /\/\.live\/[^/]+\/(.*)$/.exec(p);
  if (live) return `tools/${live[1]}`;
  for (const top of ['tools', 'bench', 'mcp', 'hooks', 'test']) {
    const i = p.lastIndexOf(`/${top}/`);
    if (i >= 0) return `${top}/${p.slice(i + top.length + 2)}`;
  }
  return p.endsWith('/setup.mjs') ? 'setup.mjs' : null;
}

function runFiles(files, { coverage }) {
  const cov = coverage ? fs.mkdtempSync(path.join(os.tmpdir(), 'vault-cov-')) : null;
  const results = {};
  let next = 0;
  const one = () => new Promise(resolve => {
    if (next >= files.length) return resolve(false);
    const t = files[next++];
    const dir = cov && path.join(cov, t);
    const started = performance.now();
    const child = spawn(process.execPath, ['--test', '--test-reporter=spec', `test/${t}`], { cwd: ROOT, env: dir ? { ...process.env, NODE_V8_COVERAGE: dir } : process.env, windowsHide: true });
    let log = '';
    child.stdout.on('data', d => { log += d; });
    child.stderr.on('data', d => { log += d; });
    child.on('close', code => {
      const loaded = new Set();
      for (const f of dir && fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
        try {
          for (const r of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).result) { const k = repoRel(r.url); if (k) loaded.add(k); }
        } catch {}
      }
      results[t] = { ok: code === 0, ms: Math.round(performance.now() - started), loaded: [...loaded].sort(), log };
      process.stdout.write(code === 0 ? '.' : 'F');
      resolve(true);
    });
  });
  return Promise.all(Array.from({ length: conc }, async () => { while (await one()); })).then(() => {
    if (cov) fs.rmSync(cov, { recursive: true, force: true });
    return results;
  });
}

// Several suites at once on one machine (parallel sessions, each with its own worktree) push the timed tests past their
// budgets, so a file that fails in the parallel pass runs once more on its own, and that result stands. Its first
// failure is kept in the log, so a flake stays visible.
async function withRetry(files, opts) {
  const results = await runFiles(files, opts);
  for (const [t, r] of Object.entries(results).filter(([, r]) => !r.ok)) {
    const again = (await runFiles([t], opts))[t];
    results[t] = { ...again, retried: true, log: `${r.log}\n--- on its own ---\n${again.log}` };
  }
  return results;
}

function report(results) {
  const failed = Object.entries(results).filter(([, r]) => !r.ok);
  for (const [t, r] of failed) process.stdout.write(`\n\n${t} failed:\n${r.log}`);
  const flaky = Object.entries(results).filter(([, r]) => r.ok && r.retried).map(([t]) => t);
  if (flaky.length) process.stdout.write(`\npassed only on a rerun on its own: ${flaky.join(', ')}`);
  return failed;
}

function select() {
  let map = null;
  try { map = JSON.parse(fs.readFileSync(MAP, 'utf8')); } catch {}
  if (!map?.tests || !map.hashes) return { files: tests, why: 'no test map yet; node test/affected.mjs --all makes one' };
  const now = hashes();
  const changed = Object.keys(now).filter(f => map.hashes[f] !== now[f]).filter(f => CODE.test(f));
  const gone = Object.keys(map.hashes).filter(f => !(f in now));
  if (!changed.length && !gone.length) return { files: tests.filter(t => map.tests[t]?.always), why: 'nothing changed since the map was made' };
  const unseen = [...changed, ...gone].filter(f => !/^test\/[^/]+\.test\.mjs$/.test(f) && !Object.values(map.tests).some(e => e.loaded.includes(f)));
  if (unseen.length) return { files: tests, why: `no test loaded ${unseen.join(', ')}, so every test runs` };
  const newTests = tests.filter(t => !map.tests[t] || map.tests[t].always);
  const files = tests.filter(t => newTests.includes(t) || [...changed, ...gone].some(c => c === `test/${t}` || map.tests[t]?.loaded.includes(c)));
  return { files, why: `changed: ${[...changed, ...gone].join(', ')}` };
}

if (opts.all) {
  const before = hashes();
  const started = performance.now();
  const results = await withRetry(tests, { coverage: true });
  const failed = report(results);
  // A file edited during the run would be recorded at its new hash with what its old version loaded, so the map is
  // written only when nothing changed under it.
  const after = hashes();
  const moved = Object.keys({ ...before, ...after }).filter(f => before[f] !== after[f]);
  if (!moved.length) {
    fs.mkdirSync(path.dirname(MAP), { recursive: true });
    fs.writeFileSync(MAP, `${JSON.stringify({ hashes: after, tests: Object.fromEntries(Object.entries(results).map(([t, r]) => [t, { ms: r.ms, loaded: r.loaded, ...(r.ok ? {} : { always: true }) }])) })}\n`);
  }
  const mapNote = moved.length ? `; the map was kept, since ${moved.join(', ')} changed during the run` : failed.length ? '; map written, with the failed files set to run on every selection' : '; map written';
  console.log(`\n${tests.length - failed.length}/${tests.length} test files passed in ${Math.round((performance.now() - started) / 1000)} s${failed.length ? `; failed: ${failed.map(([t]) => t).join(', ')}` : ''}${mapNote}`);
  process.exitCode = failed.length ? 1 : 0;
} else {
  const { files, why } = opts.every ? { files: tests, why: 'every test file' } : select();
  console.log(`${files.length}/${tests.length} test files: ${why}`);
  if (opts.list) {
    for (const f of files) console.log(`  ${f}`);
  } else if (files.length) {
    const failed = report(await withRetry(files, { coverage: false }));
    console.log(`\n${files.length - failed.length}/${files.length} passed${failed.length ? `; failed: ${failed.map(([t]) => t).join(', ')}` : ''}`);
    process.exitCode = failed.length ? 1 : 0;
  }
}
