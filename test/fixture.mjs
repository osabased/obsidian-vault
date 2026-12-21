import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { runInWorker } from './inproc.mjs';

const TOOLS = path.resolve(import.meta.dirname, '..', 'tools');
// v.run runs a tool in a worker thread of the test process, a fraction of a node process's cost, but spawns it under
// VAULT_TEST_SPAWN=1 and where a worker would differ from a process: a deadline to kill it at, a preload or time zone of the test's
// own, and index-watch.mjs, which takes its role from isMainThread.
const spawnAll = () => process.env.VAULT_TEST_SPAWN === '1';
const inWorker = (file, env, timeout) => !spawnAll() && timeout === undefined && !['NODE_OPTIONS', 'TZ'].some(k => Object.hasOwn(env, k)) && !/(^|[\\/])index-watch\.mjs$/.test(file);
const FAKE_TREE = 'f'.repeat(40);

// A note sits in its domain's folder for its topic, so a fixture note written anywhere else is a mistake in the test,
// unless the test is about such a note and says so with misplaced. Gives the path it belongs at, or null.
export function misplacedAt(rel, text) {
  const m = rel.match(/^wiki\/([^/]+)\/([^/]+)\/([^/]+)\.md$/);
  const lead = typeof text === 'string' && text.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---/);
  if (!m || !lead || !/^type:[ \t]*['"]?(rule|page)\b/m.test(lead[1])) return null;
  const topic = (lead[1].match(/^topic:[ \t]*(.*)$/m)?.[1] ?? '').trim().replace(/^(['"])(.*)\1$/, '$2').trim().toLowerCase();
  const folder = topic || 'general';
  return m[2] === folder ? null : `wiki/${m[1]}/${folder}/${m[3]}.md`;
}

// Each vault's tools/ is hard links to one copy per test process, since copying the files for every vault was most of a
// parallel suite's file work. v.write gives a vault its own file before writing over a linked one; any other write into a
// vault's tools/ changes every vault's, and the check at exit fails the test file. A finished vault's tools/ that still
// holds just those links moves to the next vault: one rename in place of a link and a removal per file.
let staged;
function stagedTools() {
  if (staged) return staged;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-tools-'));
  fs.cpSync(TOOLS, dir, { recursive: true });
  const entries = fs.readdirSync(dir, { recursive: true, withFileTypes: true });
  const rel = e => path.relative(dir, path.join(e.parentPath, e.name));
  const files = entries.filter(e => e.isFile()).map(rel);
  const stamp = () => files.map(f => { const s = fs.statSync(path.join(dir, f)); return `${f} ${s.size} ${s.mtimeMs}`; });
  const before = stamp();
  const spare = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-tools-spare-'));
  process.on('exit', () => {
    const changed = stamp().filter((line, i) => line !== before[i]).map(line => line.split(' ')[0]);
    for (const d of [dir, spare]) fs.rmSync(d, { recursive: true, force: true });
    if (!changed.length) return;
    process.stderr.write(`a test wrote into a vault's tools/ without v.write, changing every vault's ${changed.join(', ')}\n`);
    process.exitCode = 1;
  });
  staged = { dir, dirs: entries.filter(e => e.isDirectory()).map(rel), files, spare, kept: [] };
  return staged;
}

// A folder's mtime moves when an entry in it is added, removed or renamed, at any clock's grain, once it is set to a time
// long past. Renaming the folder leaves it as it is.
const PINNED = new Date(Date.UTC(2000, 0, 1));

function linkTools(to) {
  const { dir, dirs, files, kept } = stagedTools();
  const ready = kept.pop();
  if (ready) {
    try { return fs.renameSync(ready, to); } catch { fs.rmSync(ready, { recursive: true, force: true }); }
  }
  fs.mkdirSync(to);
  for (const d of dirs) fs.mkdirSync(path.join(to, d));
  for (const f of files) fs.linkSync(path.join(dir, f), path.join(to, f));
  for (const d of [...dirs, '']) fs.utimesSync(path.join(to, d), PINNED, PINNED);
}

// Keeps a finished vault's tools/ for the next vault when it still holds just the links linkTools made. It checks the
// folder once moved out of the vault, where test/reads.mjs ties no test to what it reads.
function keepTools(from) {
  const { dirs, spare, kept } = staged;
  const to = path.join(spare, path.basename(path.dirname(from)));
  try { fs.renameSync(from, to); } catch { return; }
  if ([...dirs, ''].every(d => fs.statSync(path.join(to, d), { throwIfNoEntry: false })?.mtimeMs === PINNED.getTime())) kept.push(to);
  else fs.rmSync(to, { recursive: true, force: true });
}

// The tools find the vault from their own location, so each test runs tools/ inside a vault of its own.
// presets names shapes from PRESETS to add; the test's own domains, local and config merge over theirs. quiet is
// vault.local.json's list of quiet folder globs.
// sources gives the almanac preset's saved sources a url, repo and commit to point at, such as a server from serve() or a
// repository from gitRepo(), in place of hosts that never resolve.
export function makeVault(t, { config = {}, domain = 'glim', topics = ['layout', 'code'], domains = {}, local = {}, quiet, presets = [], under = os.tmpdir(), sources = {} } = {}) {
  const unknown = presets.filter(p => !Object.hasOwn(PRESETS, p));
  if (unknown.length) throw new Error(`no preset ${unknown.join(', ')}; the presets are ${Object.keys(PRESETS).join(', ')}`);
  if (presets.includes('glim') && domain !== 'glim') throw new Error(`the glim preset fills the default domain, so it needs domain 'glim', not '${domain}'`);
  const root = fs.mkdtempSync(path.join(under, 'vault-test-'));
  const folders = [root];
  const newProject = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-project-'));
    folders.push(dir);
    return dir;
  };
  const project = newProject();
  t.after(() => {
    keepTools(path.join(root, 'tools'));
    for (const dir of folders) fs.rmSync(dir, { recursive: true, force: true });
  });
  linkTools(path.join(root, 'tools'));
  const at = (...xs) => path.join(root, ...xs);

  const v = {
    root,
    project,
    projects: { [domain]: project },
    domain,
    at,
    // Hooks skip notes saved within delivery.settleSeconds, so a fixture note is dated back unless a test wants it fresh.
    write(rel, text, { settled = true, saved = settled ? new Date(Date.now() - 3600e3) : null, misplaced = false } = {}) {
      const belongs = misplaced ? null : misplacedAt(rel, text);
      if (belongs) {
        if (process.env.FIXTURE_RECORD) fs.appendFileSync(process.env.FIXTURE_RECORD, `${JSON.stringify({ rel, belongs, stack: new Error().stack })}\n`);
        else throw new Error(`${rel} is a note on another topic: write it at ${belongs}, or pass misplaced: true`);
      }
      const file = at(...rel.split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      if (rel.startsWith('tools/')) fs.rmSync(file, { force: true });
      fs.writeFileSync(file, text);
      if (saved) fs.utimesSync(file, saved, saved);
      return file;
    },
    read: rel => fs.readFileSync(at(...rel.split('/')), 'utf8'),
    exists: rel => fs.existsSync(at(...rel.split('/'))),
    // A copy of tools/ in .live/ that current names, as a commit makes one; a vault with no git gets a made-up tree.
    // A bare copy holds only what the test writes into it.
    makeLive({ tree = FAKE_TREE, bare = false } = {}) {
      if (bare) fs.mkdirSync(at('.live', tree), { recursive: true });
      else fs.cpSync(at('tools'), at('.live', tree), { recursive: true });
      fs.writeFileSync(at('.live', tree, '.tree'), `${tree}\n`);
      fs.writeFileSync(at('.live', 'current'), `${tree}\n`);
      return tree;
    },
    // The path under the vault of rel in the copy current names, or of the copy itself.
    live: (rel = '') => `.live/${fs.readFileSync(at('.live', 'current'), 'utf8').trim()}${rel ? `/${rel}` : ''}`,
    // The command a refusal prints for an agent to run, with the script from this vault's tools/.
    command: (script, ...args) => ['node', `"${at('tools', script).replace(/\\/g, '/')}"`, ...args.map(a => (/\s/.test(a) ? `"${a}"` : a))].join(' '),
    run: (script, args = [], { input, env = {}, cwd = root, timeout } = {}) => runScript(at('tools', ...script.split('/')), args, { input, env, cwd, timeout }),
    // Lets a test run several tools at once. A tool still running at the deadline is killed and resolves with no code.
    runAsync(script, args = [], { input, env = {}, cwd = root, timeout = 60e3 } = {}) {
      return new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [at('tools', ...script.split('/')), ...args], { cwd, env: cleanEnv(env), timeout });
        let stdout = '';
        let stderr = '';
        child.stdout.setEncoding('utf8').on('data', d => { stdout += d; });
        child.stderr.setEncoding('utf8').on('data', d => { stderr += d; });
        child.on('error', reject);
        child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr }));
        child.stdin.end(stdinText(input));
      });
    },
    // A failed hook exits 1 with a line on stderr and the call goes ahead, so a hook that crashed would read as one that let
    // the call through.
    hook(name, input, { agent = 'claude-code', timeout, env } = {}) {
      const log = at('.state', 'errors.log');
      const size = () => (fs.existsSync(log) ? fs.statSync(log).size : 0);
      const before = size();
      const r = v.run(`adapters/${agent}/hooks/${name}.mjs`, [], { input, cwd: input.cwd ?? project, timeout, env });
      if (r.error?.code === 'ETIMEDOUT') throw new Error(`the ${name} hook was still running at the ${timeout} ms deadline`);
      if (r.error) throw r.error;
      if (r.code !== 0) throw new Error(`the ${name} hook exited ${r.code}: ${r.stderr}`);
      if (size() > before) throw new Error(`the ${name} hook logged an error: ${fs.readFileSync(log).subarray(before).toString('utf8')}`);
      return r.stdout.trim() ? JSON.parse(r.stdout) : null;
    },
    transcript(sid, entries) {
      const file = at('.transcripts', `${sid}.jsonl`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, entries.map(e => `${JSON.stringify(e)}\n`).join(''));
      return file;
    },
    startSession(sid, { cwd = project, transcript = null, source = 'startup' } = {}) {
      return v.hook('session-start', { session_id: sid, transcript_path: transcript, cwd, hook_event_name: 'SessionStart', source });
    },
    propose: (sid, input, { raw = false } = {}) => v.run('propose.mjs', [sid], { input: raw ? input : withKind(input) }),
    edit: (sid, tool, toolInput, { cwd = project, agent, timeout, transcript } = {}) => v.hook('edit', {
      session_id: sid, cwd, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: toolInput, ...(agent ? { agent_id: agent } : {}),
      ...(transcript ? { transcript_path: transcript } : {}),
    }, { timeout }),
    // A git checkout or a sync gives every note a fresh mtime without changing what it says. The commit is there because
    // the design settles a note by whether git reports it unchanged from HEAD. The user's git config stays out, since a
    // hooks path, a template or a line-ending check there could fail the commit. Git for Windows reads /dev/null as its
    // null device and refuses os.devNull's \\.\nul.
    checkout() {
      const git = gitIn(root);
      git('init', '-q');
      git('add', '-A');
      git('commit', '-q', '--allow-empty', '-m', 'notes');
      if (!fs.existsSync(at('wiki'))) return;
      const now = new Date();
      for (const e of fs.readdirSync(at('wiki'), { recursive: true, withFileTypes: true })) {
        if (e.isFile()) fs.utimesSync(path.join(e.parentPath, e.name), now, now);
      }
    },
    import: rel => import(pathToFileURL(at('tools', ...rel.split('/'))).href),
  };

  // The default domain reaches the project folder by its marker, so every test exercises markers; a test's own entry for
  // it changes only the fields it gives.
  const marker = `${domain}.project`;
  fs.writeFileSync(path.join(project, marker), '');
  // Calendar days, since 30 × 24 h back from late evening lands on the next day when the clocks went back in between.
  const back = new Date();
  back.setDate(back.getDate() - 30);
  const asOf = localDay(back);
  const shapes = presets.map(name => PRESETS[name](v, { newProject, asOf, sources }));
  // Most tests propose without the user's approval, so the fixture turns rules on and writes them at once;
  // proposals.test.mjs sets the other modes, and drops the keys to test the defaults.
  v.write('vault.config.json', `${JSON.stringify({
    domains: merged([{ [domain]: { title: 'Glim', topics, markers: [marker] } }, ...shapes.map(s => s.domains ?? {}), domains]),
    ...merged([{ rules: true, proposals: 'corrections', delivery: { promptExcerpts: 0 } }, ...shapes.map(s => s.config ?? {}), config]),
  }, null, 2)}\n`);
  v.write('vault.local.json', `${JSON.stringify({ domains: merged([...shapes.map(s => s.local ?? {}), local]), quiet }, null, 2)}\n`);
  return v;
}

