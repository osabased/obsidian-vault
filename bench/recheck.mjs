// Finds the pages a model answers right with no vault, so no session is sent them (known_by in a page's frontmatter).
// The model calls go through bench/run.mjs: a writer set asks for probes, the off arm answers them twice, and its grader
// scores each answer against the key. This file only builds the sets and reads the scores.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parse, putField } from '../tools/lib/frontmatter.mjs';
import { config, recordWrites, rewriteText, vaultPath, ROOT } from '../tools/lib/vault.mjs';
import { loadNotes, isUserPage } from '../tools/lib/rules.mjs';
import { journal } from '../tools/lib/changes.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const USAGE = `usage:
  node bench/recheck.mjs run --vault <vault> --out <folder> (--pages <key,key> | --sample <n> [--seed <text>]) [--domains a,b]
      [--model <id>] [--batch 4] [--budget <usd>] [--jobs 2] [--writer sonnet] [--grader sonnet]
  node bench/recheck.mjs apply <known.json> [--dry]
run writes probes, answers, grades and known.json to --out and spends at most --budget in all, counting what an earlier run
of the same --out spent; run it again to finish what a budget stop left. --vault is read, never written. apply sets
known_by on the pages known.json lists, in the vault this checkout is, and journals each write for undo.`;
const die = (msg, code = 2) => { console.error(msg); process.exit(code); };

const MIN_PROBES = 2;
const MAX_PROBES = 3;
const PAGE_CHARS = [1200, 12000];
const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const writeJson = (f, v) => fs.writeFileSync(f, `${JSON.stringify(v, null, 1)}\n`);
const hashOf = s => crypto.createHash('sha1').update(s).digest('hex');
const money = n => `$${n.toFixed(2)}`;

// The pages of a vault a session could be sent: in a domain that isn't vault-only, not retired or superseded, and not a
// topic page, which is a map of links and holds nothing to ask.
function candidates(vault) {
  const shared = readJson(path.join(vault, 'vault.config.json'), {})?.domains ?? {};
  const local = readJson(path.join(vault, 'vault.local.json'), {})?.domains ?? {};
  const wiki = path.join(vault, 'wiki');
  const files = fs.existsSync(wiki) ? fs.readdirSync(wiki, { recursive: true, withFileTypes: true }).filter(d => d.isFile() && d.name.endsWith('.md')) : [];
  return files.flatMap(d => {
    const file = path.join(d.parentPath, d.name);
    const rel = path.relative(wiki, file).split(path.sep);
    const domain = rel[0];
    if (rel.length < 2 || { ...shared[domain], ...local[domain] }.vaultOnly === true) return [];
    const text = fs.readFileSync(file, 'utf8');
    const { data, body } = parse(text);
    if (data.type !== 'page' || data.kind === 'topic' || data.superseded_by || data.retired) return [];
    return [{ key: `${domain}/${path.basename(d.name, '.md')}`, file, domain, kind: String(data.kind ?? 'page'), known_by: data.known_by, summary: String(data.summary ?? ''), body, chars: body.length, hash: hashOf(body) }];
  });
}

const seeded = (seed, key) => hashOf(`${seed}\n${key}`);

function select(opt, model, outDir) {
  const file = path.join(outDir, 'pages.json');
  const kept = readJson(file, null);
  if (kept) return kept;
  const vault = path.resolve(opt.vault);
  const all = candidates(vault).filter(p => p.known_by !== model);
  const domains = opt.domains?.split(',');
  const pool = domains ? all.filter(p => domains.includes(p.domain)) : all;
  const named = opt.pages?.split(',').map(s => s.trim()).filter(Boolean);
  let picked;
  if (named) {
    picked = named.map(k => pool.find(p => p.key === k) ?? die(`no page ${k} in ${vault}, or it is not one a session is sent`));
  } else {
    const n = Number(opt.sample);
    if (!Number.isInteger(n) || n < 1) die('--sample is a whole number above 0.');
    const sized = pool.filter(p => p.chars >= PAGE_CHARS[0] && p.chars <= PAGE_CHARS[1]);
    picked = sized.sort((a, b) => (seeded(opt.seed ?? 'recheck', a.key) < seeded(opt.seed ?? 'recheck', b.key) ? -1 : 1)).slice(0, n);
  }
  const kinds = list => Object.fromEntries(Object.entries(Object.groupBy(list, p => p.kind)).map(([k, v]) => [k, v.length]));
  const out = {
    population: { pages: pool.length, chars: pool.reduce((s, p) => s + p.chars, 0), kinds: kinds(pool), domains: Object.fromEntries(Object.entries(Object.groupBy(pool, p => p.domain)).map(([k, v]) => [k, v.length])) },
    pages: picked.map(({ key, kind, chars, hash, body, summary }) => ({ key, kind, chars, hash, summary, text: body.slice(0, PAGE_CHARS[1]) })),
  };
  writeJson(file, out);
  return out;
}

// One run.mjs call. Its exit code is 1 when a call failed or the budget stopped it, which leaves a part-done folder that
// the next run finishes, so only a usage error stops here.
function bench(args) {
  const r = spawnSync(process.execPath, [path.join(HERE, 'run.mjs'), ...args], { encoding: 'utf8', windowsHide: true });
  if (r.status === 2) die(`run.mjs ${args[0]}: ${(r.stderr || r.stdout).trim()}`, 1);
  if (r.stderr.trim()) console.error(r.stderr.trim());
  return Number(/spent \$(\d+(?:\.\d+)?)/.exec(r.stdout)?.[1] ?? 0);
}

const WRITER_RULES = `You write quiz questions that test whether an AI model already knows what a reference page says, when it can't see the page.
For each page below write up to ${MAX_PROBES} questions that the page answers.
- Name the subject in full in every question (the engine, API, property or setting), so it reads alone. Never mention the page, the vault, "the text" or "according to".
- Cover the page's least guessable claims: exact values, limits, defaults, names, orderings, version changes, gotchas, and anything the page says was measured, decided or chosen for this project. Skip what a developer would guess from the names, and anything the page states vaguely.
- The key is the answer in one short line, with the exact value or name.
- A page with fewer than ${MIN_PROBES} such claims gets fewer questions, or none: reply with an empty list for it.
Reply with one JSON object and nothing else, no code fence: {"<page key>": [{"q": "...", "a": "..."}]}`;
// One call over this fails: an answer that loops on invented tool calls once cost $1.25 on its own.
const CALL_CAP = 0.25;
const ANSWER_SUFFIX = 'You have no tools and no files, and nothing else will be shown to you: answer from what you already know, never write a tool call. Answer each numbered question in one or two sentences, with exact values and names where you know them. If you do not know, say so. Give only the answers, numbered the same way.';

const batches = (pages, size) => Array.from({ length: Math.ceil(pages.length / size) }, (_, i) => pages.slice(i * size, (i + 1) * size));
const jsonOf = text => {
  const m = /\{[\s\S]*\}/.exec(String(text));
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
};
const runs = name => path.join(HERE, 'runs', name);

function run(opt) {
  if (!opt.out) die(USAGE);
  const cap = Number(opt.budget ?? 3);
  if (!(cap > 0)) die('--budget is a number of dollars above 0.');
  const model = opt.model ?? config().recheck.model;
  const size = Number(opt.batch ?? 4);
  const jobs = String(opt.jobs ?? 2);
  const outDir = path.resolve(opt.out);
  fs.mkdirSync(outDir, { recursive: true });
  const spendFile = path.join(outDir, 'spend.json');
  const spend = readJson(spendFile, {});
  const total = () => Object.values(spend).reduce((s, x) => s + x, 0);
  const left = () => Math.max(cap - total(), 0.01);
  const stage = (name, args) => {
    if (total() >= cap) { console.log(`budget ${money(cap)} reached; ${name} not started`); return; }
    spend[name] = (spend[name] ?? 0) + bench([...args, '--budget', left().toFixed(3), '--jobs', jobs]);
    writeJson(spendFile, spend);
  };
  const name = `recheck-${path.basename(outDir)}`;

  const { population, pages } = select(opt, model, outDir);
  const groups = batches(pages, size);

  const writerSet = path.join(outDir, 'writer-set.json');
  writeJson(writerSet, {
    meta: { name: `${name}-writer`, suffix: 'Reply with the JSON object only.', bare: true, callBudget: CALL_CAP },
    tasks: groups.map((g, i) => ({ id: `W${i + 1}`, points: 1, answer_key: ['-'], prompt: `${WRITER_RULES}\n\n${g.map(p => `=== PAGE ${p.key} ===\nSummary: ${p.summary}\n\n${p.text}`).join('\n\n')}` })),
  });
  stage('writer', ['answer', writerSet, '--arms', 'off', '--runs', '1', '--model', opt.writer ?? 'sonnet']);
  const written = readJson(path.join(runs(`${name}-writer`), 'off_r1.json'), {});
  const probes = {};
  groups.forEach((g, i) => {
    const got = jsonOf(written[`W${i + 1}`]) ?? {};
    for (const p of g) {
      const items = (Array.isArray(got[p.key]) ? got[p.key] : []).filter(x => typeof x?.q === 'string' && typeof x?.a === 'string').slice(0, MAX_PROBES);
      probes[p.key] = items.length >= MIN_PROBES ? items : [];
    }
  });
  writeJson(path.join(outDir, 'probes.json'), probes);

  const probed = groups.map(g => g.filter(p => probes[p.key].length)).filter(g => g.length);
  const tasks = probed.map((g, i) => {
    const items = g.flatMap(p => probes[p.key].map(x => ({ key: p.key, ...x })));
    return { id: `B${i + 1}`, points: items.length, items: items.map(x => x.key), prompt: items.map((x, n) => `${n + 1}. ${x.q}`).join('\n'), answer_key: items.map(x => x.a) };
  });
  const setFile = path.join(outDir, 'set.json');
  writeJson(setFile, { meta: { name, suffix: ANSWER_SUFFIX, bare: true, callBudget: CALL_CAP }, tasks: tasks.map(({ items, ...t }) => t) });
  writeJson(path.join(outDir, 'map.json'), Object.fromEntries(tasks.map(t => [t.id, t.items])));
  fs.mkdirSync(runs(name), { recursive: true });
  stage('answer', ['answer', setFile, '--arms', 'off', '--runs', '2', '--model', model]);

  // Both runs are the off arm, so there is nothing to hide from the grader: the labels are the run numbers.
  const answers = [1, 2].map(r => readJson(path.join(runs(name), `off_r${r}.json`), {}));
  const set = readJson(setFile, { tasks: [] });
  const ready = set.tasks.filter(t => answers.every(a => typeof a[t.id] === 'string'));
  writeJson(path.join(runs(name), 'blind.json'), ready.map(t => ({ id: t.id, points: t.points, prompt: t.prompt, answer_key: t.answer_key, responses: { R1: answers[0][t.id], R2: answers[1][t.id] } })));
  stage('grade', ['grade', setFile, '--graders', '1', '--model', opt.grader ?? 'sonnet']);

  const grades = Object.fromEntries((fs.existsSync(path.join(runs(name), 'grade_g1.jsonl')) ? fs.readFileSync(path.join(runs(name), 'grade_g1.jsonl'), 'utf8') : '')
    .split('\n').filter(Boolean).map(l => JSON.parse(l)).map(r => [`${r.task}/${r.label}`, r.items]));
  const map = readJson(path.join(outDir, 'map.json'), {});
  const verdicts = pages.map(p => {
    const id = Object.keys(map).find(t => map[t].includes(p.key));
    if (!id) return { key: p.key, kind: p.kind, chars: p.chars, hash: p.hash, state: 'unprobed', known: false };
    const at = map[id].flatMap((k, i) => (k === p.key ? [i] : []));
    const scores = ['R1', 'R2'].map(l => grades[`${id}/${l}`]?.filter((_, i) => at.includes(i)));
    if (scores.some(s => !s)) return { key: p.key, kind: p.kind, chars: p.chars, hash: p.hash, state: 'ungraded', known: false };
    return { key: p.key, kind: p.kind, chars: p.chars, hash: p.hash, state: 'graded', probes: at.length, scores, known: scores.every(s => s.every(x => x === 1)) };
  });
  const graded = verdicts.filter(v => v.state === 'graded');
  const known = graded.filter(v => v.known);
  // Only the three stages a run is made of: a spend kept under another name (a call made to measure, a stage thrown away) counts toward the cap alone.
  const stages = ['writer', 'answer', 'grade'].reduce((s, k) => s + (spend[k] ?? 0), 0);
  const perPage = pages.length ? stages / pages.length : 0;
  const mean = list => list.reduce((s, x) => s + x, 0) / Math.max(list.length, 1);
  const result = {
    model, at: new Date().toISOString(), cap, spent: Number(total().toFixed(3)), spend,
    sampled: pages.length, probed: verdicts.filter(v => v.state !== 'unprobed').length, graded: graded.length, known: known.length,
    knownShare: graded.length ? Number((known.length / graded.length).toFixed(3)) : null,
    costPerPage: Number(perPage.toFixed(4)), population,
    projected: pages.length ? Number((perPage * population.pages).toFixed(2)) : null,
    projectionNote: `cost per graded page x ${population.pages} pages in the pool; sampled pages average ${Math.round(mean(pages.map(p => p.chars)))} characters, the pool ${Math.round(population.chars / Math.max(population.pages, 1))}`,
    pages: verdicts,
  };
  writeJson(path.join(outDir, 'known.json'), result);
  fs.cpSync(runs(name), path.join(outDir, 'runs'), { recursive: true });
  console.log(`${graded.length} of ${pages.length} pages graded (${verdicts.filter(v => v.state === 'unprobed').length} with too few probes), ${known.length} known by ${model}${result.knownShare === null ? '' : ` (${Math.round(100 * result.knownShare)}%)`}; spent ${money(total())} of ${money(cap)}, ${money(perPage)} a sampled page, ${result.projected === null ? 'no projection' : `${money(result.projected)} projected for the ${population.pages} pages in the pool`}.`);
  console.log(`apply with: node bench/recheck.mjs apply ${path.join(outDir, 'known.json')}`);
}

function apply(file, { dry }) {
  const result = readJson(file, null);
  if (!result?.pages) die(`${file} is not a known.json`);
  const wanted = new Map(result.pages.filter(p => p.known).map(p => [p.key, p]));
  const skipped = [];
  const done = [];
  const notes = loadNotes();
  const write = () => {
    for (const [key, p] of wanted) {
      const n = notes.find(x => x.type === 'page' && x.key === key);
      if (!n) { skipped.push(`${key}: no page by that key here`); continue; }
      if (isUserPage(n) || n.data.open === false) { skipped.push(`${key}: the user's page, or closed`); continue; }
      const file = vaultPath(...n.rel.split('/'));
      const text = fs.readFileSync(file, 'utf8');
      if (hashOf(parse(text).body) !== p.hash) { skipped.push(`${key}: its text changed since the probe`); continue; }
      if (n.data.known_by === result.model) continue;
      const next = putField(text, 'known_by', result.model);
      if (next === text) { skipped.push(`${key}: known_by could not be written`); continue; }
      if (!dry) rewriteText(file, next);
      done.push(key);
    }
  };
  if (dry) write();
  else {
    const { before } = recordWrites(write);
    if (done.length) journal({ kind: 'fix', key: 'known_by', name: 'cli', before });
  }
  for (const k of done) console.log(`${dry ? 'would mark' : 'marked'} ${k} known_by ${result.model}`);
  for (const s of skipped) console.log(`skipped ${s}`);
  console.log(`${done.length} pages ${dry ? 'would be ' : ''}marked in ${ROOT}`);
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd !== 'run' && cmd !== 'apply') die(USAGE);
let parsed;
try {
  parsed = parseArgs({ args: rest, allowPositionals: true, options: Object.fromEntries(['vault', 'out', 'pages', 'sample', 'seed', 'domains', 'model', 'batch', 'budget', 'jobs', 'writer', 'grader'].map(f => [f, { type: 'string' }]).concat([['dry', { type: 'boolean' }]])) });
} catch (e) {
  die(`${e.message}\n${USAGE}`);
}
if (cmd === 'run') {
  if (!parsed.values.vault || (!parsed.values.pages && !parsed.values.sample)) die(USAGE);
  run(parsed.values);
} else {
  if (!parsed.positionals[0]) die(USAGE);
  apply(path.resolve(parsed.positionals[0]), parsed.values);
}
