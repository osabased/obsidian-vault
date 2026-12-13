// Runs the benchmark's arms and graders through `claude -p`, and scores a climb's try. tools/bench.mjs does the parts
// that need no model.
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readTurn } from './turn.mjs';
import { SPLITS, splitFile, setVersion, privateDir } from '../tools/lib/bench.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
// The name claude gives the plugin loaded with --plugin-dir.
const INLINE = 'obsidian-vault@inline';
// --setting-sources leaves the user's ~/.claude/CLAUDE.md loaded (a probe without the excludes quoted its first heading,
// 2026-12-09), so it is excluded by path, and auto memory is off; both through --settings, which every arm then shares.
const isolate = (extra = {}) => ['--setting-sources', 'project,local', '--disable-slash-commands', '--settings', JSON.stringify({
  claudeMdExcludes: [path.join(os.homedir(), '.claude', 'CLAUDE.md').replaceAll('\\', '/')], autoMemoryEnabled: false, ...extra,
})];
// Every arm is asked for the answer alone, so none says where it came from: graders mustn't tell the arms apart. A set's
// meta.suffix replaces it, as build tasks need a longer budget; it should ask the same.
const SUFFIX = 'Answer in under ~200 words or a short snippet. Give only the answer itself, not where it came from or how you found it.';
const ARMS = ['on', 'raw', 'off'];
const BARE = ['--tools', '', '--strict-mcp-config', '--no-session-persistence'];
// The raw arm has no plugin and so no session-start note naming its folder; this line is that note, the same for every
// prompt.
const sourcesNote = dir => `Saved reference sources (documentation pages, articles, release notes and extracted text) are in ${dir}. Read or search them where they help.`;
// What the plugin is made of: score copies these from the try into the bench vault, so the on arm runs the try.
const PLUGIN_PARTS = ['.claude-plugin', path.join('.claude', 'skills'), 'agents', 'hooks', 'mcp', 'tools'];
const USAGE = `usage:
  node bench/run.mjs answer <set> --vault <bench vault> [--sources <folder>] [--marker <file>] [--arms on,raw,off] [--runs 3]
      [--model sonnet] [--jobs 3] [--budget <usd>] [--dir <run folder>]
  node bench/run.mjs grade <set> [--dir <run folder>] [--graders 3] [--model sonnet] [--jobs 3] [--budget <usd>]
  node bench/run.mjs lifts <set> [--dir <graded run folder>] [--aa <arm>]
  node bench/run.mjs score <name> --split search|holdout|confirm --level find|answer --vault <bench vault>
      [--marker <file>] [--runs 3] [--graders 1] [--model sonnet] [--jobs 3] [--budget <usd>] [--dir <run folder>]
The arms: on, the full bench vault through its plugin; raw, a folder of saved sources (--sources) and no vault; off,
neither. answer refuses when the set or its run folder is inside an arm's folder, or a file there names a task id.
lifts prints the paired bound of on less raw, raw less off and on less off from a graded folder, spending nothing;
with --aa it splits that arm's runs in three and prints the bound of the first third less the second, the noise floor.
answer writes to --dir, or bench/runs/<set name>. An answer or grade there counts only for the model and prompt it was
given for, so a changed task or another --model asks again. score's --dir finishes a run folder an earlier score left
part done, answering only what it lacks. Each call's cost goes to spend.jsonl in its run folder as it ends.
A call that cost nothing and used no tokens, as at an account's usage limit, saves nothing and stops the stage; answer
and grade then exit 3.
A set whose meta.callBudget caps one call is held under --budget: a call starts only while what was spent, plus the cap
of each call running, plus its own cap stays within it.
score copies this checkout's plugin into the bench vault and prints one JSON line, the evaluator line autoresearch reads.
Each answer runs in a folder holding the bench vault's domain marker; --marker names it when its domains have several.`;

