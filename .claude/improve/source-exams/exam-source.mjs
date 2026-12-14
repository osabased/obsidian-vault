// Source-exam replay (derived from exam-replay2.mjs): exams written from a refreshed source copy go through a vault
// copy's own lookupCall, free of model calls.
// usage: node exam-source.mjs <vaultCopy> <exams.json> [--null|--oracle|--oracle-old|--oracle-page|--all] [--out results.json] [--window 600]
//   exams.json: [{id, q, a, must_not:[phrase], key:[phrase], source, old, page}]  (key is optional; pass_keyed also requires it)  (source/old: raw/refs paths; page: "domain/slug" or null)
// A probe passes when every must-token of `a` (digit, "_" or inner capital) and at least half of its other words sit in
// one window of the text AND no must_not phrase sits in that same window (the window around the same anchor).
// Modes: --null (empty text), --oracle (text = the new source copy, tags/scripts stripped), --oracle-old (the replaced copy: should fail), --oracle-page (the page's
// own text), default = the vault's lookup. --all runs null, oracle and baseline and writes per-exam rows to --out.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const args = process.argv.slice(2);
const root = path.resolve(args[0]), examsFile = path.resolve(args[1]);
const opt = n => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const WINDOW = Number(opt('--window') ?? 600);
const SHARE = Number(opt('--share') ?? 0.5);
const imp = p => import(pathToFileURL(path.join(root, 'tools', 'lib', p)).href);
const startCwd = process.cwd();
process.chdir(root);
const { lookupCall } = await imp('handlers/lookup-call.mjs');
const STOP = new Set('a an the of and or to in on for with by is are was were be it its as at from that this which what how many who does do did their there'.split(' '));
const isMust = w => /\d|_|[a-z][A-Z]/.test(w);
const rawWords = s => s.normalize('NFKD').replace(/[^\p{L}\p{N}.\-_]+/gu, ' ').split(' ').map(w => w.replace(/^[.\-]+|[.\-]+$/g, '').replace(/^v(?=\d)/, '')).filter(w => w && !STOP.has(w.toLowerCase()));
const esc = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function positions(t, w) { const out = []; const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(w)}(?![\\p{L}\\p{N}])`, 'gu'); let m; while ((m = re.exec(t))) out.push(m.index); return out; }
// must_not phrases match as a case-insensitive run of words (punctuation and spacing ignored), not inside a longer word.
const squash = s => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Returns {ok, answer, stale}: answer = some window holds the answer; stale = a must_not phrase sits in an answer window;
// ok = some answer window holds no must_not phrase.
function hit(text, answer, mustNot = [], keys = []) {
  const all = [...new Set(rawWords(answer))];
  const must = [...new Set(all.filter(isMust).map(w => w.toLowerCase()))];
  const rest = [...new Set(all.filter(w => !isMust(w)).map(w => w.toLowerCase()))];
  if (!all.length) return { ok: false, answer: false, stale: false };
  const t = text.toLowerCase().normalize('NFKD');
  const mAt = must.map(w => positions(t, w));
  if (mAt.some(a => !a.length)) return { ok: false, answer: false, stale: false };
  const rAt = rest.map(w => positions(t, w));
  // keys: extra distinctive phrases of the new source that must sit in the same window (empty = the plain rule above)
  const kAt = keys.map(p => positionsLoose(t, p));
  if (kAt.some(a => !a.length)) return { ok: false, answer: false, stale: false };
  const anchors = must.length ? mAt[0] : rAt.flat();
  // must_not positions are measured in the same text, so look them up in t itself rather than the squashed copy.
  const nAt = mustNot.map(p => positionsLoose(t, p)).flat();
  let answerFound = false, staleHit = false, clean = false;
  for (const start of anchors) {
    if (!mAt.every(a => a.some(i => Math.abs(i - start) <= WINDOW)) || !kAt.every(a => a.some(i => Math.abs(i - start) <= WINDOW))) continue;
    const got = rAt.filter(a => a.some(i => Math.abs(i - start) <= WINDOW)).length;
    if (rest.length && got / rest.length < SHARE) continue;
    answerFound = true;
    if (nAt.some(i => Math.abs(i - start) <= WINDOW)) staleHit = true; else clean = true;
  }
  return { ok: clean, answer: answerFound, stale: staleHit };
}
// Loose phrase positions in the original (lowercased) text: words of the phrase joined by any non-alphanumeric run.
function positionsLoose(t, phrase) {
  const ws = squash(phrase).split(' ').filter(Boolean); const out = [];
  if (!ws.length) return out;
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${ws.map(esc).join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'gu'); let m;
  while ((m = re.exec(t))) out.push(m.index);
  return out;
}
const anyStaleAnywhere = (text, mustNot) => mustNot.some(p => positionsLoose(text.toLowerCase().normalize('NFKD'), p).length > 0);

const body = t => t.replace(/^---\n[\s\S]*?\n---\n/, '');
function visibleText(t) {
  const b = body(t);
  let extra = '';
  // Roblox release-note pages keep their lines as JSON in a script tag; list them as "- Status: text" like the markdown copies.
  if (b.includes('"ReleaseNotesText"')) { const re = /"ReleaseNotesText":"((?:[^"\\]|\\.)*)","ReleaseNotesType":"([^"]*)","Status":"([^"]*)"/g; let m; while ((m = re.exec(b))) { try { extra += `\n- ${m[3]}: ${JSON.parse('"' + m[1] + '"')}`; } catch { /* skip malformed line */ } } }
  if (!/<!DOCTYPE|<html/i.test(b.slice(0, 400))) return b;
  return b.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<\/(p|li|div|h\d|tr|section|pre|ul|ol)>|<br\s*\/?>/gi, '\n').replace(/<\/(td|th)>/gi, ' | ').replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n') + extra;
}
function findPage(key) { const [d, s] = key.split('/'); const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { const r = walk(p); if (r) return r; } else if (e.name === s + '.md') return p; } return null; }; return walk(path.join(root, 'wiki', d)); }

const exams = JSON.parse(fs.readFileSync(examsFile, 'utf8'));
const proj = path.join(root, '..', 'exam-proj');
fs.mkdirSync(proj, { recursive: true });

async function textFor(mode, e) {
  if (mode === 'null') return '';
  if (mode === 'oracle-old') return visibleText(fs.readFileSync(path.join(root, e.old), 'utf8'));
  if (mode === 'oracle') return visibleText(fs.readFileSync(path.join(root, e.source), 'utf8'));
  if (mode === 'oracle-page') { const f = e.page && findPage(e.page); return f ? fs.readFileSync(f, 'utf8') : ''; }
  const r = await lookupCall({ questions: e.q, cwd: proj, args: { prompt: e.q } });
  return (r?.update?.prompt ?? r?.deny ?? '').slice(e.q.length);
}
// Copies that a newer copy's `replaces:` names: the lookup may still quote them.
const superseded = new Set();
for (const f of fs.readdirSync(path.join(root, 'raw', 'refs')).filter(f => f.endsWith('.md'))) {
  const m = fs.readFileSync(path.join(root, 'raw', 'refs', f), 'utf8').slice(0, 1500).match(/^replaces:\s*'?([^'\n]+)'?/m);
  if (m) superseded.add(m[1]);
}
async function run(mode) {
  const rows = [];
  for (const e of exams) {
    const text = await textFor(mode, e);
    const h = hit(text, e.a, e.must_not ?? []);
    // Where the answer came from: the lookup labels each passage "page" or "raw file"; split the seed on its ### headings.
    const seg = mode === 'baseline' ? text.split(/(?=^### .*\([^()\n]*, [^,()\n]+\)[ \t]*$)/m) : [];
    const isRaw = x => /, raw file\)/.test(x.split('\n', 1)[0]);
    const pagesOnly = mode === 'baseline' ? hit(seg.filter(x => !isRaw(x)).join(''), e.a, e.must_not ?? []).ok : undefined;
    const rawOnly = mode === 'baseline' ? hit(seg.filter(isRaw).join(''), e.a, e.must_not ?? []).ok : undefined;
    const supersededServed = seg.map(x => x.match(/\((raw\/refs\/[^,]+), raw file\)/)?.[1]).filter(p => p && superseded.has(p));
    rows.push({ id: e.id, pass: h.ok, pass_strict: h.ok && !h.stale, pass_keyed: hit(text, e.a, e.must_not ?? [], e.key ?? []).ok, ...(mode === 'baseline' ? { pages_only_pass: pagesOnly, raw_only_pass: rawOnly, superseded_copies_served: supersededServed } : {}), answer_present: h.answer, stale_in_answer_window: h.stale, stale_anywhere: anyStaleAnywhere(text, e.must_not ?? []), chars: text.length });
    if (process.env.MISSES && !h.ok) console.error('MISS', mode, e.id, '|', e.q, '|', e.a, h.answer ? '(answer present, stale in window)' : '');
  }
  return rows;
}
const sum = rows => ({ pass: rows.filter(r => r.pass).length, pass_strict: rows.filter(r => r.pass_strict).length, pass_keyed: rows.filter(r => r.pass_keyed).length, n: rows.length, answer_present: rows.filter(r => r.answer_present).length, stale_in_answer_window: rows.filter(r => r.stale_in_answer_window).length, stale_anywhere: rows.filter(r => r.stale_anywhere).length, ...(rows[0] && 'pages_only_pass' in rows[0] ? { pages_only_pass: rows.filter(r => r.pages_only_pass).length, raw_only_pass: rows.filter(r => r.raw_only_pass).length, exams_served_a_superseded_copy: rows.filter(r => r.superseded_copies_served?.length).length } : {}), chars_per: Math.round(rows.reduce((s, r) => s + r.chars, 0) / rows.length) });
const modes = args.includes('--all') ? ['null', 'oracle', 'oracle-old', 'baseline'] : [args.includes('--null') ? 'null' : args.includes('--oracle-page') ? 'oracle-page' : args.includes('--oracle-old') ? 'oracle-old' : args.includes('--oracle') ? 'oracle' : 'baseline'];
const result = { date: '2026-12-13', window: WINDOW, share: SHARE, summary: {}, exams: {} };
for (const m of modes) { const rows = await run(m); result.summary[m] = sum(rows); for (const r of rows) (result.exams[r.id] ??= {})[m] = r; }
if (modes.includes('oracle') && modes.includes('baseline')) {
  const ids = Object.keys(result.exams);
  result.headroom = ids.filter(id => result.exams[id].oracle.pass && !result.exams[id].baseline.pass);
  result.summary.headroom = result.headroom.length;
  result.headroom_keyed = ids.filter(id => result.exams[id].oracle.pass_keyed && !result.exams[id].baseline.pass_keyed);
  result.summary.headroom_keyed = result.headroom_keyed.length;
}
const out = opt('--out') && path.resolve(startCwd, opt('--out'));
if (out) fs.writeFileSync(out, JSON.stringify(result, null, 1));
console.log(JSON.stringify(out ? result.summary : result.summary));