export const gitIn = cwd => {
  const env = cleanEnv({ GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });
  return (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, env, stdio: 'pipe' }).toString('utf8').trim();
};

// A git repository in a temp folder holding files, committed, as a git source to refresh from. change writes or, given
// null, removes files and commits, returning the new commit.
export function gitRepo(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-repo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = gitIn(dir);
  git('init', '-q');
  const change = more => {
    for (const [rel, text] of Object.entries(more)) {
      const file = path.join(dir, ...rel.split('/'));
      if (text === null) {
        fs.rmSync(file, { force: true });
        continue;
      }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'docs');
    return git('rev-parse', 'HEAD');
  };
  return { dir: dir.replace(/\\/g, '/'), commit: change(files), change };
}

// An HTTP server on 127.0.0.1 for refresh to fetch from. routes maps a path to { body, type, etag, lastModified, status,
// location, hang, delay }; a GET that sends the route's etag or lastModified back gets 304, a route with hang never
// answers, and one with delay answers that many ms late. type is the Content-Type, UTF-8 text by default. A route may be
// a function of how many times its path was hit, for a page that differs on every request. peak() is the most answers
// held back by a delay at once.
export async function serve(t, routes = {}) {
  const table = new Map(Object.entries(routes));
  const hits = new Map();
  let waiting = 0, peak = 0;
  const server = http.createServer((req, res) => {
    const at = req.url.split('?')[0];
    hits.set(at, (hits.get(at) ?? 0) + 1);
    const route = table.get(at);
    const r = typeof route === 'function' ? route(hits.get(at)) : route;
    if (!r) return res.writeHead(404).end('not found');
    if (r.hang) return;
    const headers = {
      ...(r.etag ? { ETag: r.etag } : {}), ...(r.lastModified ? { 'Last-Modified': r.lastModified } : {}), ...(r.location ? { Location: r.location } : {}),
    };
    const fresh = (r.etag && req.headers['if-none-match'] === r.etag) || (r.lastModified && req.headers['if-modified-since'] === r.lastModified);
    if (fresh && !r.status) return res.writeHead(304, headers).end();
    const answer = () => res.writeHead(r.status ?? 200, { 'Content-Type': r.type ?? 'text/plain; charset=utf-8', ...headers }).end(r.body ?? '');
    if (!r.delay) return answer();
    peak = Math.max(peak, ++waiting);
    setTimeout(() => {
      waiting--;
      answer();
    }, r.delay);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  // A route that never answers holds its socket open, and close() would wait on it.
  t.after(() => new Promise(resolve => {
    server.closeAllConnections();
    server.close(resolve);
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { url: p => `${base}${p}`, set: (p, route) => table.set(p, route), hits: p => hits.get(p) ?? 0, peak: () => peak };
}

// Each key's value from the objects given, later ones winning. Where two give an object for a key, their fields merge
// the same way, one level only: a test's entry for a domain changes only the fields it gives, and its namespaces join a
// preset's.
function merged(objects) {
  const out = {};
  for (const o of objects) {
    for (const [k, x] of Object.entries(o)) out[k] = isPlain(out[k]) && isPlain(x) ? { ...out[k], ...x } : x;
  }
  return out;
}
const isPlain = x => typeof x === 'object' && x !== null && !Array.isArray(x);

export const stdinText = input => (input === undefined ? '' : typeof input === 'string' ? input : JSON.stringify(input));

// In a worker thread of the test where inWorker allows, with spawnSync's result either way.
function runScript(file, args, { input, env = {}, cwd = process.cwd(), timeout } = {}) {
  if (inWorker(file, env, timeout)) return runInWorker(file, args, { input: stdinText(input), env: cleanEnv(env), cwd });
  const r = spawnSync(process.execPath, [file, ...args], { cwd, input: stdinText(input), env: cleanEnv(env), encoding: 'utf8', timeout });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr, ...(r.error && { error: r.error }) };
}

// The test run may itself be inside an agent's session, whose id would make propose.mjs and pick.mjs refuse the fixture's,
// or inside the pre-commit hook, whose GIT_DIR and GIT_INDEX_FILE would point a test's git at the vault's own repository.
export function cleanEnv(extra) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.CLAUDE_CODE_SAFE_MODE;
  delete env.CODEX_THREAD_ID;
  delete env.ANTIGRAVITY_CONVERSATION_ID;
  delete env.ANTIGRAVITY_VAULT_SAFE_MODE;
  // The search index is on by default; a test that wants it asks for it.
  return { ...env, VAULT_INDEX: '0', ...extra };
}

let sessions = 0;
export const sessionId = () => `a1b2c3d4-0000-4000-8000-${String(++sessions).padStart(12, '0')}`;

export const editFile = (v, sid, rel, { tool = 'Edit', text = 'set x to 1', abs, cwd, agent, timeout, transcript } = {}) => v.edit(sid, tool, {
  file_path: abs ?? path.join(v.project, ...rel.split('/')), ...(tool === 'Write' ? { content: text } : { old_string: 'a', new_string: text }),
}, { cwd, agent, timeout, transcript });
export const editVault = (v, sid, rel, tool, input, cwd = v.root) => v.edit(sid, tool, { file_path: v.at(...rel.split('/')), ...input }, { cwd });
// The notes a prompt delivered, or null for none. A typed prompt of three words or more in a domain session also ends
// with the lookup nudge, which delivery.test.mjs checks through v.hook.
const NUDGE = /(?:^|\n\n)Vault: if this request touches one of the vault's topics, [^\n]*$/;
export function prompt(v, sid, text, { cwd = v.project, transcript } = {}) {
  const out = v.hook('prompt', { session_id: sid, cwd, prompt: text, hook_event_name: 'UserPromptSubmit', ...(transcript ? { transcript_path: transcript } : {}) });
  const rest = out?.hookSpecificOutput?.additionalContext?.replace(NUDGE, '');
  if (rest === undefined) return out;
  return rest ? { ...out, hookSpecificOutput: { ...out.hookSpecificOutput, additionalContext: rest } } : null;
}

// Rules on three topics that share no words, globs or keywords with each other or the perf notes, so proposing them at
// once fails only if the proposes race.
export const unrelatedRules = (domain, tag) => [
  { topic: 'naming', quote: 'name the shop widgets after their screen', do: 'Name widgets with a screen prefix.', not: 'Leave widget names bare.' },
  { topic: 'errors', quote: 'make save failures quieter', do: 'Retry a failed save twice before showing a toast.', not: 'Show the toast on the first failure.' },
  { topic: 'docs', quote: 'put a purpose line atop each file', do: 'Open each file with a one-line purpose comment.', not: 'Start a file straight with its imports.' },
].map((r, i) => ({ domain, slug: `${tag}-${i}`, basis: 'stated', applies_to: [`src/${tag}-${i}/**/*.txt`], ...r }));

// propose.mjs needs a new rule's kind; most tests are about something else, so their rules are taste rules unless they say.
export const withKind = input => (input && typeof input === 'object' && !Array.isArray(input) && Object.hasOwn(input, 'slug') && !Object.hasOwn(input, 'kind') && !Object.hasOwn(input, 'queued') ? { ...input, kind: 'taste' } : input);

// Every session starts before the first propose, so the proposes overlap.
export function proposeAtOnce(v, rules, { timeout } = {}) {
  const sids = rules.map(rule => {
    const sid = sessionId();
    v.startSession(sid, { transcript: v.transcript(sid, [userTurn(rule.quote)]) });
    return sid;
  });
  return Promise.all(rules.map((rule, i) => v.runAsync('propose.mjs', [sids[i]], { input: withKind(rule), timeout })));
}

// A vault tool call as the PreToolUse hook records it, and allowed as the server marks it once the user allows the call
// at the prompt, through the fixture vault's own lib/calls.mjs. input is the call's input as the hook saw it, which the
// script must then be given. Returns the call id.
let calls = 0;
export function recordedCall(v, sid, { tool = 'keep', offer = null, allow = true, input = {}, subagent = null } = {}) {
  const call = `toolu_fixture${String(++calls).padStart(8, '0')}`;
  const args = [pathToFileURL(v.at('tools', 'lib', 'calls.mjs')).href, JSON.stringify({ call, session: sid, subagent, tool, offer, allow, input })];
  const script = path.join(import.meta.dirname, 'record-call.mjs');
  const r = runScript(script, args);
  if (r.code !== 0) throw new Error(`recording call ${call} failed: ${r.stderr}`);
  return call;
}

// keep.mjs run for an offer as the server runs it once the user allowed the call; recorded is the input the hook saw,
// the input sent unless given.
// An undo the user allowed at the prompt.
export function undoAllowed(v, input, { sid = sessionId(), async = false } = {}) {
  const args = ['--json', sid, recordedCall(v, sid, { tool: 'undo', input })];
  return async ? v.runAsync('undo.mjs', args, { input }) : v.run('undo.mjs', args, { input });
}

export function keepAllowed(v, sid, offerId, text, { recorded } = {}) {
  const input = { id: offerId, offer: text };
  return v.run('keep.mjs', [sid, recordedCall(v, sid, { offer: offerId, input: recorded ?? input })], { input });
}

// The id and lines of an offer from propose.mjs, domain.mjs or autonomy.mjs output, or null when it holds none.
export function offerOf(stdout) {
  const id = /^Offered `(o-[0-9a-f]{8})`/.exec(stdout)?.[1];
  return id ? { id, text: stdout.slice(stdout.indexOf('\n\n') + 2).trimEnd() } : null;
}

export const denied = out =>(out?.hookSpecificOutput?.permissionDecision === 'deny' ? out.hookSpecificOutput.permissionDecisionReason : null);

export const lintFound = async (v, re) => (await v.import('lib/lint.mjs')).lint().filter(f => f.file.startsWith('wiki/') && re.test(f.msg));

export const userTurn =text => ({ type: 'user', message: { role: 'user', content: text } });
export const assistantTurn = text => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
export const toolResult = (text, toolUseResult = {}) => ({
  type: 'user', toolUseResult, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: text }] },
});

