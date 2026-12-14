// The at-work test: whether the model applies a page, unprompted, while doing real work with no vault. A writer lists
// every claim on the page that changes what an agent builds or does, costliest to miss first, and turns each into a work
// task and a check. Claim by claim, the given arm does the task once with the page in its prompt and file tools only,
// the off arm twice with file and web tools and no page, and a grader with no tools scores what each wrote. A page is
// applied only when every claim is; the first claim that isn't stops the page. used.json lists the pages the re-check
// found recalled that are applied, in the shape `recheck.mjs apply` reads.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { parse } from '../tools/lib/frontmatter.mjs';
import { bareModel } from '../tools/lib/model.mjs';
import { isolate, pageText, pageHash, PAGE_MAX, bound, Purse, ledgerSpend, claude } from './call.mjs';
import { readJsonLines } from './turn.mjs';

const USAGE = `usage:
  node bench/at-work.mjs run --vault <vault> --known <known.json> --out <folder> [--pages <key,key>] [--budget 3]
      [--writer sonnet] [--grader sonnet]
run tests the pages known.json marks known, or those --pages names (a page known.json doesn't mark known is a control:
its result is reported and it never lands in used.json). A page over ${PAGE_MAX} characters is refused before anything
is spent. Each call reserves its worst case from --budget before it starts, written to <out>/spend.jsonl first, and is
charged what it cost when it ends; what an earlier run of the same --out spent counts too. Run it again to finish what a
budget stop left: a stored result is reused only while the model, page text, writer, leak check and grader it came from
are unchanged, and what changed is redone. --vault is read, never written. Writes at-work.json and used.json to --out.`;
const die = (msg, code = 2) => { console.error(msg); process.exit(code); };

