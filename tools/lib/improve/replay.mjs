import fs from 'node:fs';
import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { statePath, vaultPath } from '../vault.mjs';
import { lookupCall } from '../handlers/lookup-call.mjs';
import { setTimeout as sleep } from 'node:timers/promises';
import { buildIndex } from '../index.mjs';
import { RACY_MS } from '../cache.mjs';
import { escapeRegExp } from '../rules.mjs';

// The free exam replay: each exam's question goes through the vault's own lookup, and it passes when its answer sits in
// one window of the passages the lookup returns. No model runs, so a replay costs nothing and gives the same result on
// the same vault and code. Audited on the re-check probes (docs/design-improve.md, Evaluator).

export const examsFile = () => statePath('improve', 'exams.jsonl');

// A table whose entries each name a function a run calls throws at load, naming the entry, when one lacks it, so a bad
// entry never reaches a night's run.
export function checkTable(what, table, fns) {
  for (const [name, entry] of Object.entries(table)) {
    const missing = fns.filter(f => typeof entry?.[f] !== 'function');
    if (missing.length) throw new Error(`${what} "${name}" has no ${missing.join(' or ')} function`);
  }
  return table;
}

const WINDOW = 600;
// Of the answer's words that are not must-have tokens, the share one window has to hold.
const SHARE = 0.5;
const STOP = new Set('a an the of and or to in on for with by is are was were be it its as at from that this which what how many who does do did their there'.split(' '));
// Must-have tokens: anything with a digit, an underscore or an inner capital (ids, numbers, names such as OneShot).
const isMust = w => /\d|_|[a-z][A-Z]/.test(w);
const NUMBER_WORDS = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
// "4×4" and "4 x 4" are the grid 4x4.
const flat = s => s.normalize('NFKD').replace(/(\d)\s*[×x]\s*(\d)/g, '$1x$2');
// A dotted name is its parts, so Datatype.Collection.Root matches a text that writes Collection.Root.
const rawWords = s => flat(s).replace(/[^\p{L}\p{N}._-]+/gu, ' ').replace(/(?<=\p{L})\.(?=\p{L})/gu, ' ').split(' ').map(w => w.replace(/^[.-]+|[.-]+$/g, '').replace(/^v(?=\d)/, '')).filter(w => w && !STOP.has(w.toLowerCase()));
function find(t, re) {
  const out = [];
  let m;
  while ((m = re.exec(t))) out.push(m.index);
  return out;
}
// A number of up to five digits after # is a row id in a settings sheet (#15), not a value; six are a colour.
export const positions = (t, w, tail = '') => find(t, new RegExp(`(?<![\\p{L}\\p{N}${/^[\d.]{1,5}$/.test(w) ? '#' : ''}])${escapeRegExp(w)}${tail}(?![\\p{L}\\p{N}])`, 'gu'));

