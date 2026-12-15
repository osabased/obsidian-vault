import { vaultPath, filesIn } from './vault.mjs';
import { loadNotes, undelivered, isRetired, kindLabel, normTopic, clip, cmp, PAGE_KINDS, footnotes, labelText, validLabel, uncommented } from './rules.mjs';
import { parse } from './frontmatter.mjs';
import { quoteTexts, sourceTexts, IMAGES, isHtml, htmlBody } from './quotes.mjs';
import { cachedHashes, fileText } from './sources.mjs';
import { shownBody } from './tldr.mjs';
import { indexRanker } from './index.mjs';
import { logError } from './vault.mjs';

export const KINDS = ['rule', 'taste', 'practice', 'knowledge', 'page', ...PAGE_KINDS];

// A word of one letter, such as C or S, is a word, but for a and I. The tails ll, re and ve are no words, wherever they
// come from, as in "re-render".
const STOP = new Set('a i an and are as at be but by can do does for from has have how in is it its ll not of on or re so than that the then there these they this to was ve we were what when which who why will with you your'.split(' '));
// Roughly singular, so "buttons" finds "button" and "entries" finds "entry". Both sides fold alike, so a word folded
// wrongly still finds itself.
const stem = w => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && /[^isu]s$/.test(w) ? w.slice(0, -1) : w);
// Han and kana run on without spaces, and a Hangul word carries its particles, so a run of them counts as each character
// and each pair of characters in it. The prolonged sound mark ー is in no script of its own but sits inside katakana words.
const CJK = String.raw`\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Hang}ー`;
const TOKEN = new RegExp(String.raw`([${CJK}]+)|([[\p{L}\p{N}]--[${CJK}]]+)`, 'gv');
const grams = run => {
  const cs = [...run];
  return [...cs, ...cs.slice(1).map((c, i) => cs[i] + c)];
};
// Accents go, but a kana's voicing mark makes another word, so it stays, and NFC puts it and Hangul's syllables back
// together. A contraction's tail goes first, so the s of "it's" isn't the word S, whatever mark stands for the
// apostrophe: NFKD would turn ´ into a space.
const TAIL = /(?<=[\p{L}\p{N}\p{M}])['’‘´`′＇]+(?:s|t|d|m|ll|re|ve)(?![\p{L}\p{N}\p{M}])/giu;
const fold = s => String(s ?? '').replace(TAIL, '').normalize('NFKD').replace(/[^\P{M}゙゚]/gu, '').normalize('NFC')
  .toLowerCase();
export function words(s) {
  const out = [];
  for (const [, run, word] of fold(s).matchAll(TOKEN)) {
    if (run) out.push(...grams(run));
    else if (!STOP.has(word)) out.push(stem(word));
  }
  return out;
}

// An API name is one word in the text and several in what people type, so a query also asks for each run of two to
// four of its words joined: "ui blur" finds UIBlur, "animation clip provider" AnimationClipProvider. Splitting the names
// in the notes instead found more class docs but led lookups to pages that only use the name in code.
const JOINED = 4;
export function queryWords(s) {
  const out = words(s);
  // Runs break at stopwords, so "a part" doesn't ask for "apart".
  const plain = [...fold(s).matchAll(TOKEN)].map(([, run, word]) => (run || STOP.has(word) ? null : word));
  for (let i = 0; i < plain.length; i++) {
    for (let n = 2; n <= JOINED && i + n <= plain.length; n++) {
      const run = plain.slice(i, i + n);
      if (run.includes(null)) break;
      out.push(stem(run.join('')));
    }
  }
  return out;
}

// BM25 with each field's words counted by its weight, so a word in a note's name weighs as three in its body. K1 is
// above the usual 1.2, so a page that keeps using a word outranks one that names it in passing.
export const K1 = 2;
export const B = 0.75;
function bag(fields) {
  const tf = new Map();
  let len = 0;
  for (const [weight, text] of fields) {
    const ws = words(text);
    for (const w of ws) tf.set(w, (tf.get(w) ?? 0) + weight);
    len += weight * ws.length;
  }
  return { tf, len };
}

// Each word's document frequency is counted once per corpus, so many queries against one ranker stay cheap.
function corpus(docs) {
  const avg = docs.reduce((s, d) => s + d.len, 0) / docs.length || 1;
  const df = new Map();
  for (const d of docs) for (const w of d.tf.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  return terms => {
    const idf = new Map(terms.map(t => [t, Math.log(1 + (docs.length - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5))]));
    const score = d => terms.reduce((s, t) => {
      const f = d.tf.get(t) ?? 0;
      return s + (f && (idf.get(t) * f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / avg)));
    }, 0);
    return docs.map(d => ({ ...d, score: score(d) })).filter(d => d.score > 0).sort((a, b) => b.score - a.score || cmp(a.key, b.key));
  };
}

export const label = n => (n.type === 'rule' ? (n.kind === 'knowledge' ? 'knowledge rule' : 'rule') : n.type === 'page' ? kindLabel(n.kind) : 'note');

// A rule's lead is its Do, Not and Because lines, which count in their own field, so its body counts from its first
// section. Comments are hidden, as Obsidian hides them.
// What a hit shows of a note, apart from its words. The index reads it only for the hits a search shows.
export function docFields(n) {
  const body = uncommented(shownBody(n));
  return {
    key: n.key, rel: n.rel, body, topic: n.topic, label: label(n), why: undelivered(n),
    // A footnote defined twice reads as its first definition, as Markdown renders it.
    labels: new Map(footnotes(n).labels.filter(validLabel).reverse().map(l => [l.id, labelText(l)])),
    line: n.type === 'rule' ? (n.do ? `Do: ${clip(n.do, 150)}` : '') : clip(n.summary, 150), tldr: n.tldr ?? [],
  };
}
// A note's text by the weight its words count with, which the index stores too.
export function weightedFields(n, body = uncommented(shownBody(n))) {
  return [
    [3, [n.slug.replace(/-/g, ' '), ...(n.keywords ?? [])].join(' ')], [2, [n.summary, n.topic, n.do, n.not, n.because, ...(n.tldr ?? [])].join(' ')],
    [1, n.type === 'rule' ? body.split(/^## /m).slice(1).join('\n') : body],
  ];
}
weightedFields.WEIGHTS = [3, 2, 1];
const noteDoc = n => {
  const d = docFields(n);
  return { ...d, ...bag(weightedFields(n, d.body)) };
};

// A page a browser saved whole keeps the files it shows in <name>_files/, which are part of that one source. A binary
// such as a PDF is searched through its derived text, as a quote from it is checked. An image has no text to search,
// and texture packs hold tens of thousands of them, so they are never read; the other binaries' hashes are cached as
// lint's are, in a bucket of their own.
export const isRawSource = rel => rel.startsWith('raw/refs/') && !rel.split('/').slice(2, -1).some(d => d.endsWith('_files')) && !IMAGES.test(rel);
export const rawRels = () => filesIn(vaultPath('raw', 'refs')).map(f => `raw/refs/${f}`).filter(isRawSource);


// A source file as search reads it, or null when it has no text: texts is sourceTexts' answer, read again when undefined,
// and hashOf gives a binary's hash, for its derived text. replaces names the copy it supersedes. A baseline copy is the
// first one refresh hashed of a source saved without a hash, most often the page's raw HTML beside its readable text, so
// it is left out as a twin of the copy it names: ranked, it would crowd that copy, and as a replacer it would hide it.
export function rawDoc(rel, hashOf, texts) {
  try { texts ??= sourceTexts(rel); } catch { return null; }
  if (texts === null) try { texts = quoteTexts(rel, hashOf).texts; } catch { return null; }
  if (!texts) return null;
  // sourceTexts reads an .html file as one run of text, which has no sections to split, so its markup is read here.
  const html = /\.html?$/i.test(rel) ? fileText(vaultPath(...rel.split('/'))) : null;
  const parsed = parse(html ?? texts[0]);
  const body = html !== null || isHtml(parsed.body) ? htmlBody(parsed.body) : parsed.body;
  const { data } = parsed;
  if (data?.baseline === true) return null;
  const fields = [[3, rel.slice('raw/refs/'.length).replace(/\.[^./]+$/, '').replace(/[-_/]/g, ' ')], [2, ''], [1, body]];
  return { key: rel, rel, body, topic: '', label: 'raw file', why: null, line: '', fields, replaces: typeof data?.replaces === 'string' ? data.replaces : null };
}

// A copy a newer one replaces is left out: refresh saves a page again each time its text changes, and the copies would
// crowd each other out of a ranking.
function rawDocs(keep = () => true) {
  const rels = rawRels().filter(keep);
  const read = new Map(rels.map(rel => { try { return [rel, sourceTexts(rel)]; } catch { return [rel, undefined]; } }));
  const hashes = cachedHashes(rels.filter(rel => read.get(rel) === null), '.raw-hashes');
  const docs = rels.flatMap(rel => {
    if (read.get(rel) === undefined) return [];
    const d = rawDoc(rel, r => hashes.get(r), read.get(rel));
    return d ? [d] : [];
  });
  const replaced = new Set(docs.map(d => d.replaces).filter(Boolean));
  return docs.filter(d => !replaced.has(d.rel)).map(({ fields, replaces, ...d }) => ({ ...d, ...bag(fields) }));
}

function fits(n, kind) {
  if (kind === 'rule' || kind === 'page') return n.type === kind;
  return n.type === (PAGE_KINDS.includes(kind) ? 'page' : 'rule') && n.kind === kind;
}

// Ranks queries against the notes, best first, each hit with its body, label and the lines a result shows. The notes
// are read once, when the ranker is made. A filter leaves raw/refs/ out.
export function ranker(opts = {}) {
  let indexed = null;
  try { indexed = indexRanker(opts); } catch (e) { logError('search index', e); }
  if (!indexed) return memoryRanker(opts);
  let memory = null;
  return query => {
    try { return indexed(query); } catch (e) {
      logError('search index', e);
      memory ??= memoryRanker(opts);
      return memory(query);
    }
  };
}

function memoryRanker({ domain, kind, topic, raw } = {}) {
  const filtered = domain !== undefined || kind !== undefined || topic !== undefined;
  const notes = loadNotes().filter(n => !isRetired(n) && (domain === undefined || n.domain === domain.toLowerCase())
    && (topic === undefined || n.topic === normTopic(topic)) && (kind === undefined || fits(n, kind)));
  const rank = corpus([...notes.map(noteDoc), ...(raw && !filtered ? rawDocs() : [])]);
  return query => {
    const terms = [...new Set(queryWords(query))];
    const hits = terms.length ? rank(terms) : [];
    return { terms, hits, total: hits.length };
  };
}

export const rankNotes = (query, opts) => ranker(opts)(query);

// Ranks queries against the notes given alone, which a hook has already read, so it reads none again.
// raw may be a test of a file's path, which keeps the rest unread.
export function rankerOf(notes, { raw = false } = {}) {
  const rank = corpus([...notes.map(noteDoc), ...(raw ? rawDocs(typeof raw === 'function' ? raw : undefined) : [])]);
  return query => {
    const terms = [...new Set(queryWords(query))];
    return terms.length ? rank(terms) : [];
  };
}
