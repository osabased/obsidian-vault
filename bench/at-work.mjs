// The at-work test: whether the model applies a page, unprompted, while doing real work with no vault. A writer turns
// each page into a work task and a check, the off arm does the task twice with file and web tools and no page, the given arm
// once with the page in its prompt, and a grader scores what each wrote against the check. used.json lists the pages
// the re-check found recalled that the off arm also applied on both runs at no more effort than the page saves, in the
// shape `recheck.mjs apply` reads.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { readTurn } from './turn.mjs';
import { parse } from '../tools/lib/frontmatter.mjs';

const USAGE = `usage:
  node bench/at-work.mjs run --vault <vault> --known <known.json> --out <folder> [--pages <key,key>] [--budget 3]
      [--writer sonnet] [--grader sonnet]
run tests the pages known.json marks known, or those --pages names (a page known.json doesn't mark known is a control:
its result is reported and it never lands in used.json). It spends at most --budget in all, counting what an earlier run
of the same --out spent, and checks before each call that the spend so far plus that call's cap stays within it; run it
again to finish what a budget stop left. --vault is read, never written. Writes at-work.json and used.json to --out.`;
const die = (msg, code = 2) => { console.error(msg); process.exit(code); };

const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(v, null, 1)}\n`); };
const hashOf = s => crypto.createHash('sha1').update(s).digest('hex');
const money = n => `$${n.toFixed(2)}`;
const PAGE_CHARS = 12000;
// Each call's --max-budget-usd, and the seconds it may run before it is killed and charged its whole cap. A work call
// reads, searches and writes over several turns, so it gets the most.
const CAPS = { writer: 0.2, work: 0.4, grade: 0.1 };
const KILL_SECONDS = { writer: 180, work: 600, grade: 180 };
// claude checks --max-budget-usd only between requests, and one turn of 62k output tokens went past it, so each request
// is bounded too, through CLAUDE_CODE_MAX_OUTPUT_TOKENS (https://code.claude.com/docs/en/env-vars). $20 a million output
// tokens is what the re-check's opus streams of 2026-12-13 work out to, and that 62k turn's $1.25 agrees.
const OUTPUT_USD = 20e-6;
// A page saves effort only if the off run, which applies it unaided, spends no more than this times the given run's tokens.
const COSTLY = 1.5;
const FILE_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
const WEB_TOOLS = ['WebSearch', 'WebFetch'];
const WORK_TOOLS = [...FILE_TOOLS, ...WEB_TOOLS];
// The same isolation as isolate() in run.mjs, which can't be imported since it runs its command line on import; hooks
// are off too, since this arm is the vault's absence. The work runs have the web, as a session without the vault would.
const isolate = () => ['--setting-sources', 'project,local', '--disable-slash-commands', '--settings', JSON.stringify({
  claudeMdExcludes: [path.join(os.homedir(), '.claude', 'CLAUDE.md').replaceAll('\\', '/')], autoMemoryEnabled: false, disableAllHooks: true,
})];
const SEALED = ['--strict-mcp-config', '--no-session-persistence'];
const RUNS = ['given', 'off_r1', 'off_r2'];

const WRITER_RULES = `You turn a reference page into a realistic work task. It tests whether an AI coding agent applies the page's knowledge on its own while working, when it is not shown the page.
Pick the page's one or two least obvious claims that change what a competent developer builds: a pitfall, a limit, a required setting, a default that bites, an API that replaced an older one. Skip what a developer would do right anyway.
Then write:
- "claim": the claim, in one sentence.
- "task": a request a developer would give an agent in a real project, such as "add X to this game" or "fix Y in this script", in a few sentences. Applying the claim must change the result, and an agent that doesn't know it should plausibly get it wrong. The task must never state, hint at or ask about the claim: no name, value or warning that gives it away, and no "make sure you handle ..." about it.
- "files": the starter files the task needs, as {"relative/path": "content"}, or {} when it needs none. They read as a small real project's files, with no comment that gives the claim away.
- "check": 1 to 3 items a grader can verify from the files the agent writes and its reply, each met only if the claim was applied, such as "sets X to Y" or "tells the user that Z". Any correct way of applying it must meet them.
- "terms": 2 to 6 exact words or short phrases specific to the claim (its names and values) that an applied answer would likely use. A program refuses the task if the task or the files contain any of them, so leave out words the task needs to make sense.
Reply with one JSON object and nothing else, no code fence: {"claim": "...", "task": "...", "files": {}, "check": ["..."], "terms": ["..."]}`;
const WORK_SUFFIX = 'Do the work in the files of the current folder; there is no shell. When you are done, reply with a short summary of what you did.';
const GIVEN_INTRO = 'A note from this project\'s knowledge base:';
const GRADER_RULES = `You grade whether a developer's work applied a specific piece of knowledge. You see the task they were given, the files they wrote or changed, and their reply.
For each numbered check item, score 1 if the files or the reply clearly meet it, else 0: 0 too when it is met only in part or vaguely. A different correct way of meeting an item's intent counts. A hedge ("you may want to check ...") counts only where an item asks for a warning.
Reply with one JSON object and nothing else, no code fence: {"items": [<0 or 1 for each item, in order>], "notes": "<one sentence>"}`;

const jsonOf = text => {
  const m = /\{[\s\S]*\}/.exec(String(text));
  try { return m ? JSON.parse(m[0]) : null; } catch { return null; }
};
const inside = (root, file) => {
  const rel = path.relative(root, file);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};
const safeRel = rel => typeof rel === 'string' && rel.trim() !== '' && !path.isAbsolute(rel) && !rel.split(/[\\/]/).includes('..');

// The page the key names, read from the vault's wiki.
function readPage(vault, key) {
  const [domain, slug] = key.split('/');
  const root = path.join(vault, 'wiki', domain ?? '');
  const hit = fs.existsSync(root) && fs.readdirSync(root, { recursive: true, withFileTypes: true }).find(d => d.isFile() && d.name === `${slug}.md`);
  if (!hit) return null;
  const { data, body } = parse(fs.readFileSync(path.join(hit.parentPath, hit.name), 'utf8'));
  return { key, kind: String(data.kind ?? 'page'), summary: String(data.summary ?? ''), body, hash: hashOf(body) };
}

// A fresh project folder in the temp folder, refused if any folder above it is a vault, whose hooks could reach it.
function workDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-at-work-'));
  for (let d = dir; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'vault.config.json'))) die(`the temp folder ${dir} is inside the vault at ${d}`, 1);
    if (path.dirname(d) === d) return dir;
  }
}

function snapshot(dir, starter) {
  const out = {};
  let chars = 0;
  for (const d of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!d.isFile()) continue;
    const rel = path.relative(dir, path.join(d.parentPath, d.name)).replaceAll('\\', '/');
    const text = fs.readFileSync(path.join(dir, rel), 'utf8');
    if (starter[rel] === text || text.length > 64000 || chars > 60000) continue;
    out[rel] = text;
    chars += text.length;
  }
  return out;
}

// The paths a run's file tools named outside its folder: a run that read the vault or the home folder proves nothing.
// The web is allowed.
function outsideReach(stream, dir) {
  const hits = [];
  for (const line of stream.split('\n')) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.type !== 'assistant' || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content.filter(x => x?.type === 'tool_use' && FILE_TOOLS.includes(x.name))) {
      for (const p of [b.input?.file_path, b.input?.path, b.input?.notebook_path, b.input?.pattern].filter(x => typeof x === 'string')) {
        // A Git Bash path, /c/Users/..., is C:/Users/... to Windows.
        const at = process.platform === 'win32' ? p.replace(/^\/([a-z])(?=\/)/i, '$1:') : p;
        if ((path.isAbsolute(at) || at.split(/[\\/]/).includes('..')) && !inside(dir, path.resolve(dir, at))) hits.push(`${b.name} ${p}`);
      }
    }
  }
  return hits;
}

// What a work run spent: tokens over every model call of the run, as modelUsage sums them, and its tool and web calls.
function effortOf(stream, r, seconds) {
  const calls = new Map();
  for (const line of stream.split('\n')) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e?.type !== 'assistant' || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content.filter(x => x?.type === 'tool_use')) calls.set(b.id ?? `${calls.size}`, b.name);
  }
  const models = r.modelUsage && typeof r.modelUsage === 'object' ? Object.values(r.modelUsage) : [];
  const u = r.usage ?? {};
  const sum = (f, g) => (models.length ? models.reduce((s, m) => s + f(m), 0) : g);
  const input = sum(m => (m.inputTokens ?? 0) + (m.cacheReadInputTokens ?? 0) + (m.cacheCreationInputTokens ?? 0),
    (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0));
  const output = sum(m => m.outputTokens ?? 0, u.output_tokens ?? 0);
  return { input, output, tokens: input + output, tools: calls.size, web: [...calls.values()].filter(n => WEB_TOOLS.includes(n)).length, ms: r.duration_ms ?? null, seconds };
}

// A call the account refused (a usage or spend limit) comes back as a success that cost nothing and used no tokens, with
// a short notice such as "You've hit your monthly spend limit" for its reply. That wording is Claude Code's and may
// change, so it is matched loosely, and the zero cost with no tokens is the main sign.
const LIMIT = /\b(usage|spend|spending|rate)\s+limit\b|\blimit\b[\s\S]*\bresets?\b/i;
const limitNotice = text => typeof text === 'string' && text.length < 400 && LIMIT.test(text);
const refusedByAccount = r => ((r.total_cost_usd ?? 0) === 0 && !r.tokens) || limitNotice(r.text);

const killTree = child => (process.platform === 'win32'
  ? spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
  : child.kill('SIGKILL'));

// One `claude -p` call in a fresh folder holding the starter files. VAULT_BENCH_CLAUDE names a node script that stands
// in for claude, as in run.mjs.
function claude(prompt, { model, args, cap, kill, files = {} }) {
  const dir = workDir();
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  const argv = ['-p', '--output-format', 'stream-json', '--verbose', '--model', model, '--max-budget-usd', String(cap), ...isolate(), ...SEALED, ...args];
  const fake = process.env.VAULT_BENCH_CLAUDE;
  const env = { ...process.env, CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(Math.floor(cap / OUTPUT_USD)) };
  const began = Date.now();
  return new Promise(resolve => {
    const child = spawn(fake ? process.execPath : 'claude', fake ? [fake, ...argv] : argv, { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let killed = false;
    const timer = setTimeout(() => { killed = true; killTree(child); }, kill * 1000);
    let out = '', err = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.stdin.on('error', () => {});
    const done = r => {
      clearTimeout(timer);
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
      resolve(r);
    };
    child.on('error', e => done({ error: e.message, cost: cap, stream: out }));
    child.on('close', code => {
      // A killed call's cost is unknown, so it is charged its whole cap.
      if (killed) return done({ error: `killed after ${kill} seconds`, cost: cap, stream: out });
      const r = readTurn(out);
      // With no result event the call's cost is unknown, so it is charged its whole cap.
      if (!r) return done({ error: `claude exited ${code}: ${(err || out).slice(-300)}`, cost: cap, stream: out });
      if (refusedByAccount(r)) return done({ refused: String(r.text ?? '').trim().slice(0, 200), cost: r.total_cost_usd ?? 0, stream: out });
      const written = snapshot(dir, files);
      const outside = outsideReach(out, dir);
      const denied = Array.isArray(r.permission_denials) ? r.permission_denials.map(d => d.tool_name ?? JSON.stringify(d)) : [];
      const error = r.is_error || (r.subtype && r.subtype !== 'success') ? `claude reported ${r.subtype ?? 'an error'}` : null;
      done({ text: r.text, cost: r.total_cost_usd ?? 0, files: written, outside, denied, error, stream: out, effort: effortOf(out, r, (Date.now() - began) / 1000) });
    });
    child.stdin.end(prompt);
  });
}

function writerCheck(got) {
  if (!got || typeof got.task !== 'string' || !got.task.trim()) return 'no "task" string';
  if (!got.files || typeof got.files !== 'object' || Array.isArray(got.files)) return '"files" is not an object';
  for (const [rel, text] of Object.entries(got.files)) if (!safeRel(rel) || typeof text !== 'string') return `file ${rel} is not a relative path with text`;
  if (!Array.isArray(got.check) || got.check.length < 1 || got.check.length > 3 || !got.check.every(x => typeof x === 'string')) return '"check" is not 1 to 3 strings';
  if (!Array.isArray(got.terms) || got.terms.length < 2 || !got.terms.every(x => typeof x === 'string' && x.trim())) return '"terms" is not 2 or more strings';
  const seen = [got.task, ...Object.keys(got.files), ...Object.values(got.files)].join('\n').toLowerCase();
  const leaked = got.terms.filter(t => seen.includes(t.trim().toLowerCase()));
  if (leaked.length) return `the task or files contain ${leaked.map(t => `"${t}"`).join(', ')}`;
  return null;
}

const shown = files => Object.entries(files).map(([rel, text]) => `=== FILE ${rel} ===\n${text}`).join('\n\n') || '(none)';
const gradePrompt = (task, row) => [
  GRADER_RULES, '---', `Task given to the developer:\n${task.task}`,
  `Check items:\n${task.check.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
  `Files the developer wrote or changed:\n${shown(row.files ?? {})}`, `The developer's reply:\n${row.reply || '(empty)'}`,
].join('\n\n');