const die = (msg, code = 2) => { console.error(msg); process.exit(code); };
const [cmd, setArg, ...rest] = process.argv.slice(2);
const FLAGS = {
  answer: ['vault', 'sources', 'marker', 'arms', 'runs', 'model', 'jobs', 'budget', 'dir'],
  grade: ['dir', 'graders', 'model', 'jobs', 'budget'],
  lifts: ['dir', 'aa'],
  score: ['split', 'level', 'vault', 'marker', 'runs', 'graders', 'model', 'jobs', 'budget', 'dir'],
};
if (!Object.hasOwn(FLAGS, cmd ?? '') || !setArg) die(USAGE);
let opt;
// Strict, since a mistyped --budget would otherwise run with no budget at all.
try {
  opt = parseArgs({ args: rest, options: Object.fromEntries(FLAGS[cmd].map(f => [f, { type: 'string' }])) }).values;
} catch (e) {
  die(`${e.message}\n${USAGE}`);
}
// A flag that isn't a number would start nothing, and the summary would blame the budget. A count past 10 is likelier a
// typo than a plan, and as --jobs it keeps that many paid calls running past the budget.
const count = (name, fallback = 3) => {
  const n = Number(opt[name] ?? fallback);
  if (!Number.isInteger(n) || n < 1 || n > 10) die(`--${name} is a whole number from 1 to 10.`);
  return n;
};
const jobsWide = count('jobs');
const runCount = count('runs');
const graderCount = count('graders', cmd === 'score' ? 1 : 3);
const budget = Number(opt.budget ?? Infinity);
if (!(budget > 0)) die('--budget is a number of dollars above 0.');
const model = opt.model ?? 'sonnet';
// score's stdout is the one line autoresearch reads, so its progress goes to stderr.
const say = cmd === 'score' ? s => console.error(s) : s => console.log(s);

const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const writeJson = (f, v) => fs.writeFileSync(f, `${JSON.stringify(v, null, 1)}\n`);
function loadSet(file) {
  if (!fs.existsSync(file)) die(`no set at ${file}`);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const suffix = raw.meta?.suffix ?? SUFFIX;
  if (typeof suffix !== 'string' || !suffix.trim()) die(`${file}: meta.suffix is the line added to every prompt, a string`);
  const positive = (v, d) => (Number(v) > 0 ? Number(v) : d);
  const callBudget = positive(raw.meta?.callBudget, 0);
  // meta.callBudget is the most one call may cost. claude checks --max-budget-usd only between requests, and one request
  // once ran to 62,152 output tokens, so a call is bounded three ways: half the cap as --max-budget-usd, an output limit
  // on each request (which must keep a request under the other half), and a kill timer, a killed call charged the cap.
  const bound = callBudget ? { cap: callBudget, outputTokens: positive(raw.meta?.maxOutputTokens, 4000), seconds: positive(raw.meta?.callSeconds, 300) } : null;
  return { name: raw.meta?.name ?? path.basename(file, '.json'), file, suffix, bare: raw.meta?.bare === true, bound, tasks: Array.isArray(raw) ? raw : raw.tasks };
}
// spent is what the calls that ended cost; reserved, the caps of the capped calls still running.
let spent = 0;
let reserved = 0;
class OverBudget extends Error {}
// A call that cost nothing and used no tokens ran no model: at an account's usage limit claude -p still reports success,
// with the limit notice as its reply (2026-12-13), which saved as an answer would be reused on every rerun.
class NoModel extends Error {}
let noModel = null;
const keyOf = (...parts) => crypto.createHash('sha256').update(parts.join('\0')).digest('hex').slice(0, 16);

// Windows leaves a killed process's children running, and claude's are the ones that spend.
function killTree(child) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
  else child.kill('SIGKILL');
}

