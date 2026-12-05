// Runs the benchmark's arms and graders through `claude -p`. tools/bench.mjs does the parts that need no model.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readTurn } from './turn.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);
// The name claude gives the plugin loaded with --plugin-dir.
const INLINE = 'obsidian-vault@inline';
const ISOLATE = ['--setting-sources', 'project,local', '--disable-slash-commands'];
// Both arms are asked for the answer alone, so neither says where it came from: graders mustn't tell the arms apart.
const SUFFIX = 'Answer in under ~200 words or a short snippet. Give only the answer itself, not where it came from or how you found it.';
const USAGE = `usage:
  node bench/run.mjs answer <set> --vault <bench vault> [--marker <file>] [--arms on,off] [--runs 3] [--model sonnet] [--jobs 3] [--budget <usd>]
  node bench/run.mjs grade <set> [--graders 3] [--model sonnet] [--jobs 3] [--budget <usd>]`;

const die = (msg, code = 2) => { console.error(msg); process.exit(code); };
const [cmd, setArg, ...rest] = process.argv.slice(2);
const FLAGS = { answer: ['vault', 'marker', 'arms', 'runs', 'model', 'jobs', 'budget'], grade: ['graders', 'model', 'jobs', 'budget'] };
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
const count = name => {
  const n = Number(opt[name] ?? 3);
  if (!Number.isInteger(n) || n < 1 || n > 10) die(`--${name} is a whole number from 1 to 10.`);
  return n;
};
const [jobsWide, runCount, graderCount] = ['jobs', 'runs', 'graders'].map(count);
const budget = Number(opt.budget ?? Infinity);
if (!(budget > 0)) die('--budget is a number of dollars above 0.');

const setFile = fs.existsSync(setArg) ? setArg : path.join(HERE, 'sets', `${setArg}.json`);
if (!fs.existsSync(setFile)) die(`no set at ${setFile}`);
const raw = JSON.parse(fs.readFileSync(setFile, 'utf8'));
const set = { name: path.basename(setFile, '.json'), tasks: Array.isArray(raw) ? raw : raw.tasks };
const runsDir = path.join(HERE, 'runs', set.name);
fs.mkdirSync(runsDir, { recursive: true });
const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const writeJson = (f, v) => fs.writeFileSync(f, `${JSON.stringify(v, null, 1)}\n`);
let spent = 0;