const list = (name, xs) => (xs.length ? [`${name}:`, ...xs.map(x => `  - '${x}'`)] : [`${name}: []`]);

export const pageNote = ({ domain = 'glim', kind = 'topic', topic = 'code', summary = "'What we know.'", keywords = [], applies_to = [], extra = [], body = ['Body.'] } = {}) => [
  '---', 'type: page', `domain: ${domain}`, ...(kind ? [`kind: ${kind}`] : []), `topic: ${topic}`, `summary: ${summary}`,
  ...(keywords.length ? list('keywords', keywords) : []), ...(applies_to.length ? list('applies_to', applies_to) : []), ...extra,
  'created: 2026-10-01', 'updated: 2026-10-01', '---', '', ...body, '',
].join('\n');

export const zqEntityPage = (reading = 'Zq-lib parses screens.') => pageNote({ kind: 'entity', summary: "'The zq-lib parser.'", body: ["## Agent's reading", reading] });

export const sourcePage = ({ source, dated, body = ['## You said', '', "## Agent's reading", '', '## Rules'], ...opts }) => pageNote({
  ...opts, kind: 'source', extra: [`source: ${source}`, ...(dated ? [`source_date: ${dated}`] : [])], body,
});

export function ruleNote({ domain = 'glim', topic = 'code', basis = 'stated', kind = 'taste', applies_to = [], triggers = [], keywords = [], always = false, doLine = 'Do the thing.', notLine = 'Skip the thing.', because = '', extra = [], evidence = ['- 2026-10-01 · stated · session 1a2b3c4d · "do the thing" (a-00000001)'] } = {}) {
  return [
    '---', 'type: rule', `domain: ${domain}`, `kind: ${kind}`, `basis: ${basis}`, ...extra, `topic: ${topic}`, `always: ${always}`,
    ...list('applies_to', applies_to), ...list('triggers', triggers), ...list('keywords', keywords), 'created: 2026-10-01', 'updated: 2026-10-01', '---', '',
    `**Do:** ${doLine}`, `**Not:** ${notLine}`, `**Because:**${because ? ` ${because}` : ''}`, '', '## Examples', '', '## Evidence', ...evidence, '',
  ].join('\n');
}