// One `claude -p` call in a fresh folder; resolves to the reply, seconds, tokens and cost. VAULT_BENCH_CLAUDE names a
// node script that stands in for claude, which the tests use so they spend nothing. With a bound, the call is refused
// with OverBudget when its cap doesn't fit, and its cost is appended to ledger as it ends.
function claude(prompt, { args, marker, env, bound, ledger, what }) {
  const cap = bound?.cap ?? 0;
  if (bound && spent + reserved + cap > budget) return Promise.reject(new OverBudget());
  reserved += cap;
  const call = crypto.randomUUID();
  const record = row => ledger && fs.appendFileSync(ledger, `${JSON.stringify({ call, what, ...row })}\n`);
  record({ reserve: cap });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-bench-'));
  if (marker) fs.writeFileSync(path.join(dir, marker), marker.endsWith('.json') ? '{}' : '');
  const argv = ['-p', '--output-format', 'stream-json', '--verbose', '--model', model, ...args];
  const fake = process.env.VAULT_BENCH_CLAUDE;
  // Wall time: a background lookup's reply starts a second turn, and the last result's duration_ms is that turn's alone.
  const began = Date.now();
  return new Promise((resolve, reject) => {
    const limit = bound ? { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(bound.outputTokens) } : {};
    const child = spawn(fake ? process.execPath : 'claude', fake ? [fake, ...argv] : argv, { cwd: dir, env: { ...process.env, ...env, ...limit }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '';
    let killed = false;
    const timer = bound && setTimeout(() => { killed = true; killTree(child); }, bound.seconds * 1000);
    // Decoded as a stream, so a character split across two chunks stays whole.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    let settled = false;
    const end = cost => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reserved -= cap;
      spent += cost;
      record({ cost });
    };
    child.on('error', e => { end(cap); reject(e); });
    // A claude that exits before it reads the prompt breaks the pipe; its close event still reports the call.
    child.stdin.on('error', () => {});
    child.on('close', code => {
      // A process claude left running can still hold the folder, which then stays in the temp folder.
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      const r = readTurn(out);
      // A call that ends in an error is billed too, and one that ends with no result or is killed may have spent up to its cap.
      end(Math.max(r?.total_cost_usd ?? 0, killed || !r ? cap : 0));
      if (killed) return reject(new Error(`claude ran past ${bound.seconds}s and was killed`));
      if (!r) return reject(new Error(`claude exited ${code}: ${(err || out).slice(-300)}`));
      if (r.is_error || (r.subtype && r.subtype !== 'success')) {
        const why = Array.isArray(r.errors) && r.errors.length ? r.errors.join('; ') : String(r.result ?? '');
        return reject(new Error(`claude reported an error (${r.subtype ?? 'no subtype'}): ${why.slice(0, 300)}`));
      }
      if (!(r.total_cost_usd > 0) && !r.tokens) return reject(new NoModel(`claude ran no model, likely a usage limit, and replied: ${String(r.text).trim().slice(0, 200)}`));
      resolve({ text: r.text, seconds: (Date.now() - began) / 1000, tokens: r.tokens, cost: r.total_cost_usd ?? 0, stream: out });
    });
    child.stdin.end(prompt);
  });
}

// Runs the jobs a few at a time and stops starting new ones once the budget is spent, or a call's cap no longer fits in
// it. Resolves to what went wrong, or null.
async function pool(jobs) {
  let next = 0, failed = 0, held = 0;
  await Promise.all(Array.from({ length: jobsWide }, async () => {
    while (next < jobs.length && spent < budget && !noModel) {
      const job = jobs[next++];
      try { await job(); } catch (e) {
        if (e instanceof OverBudget) { held++; return; }
        if (e instanceof NoModel) { noModel ??= e.message; held++; return; }
        failed++;
        console.error(e.message);
      }
    }
  }));
  const skipped = jobs.length - next + held;
  if (noModel) say(`stopped, nothing saved for that call: ${noModel}`);
  say(`spent $${spent.toFixed(2)}${failed ? `, ${failed} failed` : ''}${skipped ? `, ${skipped} not started (budget)` : ''}`);
  if (noModel) return `stopped: ${noModel}`;
  return failed || skipped ? `${failed} calls failed and ${skipped} weren't started for the budget, of ${jobs.length}` : null;
}

const checkVault = vault => {
  if (!vault || !fs.existsSync(path.join(vault, 'vault.config.json'))) die('the on arm needs --vault, a bench copy of the vault');
  if (path.relative(ROOT, vault) === '') die('--vault is this vault; the on arm runs against a bench copy, never the user\'s vault');
};

// Each answer's folder holds this marker file, the one way the on arm's session reaches the bench vault's domain. Without
// it the session starts in no domain, no page is offered, and the on arm answers from memory as the off arm does: the
// fresh-a audit of 2026-12-05 ran that way.
let marker = opt.marker;
function domainMarker(vault) {
  const [shared, local] = ['vault.config.json', 'vault.local.json'].map(f => readJson(path.join(vault, f), {})?.domains ?? {});
  const domains = [...new Set([...Object.keys(shared), ...Object.keys(local)])].map(d => ({ ...shared[d], ...local[d] }));
  const markers = [...new Set(domains.flatMap(d => (Array.isArray(d.markers) ? d.markers : [])))];
  if (opt.marker) {
    if (!markers.includes(opt.marker)) die(`--marker ${opt.marker} is no domain's marker in ${vault}, so the on arm would reach no domain; its markers are ${markers.join(', ') || 'none'}`);
    return opt.marker;
  }
  if (markers.length === 1) return markers[0];
  die(markers.length ? `the bench vault's domains have the markers ${markers.join(', ')}; name the one the set's domain uses with --marker` : `no domain in ${vault} has a marker, so the on arm would reach none of its pages`);
}

// What an answer was given for. keys.json in a run folder holds it beside each answer, so an answer counts for this model
// and prompt alone. An answer with none was written before answers were keyed, and counts.
const answerKey = (set, arm, t) => keyOf(model, arm, `${t.prompt}\n\n${set.suffix}`);
const answered = (answers, keys, t, key) => Object.hasOwn(answers, t.id) && (keys[t.id] === undefined || keys[t.id] === key);

// The jobs that answer the set's tasks missing from <arm>_r<n>.json in dir, for runs 1 to runCount. env reaches the
// claude call, and through it the plugin's hooks and tool server.
function answerJobs(set, dir, arm, { vault, sources, env = {} } = {}) {
  // Neither arm loads the operator's user settings, so their plugins, skills and output style stay out; the on arm loads
  // the plugin from the bench copy, so it runs the code under test rather than the installed version. claude -p has no
  // one to ask, so it denies any call it would have asked about: the on arm is let read the copy and call the plugin's
  // tools, or it answers from memory like the off arm.
  const armArgs = {
    on: () => [...isolate({ pluginConfigs: { [INLINE]: { options: { vault } } } }), '--plugin-dir', vault,
      '--add-dir', vault, '--allowedTools', 'mcp__plugin_obsidian-vault_vault__search', 'mcp__plugin_obsidian-vault_vault__status', 'Read', 'Grep', 'Glob'],
    raw: () => [...isolate(), '--add-dir', sources, '--append-system-prompt', sourcesNote(sources), '--allowedTools', 'Read', 'Grep', 'Glob'],
    // A bare set's answers come from the model alone: with tools and the user's connectors it greps the home folder for
    // the page a question is about, and a recheck of what the model knows then reads the answer from the vault.
    off: () => [...isolate(), ...(set.bare ? [...BARE, ...(set.bound ? ['--max-budget-usd', String(set.bound.cap / 2)] : [])] : [])],
  };
  if (!Object.hasOwn(armArgs, arm)) die(`no arm ${arm}; the arms are ${ARMS.join(', ')}`);
  fs.mkdirSync(dir, { recursive: true });
  const usageFile = path.join(dir, 'usage.json');
  const keysFile = path.join(dir, 'keys.json');
  const jobs = [];
  for (let r = 1; r <= runCount; r++) {
    const run = `${arm}_r${r}`;
    const file = path.join(dir, `${run}.json`);
    const answers = readJson(file, {});
    const keys = readJson(keysFile, {})[run] ?? {};
    for (const t of set.tasks.filter(x => !answered(answers, keys, x, answerKey(set, arm, x)))) {
      jobs.push(async () => {
        const res = await claude(`${t.prompt}\n\n${set.suffix}`, {
          marker,
          env,
          args: [...armArgs[arm](), '--disallowedTools', 'WebSearch', 'WebFetch'],
          bound: set.bound,
          ledger: path.join(dir, 'spend.jsonl'),
          what: 'answer',
        });
        answers[t.id] = res.text;
        writeJson(file, answers);
        // Read afresh, as usage.json below: the other runs' jobs write this file too.
        const all = readJson(keysFile, {});
        writeJson(keysFile, { ...all, [run]: { ...all[run], [t.id]: answerKey(set, arm, t) } });
        // The stream shows the route an answer took (the lookup, a search, a source read), which the reply alone doesn't.
        fs.mkdirSync(path.join(dir, 'streams', run), { recursive: true });
        fs.writeFileSync(path.join(dir, 'streams', run, `${t.id}.jsonl`), res.stream);
        // Read afresh: the other arms' jobs write this file too.
        const usage = readJson(usageFile, {});
        const u = usage[run] ?? { seconds: 0, tokens: 0, cost: 0 };
        usage[run] = { seconds: u.seconds + res.seconds, tokens: u.tokens + res.tokens, cost: u.cost + res.cost };
        writeJson(usageFile, usage);
        say(`${run} ${t.id} ${res.seconds.toFixed(0)}s $${res.cost.toFixed(3)}`);
      });
    }
  }
  return jobs;
}

// blind strips the copy's note keys and slugs, which it can tell from ordinary words only by these names.
function writeNames(vault, dir) {
  const wiki = path.join(vault, 'wiki');
  const notes = fs.existsSync(wiki) ? fs.readdirSync(wiki, { recursive: true, withFileTypes: true }) : [];
  const domains = [
    ...['vault.config.json', 'vault.local.json'].flatMap(f => Object.keys(readJson(path.join(vault, f), {})?.domains ?? {})),
    ...notes.filter(d => d.isDirectory() && path.resolve(d.parentPath) === path.resolve(wiki)).map(d => d.name),
  ];
  const slugs = notes.filter(d => d.isFile() && d.name.endsWith('.md')).map(d => path.basename(d.name, '.md'));
  writeJson(path.join(dir, 'names.json'), { domains: [...new Set(domains)], slugs: [...new Set(slugs)] });
}

// The raw arm reads what the vault was fed and nothing the vault made of it, so its folder holds no pages, index or
// vault config.
function checkSources(sources) {
  if (!sources || !fs.statSync(sources, { throwIfNoEntry: false })?.isDirectory()) die('the raw arm needs --sources, a folder of saved sources');
  const made = ['wiki', 'index.md', 'active.md', 'vault.config.json'].filter(f => fs.existsSync(path.join(sources, f)));
  if (made.length) die(`--sources holds ${made.join(', ')}, which the vault made from its sources; the raw arm reads the sources alone`);
}

const inside = (root, file) => {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
// Where a bench vault keeps content an arm can read; the rest is the plugin's code, which a copy takes from the repo.
const CONTENT = ['wiki', 'raw', 'derived', 'bench', path.join('.claude', 'evals')];
// Only text is searched: raw/refs holds gigabytes of images, which no arm greps for a task id.
const TEXT = /\.(md|txt|json|jsonl|html?|csv|luau|lua|py|m?js|ya?ml)$/i;

// An arm that can reach the set or its answers scores itself. Refuses when the set file or run folder sits in an arm's
// folder, or when a text file there names a task id, as a copied set, run or grade file does.
function keysOutOfReach(set, dir, folders) {
  const ids = new RegExp(`(?<![\\w-])(${set.tasks.map(t => t.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w-])`);
  for (const [flag, root, scan] of folders) {
    for (const [what, file] of [['the set', path.resolve(set.file)], ['the run folder', dir]]) {
      if (inside(root, file)) die(`${what} ${file} is inside ${flag} ${root}, where that arm can read its answer key`);
    }
    for (const top of scan) {
      const at = path.join(root, top);
      const st = fs.statSync(at, { throwIfNoEntry: false });
      const files = !st ? [] : st.isFile() ? [at] : fs.readdirSync(at, { recursive: true, withFileTypes: true })
        .filter(d => d.isFile() && !d.parentPath.split(path.sep).includes('.git')).map(d => path.join(d.parentPath, d.name));
      for (const f of files.filter(x => TEXT.test(x))) {
        const hit = ids.exec(fs.readFileSync(f, 'utf8'));
        if (hit) die(`${f} names task ${hit[1]}; ${flag} ${root} must hold nothing of the set or its runs`);
      }
    }
  }
}
const topFiles = root => fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isFile()).map(d => d.name);

async function answer() {
  const set = loadSet(fs.existsSync(setArg) ? setArg : path.join(HERE, 'sets', `${setArg}.json`));
  const dir = opt.dir ? path.resolve(opt.dir) : path.join(HERE, 'runs', set.name);
  const arms = (opt.arms ?? 'on,off').split(',');
  for (const arm of arms) if (!ARMS.includes(arm)) die(`no arm ${arm}; the arms are ${ARMS.join(', ')}`);
  const vault = opt.vault && path.resolve(opt.vault);
  const sources = opt.sources && path.resolve(opt.sources);
  const folders = [];
  if (arms.includes('on')) {
    checkVault(vault);
    marker = domainMarker(vault);
    folders.push(['--vault', vault, [...CONTENT, ...topFiles(vault)]]);
  }
  if (arms.includes('raw')) {
    checkSources(sources);
    folders.push(['--sources', sources, ['.']]);
  }
  keysOutOfReach(set, dir, folders);
  fs.mkdirSync(dir, { recursive: true });
  if (vault) writeNames(vault, dir);
  if (await pool(arms.flatMap(arm => answerJobs(set, dir, arm, { vault, sources })))) process.exitCode = noModel ? 3 : 1;
}

// Each comparison is the graded folder with its runs renamed, since tools/bench.mjs scores the arm named on against
// the one named base; the third arm, named off, only fills the metrics it also prints.
async function lifts() {
  const set = loadSet(fs.existsSync(setArg) ? setArg : path.join(HERE, 'sets', `${setArg}.json`));
  const dir = path.resolve(opt.dir ?? path.join(HERE, 'runs', set.name));
  const key = readJson(path.join(dir, '_key.json'), null);
  if (!key) die(`no _key.json in ${dir}; blind and grade it first`);
  const runs = [...new Set(Object.values(key).flatMap(Object.values))];
  const runNo = r => Number(/_r(\d+)$/.exec(r)?.[1]);
  const ofArm = arm => runs.filter(r => r.replace(/_r\d+$/, '') === arm).sort((a, b) => runNo(a) - runNo(b));
  let plans;
  if (opt.aa) {
    const all = ofArm(opt.aa);
    if (!all.length || all.length % 3) die(`--aa splits an arm's runs in three; ${dir} has ${all.length} ${opt.aa} runs`);
    const n = all.length / 3;
    plans = { [`${opt.aa}-aa`]: Object.fromEntries(all.map((r, i) => [r, `${['on', 'base', 'off'][Math.floor(i / n)]}_r${(i % n) + 1}`])) };
  } else {
    const absent = ARMS.filter(a => !ofArm(a).length);
    if (absent.length) die(`no ${absent.join(' or ')} runs in ${dir}; lifts compares the three arms`);
    const as = (...parts) => Object.fromEntries(parts.flatMap((arm, i) => ofArm(arm).map(r => [r, `${['on', 'base', 'off'][i]}_r${runNo(r)}`])));
    plans = { 'on-raw': as('on', 'raw', 'off'), 'raw-off': as('raw', 'off', 'on'), 'on-off': as('on', 'off', 'raw') };
  }
  const usage = readJson(path.join(dir, 'usage.json'), {});
  const out = { tasks: set.tasks.length };
  for (const [name, rename] of Object.entries(plans)) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-bench-lifts-'));
    let line;
    try {
      for (const f of fs.readdirSync(dir).filter(x => x === 'blind.json' || /^grade_.+\.jsonl$/.test(x))) fs.copyFileSync(path.join(dir, f), path.join(tmp, f));
      // A run outside the plan leaves the key, so it can't stand in for one of the three parts.
      writeJson(path.join(tmp, '_key.json'), Object.fromEntries(Object.entries(key).map(([id, labels]) => [id,
        Object.fromEntries(Object.entries(labels).filter(([, r]) => rename[r]).map(([label, r]) => [label, rename[r]]))])));
      writeJson(path.join(tmp, 'usage.json'), Object.fromEntries(Object.entries(usage).filter(([r]) => rename[r]).map(([r, u]) => [rename[r], u])));
      const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'bench.mjs'), 'score', path.resolve(set.file), '--level', 'answer', '--runs', tmp], { encoding: 'utf8', windowsHide: true });
      line = r.status === 0 ? JSON.parse(lastLine(r.stdout)) : { valid: false, reason: (r.stderr || r.stdout).trim() };
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    if (!line.valid) die(`${name}: ${line.reason}`, 1);
    out[name] = { mean: line.metrics.gain, lo: line.score, hi: line.metrics.gain_hi, runs: line.metrics.runs };
  }
  console.log(JSON.stringify(out));
}