const readJson = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify(v, null, 1)}\n`); };
const versionOf = (...parts) => crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 16);
const money = n => `$${n.toFixed(2)}`;
const sum = xs => xs.reduce((s, x) => s + x, 0);

// Each call's reserve, the prompt a request may carry within it (a guess: the largest request input in the pilot's work
// streams cost $0.028, and a grade carries up to 30,000 characters of files), and the seconds before it is killed.
const BOUNDS = {
  writer: bound({ reserve: 0.6, input: 0.06, seconds: 240 }),
  work: bound({ reserve: 0.8, input: 0.15, seconds: 600 }),
  grade: bound({ reserve: 0.4, input: 0.12, seconds: 180 }),
};
// More claims than this make a page too costly to test whole, so it stays delivered.
const MAX_CLAIMS = 4;
// The pilot's two off runs of one task took 62,401 and 42,788 tokens (2026-12-13), 1.46x apart, so an off run is costly
// only past twice the given run's tokens.
const COSTLY = 2;
// What a work run may call without reaching past its folder; any other tool call, whatever it is named, is external.
const LOCAL_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep'];
const OFF_TOOLS = [...LOCAL_TOOLS, 'WebSearch', 'WebFetch'];
const SEALED = ['--strict-mcp-config', '--no-session-persistence'];
const RUNS = ['given', 'off_r1', 'off_r2'];
const SNAPSHOT_CHARS = 30000;

const WRITER_RULES = `You turn a reference page into realistic work tasks. They test whether an AI coding agent applies the page's knowledge on its own while working, when it is not shown the page.
List every claim on the page that changes what a competent developer builds or does: a pitfall, a limit, a required setting, a default that bites, an API that replaced an older one. Skip what a developer would do right anyway. Order them costliest to miss first.
If there are more than ${MAX_CLAIMS}, reply {"claims": <how many>, "tests": []}. Otherwise write one test for each claim, in that order:
- "claim": the claim, in one sentence.
- "task": a request a developer would give an agent in a real project, such as "add X to this game" or "fix Y in this script", in a few sentences. It names only the goal. Applying the claim must change the result, and an agent that doesn't know it should plausibly get it wrong. The task never states, hints at or asks about the claim, and never asks the agent to look for problems, tidy up, double-check or handle anything beyond the goal.
- "files": the starter files the task needs, as {"relative/path": "content"}, or {} when it needs none. They state the setup neutrally, as a small real project's files: no comment or note that something is empty, missing, wrong or left to do, and no value the applied answer sets.
- "check": 1 to 3 items a grader can verify from the files the agent writes and its reply, each met only if the claim was applied, such as "sets X to Y" or "tells the user that Z". Any correct way of applying it must meet them.
- "terms": 2 to 6 exact words or short phrases specific to the claim (its names) that an applied answer would likely use.
- "values": 1 to 6 values the applied answer sets or uses (numbers, enum items, literal settings), not the names they are set on.
A program refuses a test whose task or files contain any of its terms or values, so leave out words the task needs to make sense.
Reply with one JSON object and nothing else, no code fence: {"claims": <how many>, "tests": [{"claim": "...", "task": "...", "files": {}, "check": ["..."], "terms": ["..."], "values": ["..."]}]}`;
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
const strings = (x, lo, hi) => Array.isArray(x) && x.length >= lo && x.length <= hi && x.every(s => typeof s === 'string' && s.trim());

// Words that steer the agent toward the problem a test hides: in the task, a nudge to look beyond its goal; in the
// starter files, a note that something is wrong. Both were in the pilot's texture-animation test (2026-12-13).
const NUDGE = /\b(anything else|looks? off|make sure|be careful|double[- ]check|watch out|edge cases?|gotchas?|pitfalls?|caveats?)\b/i;
const HAZARD = /\b(empty|blank|missing|unused|unfilled|only \d+ of|deprecated|legacy|broken|wrong|bug(gy)?|todo|fixme|hack)\b/i;
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A number is found only whole, so 0.5 isn't found in 10.5; a one-digit number, such as 0 or 4, is in most files by
// chance, so it isn't looked for. Any other term or value is found anywhere, such as Lifetime in emitter.Lifetime.
const mentions = (text, s) => {
  const x = s.trim();
  if (!/^-?\d+(\.\d+)?$/.test(x)) return x !== '' && text.toLowerCase().includes(x.toLowerCase());
  return x.replace('-', '').length > 1 && new RegExp(`(?<![\\w.])${escape(x)}(?![\\w]|\\.\\d)`).test(text);
};

function testShape(t) {
  if (!t || typeof t !== 'object') return 'is not an object';
  if (typeof t.task !== 'string' || !t.task.trim()) return 'has no "task" string';
  if (!t.files || typeof t.files !== 'object' || Array.isArray(t.files)) return 'has "files" that is not an object';
  for (const [rel, text] of Object.entries(t.files)) if (!safeRel(rel) || typeof text !== 'string') return `has file ${rel}, not a relative path with text`;
  if (!strings(t.check, 1, 3)) return 'has "check" that is not 1 to 3 strings';
  if (!strings(t.terms, 2, 6)) return 'has "terms" that is not 2 to 6 strings';
  if (!strings(t.values, 1, 6)) return 'has "values" that is not 1 to 6 strings';
  return null;
}

// Why a test gives its answer away, or null.
function leakOf(t) {
  const files = [...Object.keys(t.files), ...Object.values(t.files)].join('\n');
  const said = [...t.terms, ...t.values].filter(x => mentions(`${t.task}\n${files}`, x));
  if (said.length) return `the task or files contain ${said.map(x => `"${x}"`).join(', ')}`;
  const nudge = NUDGE.exec(t.task);
  if (nudge) return `the task asks for more than its goal ("${nudge[0]}")`;
  const hazard = HAZARD.exec(files);
  if (hazard) return `the files point at a problem ("${hazard[0]}")`;
  return null;
}

// Why a writer reply can't be used, and whether that is a leak, or null.
function writerCheck(got) {
  if (!got || !Number.isInteger(got.claims) || got.claims < 0) return { why: 'no "claims" count' };
  if (got.claims > MAX_CLAIMS) return null;
  if (!Array.isArray(got.tests) || got.tests.length !== got.claims) return { why: `"tests" does not hold one test for each of the ${got.claims} claims` };
  for (const [i, t] of got.tests.entries()) {
    const shape = testShape(t);
    if (shape) return { why: `test ${i + 1} ${shape}` };
    const leak = leakOf(t);
    if (leak) return { why: `test ${i + 1}: ${leak}`, leak: true };
  }
  return null;
}
const LEAK_VERSION = versionOf(testShape.toString(), leakOf.toString(), writerCheck.toString(), mentions.toString(), NUDGE.source, HAZARD.source);

// The page the key names, as sessions read it.
function readPage(vault, key) {
  const [domain, slug] = key.split('/');
  const root = path.join(vault, 'wiki', domain ?? '');
  const hit = fs.existsSync(root) && fs.readdirSync(root, { recursive: true, withFileTypes: true }).find(d => d.isFile() && d.name === `${slug}.md`);
  if (!hit) return null;
  const { data, body } = parse(fs.readFileSync(path.join(hit.parentPath, hit.name), 'utf8'));
  return { key, kind: String(data.kind ?? 'page'), summary: String(data.summary ?? ''), text: pageText(body), hash: pageHash(body) };
}

function snapshot(dir, starter) {
  const out = {};
  let chars = 0;
  for (const d of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!d.isFile()) continue;
    const rel = path.relative(dir, path.join(d.parentPath, d.name)).replaceAll('\\', '/');
    const text = fs.readFileSync(path.join(dir, rel), 'utf8');
    if (starter[rel] === text || chars + text.length > SNAPSHOT_CHARS) continue;
    out[rel] = text;
    chars += text.length;
  }
  return out;
}

// Every tool call a stream shows, by its block's name, whatever the block's type is called.
function toolCalls(stream) {
  const calls = new Map();
  for (const e of readJsonLines(stream)) {
    if (e?.type !== 'assistant' || !Array.isArray(e.message?.content)) continue;
    for (const b of e.message.content) {
      if (b && typeof b.name === 'string' && (String(b.type).endsWith('tool_use') || b.input !== undefined)) calls.set(b.id ?? `${calls.size}`, b);
    }
  }
  return [...calls.values()];
}

// The paths a run's tools named outside its folder: a run that read the vault or the home folder proves nothing. A path
// through ~ or an environment variable is outside; a Grep pattern is a regex, not a path.
function outsideReach(calls, dir) {
  const hits = [];
  for (const b of calls) {
    const fields = [b.input?.file_path, b.input?.path, b.input?.notebook_path, b.name === 'Grep' ? null : b.input?.pattern];
    for (const p of fields.filter(x => typeof x === 'string' && x.trim())) {
      if (/^~|%[^%\s]+%|\$\{?\w+\}?|\$env:/i.test(p)) { hits.push(`${b.name} ${p}`); continue; }
      // A Git Bash path, /c/Users/..., is C:/Users/... to Windows.
      const at = process.platform === 'win32' ? p.replace(/^\/([a-z])(?=\/)/i, '$1:') : p;
      if ((path.isAbsolute(at) || at.split(/[\\/]/).includes('..')) && !inside(dir, path.resolve(dir, at))) hits.push(`${b.name} ${p}`);
    }
  }
  return hits;
}

// What a work run wrote and reached, read while its folder still exists.
const inFolder = (dir, stream, starter) => {
  const calls = toolCalls(stream);
  return { files: snapshot(dir, starter), outside: outsideReach(calls, dir), calls: calls.map(b => b.name) };
};
// A work run's stored row.
function workRow(r) {
  const turn = r.turn ?? {};
  const { files, outside, calls } = r.inspected;
  return {
    reply: r.text ?? '',
    files,
    outside,
    denied: Array.isArray(turn.permission_denials) ? turn.permission_denials.map(d => d.tool_name ?? JSON.stringify(d)) : [],
    initModel: turn.initModel ?? null,
    models: turn.modelUsage && typeof turn.modelUsage === 'object' ? Object.keys(turn.modelUsage) : [],
    effort: { tokens: turn.tokens ?? null, tools: calls.length, calls, external: calls.filter(n => !LOCAL_TOOLS.includes(n)), seconds: r.seconds },
  };
}

const shown = files => Object.entries(files).map(([rel, text]) => `=== FILE ${rel} ===\n${text}`).join('\n\n') || '(none)';
const gradePrompt = (test, row) => [
  GRADER_RULES, '---', `Task given to the developer:\n${test.task}`,
  `Check items:\n${test.check.map((c, i) => `${i + 1}. ${c}`).join('\n')}`,
  `Files the developer wrote or changed:\n${shown(row.files ?? {})}`, `The developer's reply:\n${row.reply || '(empty)'}`,
].join('\n\n');