// A write through a rename isn't stopped by a file's own mode on POSIX, so there the file's folder is locked, and the
// file sits in a folder of its own.
const posixLock = process.platform !== 'win32';
export const lockSkip = posixLock && process.getuid?.() === 0 && 'root writes through read-only folders';
export function whileLocked(file, fn) {
  const target = posixLock ? path.dirname(file) : file;
  fs.chmodSync(target, posixLock ? 0o555 : 0o444);
  try {
    return fn();
  } finally {
    fs.chmodSync(target, posixLock ? 0o755 : 0o644);
  }
}

// Sets an environment variable until the test ends.
export function setEnv(t, name, value) {
  const was = process.env[name];
  process.env[name] = value;
  t.after(() => {
    if (was === undefined) delete process.env[name];
    else process.env[name] = was;
  });
}

export const sha256 = data => createHash('sha256').update(data).digest('hex');
// Each file under a vault folder, by its path from the vault root, with the hash of its bytes, to compare before and after a run.
export const filesUnder = (v, dir) => Object.fromEntries(fs.readdirSync(v.at(...dir.split('/')), { recursive: true, withFileTypes: true })
  .filter(e => e.isFile()).map(e => [path.relative(v.root, path.join(e.parentPath, e.name)).replace(/\\/g, '/'), sha256(fs.readFileSync(path.join(e.parentPath, e.name)))]));
