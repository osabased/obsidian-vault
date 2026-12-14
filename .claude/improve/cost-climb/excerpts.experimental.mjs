import { headingsOf, undelivered, isRetired } from './rules.mjs';
import { words, K1, B, rankerOf } from './search.mjs';
import { shortHash, logError } from './vault.mjs';
import { indexRanker } from './index.mjs';
import { copyStem } from './sources.mjs';

// SQLite binds only scalars, and a half-typed note's frontmatter can hold anything.
const str = x => (typeof x === 'string' ? x : null);

const titleOf = n => str(n.data?.title) ?? String(n.slug ?? '').replace(/-/g, ' ');
const same = (a, b) => a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Sections that only link onward: an excerpt of one carries names without the facts behind them.
const NAV = /^(?:mentioned in|see also|related(?: pages| notes)?|connected notes|backlinks)$/i;

// A passage reads as the page renders: a link as its label, and the parenthesised links that cite a claim's sources
// dropped, since a passage names its page and an agent answers from the text. Wikilink syntax took 8% of the bench
// vault's page text, and the citations 2%.
const plainLinks = text => text
  .replace(/[ \t]*\(\[\[[^\]\n]+\]\](?:,\s*\[\[[^\]\n]+\]\])*\)/g, '')
  .replace(/\[\[[^\]|\n]+\|([^\]\n]+)\]\]/g, '$1')
  .replace(/\[\[([^\]|\n]+)\]\]/g, '$1');

// A note's sections, the lead before its first heading included, each with its line span in body and a context that
// names the note and the headings above it, so a section that never repeats its subject still matches it. A section's
// path leaves out a top heading that repeats the note's title, and its text shows links as plain text. Footnote
// definitions sit at the end of a page, so each is taken out of the last section and shown under every section that
// cites it: otherwise the last section grows past what a lookup shows, and the others lose their sources and labels.
export function sectionsOf(n, body) {
  const defs = new Map();
  const lines = body.split(/\r?\n/).map(l => {
    const m = /^\[\^([^\]\s]+)\]:/.exec(l);
    if (!m) return l;
    if (!defs.has(m[1])) defs.set(m[1], l);
    return '';
  });
  const cite = t => {
    const ids = [...new Set([...t.matchAll(/\[\^([^\]\s]+)\]/g)].map(m => m[1]))].filter(id => defs.has(id));
    return ids.length ? `${t}\n${ids.map(id => defs.get(id)).join('\n')}` : t;
  };
  const heads = headingsOf(body);
  const title = titleOf(n);
  const out = [];
  const lead = lines.slice(0, heads[0]?.line ?? lines.length).join('\n').trim();
  if (lead) out.push({ line: 0, stop: heads[0]?.line ?? lines.length, heading: '', path: '', text: plainLinks(cite(lead)) });
  const stack = [];
  heads.forEach((h, i) => {
    while (stack.length && stack.at(-1).level >= h.level) stack.pop();
    stack.push(h);
    const stop = heads[i + 1]?.line ?? lines.length;
    const text = plainLinks(cite(lines.slice(h.line + 1, stop).join('\n').trim()));
    const named = same(stack[0].text, title) ? stack.slice(1) : stack;
    out.push({ line: h.line, stop, heading: h.text, path: named.map(x => x.text).join(' › '), text, nav: stack.some(x => NAV.test(x.text)) });
  });
  return out.map(s => ({ ...s, ctx: `${title} › ${s.path} · ${str(n.summary) ?? ''}` }));
}

// A note's sections, all of them and those a ranking reads with their words counted. memo keeps them by note key for
// one lookup, whose questions rank the same pages again.
function tokenized(n, body, memo) {
  const kept = memo?.get(n.key);
  if (kept?.body === body) return kept;
  const all = sectionsOf(n, body);
  const docs = all.filter(s => s.text && !s.nav).map(s => {
    const tf = new Map();
    const ctx = words(s.ctx);
    const text = words(`${s.heading} ${s.text}`);
    for (const w of ctx) tf.set(w, (tf.get(w) ?? 0) + 2);
    for (const w of text) tf.set(w, (tf.get(w) ?? 0) + 1);
    // Bare numbers, such as asset ids, don't count toward a section's length, so a table of ids isn't ranked as a long
    // section that only mentions the words it lists them for.
    return { ...s, tf, len: 2 * ctx.length + text.length - text.filter(w => /^\d+$/.test(w)).length };
  });
  const out = { body, all, docs };
  memo?.set(n.key, out);
  return out;
}

