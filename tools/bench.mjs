// blind and report are adapted from LihFolk Vault V2 benchmark/v2_aggregate.py, used with permission; changed: graders
// write grading.md's line per task and label, which report reads, recomputing each task score from its items with the
// exact items graded by their regex; report counts the -1 items; blind strips identifying words by regex and lists what
// it removed apart from what graders see; and the shuffle and bootstrap use a seeded generator of their own.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { vaultPath, readJson, writeJson, writeText, config } from './lib/vault.mjs';
import { ranker } from './lib/search.mjs';
import { UsageError } from './lib/input.mjs';
import { escapeRegExp, SLUG } from './lib/rules.mjs';

const USAGE = `usage: node tools/bench.mjs blind <set> [--runs <dir>]
       node tools/bench.mjs report <set> [--runs <dir>]
       node tools/bench.mjs score <set> --level find [--limit <n>] [--shuffle-keys] [--verbose]
A set is a path to its JSON, or a name in bench/sets/; its runs are in bench/runs/<name>/ unless --runs names a folder.`;

// mulberry32: small, seeded and the same on every machine.
function rng(seed) {
  let a = [...String(seed)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0, 1779033703);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(xs, rand) {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const mean = xs => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);
const median = xs => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const spread = xs => Math.sqrt(mean(xs.map(x => (x - mean(xs)) ** 2)));
const round2 = x => Math.round(x * 100) / 100;

// Resamples the tasks and takes each sample's points-weighted share, the measure Accuracy gives, so the interval is
// around it.
function bootCi(tasks, n = 4000, seed = 7) {
  if (!tasks.length) return [0, 0];
  const rand = rng(seed);
  const shares = Array.from({ length: n }, () => {
    let score = 0;
    let points = 0;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[Math.floor(rand() * tasks.length)];
      score += t.score;
      points += t.points;
    }
    return points ? score / points : 0;
  }).sort((a, b) => a - b);
  return [shares[Math.floor(0.025 * n)], shares[Math.floor(0.975 * n)]];
}

// An answer-key item is its text, or { text, exact } where exact is a regex that grades it alone.
const itemText = it => (typeof it === 'string' ? it : it.text);
const exactOf = it => (typeof it?.exact === 'string' && it.exact ? new RegExp(it.exact, 'i') : null);
function exactProblem(it) {
  if (typeof it === 'string' || it.exact === undefined) return null;
  if (typeof it.exact !== 'string' || !it.exact) return 'exact is a regex in a string, or left out';
  // JSON reads \b in a string as a backspace, so an exact written that way would never match.
  if (it.exact.includes('\b')) return 'exact holds a backspace, as JSON makes of \\b; write \\\\b for a word boundary';
  try { exactOf(it); } catch (e) { return `exact isn't a regex: ${e.message}`; }
  return null;
}
const keyProblem = set => set.tasks.flatMap(t => t.answer_key.map(exactProblem).filter(Boolean).map(p => `${t.id}: ${p}`))[0] ?? null;

function loadSet(arg) {
  const file = /[\\/]|\.json$/.test(arg) ? path.resolve(arg) : vaultPath('bench', 'sets', `${arg}.json`);
  if (!fs.existsSync(file)) throw new UsageError(`no set at ${file}`);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tasks = Array.isArray(raw) ? raw : raw.tasks;
  if (!Array.isArray(tasks)) throw new Error(`${file} holds no tasks`);
  return { name: path.basename(file, '.json'), tasks };
}

const runsDir = (set, values) => (values.runs ? path.resolve(values.runs) : vaultPath('bench', 'runs', set.name));

// Each run's answers, by run name: <arm>_r<n>.json holds { "<task id>": "<answer>" }.
function answers(dir) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^[\w-]+_r\d+\.json$/.test(f)).sort() : [];
  return Object.fromEntries(files.map(f => [f.slice(0, -5), readJson(path.join(dir, f))]));
}