// The refusal an edit to src/ledger.txt in the almanac preset's project, or in dir, gets, or '' when it goes through.
export const ledgerEdit = (v, sid, dir = v.projects.almanac) => denied(editFile(v, sid, 'src/ledger.txt', { abs: path.join(dir, 'src', 'ledger.txt'), cwd: dir })) ?? '';
// The tools date notes by the local day, so a fixture's dates are local too.
const localDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// The lines under a section's title in review.mjs output, or undefined when it has no such section.
export const sectionOf = (out, title) => out.trimEnd().split('\n\n').find(b => b.startsWith(`${title}\n`))?.split('\n').slice(1);
const link = rel => `[[${rel.replace(/\.md$/, '')}|${path.posix.basename(rel, '.md')}]]`;
const topicPage = ({ domain, topic, summary, links }) => pageNote({ domain, topic, summary, body: ['What the vault holds on this topic.', '', '## Rules', ...links.map(l => `- ${link(l)}`)] });
export const withFields = (fields, body) => `---\n${Object.entries(fields).map(([k, x]) => `${k}: ${x}`).join('\n')}\n---\n${body}`;

// An alias that maps a name's first part to a folder through the project's tree.json, and the rest to a .zq file in it.
const FIXTURE_ALIAS = [
  "import fs from 'node:fs';",
  "import path from 'node:path';",
  'export function toFile(names, root) {',
  "  const map = path.join(root, 'tree.json');",
  '  if (!fs.existsSync(map)) return null;',
  "  const folder = JSON.parse(fs.readFileSync(map, 'utf8'))[names[0]];",
  "  return folder ? `${path.join(root, folder, ...names.slice(1))}.zq` : null;",
  '}',
  '',
].join('\n');