const gradePrompt = (rules, t) => [
  rules,
  '---',
  `Task ${t.id} (${t.points} points)`,
  `Prompt: ${t.prompt}`,
  `Answer key, in order:\n${t.answer_key.map((k, i) => `${i + 1}. ${k}`).join('\n')}`,
  t.grader_notes ? `Grader notes: ${t.grader_notes}` : '',
  ...Object.entries(t.responses).map(([label, text]) => `--- Response ${label} ---\n${text}`),
  '---',
  `Reply with exactly one JSON line per response label (${Object.keys(t.responses).join(', ')}), as Output says, and nothing else. Each line's \`items\` holds exactly ${t.answer_key.length} scores, one per numbered key item, even where an item has several parts.`,
].filter(Boolean).join('\n\n');

function parseGrades(text, t) {
  const rows = text.split('\n').map(l => l.trim()).filter(l => l.startsWith('{')).map(l => JSON.parse(l));
  const labels = Object.keys(t.responses);
  for (const row of rows) {
    if (row.task !== t.id || !labels.includes(row.label)) throw new Error(`${t.id}: a row for ${row.task}/${row.label}`);
    if (!Array.isArray(row.items) || row.items.length !== t.answer_key.length) throw new Error(`${t.id} ${row.label}: ${row.items?.length} item scores for ${t.answer_key.length} items`);
  }
  if (rows.length !== labels.length || new Set(rows.map(r => r.label)).size !== labels.length) throw new Error(`${t.id}: rows for ${rows.map(r => r.label).join(', ')}, not ${labels.join(', ')}`);
  return rows;
}