// Words and forms that tell a grader which arm wrote an answer. Each is removed, and what it removed is recorded.
function strippers() {
  const domains = ['global', ...Object.keys(config().domains ?? {})].map(escapeRegExp);
  return [
    ['tool call', /\bmcp__[\w-]+/g],
    ['link', /!?\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, shown) => shown ?? target.split('/').at(-1)],
    ['path', /(?<![\w/])(?:wiki|raw|derived)\/[^\s)\]`'"]+/g],
    ['note key', new RegExp(`(?<![\\p{L}\\p{N}\\p{M}_/])(?:${domains.join('|')})/${SLUG.source}(?![\\p{L}\\p{N}\\p{M}_/])`, 'gu')],
    ['tool name', /`(?:propose|keep|autonomy|domain|pick|log|undo|search|status)`(?: tool)?/g],
    ['notes phrase', /\b(?:according to|per|from|in) (?:my|the|your) (?:notes|vault|knowledge base)\b,?/gi],
    ['plugin name', /\bobsidian[- ]vault\b/gi],
    ['lookup agent', /\bvault-lookup\b/gi],
    // A noun stands in for these, so a sentence that leans on one still reads.
    ['vault', /\b([Vv])ault(s?)\b/g, (_, v, s) => `${v === 'V' ? 'S' : 's'}ource${s}`],
    ['plugin', /\b([Pp])lugin(s?)\b/g, (_, p, s) => `${p === 'P' ? 'T' : 't'}ool${s}`],
  ];
}

// What a removal leaves: the spaces around it close up to one, and to none before punctuation, at a line's end or at
// its start, where the line keeps its indentation. Text away from a removal, code included, is left as it was.
const GAP = '\0';
const closeGaps = s => s.replace(/([ \t]*)\0+([ \t]*)/g, (m, before, after, at, all) => {
  if (at === 0 || all[at - 1] === '\n') return before;
  const next = all[at + m.length] ?? '';
  return next === '' || /[.,;:)\n]/.test(next) ? '' : before || after ? ' ' : '';
});

function strip(text, rules = strippers()) {
  const removed = [];
  let out = String(text ?? '');
  for (const [name, rx, to = GAP] of rules) {
    out = out.replace(rx, (...m) => {
      removed.push(`${name}: ${m[0]}`);
      return typeof to === 'function' ? to(...m) : to;
    });
  }
  return { text: removed.length ? closeGaps(out) : out, removed };
}

const gradeFiles = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^grade_[\w-]+\.jsonl$/.test(f)).sort() : []);

function blind(set, dir) {
  const problem = keyProblem(set);
  if (problem) throw new UsageError(problem);
  const ans = answers(dir);
  const runs = Object.keys(ans);
  if (!runs.length) throw new UsageError(`no answers in ${dir}`);
  const rand = rng(`vault-${set.name}`);
  const rules = strippers();
  const items = [];
  const key = {};
  const flags = {};
  for (const t of set.tasks) {
    const labels = Object.fromEntries(shuffle(runs, rand).map((r, i) => [`R${i + 1}`, r]));
    key[t.id] = labels;
    const responses = {};
    for (const [label, run] of Object.entries(labels)) {
      const { text, removed } = strip(ans[run][t.id] ?? '', rules);
      responses[label] = text;
      if (removed.length) (flags[t.id] ??= {})[label] = removed;
    }
    items.push({ id: t.id, category: t.category, points: t.points, prompt: t.prompt, answer_key: t.answer_key.map(itemText), ...(t.grader_notes ? { grader_notes: t.grader_notes } : {}), responses });
  }
  const graded = gradeFiles(dir);
  const same = (file, data) => JSON.stringify(readJson(path.join(dir, file), null)) === JSON.stringify(data);
  if (graded.length && !(same('_key.json', key) && same('blind.json', items))) {
    throw new UsageError(`${graded.join(', ')} grade the labels and responses the last blind gave, and blinding these runs changes them. Move the grade files away, or blind into a new --runs folder.`);
  }
  writeJson(path.join(dir, 'blind.json'), items);
  writeJson(path.join(dir, '_key.json'), key);
  writeJson(path.join(dir, '_flags.json'), flags);
  const flagged = Object.values(flags).reduce((s, f) => s + Object.keys(f).length, 0);
  return `${items.length} tasks, ${runs.length} runs blinded to ${dir}${flagged ? `; ${flagged} responses had words stripped, listed in _flags.json for a person to look over before grading` : ''}`;
}

// A task's score from one grader's items: the exact items graded by their regex, points x mean, less the outside
// penalty capped at 2, floored at -points.
function taskScore(task, items, outside, response) {
  const scored = task.answer_key.map((it, i) => {
    const rx = exactOf(it);
    return rx ? (rx.test(response) ? 1 : 0) : Number(items[i] ?? 0);
  });
  return { items: scored, score: round2(Math.max(-task.points, (task.points * mean(scored)) - Math.min(2, Math.max(0, Number(outside) || 0)))) };
}

function gradeRows(dir) {
  return gradeFiles(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l)));
}

function summarize(set, { key, blind: blinded, graders, usage = {} }) {
  const tasks = new Map(set.tasks.map(t => [t.id, t]));
  const responses = new Map(blinded.map(b => [b.id, b.responses]));
  const per = new Map();
  for (const rows of graders) {
    for (const row of rows) {
      const task = tasks.get(row.task);
      const run = key[row.task]?.[row.label];
      if (!task || !run) continue;
      const k = `${run}\n${row.task}`;
      const entry = per.get(k) ?? { run, task: row.task, scores: [], items: [] };
      const s = taskScore(task, row.items ?? [], row.outside_penalty, responses.get(row.task)?.[row.label] ?? '');
      entry.scores.push(s.score);
      entry.items.push(s.items);
      per.set(k, entry);
    }
  }
  // A run and task no grader scored would count as 0 and pull its arm down unseen.
  const missing = set.tasks.flatMap(t => (key[t.id] ? Object.values(key[t.id]).filter(run => !per.has(`${run}\n${t.id}`)).map(run => `${run} ${t.id}`) : [`${t.id} (not blinded)`]));
  if (missing.length) throw new UsageError(`no grade for ${missing.sort().join(', ')}; grade them before the report.`);
  const med = new Map([...per].map(([k, e]) => [k, median(e.scores)]));
  const runs = [...new Set([...per.values()].map(e => e.run))].sort();
  const arms = [...new Set(runs.map(r => r.replace(/_r\d+$/, '')))].sort();
  const total = set.tasks.reduce((s, t) => s + t.points, 0);
  const score = (run, id) => med.get(`${run}\n${id}`) ?? 0;
  const out = { total, graders: graders.length, arms: {} };
  for (const a of arms) {
    const ar = runs.filter(r => r.replace(/_r\d+$/, '') === a);
    const totals = ar.map(r => set.tasks.reduce((s, t) => s + score(r, t.id), 0));
    // An item counts as confidently wrong when the median of its graders' scores is -1.
    const wrong = ar.map(r => set.tasks.reduce((s, t) => {
      const e = per.get(`${r}\n${t.id}`);
      return e ? s + t.answer_key.filter((_, i) => median(e.items.map(x => x[i])) === -1).length : s;
    }, 0));
    const byTask = set.tasks.map(t => ({ category: t.category ?? 'none', score: mean(ar.map(r => score(r, t.id))), points: t.points }));
    const categories = Object.create(null);
    for (const t of byTask) {
      const c = (categories[t.category] ??= { score: 0, points: 0 });
      c.score += t.score;
      c.points += t.points;
    }
    const u = ar.map(r => usage[r] ?? {});
    out.arms[a] = {
      runs: ar.length,
      mean: mean(totals),
      spread: ar.length > 1 ? spread(totals) : 0,
      ci: bootCi(byTask),
      accuracy: total ? mean(totals) / total : 0,
      wrongItems: mean(wrong),
      categories,
      seconds: mean(u.map(x => x.seconds ?? 0)),
      tokens: mean(u.map(x => x.tokens ?? 0)),
    };
  }
  const diffs = [];
  for (const e of per.values()) {
    const pts = tasks.get(e.task).points;
    for (let i = 0; i < e.scores.length; i++) for (let j = i + 1; j < e.scores.length; j++) diffs.push(Math.abs(e.scores[i] - e.scores[j]) / pts);
  }
  out.agreement = diffs.length ? mean(diffs) : null;
  return out;
}

const pct = x => `${(x * 100).toFixed(1)}%`;

function reportText(set, s) {
  const arms = Object.keys(s.arms);
  const lines = [
    `# Benchmark ${set.name}`, '',
    `${set.tasks.length} tasks, ${s.total} points, ${s.graders} graders. Each run and task scores the median of its graders, recomputed from their items.`, '',
    '| Arm | Mean score | 95% CI (tasks bootstrap) | Accuracy | -1 items / run | Runs | Time / run | Tokens / run |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...arms.map(a => {
      const r = s.arms[a];
      return `| ${a} | ${r.mean.toFixed(1)} / ${s.total} (±${r.spread.toFixed(1)}) | ${(r.ci[0] * 100).toFixed(0)}-${(r.ci[1] * 100).toFixed(0)}% | ${pct(r.accuracy)} | ${r.wrongItems.toFixed(1)} | ${r.runs} | ${r.seconds.toFixed(0)} s | ${(r.tokens / 1000).toFixed(0)}k |`;
    }),
    '',
    `| Category | ${arms.join(' | ')} |`,
    `|---|${'---:|'.repeat(arms.length)}`,
  ];
  const cats = [...new Set(arms.flatMap(a => Object.keys(s.arms[a].categories)))].sort();
  for (const c of cats) lines.push(`| ${c} | ${arms.map(a => {
    const x = s.arms[a].categories[c];
    return x ? `${x.score.toFixed(1)}/${x.points}` : '-';
  }).join(' | ')} |`);
  if (s.agreement !== null) lines.push('', `Grader agreement: graders differ by ${pct(s.agreement)} of task points on average (lower is better).`);
  return lines.join('\n');
}