const FIXTURE_READER = [
  "import fs from 'node:fs';",
  "import path from 'node:path';",
  "export const ecosystem = 'fixture';",
  "export const lockfiles = ['almanac.lock'];",
  "export const scheme = 'SEMVER';",
  'export function read(dir) {',
  '  const out = {};',
  "  for (const line of fs.readFileSync(path.join(dir, 'almanac.lock'), 'utf8').split(/\\r?\\n/)) {",
  '    const m = line.match(/^(\\S+) (\\S+)$/);',
  '    if (m) out[m[1]] = m[2];',
  '  }',
  '  return out;',
  '}',
  '',
].join('\n');
// Reads the text between a PDF's first line and the bytes past ASCII, one page per form feed.
export const FIXTURE_EXTRACTOR = [
  "import fs from 'node:fs';",
  "export const kinds = ['pdf'];",
  "export const extensions = ['.pdf'];",
  "export const version = '1.0';",
  'export function extract(file) {',
  '  const bytes = fs.readFileSync(file);',
  "  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error(\"doesn't start %PDF-\");",
  "  const text = Buffer.from(bytes.subarray(bytes.indexOf(0x0a) + 1).filter(b => b < 0x80)).toString('latin1');",
  "  return { kind: 'pdf', parts: text.split('\\f').map((t, i) => ({ page: i + 1, text: t.trim() })) };",
  '}',
  '',
].join('\n');
export const LEDGER_GUIDE ='# Opening a ledger\n\nIn pkg 2, openLedger takes a path and returns the ledger.\nIn pkg 3, openLedger takes an options object with a path field.\n';
export const LEDGER_REPO = 'openLedger returns the ledger it opened.\n';

// The presets' rules quote proposal a-00000001 from a session no preset registers, as if its transcript were pruned, so
// lint checks them against the inbox row that recorded the words. One row backs them all, whichever preset writes it.
function proposedRow(v, note) {
  const rel = 'raw/inbox/2026-10-01-1a2b3c4d.jsonl';
  if (v.exists(rel)) return;
  v.write(rel, `${JSON.stringify({
    id: 'a-00000001', at: '2026-10-01T10:00:00.000Z', source: 'agent', kind: 'stated', text: 'do the thing', note,
    session: '1a2b3c4d-0000-4000-8000-000000000001', transcript: null, cwd: null, domain: note.split('/')[0],
  })}\n`);
}