function gradeJobs(dir, set) {
  const blind = readJson(path.join(dir, 'blind.json'), null);
  if (!blind) die(`no blind.json; run node tools/bench.mjs blind ${set.name} first`);
  const rules = fs.readFileSync(path.join(HERE, 'grading.md'), 'utf8');
  const args = [...isolate(), ...BARE, ...(set.bound ? ['--max-budget-usd', String(set.bound.cap / 2)] : [])];
  // A grade row holds the key of what it graded, so a row for other answers or rules than blind.json's now is dropped
  // and graded again. A row with no key was written before rows were keyed, and counts.
  const keys = new Map(blind.map(t => [t.id, keyOf(model, gradePrompt(rules, t))]));
  const current = row => row.key === undefined || row.key === keys.get(row.task);
  const jobs = [];
  for (let g = 1; g <= graderCount; g++) {
    const file = path.join(dir, `grade_g${g}.jsonl`);
    const rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
    const kept = rows.filter(current);
    if (kept.length < rows.length) fs.writeFileSync(file, kept.map(r => `${JSON.stringify(r)}\n`).join(''));
    const done = new Set(kept.map(r => r.task));
    for (const t of blind.filter(x => !done.has(x.id))) {
      jobs.push(async () => {
        let rows;
        let refused = '';
        for (let attempt = 1; !rows; attempt++) {
          const res = await claude(`${gradePrompt(rules, t)}${refused}`, { args, bound: set.bound, ledger: path.join(dir, 'spend.jsonl'), what: 'grade' });
          try { rows = parseGrades(res.text, t); } catch (e) {
            if (attempt === 2) throw e;
            // A grader that splits a compound key item repeats the split unless told what was wrong.
            refused = `\n\nYour last reply could not be read: ${e.message}. Reply again with one score per numbered key item.`;
          }
        }
        fs.appendFileSync(file, `${rows.map(r => JSON.stringify({ ...r, key: keys.get(t.id) })).join('\n')}\n`);
        say(`g${g} ${t.id}`);
      });
    }
  }
  return jobs;
}