// The sections of the notes given, best first for the words, by BM25 over those sections alone with a section's context
// weighing twice its text. entries are { n, body, rank }, rank being the note's place among the search's hits.
export function rankSections(entries, query, memo = null) {
  const terms = [...new Set(words(query))];
  if (!terms.length) return [];
  const docs = entries.flatMap(({ n, body, rank }) => tokenized(n, body, memo).docs.map(s => ({ ...s, rel: n.rel, key: n.key, rank })));
  if (!docs.length) return [];
  const avg = docs.reduce((s, d) => s + d.len, 0) / docs.length || 1;
  const idf = new Map(terms.map(t => {
    const df = docs.filter(d => d.tf.has(t)).length;
    return [t, Math.log(1 + (docs.length - df + 0.5) / (df + 0.5))];
  }));
  for (const d of docs) {
    d.score = terms.reduce((s, t) => {
      const f = d.tf.get(t) ?? 0;
      return s + (f && (idf.get(t) * f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / avg)));
    }, 0);
  }
  return docs.filter(d => d.score > 0).sort((a, b) => b.score - a.score || a.rank - b.rank || a.line - b.line);
}

// The best sections that fit in budget characters, in the order the notes ranked and then as each note runs, so an
// excerpt reads as its page does. A section longer than the budget left is passed over for shorter ones after it, and one
// past perPage from its note for sections of other notes.
// With lead, the lead best notes first get up to leadShare of the budget, free of perPage: the answer to a question is
// most often a detail of its best page, which a cap per page would cut to two sections. Sections of the notes after the
// lead add at most rest characters; a lead note's section too long for its share may still follow, within perPage.
function pickSections(ranked, budget, perPage = Infinity, { lead = 0, leadShare = 0, rest = Infinity } = {}) {
  const chosen = new Set();
  const per = new Map();
  let used = 0;
  const take = s => {
    per.set(s.key, (per.get(s.key) ?? 0) + 1);
    chosen.add(s);
    used += s.text.length;
  };
  if (lead) for (const s of ranked) if (s.rank < lead && used + s.text.length <= budget * leadShare) take(s);
  let after = 0;
  for (const s of ranked) {
    const later = s.rank >= lead;
    if (chosen.has(s) || used + s.text.length > budget || (later && after + s.text.length > rest) || (per.get(s.key) ?? 0) >= perPage) continue;
    take(s);
    if (later) after += s.text.length;
  }
  return [...chosen].sort((a, b) => a.rank - b.rank || a.line - b.line);
}

// The pages a prompt's excerpts may come from: those the session reads, less any delivery holds back and those hidden
// leaves out. Rules come by their own routes, whole.
const eligible = (notes, hidden = () => false) => notes.filter(n => n.type === 'page' && !isRetired(n) && !undelivered(n) && !hidden(n));

// The index ranks without reading a note, where it serves, over the pages of the pool's domains, so a domain the session
// doesn't read takes no candidate's place; its document frequencies count every such page, the pool's alone in memory,
// so the two can order hits apart. Over every note, before it took pages of the pool's domains alone, its first 80
// candidates held the same top three as its first 400 for each of 735 prompts (fresh-a's search split and real ones,
// 2026-12-08), in a quarter of the time.
// The sources named come after the pages, from a query of their own: ranked in one pool with the pages, sources took 55
// of the 80 candidates on this vault, and their words moved the pages' own order (2026-12-09).
function rank(pool, sources = []) {
  let indexed = null;
  let saved = null;
  try {
    indexed = indexRanker({ pool: 80, kind: 'page', domains: [...new Set(pool.map(n => n.domain))] });
    if (indexed && sources.length) saved = indexRanker({ pool: SOURCE_POOL, sources });
  } catch (e) { logError('search index', e); }
  let memory = null;
  // Sources come only through the index: read in memory, the 260 or so that this vault's pages name added 3.2 s to a lookup
  // (2026-12-09), and a docs bundle of thousands would outlast the hook's timeout.
  const inMemory = query => (memory ??= rankerOf(pool))(query);
  if (!indexed) return inMemory;
  return query => {
    try { return [...indexed(query).hits, ...(saved?.(query).hits ?? [])]; } catch (e) {
      logError('search index', e);
      return inMemory(query);
    }
  };
}
const SOURCE_POOL = 40;

// A source file under raw/refs/ stands in a pool as a note of its own, titled by its file name less a copy's hash.
const rawNote = h => ({ key: h.key, rel: h.rel, slug: copyStem(h.rel), data: {} });