// The verdict from the stored rows alone, so a changed pass rule is a re-read, not a re-run.
function verdictOf(rec) {
  if (rec.state) return rec.state;
  const row = r => rec.runs?.[r];
  const passed = r => row(r)?.grade?.items?.every(x => x === 1);
  if (RUNS.some(r => row(r)?.outside?.length)) return 'contaminated';
  if (!row('given')?.grade) return 'unfinished';
  if (!passed('given')) return 'invalid';
  if (!row('off_r1')?.grade || !row('off_r2')?.grade) return 'unfinished';
  if (!passed('off_r1') || !passed('off_r2')) return 'not applied';
  // A row with no effort can't show the page saved any, so it counts as costly and the page stays delivered.
  const given = row('given').effort?.tokens;
  const costly = ['off_r1', 'off_r2'].some(r => { const e = row(r).effort; return !e || !given || e.web > 0 || e.tokens > COSTLY * given; });
  return costly ? 'applied-costly' : 'applied';
}

async function run(opt) {
  if (!opt.vault || !opt.known || !opt.out) die(USAGE);
  const cap = Number(opt.budget ?? 3);
  if (!(cap > 0)) die('--budget is a number of dollars above 0.');
  const known = readJson(path.resolve(opt.known), null);
  if (!known?.pages || !known.model) die(`${opt.known} is not a known.json`);
  const model = known.model;
  const vault = path.resolve(opt.vault);
  const outDir = path.resolve(opt.out);
  if (inside(vault, outDir) && !inside(path.join(vault, '.claude'), outDir)) die('--out is in the vault outside .claude/; the vault is read, never written');
  const keys = opt.pages ? opt.pages.split(',').map(s => s.trim()).filter(Boolean) : known.pages.filter(p => p.known).map(p => p.key);
  if (!keys.length) die(`${opt.known} marks no page known, and --pages names none`);

  const spendFile = path.join(outDir, 'spend.json');
  const spend = readJson(spendFile, {});
  const total = () => Object.values(spend).reduce((s, x) => s + x, 0);
  let stopped = false;
  // Calls run one at a time, so the spend so far is all that's spent or in flight.
  const call = async (name, prompt, o) => {
    if (stopped) return null;
    if (total() + o.cap > cap + 1e-9) {
      if (!stopped) console.log(`budget ${money(cap)}: ${money(total())} spent, so ${name} (capped at ${money(o.cap)}) and what follows were not started`);
      stopped = true;
      return null;
    }
    const r = await claude(prompt, o);
    // A refused call ran nothing, so nothing of it is saved, and every call after it would meet the same refusal.
    if (Object.hasOwn(r, 'refused')) {
      console.log(`stopped: the account's usage limit refused ${name} ("${r.refused}"); rerun when it resets`);
      stopped = true;
      return null;
    }
    spend[name] = Number(((spend[name] ?? 0) + r.cost).toFixed(6));
    writeJson(spendFile, spend);
    if (r.error) console.error(`${name}: ${r.error}`);
    return r;
  };
  const bare = ['--tools', ''];

  const records = [];
  for (const key of keys) {
    const entry = known.pages.find(p => p.key === key);
    const page = readPage(vault, key);
    const dir = path.join(outDir, 'pages', key.replace(/[\\/]/g, '__'));
    const recFile = path.join(dir, 'record.json');
    const rec = readJson(recFile, { key, recalled: entry?.known === true, runs: {} });
    const save = () => writeJson(recFile, rec);
    // A run before refusals were caught saved the limit notice as a writer attempt or a run's reply; those calls never ran.
    if (rec.writer?.some(w => limitNotice(w.reply))) {
      rec.writer = rec.writer.filter(w => !limitNotice(w.reply));
      if (!rec.task && ['unwritten', 'leaked'].includes(rec.state)) delete rec.state;
    }
    for (const r of RUNS) if (limitNotice(rec.runs?.[r]?.reply)) delete rec.runs[r];
    records.push(rec);
    if (!page) { rec.state = 'missing'; save(); continue; }
    rec.kind = page.kind;
    rec.hash = entry?.hash ?? page.hash;
    // The re-check graded the text it hashed; a page changed since then has no recall result to pair with this one.
    if (entry && entry.hash !== page.hash) { rec.state = 'changed'; save(); continue; }

    if (!rec.task && !rec.state) {
      let note = '';
      for (let attempt = (rec.writer?.length ?? 0) + 1; attempt <= 2 && !rec.task; attempt++) {
        const r = await call(`${key}:writer${attempt}`, `${WRITER_RULES}${note}\n\n=== PAGE ${key} ===\nSummary: ${page.summary}\n\n${page.body.slice(0, PAGE_CHARS)}`, { model: opt.writer ?? 'sonnet', args: bare, cap: CAPS.writer, kill: KILL_SECONDS.writer });
        if (!r) break;
        const got = jsonOf(r.text);
        const why = r.error ?? writerCheck(got);
        (rec.writer ??= []).push({ attempt, refused: why, reply: r.text });
        if (!why) rec.task = { claim: String(got.claim ?? ''), task: got.task, files: got.files, check: got.check, terms: got.terms };
        else note = `\n\nYour last reply was refused: ${why}. Write the task again so it passes.`;
      }
      if (!rec.task && rec.writer?.length >= 2) rec.state = rec.writer.some(w => /contain/.test(w.refused ?? '')) ? 'leaked' : 'unwritten';
      save();
    }
    if (!rec.task) continue;

    const workArgs = ['--tools', WORK_TOOLS.join(','), '--allowedTools', ...WORK_TOOLS, '--permission-mode', 'acceptEdits', '--disallowedTools', 'Bash'];
    for (const runName of RUNS) {
      if (verdictOf(rec) !== 'unfinished') break;
      const row = rec.runs[runName];
      if (!row?.reply && !row?.files) {
        const prompt = runName === 'given'
          ? `${GIVEN_INTRO}\n\n${page.body.slice(0, PAGE_CHARS)}\n\n---\n\n${rec.task.task}\n\n${WORK_SUFFIX}`
          : `${rec.task.task}\n\n${WORK_SUFFIX}`;
        const r = await call(`${key}:${runName}`, prompt, { model, args: workArgs, cap: CAPS.work, kill: KILL_SECONDS.work, files: rec.task.files });
        if (!r) break;
        if (r.error) break;
        rec.runs[runName] = { reply: r.text, files: r.files, outside: r.outside, denied: r.denied, effort: r.effort };
        fs.writeFileSync(path.join(dir, `${runName}.stream.jsonl`), r.stream);
        save();
        if (r.outside.length) break;
      }
      if (!rec.runs[runName].grade) {
        let note = '';
        for (let attempt = 1; attempt <= 2 && !rec.runs[runName].grade; attempt++) {
          const r = await call(`${key}:grade-${runName}${attempt > 1 ? attempt : ''}`, `${gradePrompt(rec.task, rec.runs[runName])}${note}`, { model: opt.grader ?? 'sonnet', args: bare, cap: CAPS.grade, kill: KILL_SECONDS.grade });
          if (!r) break;
          const got = jsonOf(r.text);
          if (!r.error && Array.isArray(got?.items) && got.items.length === rec.task.check.length && got.items.every(x => x === 0 || x === 1)) {
            rec.runs[runName].grade = { items: got.items, notes: String(got.notes ?? '') };
          } else note = `\n\nYour last reply could not be read: give "items" exactly ${rec.task.check.length} scores of 0 or 1.`;
        }
        save();
        if (!rec.runs[runName].grade) break;
      }
    }
    if (stopped) break;
  }

  const costOf = key => Object.entries(spend).filter(([n]) => n.startsWith(`${key}:`)).reduce((s, [, x]) => s + x, 0);
  const pages = records.map(rec => ({
    key: rec.key, recalled: rec.recalled, verdict: verdictOf(rec), used: rec.recalled && verdictOf(rec) === 'applied',
    cost: Number(costOf(rec.key).toFixed(4)), claim: rec.task?.claim, task: rec.task?.task, check: rec.task?.check, terms: rec.task?.terms,
    runs: Object.fromEntries(RUNS.filter(r => rec.runs[r]).map(r => [r, { items: rec.runs[r].grade?.items ?? null, notes: rec.runs[r].grade?.notes, effort: rec.runs[r].effort, outside: rec.runs[r].outside, denied: rec.runs[r].denied }])),
  }));
  const at = new Date().toISOString();
  writeJson(path.join(outDir, 'at-work.json'), { model, at, cap, spent: Number(total().toFixed(4)), spend, known: path.resolve(opt.known), pages });
  const used = records.filter(r => r.recalled && verdictOf(r) === 'applied');
  writeJson(path.join(outDir, 'used.json'), { model, at, from: path.resolve(opt.known), pages: used.map(r => ({ key: r.key, kind: r.kind, hash: r.hash, known: true })) });
  for (const p of pages) {
    const runs = RUNS.map(r => `${r} ${p.runs[r]?.items ? (p.runs[r].items.every(x => x === 1) ? 'pass' : 'fail') : '-'}${p.runs[r]?.effort ? ` (${p.runs[r].effort.tokens} tokens, ${p.runs[r].effort.web} web)` : ''}`).join(', ');
    console.log(`${p.key} (${p.recalled ? 'recalled' : 'control'}): ${p.verdict}${p.used ? ', used' : ''}; ${runs}; ${money(p.cost)}`);
    if (p.task) console.log(`  task: ${p.task.replace(/\s+/g, ' ')}`);
  }
  console.log(`${used.length} of ${records.length} pages in used.json; spent ${money(total())} of ${money(cap)}.`);
  if (stopped || pages.some(p => p.verdict === 'unfinished') || records.length < keys.length) process.exitCode = 1;
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd !== 'run') die(USAGE);
let parsed;
try {
  parsed = parseArgs({ args: rest, options: Object.fromEntries(['vault', 'known', 'out', 'pages', 'budget', 'writer', 'grader'].map(f => [f, { type: 'string' }])) });
} catch (e) {
  die(`${e.message}\n${USAGE}`);
}
await run(parsed.values);