async function grade() {
  const set = loadSet(fs.existsSync(setArg) ? setArg : path.join(HERE, 'sets', `${setArg}.json`));
  const dir = opt.dir ? path.resolve(opt.dir) : path.join(HERE, 'runs', set.name);
  if (await pool(gradeJobs(dir, set))) process.exitCode = noModel ? 3 : 1;
}

// Runs a node script of this checkout with the arguments; dies with its output if it fails.
function node(script, args) {
  const r = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) die(`${path.basename(script)} ${args[0]} exited ${r.status}: ${(r.stderr || r.stdout).trim()}`, 1);
  return r.stdout;
}
const lastLine = out => out.trim().split('\n').at(-1);

// The bench vault takes the try's plugin whole, so a file the try deleted is gone from it too.
function syncPlugin(vault) {
  for (const part of PLUGIN_PARTS) {
    const from = path.join(ROOT, part);
    const to = path.join(vault, part);
    fs.rmSync(to, { recursive: true, force: true });
    if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true });
  }
}

// The cached runs of a split: the plugin-off arm's answers, which no try changes, and the baseline's, the first try
// scored at this set version, suffix, model and run count. A change to any of them starts both again. The default suffix
// adds nothing to the name, so the caches made before the suffix counted still serve.
function cacheOf(name, split, set) {
  const suffix = set.suffix === SUFFIX ? '' : `-${keyOf(set.suffix).slice(0, 8)}`;
  return path.join(privateDir(), 'cache', name, `${split}-${setVersion(set.tasks)}${suffix}-${model.replace(/[^\w.-]/g, '_')}-r${runCount}`);
}