function report(set, dir) {
  const key = readJson(path.join(dir, '_key.json'), null);
  const blinded = readJson(path.join(dir, 'blind.json'), null);
  if (!key || !blinded) throw new UsageError(`run blind first: no _key.json or blind.json in ${dir}`);
  const problem = keyProblem(set);
  if (problem) throw new UsageError(problem);
  const graders = gradeRows(dir);
  if (!graders.length) throw new UsageError(`no grade_<grader>.jsonl in ${dir}`);
  const text = reportText(set, summarize(set, { key, blind: blinded, graders, usage: readJson(path.join(dir, 'usage.json'), {}) }));
  writeText(path.join(dir, 'report.md'), `${text}\n`);
  return text;
}

// The share of tasks whose top results hold text matching every exact item of their key: what search alone finds,
// with no model. --shuffle-keys scores each task's keys against the results of the task half the set away, to measure
// chance matches: a set lists tasks on one subject together, so the next task's results often hold the same terms.
function scoreFind(set, { limit = 3, shuffleKeys = false } = {}) {
  const problem = keyProblem(set);
  if (problem) return { valid: false, reason: problem };
  const tasks = set.tasks.filter(t => t.answer_key.some(exactOf));
  if (!tasks.length) return { valid: false, reason: 'no task has an exact item' };
  const rank = ranker();
  const found = tasks.map(t => rank(t.prompt).hits.slice(0, limit));
  const rows = tasks.map((t, i) => {
    const hits = found[shuffleKeys ? (i + Math.max(1, Math.floor(tasks.length / 2))) % tasks.length : i];
    const text = hits.map(h => h.body).join('\n');
    const hit = t.answer_key.map(exactOf).filter(Boolean).every(rx => rx.test(text));
    return { id: t.id, category: t.category ?? 'none', hit, notes: hits.map(h => h.key), tokens: hits.reduce((s, h) => s + Buffer.byteLength(h.body) / 4, 0) };
  });
  const categories = Object.create(null);
  for (const r of rows) {
    const c = (categories[r.category] ??= { tasks: 0, hits: 0 });
    c.tasks++;
    c.hits += r.hit ? 1 : 0;
  }
  return {
    valid: true,
    score: round2(rows.filter(r => r.hit).length / rows.length),
    metrics: {
      tasks: rows.length,
      tokens: Math.round(mean(rows.map(r => r.tokens))),
      ...Object.fromEntries(Object.entries(categories).map(([c, x]) => [`find_${c}`, round2(x.hits / x.tasks)])),
    },
    rows,
  };
}