// A saved source reaches a session only through a page it reads that names it in `source`: the file, a copy of it, or the
// bundle or doc set folder holding it. So a source goes where its domain's pages go, and only once /ingest took it in,
// which scanned it for secrets first. Another file of its name less the extension is another source, which /ingest may
// never have scanned; a copy refresh saved, <stem>.<8 hex>[-n].<ext>, keeps the source's extension.
const extOf = rel => /\.[^./]*$/.exec(rel)?.[0] ?? '';
const stemOf = rel => `${rel.slice(0, rel.lastIndexOf('/') + 1)}${copyStem(rel)}${extOf(rel)}`;
const isCopy = rel => /\.[0-9a-f]{8}(?:-\d+)?$/.test(rel.slice(rel.lastIndexOf('/') + 1).replace(/\.[^.]*$/, ''));
function sourcesNamed(pool) {
  const named = new Set();
  const paths = new Set();
  const stems = new Set();
  for (const n of pool) {
    for (const s of [n.data?.source].flat()) {
      if (typeof s !== 'string' || !s.startsWith('raw/refs/')) continue;
      const rel = s.replace(/\/+$/, '');
      paths.add(rel);
      named.add(rel.toLowerCase());
      stems.add(stemOf(rel).toLowerCase());
    }
  }
  // A page may spell a source's name in another case than the disk does, which Windows and macOS read as one file.
  const reaches = file => {
    const rel = file.toLowerCase();
    return named.has(rel) || (isCopy(file) && stems.has(stemOf(file).toLowerCase()))
      || rel.split('/').slice(2, -1).some((_, i, dirs) => named.has(`raw/refs/${dirs.slice(0, i + 1).join('/')}`));
  };
  return { reaches, paths: [...paths] };
}

export const sectionMark = s => `sec|${s.key}|${s.line}|${shortHash(s.text)}`;

// The sections of the best `top` pages for a prompt that fit in budget characters of text, less those seen(mark) says the
// session was shown, each with its note's title and label.
export function promptExcerpts(notes, said, opts = {}) {
  return excerptsOf(prepare(notes, opts.raw, opts.hidden), said, opts);
}
// What excerpts read of a set of notes, made once for all of a lookup's questions.
function prepare(notes, raw, hidden) {
  const pool = eligible(notes, hidden);
  const { reaches, paths } = raw ? sourcesNamed(pool) : { reaches: () => false, paths: [] };
  return { pool, byKey: new Map(pool.map(n => [n.key, n])), reaches, paths, memo: new Map() };
}
function excerptsOf({ pool, byKey, reaches, paths, memo }, said, { budget = 6000, top = 3, perPage = Infinity, lead = 0, leadShare = 0, rest = Infinity, seen = () => false, ranker = null, rawShare = 1, topSources = 10 } = {}) {
  if (!pool.length) return [];
  const entries = [];
  // Sources rank after the pages and are counted apart, so they neither take the best page's lead share nor its place.
  let pages = 0;
  let sources = 0;
  for (const h of (ranker ?? rank(pool, paths))(said)) {
    const page = byKey.get(h.key);
    const n = page ?? (h.label === 'raw file' && reaches(h.rel) ? rawNote(h) : null);
    if (!n || (page ? pages >= top : sources >= topSources)) continue;
    if (!tokenized(n, h.body, memo).all.some(s => s.text && !seen(sectionMark({ ...s, key: n.key })))) continue;
    entries.push({ n, body: h.body, rank: page ? pages++ : top + sources++, label: h.label });
  }
  const byEntry = new Map(entries.map(e => [e.n.key, e]));
  // Pages and sources rank their sections apart, so a source's words can't move which page sections show. Sources pick
  // first, within rawShare of the budget, the best one free of perPage, and the pages fill what they leave. In the replay
  // below, 0.2 found as many answer-key terms as 0.35 and kept more page text, and 0.5 found one more (2026-12-09); see
  // lookupExcerpts for the share a lookup gives them.
  const MINREL = Number(process.env.LK_MINREL ?? 0);
  const fresh = list => { const r = rankSections(list, said, memo).filter(s => !seen(sectionMark(s))); const top0 = r[0]?.score ?? 0; return MINREL ? r.filter((s, i) => i === 0 || s.score >= MINREL * top0) : r; };
  const isRaw = e => e.label === 'raw file';
  const fromSources = sources && rawShare > 0 ? pickSections(fresh(entries.filter(isRaw)), budget * rawShare, perPage, { lead: top + 1, leadShare: 1 }) : [];
  const left = budget - fromSources.reduce((n, x) => n + x.text.length, 0);
  const fromPages = pickSections(fresh(entries.filter(e => !isRaw(e))), left, perPage, { lead, leadShare, rest });
  return [...fromPages, ...fromSources].map(x => ({ ...x, label: byEntry.get(x.key).label, title: titleOf(byEntry.get(x.key).n) }));
}