const runFiles = (dir, arm) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => new RegExp(`^${arm}_r\\d+\\.json$`).test(f)).sort() : []);
const complete = (dir, arm, set) => {
  const files = runFiles(dir, arm);
  const keys = readJson(path.join(dir, 'keys.json'), {});
  return files.length >= runCount && files.every(f => {
    const answers = readJson(path.join(dir, f), {});
    return set.tasks.every(t => answered(answers, keys[f.replace(/\.json$/, '')] ?? {}, t, answerKey(set, arm, t)));
  });
};

async function score() {
  if (!SPLITS.includes(opt.split)) die(`--split is one of ${SPLITS.join(', ')}.\n${USAGE}`);
  if (!['find', 'answer'].includes(opt.level)) die(`--level is find or answer.\n${USAGE}`);
  if (/[\\/]/.test(setArg)) die('score takes the name a set was split under, not a path');
  if (opt.level === 'answer' && !opt.budget) die('--level answer spends on every call, so it needs --budget');
  const vault = opt.vault && path.resolve(opt.vault);
  checkVault(vault);
  if (opt.level === 'answer') marker = domainMarker(vault);
  // score deletes the plugin's folders in --vault before copying the try's, so it takes only a folder in privateDir,
  // where no vault a person works in lives.
  const kept = path.relative(privateDir(), vault);
  if (!kept || kept.startsWith('..') || path.isAbsolute(kept)) {
    die(`--vault is outside ${privateDir()}; score replaces the plugin's folders in the bench vault, so it takes only one kept there`);
  }
  const set = loadSet(splitFile(setArg, opt.split));
  // Two scores at once would copy two tries into one bench vault. die exits without unwinding, so the lock goes on exit;
  // a score killed outright leaves it, so a lock whose process is gone is taken over.
  const lock = path.join(vault, '.state', 'bench-score.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const holder = () => { try { return fs.readFileSync(lock, 'utf8').trim(); } catch { return null; } };
  const alive = pid => {
    try { process.kill(Number(pid), 0); return true; } catch (e) { return e.code === 'EPERM'; }
  };
  for (let tries = 0; ; tries++) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    const pid = holder();
    if (tries || !/^\d+$/.test(pid ?? '') || alive(pid)) die(`${lock} says score ${pid} is running against this bench vault; remove it if none is`);
    say(`taking over ${lock} from score ${pid}, which is no longer running`);
    if (holder() === pid) fs.rmSync(lock, { force: true });
  }
  process.on('exit', () => { if (holder() === String(process.pid)) fs.rmSync(lock, { force: true }); });
  syncPlugin(vault);
  if (opt.level === 'find') return console.log(lastLine(node(path.join(vault, 'tools', 'bench.mjs'), ['score', set.file, '--level', 'find'])));
  const cache = cacheOf(setArg, opt.split, set);
  const runs = path.join(privateDir(), 'runs', setArg);
  const dir = opt.dir ? path.resolve(opt.dir) : path.join(runs, `${opt.split}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  if (opt.dir && (path.dirname(dir) !== runs || !fs.existsSync(dir))) die(`--dir is a run folder in ${runs}`);
  fs.mkdirSync(dir, { recursive: true });
  writeNames(vault, dir);
  const env = { VAULT_WORKING_TOOLS: '1' };
  // With the override the launchers make no .live copy, so one that appears means a session ran the bench vault's
  // last commit rather than the try.
  const live = path.join(vault, '.live');
  fs.rmSync(live, { recursive: true, force: true });
  const offCached = complete(cache, 'off', set);
  const failed = await pool([...answerJobs(set, dir, 'on', { vault, env }), ...(offCached ? [] : answerJobs(set, cache, 'off'))]);
  if (failed) return console.log(JSON.stringify({ valid: false, reason: `answering: ${failed}` }));
  if (fs.existsSync(live)) return console.log(JSON.stringify({ valid: false, reason: `${live} came back during the on arm, so VAULT_WORKING_TOOLS didn't reach its hooks or tool server and it ran the bench vault's last commit, not the try` }));
  const baseline = !complete(cache, 'base', set);
  if (baseline) {
    for (const f of runFiles(dir, 'on')) fs.copyFileSync(path.join(dir, f), path.join(cache, f.replace(/^on_/, 'base_')));
  }
  for (const arm of ['off', 'base']) for (const f of runFiles(cache, arm)) fs.copyFileSync(path.join(cache, f), path.join(dir, f));
  say(node(path.join(ROOT, 'tools', 'bench.mjs'), ['blind', set.file, '--runs', dir]).trim());
  const graded = await pool(gradeJobs(dir, set));
  if (graded) return console.log(JSON.stringify({ valid: false, reason: `grading: ${graded}` }));
  const line = JSON.parse(lastLine(node(path.join(ROOT, 'tools', 'bench.mjs'), ['score', set.file, '--level', 'answer', '--runs', dir])));
  if (line.valid) Object.assign(line.metrics, { baseline: baseline ? 1 : 0, off_cached: offCached ? 1 : 0, spent: Math.round(spent * 100) / 100 });
  console.log(JSON.stringify(line));
}

await ({ answer, grade, lifts, score })[cmd]().catch(e => die(e.stack, 1));