const OPTIONS = { runs: { type: 'string' }, level: { type: 'string' }, limit: { type: 'string' }, 'shuffle-keys': { type: 'boolean' }, verbose: { type: 'boolean' }, help: { type: 'boolean' } };

function main(argv) {
  let args;
  try { args = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); } catch { throw new UsageError(USAGE); }
  const { values, positionals: [cmd, setArg, ...rest] } = args;
  if (values.help) return USAGE;
  if (!setArg || rest.length) throw new UsageError(USAGE);
  const set = loadSet(setArg);
  if (cmd === 'blind') return blind(set, runsDir(set, values));
  if (cmd === 'report') return report(set, runsDir(set, values));
  if (cmd === 'score') {
    if (values.level !== 'find') throw new UsageError(`${USAGE}\nOnly --level find is built.`);
    const limit = values.limit === undefined ? 3 : Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1) throw new UsageError('--limit is a whole number above 0.');
    const { rows, ...result } = scoreFind(set, { limit, shuffleKeys: values['shuffle-keys'] });
    const detail = values.verbose && rows ? rows.map(r => `${r.hit ? 'hit ' : 'miss'} ${r.id} ${r.notes.join(', ')}`) : [];
    return [...detail, JSON.stringify(result)].join('\n');
  }
  throw new UsageError(USAGE);
}

try {
  console.log(main(process.argv.slice(2)));
} catch (e) {
  console.error(e instanceof UsageError ? e.message : e.stack);
  process.exitCode = e instanceof UsageError ? 2 : 1;
}