// One `claude -p` call in a fresh folder; resolves to the reply, seconds, tokens and cost.
function claude(prompt, { args, marker }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-bench-'));
  if (marker) fs.writeFileSync(path.join(dir, marker), marker.endsWith('.json') ? '{}' : '');
  return new Promise((resolve, reject) => {
    const child = spawn('claude', ['-p', '--output-format', 'stream-json', '--verbose', '--model', opt.model ?? 'sonnet', ...args], { cwd: dir, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '';
    // Decoded as a stream, so a character split across two chunks stays whole.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', reject);
    // A claude that exits before it reads the prompt breaks the pipe; its close event still reports the call.
    child.stdin.on('error', () => {});
    child.on('close', code => {
      // A process claude left running can still hold the folder, which then stays in the temp folder.
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      const r = readTurn(out);
      if (!r) return reject(new Error(`claude exited ${code}: ${(err || out).slice(-300)}`));
      // A call that ends in an error is billed too.
      spent += r.total_cost_usd ?? 0;
      if (r.is_error || (r.subtype && r.subtype !== 'success')) {
        const why = Array.isArray(r.errors) && r.errors.length ? r.errors.join('; ') : String(r.result ?? '');
        return reject(new Error(`claude reported an error (${r.subtype ?? 'no subtype'}): ${why.slice(0, 300)}`));
      }
      const u = r.usage ?? {};
      const tokens = (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
      resolve({ text: r.text, seconds: (r.duration_ms ?? 0) / 1000, tokens, cost: r.total_cost_usd ?? 0 });
    });
    child.stdin.end(prompt);
  });
}

// Runs the jobs a few at a time and stops starting new ones once the budget is spent.
async function pool(jobs) {
  let next = 0, failed = 0;
  await Promise.all(Array.from({ length: jobsWide }, async () => {
    while (next < jobs.length && spent < budget) {
      const job = jobs[next++];
      try { await job(); } catch (e) { failed++; console.error(e.message); }
    }
  }));
  const skipped = jobs.length - next;
  console.log(`spent $${spent.toFixed(2)}${failed ? `, ${failed} failed` : ''}${skipped ? `, ${skipped} not started (budget)` : ''}`);
  if (failed || skipped) process.exitCode = 1;
}

async function answer() {
  const arms = (opt.arms ?? 'on,off').split(',');
  const vault = opt.vault && path.resolve(opt.vault);
  if (arms.includes('on')) {
    if (!vault || !fs.existsSync(path.join(vault, 'vault.config.json'))) die('the on arm needs --vault, a bench copy of the vault');
    if (path.relative(ROOT, vault) === '') die('--vault is this vault; the on arm runs against a bench copy, never the user\'s vault');
  }
  // Neither arm loads the operator's user settings, so their plugins, skills and output style stay out; the on arm loads
  // the plugin from the bench copy, so it runs the code under test rather than the installed version. claude -p has no
  // one to ask, so it denies any call it would have asked about: the on arm is let read the copy and call the plugin's
  // tools, or it answers from memory like the off arm.
  const armArgs = {
    on: [...ISOLATE, '--plugin-dir', vault, '--settings', JSON.stringify({ pluginConfigs: { [INLINE]: { options: { vault } } } }),
      '--add-dir', vault, '--allowedTools', 'mcp__plugin_obsidian-vault_vault__search', 'mcp__plugin_obsidian-vault_vault__status', 'Read', 'Grep', 'Glob'],
    off: ISOLATE,
  };
  // blind strips the copy's note keys and slugs, which it can tell from ordinary words only by these names.
  if (vault) {
    const wiki = path.join(vault, 'wiki');
    const notes = fs.existsSync(wiki) ? fs.readdirSync(wiki, { recursive: true, withFileTypes: true }) : [];
    const domains = [
      ...['vault.config.json', 'vault.local.json'].flatMap(f => Object.keys(readJson(path.join(vault, f), {})?.domains ?? {})),
      ...notes.filter(d => d.isDirectory() && path.resolve(d.parentPath) === path.resolve(wiki)).map(d => d.name),
    ];
    const slugs = notes.filter(d => d.isFile() && d.name.endsWith('.md')).map(d => path.basename(d.name, '.md'));
    writeJson(path.join(runsDir, 'names.json'), { domains: [...new Set(domains)], slugs: [...new Set(slugs)] });
  }
  const usageFile = path.join(runsDir, 'usage.json');
  const usage = readJson(usageFile, {});
  const jobs = [];
  for (const arm of arms) {
    if (!Object.hasOwn(armArgs, arm)) die(`no arm ${arm}; the arms are on and off`);
    for (let r = 1; r <= runCount; r++) {
      const run = `${arm}_r${r}`;
      const file = path.join(runsDir, `${run}.json`);
      const answers = readJson(file, {});
      for (const t of set.tasks.filter(x => !Object.hasOwn(answers, x.id))) {
        jobs.push(async () => {
          const res = await claude(`${t.prompt}\n\n${SUFFIX}`, {
            marker: opt.marker,
            args: [...armArgs[arm], '--disallowedTools', 'WebSearch', 'WebFetch'],
          });
          answers[t.id] = res.text;
          writeJson(file, answers);
          const u = usage[run] ?? { seconds: 0, tokens: 0, cost: 0 };
          usage[run] = { seconds: u.seconds + res.seconds, tokens: u.tokens + res.tokens, cost: u.cost + res.cost };
          writeJson(usageFile, usage);
          console.log(`${run} ${t.id} ${res.seconds.toFixed(0)}s $${res.cost.toFixed(3)}`);
        });
      }
    }
  }
  await pool(jobs);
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
  `Reply with exactly one JSON line per response label (${Object.keys(t.responses).join(', ')}), as Output says, and nothing else.`,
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

async function grade() {
  const blind = readJson(path.join(runsDir, 'blind.json'), null);
  if (!blind) die(`no blind.json; run node tools/bench.mjs blind ${set.name} first`);
  const rules = fs.readFileSync(path.join(HERE, 'grading.md'), 'utf8');
  const args = [...ISOLATE, '--tools', '', '--strict-mcp-config', '--no-session-persistence'];
  const jobs = [];
  for (let g = 1; g <= graderCount; g++) {
    const file = path.join(runsDir, `grade_g${g}.jsonl`);
    const done = new Set(fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).task) : []);
    for (const t of blind.filter(x => !done.has(x.id))) {
      jobs.push(async () => {
        let rows;
        for (let attempt = 1; !rows; attempt++) {
          const res = await claude(gradePrompt(rules, t), { args });
          try { rows = parseGrades(res.text, t); } catch (e) { if (attempt === 2) throw e; }
        }
        fs.appendFileSync(file, `${rows.map(r => JSON.stringify(r)).join('\n')}\n`);
        console.log(`g${g} ${t.id}`);
      });
    }
  }
  await pool(jobs);
}

await (cmd === 'answer' ? answer() : grade()).catch(e => die(e.stack, 1));