// The questions in a lookup request: its lines, numbered items and sentences that end in a question mark, less list numbering and
// labels such as "Q1:", each of three words or more. A line that introduces a list (ending in a colon) and one that says
// how to answer ("Give facts, note keys and trust labels") ask nothing. A request that splits into none is one question.
const ANSWER_SHAPE = /^(?:please\s+)?(?:give|return|include|list|answer with|reply with|cite)\b.*\b(?:facts?|keys?|labels?|gotchas|sources?)\b/i;
const ANSWER_TAIL = /(?<=[.?!])\s+(?:please\s+)?(?:give|return|include|list|answer with|reply with|cite)\b[^.?!]*\b(?:facts?|keys?|labels?|gotchas|sources?)\b[^.?!]*[.?!]?\s*$/i;
// Agents often number their questions on one line ("…from the vault: 1) … 2) …"). A run of markers counting up from 1
// starts a line at each, so a stray "2." or "3)" inside a sentence, with no 1 before it, splits nothing.
function lineNumbered(line) {
  const at = [];
  let next = 1;
  for (const m of line.matchAll(/(?:^|\s)(?:\((\d{1,2})\)|(\d{1,2})[.)]|q(\d{1,2})[.):])(?=\s)/gi)) {
    if (Number(m[1] ?? m[2] ?? m[3]) !== next) continue;
    at.push(m.index);
    next++;
  }
  if (at.length < 2) return line;
  // The words before the first marker ("From the X article:") stay with the first question, since later questions are
  // searched with its words too.
  return [line.slice(0, at[1]), ...at.slice(1).map((p, i) => line.slice(p, at[i + 2]))].join('\n');
}
export function questionsIn(text) {
  const parts = String(text).split(/\r?\n/).map(lineNumbered).join('\n').split(/\r?\n+|(?<=\?)\s+/)
    .map(l => l.replace(/^\s*(?:[-*•]|\(?\d+[.)]|q\d+[.):]?)\s*/i, '').trim())
    // A closing "Give facts and keys." asks nothing, unless cutting it leaves too little to search with.
    .map(l => { const cut = l.replace(ANSWER_TAIL, '').trim(); return words(cut).length >= 3 ? cut : l; })
    .filter(l => words(l).length >= 3 && !l.endsWith(':') && !ANSWER_SHAPE.test(l));
  return parts.length ? parts : [String(text)];
}

// Excerpts for each question of a lookup request: each question's share of budget goes to the best sections of its best
// top pages, half of it to its best page's sections and the rest at most perPage from one page, and a section another
// question already took is left to it. A wide pool with a cap per page finds the one relevant section of a long catch-all
// page that ranks low as a whole; the lead page's share keeps the detail a question turns on, which the cap alone cut
// (in a replay of 322 bench lookups, before the cap on later pages below, 24000 chars this way showed 0.32 of the answer
// pages' text against 0.16 capped).
// The files under raw/refs/ that the pool's pages name come after them, through the index, so the part of a source its
// page leaves out still answers (with a docs bundle saved there, the answer-key terms the fresh-a search seeds held on
// tasks no page covers rose from 11 of 23 to 18, and stayed 77 of 77 on covered tasks, 2026-12-09). A later question is
// searched with the first one's words too, since it often names its subject only there ("What check do the docs recommend
// instead?"). With that and sources at 0.35 of each question's share, against neither at 0.2, the exact-match answer-key
// items the excerpts held rose from 92 of 102 to 97 on fresh-a's search split and from 20 of 23 to 22 on cross-a's, and the
// page excerpts held the same 81 and 13 (2026-12-09).
// The pages after the best take at most restShare of the share, so the half a short best page leaves goes unspent rather
// than to pages that rank low, but never less than restFloor of the budget, since in a lookup of many questions a share's
// 0.3 is shorter than many sections (`reference/delivery.md` has the replay that set both). Empty when no question finds
// any.
const E = (k, d) => (process.env[k] === undefined ? d : Number(process.env[k]));
export function lookupExcerpts(notes, text, o = {}) {
  const { budget = 24000, most = 8, top = E('LK_TOP', 40), perPage = E('LK_PERPAGE', 2), lead = 1, leadShare = E('LK_LEADSHARE', 0.5), restShare = E('LK_RESTSHARE', 0.3), restFloor = E('LK_RESTFLOOR', 0.1), raw = true, rawShare = E('LK_RAWSHARE', 0.35) } = o;
  const prepared = prepare(notes, raw);
  if (!prepared.pool.length) return [];
  const qs = questionsIn(text).slice(0, most);
  const ranker = rank(prepared.pool, prepared.paths);
  const taken = new Set();
  const share = Math.max(1500, Math.floor(budget / qs.length));
  const rest = Math.max(share * restShare, budget * restFloor);
  return qs.map(q => {
    const found = excerptsOf(prepared, q === qs[0] ? q : `${q} ${qs[0]}`, { budget: share, top, perPage, lead, leadShare, rest, seen: m => taken.has(m), ranker, rawShare });
    for (const s of found) taken.add(sectionMark(s));
    return { question: q, found };
  }).filter(x => x.found.length);
}