// The five shapes a domain can take (design §8 item 3). Each writes its notes and files into v and returns its share of
// vault.config.json and vault.local.json. Tests address their keys, slugs and ids, so those stay as they are.
export const PRESETS = {
  // Code taste, reached by the default domain's marker in v.project.
  glim(v) {
    const notes = {
      'wiki/glim/code/always-rule.md': ruleNote({ always: true, doLine: 'Open each glim file with a purpose line.', notLine: 'Start a file straight with code.', because: 'The user reads the first line first.' }),
      'wiki/glim/code/zq-trigger.md': ruleNote({ applies_to: ['src/**/*.zq'], triggers: ['set \\w+ to'], doLine: 'Set values through a named step.', notLine: 'Set a value inline.', because: 'The user traces values by step name.' }),
      'wiki/glim/code/keyword-rule.md': ruleNote({ keywords: ['shimmer'], doLine: 'Fade a shimmer in over two frames.', notLine: 'Flash a shimmer on at once.', because: 'The user found the flash harsh.' }),
      'wiki/glim/layout/ask-rule.md': ruleNote({ topic: 'layout', extra: ['tools:', "  - 'AskUserQuestion'"], doLine: 'Offer layouts as two to four options.', notLine: 'Ask an open question about layout.', because: 'The user picks faster from options.' }),
      'wiki/glim/code/zq-files.md': pageNote({ kind: 'concept', summary: "'How a .zq file is laid out.'", applies_to: ['src/**/*.zq'], body: ['A .zq file holds one named step per line.'] }),
    };
    notes['wiki/glim/code/code.md'] = topicPage({ domain: 'glim', topic: 'code', summary: "'Code taste for glim files.'", links: Object.keys(notes) });
    for (const [rel, text] of Object.entries(notes)) v.write(rel, text);
    proposedRow(v, 'glim/always-rule');
    const project = v.project.replace(/\\/g, '/');
    v.write('raw/picks/2026-10-01-91170001.jsonl', `${JSON.stringify({
      id: 'q-91170001', at: '2026-10-01T10:00:00.000Z', source: 'pick', session: '91170001-0000-4000-8000-000000000001', transcript: null, cwd: project,
      domain: 'glim', project, subject: 'cards', question: 'Which card layout?', header: null,
      options: [{ label: 'A, Grid', description: 'Cards in an even grid.' }, { label: 'B, Shelf', description: 'One featured card above a row.' }],
      multiSelect: false, pick: 'B, Shelf', notes: 'the featured card reads first', reason: null, status: 'user',
    })}\n`);
    v.write('tools/ext/aliases/fixture.mjs', FIXTURE_ALIAS);
    return {
      domains: { glim: { aliases: { 'glim-tree': 'fixture' } } },
      config: {
        namespaces: { 'glim-tree': { separator: '.', escape: '\\' } },
        editTools: { mcp__fixture__set_property: { namespace: 'glim-tree', path: 'tool_input.path', after: 'tool_input.value' } },
      },
    };
  },

  // Knowledge, reached by its marker in a project of its own, whose lockfile the fixture reader reads.
  almanac(v, { newProject, asOf, sources }) {
    const dir = newProject();
    v.projects.almanac = dir;
    fs.writeFileSync(path.join(dir, 'almanac.project'), '');
    fs.writeFileSync(path.join(dir, 'almanac.lock'), 'pkg 2.4.0\n');
    const guide = LEDGER_GUIDE;
    v.write('raw/refs/ledger-guide.md', withFields({
      url: sources.url ?? 'https://pkg.invalid/ledger', fetched: asOf, etag: `'"ledger-1"'`, last_modified: 'Tue, 15 Sep 2026 08:12:31 GMT', sha256: sha256(guide),
    }, guide));
    v.write('raw/refs/ledger-repo.md', withFields({ repo: sources.repo ?? 'https://example.com/pkg.git', path: 'docs/ledger.md', commit: sources.commit ?? 'a1b2c3d4e5f6' }, LEDGER_REPO));
    const knowledge = (since, before, quote, doLine, notLine) => ruleNote({
      domain: 'almanac', topic: 'ledger', kind: 'knowledge', basis: 'source', applies_to: ['src/**'], keywords: ['openLedger'], doLine, notLine, because: 'The ledger guide says so.',
      extra: [`as_of: ${asOf}`, `requires: [{ package: { ecosystem: fixture, name: pkg }, ranges: [{ type: SEMVER, events: [{ introduced: '${since}' }${before ? `, { fixed: '${before}' }` : ''}] }] }]`],
      evidence: [`- ${asOf} · source · session 1a2b3c4d · raw/refs/ledger-guide.md · dated ${asOf} · "${quote}" (a-00000002)`],
    });
    const notes = {
      'wiki/almanac/ledger/ledger-v2.md': knowledge('2.0.0', '3.0.0', 'openLedger takes a path and returns the ledger', 'Call openLedger with the path.', 'Pass openLedger an options object.'),
      'wiki/almanac/ledger/ledger-v3.md': knowledge('3.0.0', null, 'openLedger takes an options object with a path field', 'Call openLedger with { path }.', 'Pass openLedger a bare path.'),
    };
    const rules = Object.keys(notes);
    const source = ref => sourcePage({
      domain: 'almanac', topic: 'ledger', summary: `'What ${ref} says about openLedger.'`, source: ref, dated: asOf,
      body: ['## You said', '', "## Agent's reading", 'How openLedger is called in each major version.', '', '## Rules', ...rules.map(r => `- ${link(r)}`)],
    });
    notes['wiki/almanac/ledger/source-ledger-guide.md'] = source('raw/refs/ledger-guide.md');
    notes['wiki/almanac/ledger/source-ledger-repo.md'] = source('raw/refs/ledger-repo.md');
    notes['wiki/almanac/ledger/ledger.md'] = topicPage({ domain: 'almanac', topic: 'ledger', summary: "'Facts about the pkg ledger API.'", links: Object.keys(notes) });
    for (const [rel, text] of Object.entries(notes)) v.write(rel, text);
    v.write('tools/ext/readers/fixture.mjs', FIXTURE_READER);
    return { domains: { almanac: { title: 'Almanac', topics: ['ledger'], markers: ['almanac.project'], readers: ['fixture'] } } };
  },

  // Research: pages only, read in the vault, over a binary source with derived text and one without.
  archive(v) {
    const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from('The glimmer index counts each lit cell.\fA cell lit twice still counts once.\n'), Buffer.from([0xff, 0xfe])]);
    v.write('raw/refs/paper.pdf', pdf);
    v.write('tools/ext/extractors/fixture.mjs', FIXTURE_EXTRACTOR);
    v.write('raw/refs/talk.mp4', Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0xff]));
    v.write(`derived/${sha256(pdf)}.md`, withFields(
      { kind: 'pdf', extractor: 'fixture', extractor_version: "'1.0'", source: 'raw/refs/paper.pdf' },
      '[p. 1]\nThe glimmer index counts each lit cell.\n[p. 2]\nA cell lit twice still counts once.\n',
    ));
    const paper = 'wiki/archive/papers/source-paper.md';
    v.write(paper, sourcePage({
      domain: 'archive', topic: 'papers', summary: "'How the paper counts lit cells.'", keywords: ['glimmer index'], source: 'raw/refs/paper.pdf',
      body: ['## You said', '', "## Agent's reading", 'A cell lit twice counts once.[^1]', '', '[^1]: raw/refs/paper.pdf#page=2', '', '## Rules'],
    }));
    v.write('wiki/archive/papers/papers.md', topicPage({ domain: 'archive', topic: 'papers', summary: "'Papers on lit cells.'", links: [paper] }));
    return { domains: { archive: { title: 'Archive', topics: ['papers'], vaultOnly: true } }, config: { extractors: ['fixture'] } };
  },

  // Personal, reached by a path in vault.local.json, with a page in the user's own words.
  journal(v, { newProject }) {
    const dir = newProject();
    v.projects.journal = dir;
    const mine = 'wiki/journal/days/morning-pages.md';
    v.write(mine, pageNote({
      domain: 'journal', kind: 'concept', topic: 'days', summary: "'How I start a day.'", extra: ['author: user'],
      body: ['I write three pages before I open any mail.', '', '## Agent notes', ''],
    }));
    v.write('wiki/journal/days/days.md', topicPage({ domain: 'journal', topic: 'days', summary: "'How the user plans a day.'", links: [mine] }));
    return { domains: { journal: { title: 'Journal', topics: ['days'] } }, local: { journal: { paths: [dir.replace(/\\/g, '/')] } } };
  },

  // Everywhere: its pages and keyword rules reach every session, with no markers or paths.
  commons(v) {
    const notes = {
      'wiki/commons/words/plain-rule.md': ruleNote({ domain: 'commons', topic: 'words', keywords: ['plainspeak'], doLine: 'Use the short word.', notLine: 'Reach for the long word.', because: 'The user reads in a terminal.' }),
      'wiki/commons/words/plain-words.md': pageNote({ domain: 'commons', kind: 'concept', topic: 'words', summary: "'Short words that say the same.'", keywords: ['plainspeak'], body: ['Use for utilize; end for terminate.'] }),
    };
    notes['wiki/commons/words/words.md'] = topicPage({ domain: 'commons', topic: 'words', summary: "'Word choice everywhere.'", links: Object.keys(notes) });
    for (const [rel, text] of Object.entries(notes)) v.write(rel, text);
    proposedRow(v, 'commons/plain-rule');
    return { domains: { commons:{ title: 'Commons', topics: ['words'], everywhere: true } } };
  },
};

// The rows a vault holds under raw/<dir>/, oldest file first.
export const rowsIn = (v, dir) => (fs.existsSync(v.at('raw', dir)) ? fs.readdirSync(v.at('raw', dir)) : []).filter(f => f.endsWith('.jsonl')).sort()
  .flatMap(f => v.read(`raw/${dir}/${f}`).trim().split('\n').filter(Boolean).map(l => JSON.parse(l)));