// Why a run's result can't count for the model asked, whatever its grade, or null.
function invalidWhy(name, row, model) {
  if (row.denied.length) return `the environment denied ${name} ${row.denied.join(', ')}`;
  if (!row.initModel) return `${name}'s stream names no model`;
  if (bareModel(row.initModel) !== bareModel(model)) return `${name} ran ${row.initModel}, not ${model}`;
  if (row.effort.tokens === null) return `${name}'s result has no token counts`;
  if (name === 'given' && row.effort.external.length) return `the given run called ${row.effort.external.join(', ')}, which it isn't given`;
  // Files that changed with no Write or Edit in the stream mean the stream no longer shows the run's tool calls, so its
  // external calls can't be counted either.
  if (Object.keys(row.files).length && !row.effort.calls.some(n => n === 'Write' || n === 'Edit')) return `${name} changed files, but its stream shows no Write or Edit`;
  return null;
}

// A claim's verdict from its stored rows alone, so a changed pass rule is a re-read, not a re-run.
function claimVerdict(runs = {}, model) {
  const ran = RUNS.filter(n => runs[n] && Object.hasOwn(runs[n], 'reply'));
  for (const n of ran) if (runs[n].outside.length) return { verdict: 'contaminated', why: `${n} reached ${runs[n].outside.join(', ')}` };
  for (const n of ran) {
    const why = invalidWhy(n, runs[n], model);
    if (why) return { verdict: 'invalid', why };
  }
  for (const n of RUNS) {
    if ((runs[n]?.errors?.length ?? 0) >= 2) return { verdict: 'errored', why: `${n}: ${runs[n].errors.at(-1)}` };
    if ((runs[n]?.gradeErrors?.length ?? 0) >= 2) return { verdict: 'errored', why: `grading ${n}: ${runs[n].gradeErrors.at(-1)}` };
  }
  const passed = n => runs[n].grade.items.every(x => x === 1);
  if (!runs.given?.grade) return { verdict: 'unfinished' };
  if (!passed('given')) return { verdict: 'invalid', why: 'the given run, with the page, failed the check, so the test tells nothing' };
  if (!runs.off_r1?.grade || !runs.off_r2?.grade) return { verdict: 'unfinished' };
  const missed = ['off_r1', 'off_r2'].filter(n => !passed(n));
  if (missed.length) return { verdict: 'not applied', why: `${missed.join(' and ')} missed the check` };
  const given = runs.given.effort.tokens;
  for (const n of ['off_r1', 'off_r2']) {
    const e = runs[n].effort;
    if (e.external.length) return { verdict: 'applied-costly', why: `${n} called ${e.external.join(', ')}` };
    if (e.tokens > COSTLY * given) return { verdict: 'applied-costly', why: `${n} took ${e.tokens} tokens, over ${COSTLY}x the given run's ${given}` };
  }
  return { verdict: 'applied' };
}