// The ways a text may write a must-have token: a number up to twenty as its word, Grid8x8 as 8x8 and back, and a decimal as the
// text rounds it, to two significant digits or more (44.9979 as 45 or 45.00).
function mustAt(t, w) {
  const at = positions(t, w);
  if (/^\d+$/.test(w) && Number(w) <= 20) at.push(...positions(t, NUMBER_WORDS[Number(w)]));
  const grid = /^(grid)?(\d+x\d+)$/.exec(w);
  if (grid) at.push(...positions(t, grid[1] ? grid[2] : `grid${w}`));
  if (/^-?\d+\.\d+$/.test(w)) {
    for (const m of t.matchAll(/(?<![\p{L}\p{N}#.])-?\d+(?:\.\d+)?(?![\p{L}\p{N}]|\.\d)/gu)) {
      const decimals = m[0].split('.')[1]?.length ?? 0;
      const sig = m[0].replace(/[-.]/g, '').replace(/^0+/, '').length;
      if (m[0] !== w && sig >= 2 && Number(Number(w).toFixed(decimals)) === Number(m[0])) at.push(m.index);
    }
  }
  return at;
}
// The other words match with a plain ending changed (widths as width, tilt as tilted).
function restAt(t, w) {
  const n = NUMBER_WORDS.indexOf(w);
  if (n >= 0) return [...positions(t, w), ...positions(t, String(n))];
  const stem = w.length > 4 ? w.replace(/(?:ies|es|s|ing|ed)$/, '') : w;
  return positions(t, stem, '(?:s|es|ed|ing|ings|ies|y|e|ly)?');
}

// A window passes when it holds every must-have token, at least SHARE of the answer's other words of three letters or
// more, and none of the exam's must-not tokens. Must-not is judged in the window, not the whole text: raw/ keeps a
// source's older copies, which still hold the stale value a must-not names, and lookups reach them.
export function hit(text, answer, mustNot = []) {
  const all = [...new Set(rawWords(answer))];
  const must = [...new Set(all.filter(isMust).map(w => w.toLowerCase()))];
  const rest = [...new Set(all.filter(w => !isMust(w) && w.length >= 3).map(w => w.toLowerCase()))];
  if (!must.length && !rest.length) return false;
  const t = flat(text.toLowerCase());
  const mAt = must.map(w => mustAt(t, w));
  if (mAt.some(a => !a.length)) return false;
  const rAt = rest.map(w => restAt(t, w));
  const nAt = mustNot.map(w => positions(t, flat(w.toLowerCase())));
  const near = (a, start) => a.some(i => Math.abs(i - start) <= WINDOW);
  const anchors = must.length ? mAt[0] : rAt.flat();
  for (const start of anchors) {
    if (!mAt.every(a => near(a, start)) || nAt.some(a => near(a, start))) continue;
    const got = rAt.filter(a => near(a, start)).length;
    if (!rest.length || got / rest.length >= SHARE) return true;
  }
  return false;
}

// How each kind of exam is put to the vault and graded, with an optional prepare run once before a replay's exams of
// that kind. An exam names its kind; lookup is the default.
export const KINDS = checkTable('exam kind', {
  lookup: {
    // Saved sources reach a lookup through the index alone, and after a commit no watcher may have built this version's
    // index yet, which would read as a drop in every exam a source answers. A note indexed within RACY_MS of its save
    // isn't trusted by its mtime, and the next search ranks it from its file with other scores, so a replay right after
    // an edit gave 48 of 78 exams other passages than the next one did (.claude/improve/stable/). The build waits that
    // window out, so every note saved before the replay is indexed as it is.
    async prepare() {
      if (process.env.VAULT_INDEX === '0') return;
      await sleep(RACY_MS);
      await buildIndex();
    },
    async passages(exam) {
      const r = await lookupCall({ questions: exam.q, cwd: vaultPath(), args: { prompt: exam.q } });
      return (r?.update?.prompt ?? r?.deny ?? '').slice(exam.q.length);
    },
    grade: (text, exam) => hit(text, exam.a, exam.must_not),
  },
}, ['passages', 'grade']);

const str = x => typeof x === 'string' && x.trim() !== '';
// The exams in .state/improve/exams.jsonl. A row that can't be run throws, naming its line and id.
export function readExams(file = examsFile()) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  const seen = new Set();
  return text.split(/\r?\n/).flatMap((line, i) => {
    if (!line.trim()) return [];
    const bad = why => { throw new Error(`exams.jsonl line ${i + 1}: ${why}`); };
    let row;
    try { row = JSON.parse(line); } catch { bad('not JSON'); }
    const id = str(row?.id) ? row.id : bad('no id');
    const named = why => bad(`exam ${id} ${why}`);
    if (seen.has(id)) named('repeats an id');
    seen.add(id);
    if (!str(row.q) || !str(row.a)) named('needs a question q and an answer a');
    if (row.must_not !== undefined && !(Array.isArray(row.must_not) && row.must_not.every(str))) named('has a must_not that is not a list of words');
    const kind = row.kind ?? 'lookup';
    if (!Object.hasOwn(KINDS, kind)) named(`has kind ${kind}, which is not one of ${Object.keys(KINDS).join(', ')}`);
    return [{ ...row, kind }];
  });
}

// One exam's lookup and grade, in this thread or a pool worker's.
export async function runExam(exam) {
  const t = performance.now();
  const kind = KINDS[exam.kind ?? 'lookup'];
  const text = await kind.passages(exam);
  return { pass: kind.grade(text, exam), chars: text.length, ms: Math.round(performance.now() - t) };
}

// A lookup is CPU-bound and runs alone in a thread, so a pool of worker threads replays the exams in parallel: 78 exams
// took 88 s in one thread and 13 s in eight, with the same result for each.
const POOL = Math.max(1, Math.min(8, Math.floor(os.availableParallelism() / 2)));
// replay names the replay.mjs whose runExam the workers call, such as a copy of an earlier commit's, and env their
// environment.
export function pooled(exams, size = POOL, { replay, env } = {}) {
  return new Promise((resolve, reject) => {
    const out = {};
    let next = 0;
    const workers = Array.from({ length: Math.min(size, exams.length) }, () => new Worker(new URL('./replay-worker.mjs', import.meta.url), { workerData: { replay }, ...(env && { env }) }));
    const end = err => { for (const w of workers) w.terminate(); if (err) reject(err); else resolve(out); };
    for (const w of workers) {
      const feed = () => { if (next < exams.length) w.postMessage(exams[next++]); };
      w.on('message', m => {
        if (m.error) return end(new Error(m.error));
        out[m.id] = m.result;
        if (Object.keys(out).length === exams.length) end(); else feed();
      });
      w.on('error', end);
      feed();
    }
  });
}

// per holds each exam's result by id, so a later replay compares the exams both ran even when the set changed.
export async function replay(exams, { threads = POOL } = {}) {
  for (const kind of new Set(exams.map(e => e.kind ?? 'lookup'))) await KINDS[kind].prepare?.();
  const t0 = performance.now();
  let per = {};
  if (threads > 1 && exams.length > 1) per = await pooled(exams, threads);
  else for (const exam of exams) per[exam.id] = await runExam(exam);
  const n = exams.length;
  const rows = Object.values(per);
  const pass = rows.filter(r => r.pass).length;
  const chars = rows.reduce((a, r) => a + r.chars, 0);
  return {
    score: n ? pass / n : null,
    valid: n > 0,
    metrics: { pass, n, chars_per: n ? Math.round(chars / n) : 0, ms_per: n ? Math.round((performance.now() - t0) / n) : 0 },
    per,
  };
}