function pageVerdict(rec, model) {
  if (!rec.tests) {
    if ((rec.writer?.length ?? 0) < 2) return { verdict: 'unfinished' };
    return { verdict: rec.writer.some(w => w.leak) ? 'leaked' : 'unwritten', why: rec.writer.at(-1).refused };
  }
  if (rec.claims > MAX_CLAIMS) return { verdict: 'too-many-claims', why: `${rec.claims} claims, over ${MAX_CLAIMS}; split the page` };
  if (!rec.tests.length) return { verdict: 'no-claims', why: 'the writer found no claim that changes what an agent does' };
  for (let i = 0; i < rec.tests.length; i++) {
    const v = claimVerdict(rec.runs?.[i], model);
    if (v.verdict !== 'applied') return { ...v, claim: i + 1 };
  }
  return { verdict: 'applied' };
}

// The temp folder the calls run in must not be inside a vault, whose hooks could reach them.
function checkTemp() {
  for (let d = os.tmpdir(); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'vault.config.json'))) die(`the temp folder ${os.tmpdir()} is inside the vault at ${d}`, 1);
    if (path.dirname(d) === d) return;
  }
}

async function run(opt) {
  if (!opt.vault || !opt.known || !opt.out) die(USAGE);
  const budget = Number(opt.budget ?? 3);
  if (!(budget > 0)) die('--budget is a number of dollars above 0.');
  const known = readJson(path.resolve(opt.known), null);
  if (!known?.pages || !known.model) die(`${opt.known} is not a known.json`);
  const model = known.model;
  const vault = path.resolve(opt.vault);
  const outDir = path.resolve(opt.out);
  if (inside(vault, outDir) && !inside(path.join(vault, '.claude'), outDir)) die('--out is in the vault outside .claude/; the vault is read, never written');
  const keys = opt.pages ? opt.pages.split(',').map(s => s.trim()).filter(Boolean) : known.pages.filter(p => p.known).map(p => p.key);
  if (!keys.length) die(`${opt.known} marks no page known, and --pages names none`);
  const writerModel = opt.writer ?? 'sonnet';
  const graderModel = opt.grader ?? 'sonnet';
  const pages = keys.map(key => ({ key, entry: known.pages.find(p => p.key === key), page: readPage(vault, key) }));
  const long = pages.filter(p => p.page && p.page.text.length > PAGE_MAX);
  if (long.length) die(`${long.map(p => `${p.key} (${p.page.text.length} characters)`).join(', ')} ${long.length > 1 ? 'are' : 'is'} over ${PAGE_MAX} characters, more than the writer reads whole; split the page first`);
  checkTemp();

  const ledger = path.join(outDir, 'spend.jsonl');
  // spend.json is what runs before the ledger spent.
  const earlier = sum(Object.values(readJson(path.join(outDir, 'spend.json'), {})).map(Number).filter(Number.isFinite));
  const purse = new Purse(budget, earlier + sum(Object.values(ledgerSpend(ledger))));
  let stopped = null;
  const call = async (what, prompt, o) => {
    if (stopped) return null;
    const r = await claude(prompt, { ...o, purse, ledger, what });
    if (r.status === 'over') stopped = `budget ${money(budget)}: ${money(purse.total)} spent or held, so ${what} (reserving ${money(o.bound.reserve)}) and what follows were not started`;
    // A refused call ran nothing, so nothing of it is saved, and every call after it would meet the same refusal.
    else if (r.status === 'refused') stopped = `stopped: the account's usage limit refused ${what} (${r.why}); rerun when it resets`;
    else if (r.status === 'underpriced') stopped = `stopped before ${what}: ${r.why}`;
    if (stopped) { console.log(stopped); return null; }
    if (r.status === 'error') console.error(`${what}: ${r.why}`);
    return r;
  };
  // Hooks are off too, so a vault plugin's hooks can't hand a run the page.
  const sealed = [...isolate({ disableAllHooks: true }), ...SEALED];
  const bare = [...sealed, '--tools', ''];
  const workArgs = tools => [...sealed, '--tools', tools.join(','), '--allowedTools', ...tools, '--permission-mode', 'acceptEdits', '--disallowedTools', 'Bash'];

  const results = [];
  for (const { key, entry, page } of pages) {
    const dir = path.join(outDir, 'pages', key.replace(/[\\/]/g, '__'));
    const recFile = path.join(dir, 'record.json');
    const rec = readJson(recFile, { key });
    const save = () => writeJson(recFile, rec);
    const result = { key, recalled: entry?.known === true, rec, page };
    results.push(result);
    if (!page) { result.verdict = { verdict: 'missing', why: 'no such page in the vault' }; continue; }
    // The re-check graded the text it hashed; a page changed since has no recall result to pair with this one.
    if (entry && entry.hash !== page.hash) { result.verdict = { verdict: 'changed', why: 'the page changed since the re-check; re-check it first' }; continue; }

    const want = {
      page: page.hash, writer: versionOf(WRITER_RULES, writerModel), leak: LEAK_VERSION,
      work: versionOf(model, WORK_SUFFIX, GIVEN_INTRO, LOCAL_TOOLS, OFF_TOOLS), grader: versionOf(GRADER_RULES, graderModel),
    };
    const had = rec.versions ?? {};
    if (had.page !== want.page || had.writer !== want.writer) {
      for (const f of ['writer', 'claims', 'tests', 'runs', 'task', 'state']) delete rec[f];
    } else {
      // A test the old leak rules refused may pass the new ones.
      if (had.leak !== want.leak && !rec.tests) rec.writer = [];
      if (had.work !== want.work) delete rec.runs;
      if (had.grader !== want.grader) for (const runs of rec.runs ?? []) for (const row of Object.values(runs ?? {})) { delete row.grade; delete row.gradeErrors; }
    }
    // The leak check runs on stored tests too, so a tightened check reaches the tests it would have refused.
    const stale = rec.tests && writerCheck({ claims: rec.claims, tests: rec.tests });
    if (stale) {
      Object.assign(rec.writer.at(-1), { refused: `on a later check, ${stale.why}`, leak: !!stale.leak });
      for (const f of ['claims', 'tests', 'runs']) delete rec[f];
    }
    Object.assign(rec, { model, hash: page.hash, kind: page.kind, versions: want });
    rec.writer ??= [];
    save();

    const writerPrompt = `${WRITER_RULES}\n\n=== PAGE ${key} ===\nSummary: ${page.summary}\n\n${page.text}`;
    while (!rec.tests && rec.writer.length < 2 && !stopped) {
      const attempt = rec.writer.length + 1;
      const last = rec.writer.at(-1);
      const r = await call(`${key}:writer${attempt}`, `${writerPrompt}${last ? `\n\nYour last reply was refused: ${last.refused}. Write the tests again so they pass.` : ''}`, { model: writerModel, args: bare, bound: BOUNDS.writer });
      if (!r) break;
      const got = r.status === 'ok' ? jsonOf(r.text) : null;
      const bad = r.status === 'ok' ? writerCheck(got) : { why: r.why };
      rec.writer.push({ attempt, refused: bad?.why ?? null, leak: !!bad?.leak, reply: r.text ?? '' });
      if (!bad) {
        rec.claims = got.claims;
        rec.tests = got.claims > MAX_CLAIMS ? [] : got.tests.map(t => ({ claim: String(t.claim ?? ''), task: t.task, files: t.files, check: t.check, terms: t.terms, values: t.values }));
      }
      save();
    }
    if (rec.tests && rec.claims <= MAX_CLAIMS) {
      rec.runs ??= [];
      for (const [i, test] of rec.tests.entries()) {
        const runs = (rec.runs[i] ??= {});
        const open = () => !stopped && claimVerdict(runs, model).verdict === 'unfinished';
        for (const name of RUNS) {
          if (!open()) break;
          const row = (runs[name] ??= { errors: [] });
          const prompt = name === 'given' ? `${GIVEN_INTRO}\n\n${page.text}\n\n---\n\n${test.task}\n\n${WORK_SUFFIX}` : `${test.task}\n\n${WORK_SUFFIX}`;
          const tools = name === 'given' ? LOCAL_TOOLS : OFF_TOOLS;
          while (!Object.hasOwn(row, 'reply') && row.errors.length < 2) {
            const r = await call(`${key}:${i + 1}:${name}${row.errors.length ? `#${row.errors.length + 1}` : ''}`, prompt, {
              model, args: workArgs(tools), bound: BOUNDS.work, files: test.files, inspect: (d, stream) => inFolder(d, stream, test.files),
            });
            if (!r) break;
            if (r.status === 'error') row.errors.push(r.why);
            else if (!r.inspected) row.errors.push('the run folder could not be read');
            else {
              Object.assign(row, workRow(r));
              fs.writeFileSync(path.join(dir, `${i + 1}.${name}.stream.jsonl`), r.stream);
            }
            save();
          }
          if (!open() || !Object.hasOwn(row, 'reply')) break;
          row.gradeErrors ??= [];
          while (!row.grade && row.gradeErrors.length < 2) {
            const r = await call(`${key}:${i + 1}:grade-${name}${row.gradeErrors.length ? `#${row.gradeErrors.length + 1}` : ''}`, `${gradePrompt(test, row)}${row.gradeErrors.length ? `\n\nYour last reply could not be read: give "items" exactly ${test.check.length} scores of 0 or 1.` : ''}`, { model: graderModel, args: bare, bound: BOUNDS.grade });
            if (!r) break;
            const got = r.status === 'ok' ? jsonOf(r.text) : null;
            if (Array.isArray(got?.items) && got.items.length === test.check.length && got.items.every(x => x === 0 || x === 1)) row.grade = { items: got.items, notes: String(got.notes ?? '') };
            else row.gradeErrors.push(r.status === 'ok' ? `unreadable grade: ${String(r.text).slice(0, 200)}` : r.why);
            save();
          }
          if (!row.grade) break;
        }
        if (claimVerdict(runs, model).verdict !== 'applied') break;
      }
    }
  }

  const spentBy = ledgerSpend(ledger);
  const costOf = key => sum(Object.entries(spentBy).filter(([n]) => n.startsWith(`${key}:`)).map(([, x]) => x));
  const total = earlier + sum(Object.values(spentBy));
  const out = results.map(({ key, recalled, rec, page, verdict }) => {
    const v = verdict ?? pageVerdict(rec, model);
    return {
      key, recalled, ...v, used: recalled && v.verdict === 'applied', hash: page?.hash, kind: page?.kind, claims: rec.claims, cost: Number(costOf(key).toFixed(4)),
      tests: (rec.tests ?? []).map((t, i) => ({
        claim: t.claim, task: t.task, check: t.check, terms: t.terms, values: t.values, verdict: claimVerdict(rec.runs?.[i], model).verdict,
        runs: Object.fromEntries(RUNS.filter(n => rec.runs?.[i]?.[n]).map(n => { const r = rec.runs[i][n]; return [n, { items: r.grade?.items ?? null, notes: r.grade?.notes, effort: r.effort, outside: r.outside, denied: r.denied, initModel: r.initModel, errors: r.errors }]; })),
      })),
    };
  });
  const at = new Date().toISOString();
  writeJson(path.join(outDir, 'at-work.json'), { model, at, budget, spent: Number(total.toFixed(4)), known: path.resolve(opt.known), pages: out });
  const used = out.filter(p => p.used);
  writeJson(path.join(outDir, 'used.json'), { model, at, from: path.resolve(opt.known), pages: used.map(p => ({ key: p.key, kind: p.kind, hash: p.hash, known: true })) });
  for (const p of out) {
    console.log(`${p.key} (${p.recalled ? 'recalled' : 'control'}): ${p.verdict}${p.claim ? ` at claim ${p.claim} of ${p.claims}` : ''}${p.why ? ` (${p.why})` : ''}${p.used ? ', used' : ''}; ${money(p.cost)}`);
    for (const [i, t] of p.tests.entries()) if (i < (p.claim ?? p.tests.length)) console.log(`  ${i + 1}. ${t.verdict}: ${t.task.replace(/\s+/g, ' ')}`);
  }
  console.log(`${used.length} of ${out.length} pages in used.json; spent ${money(total)} of ${money(budget)}.`);
  if (stopped || out.some(p => p.verdict === 'unfinished')) process.exitCode = 1;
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
