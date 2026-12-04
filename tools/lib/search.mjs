import { vaultPath, filesIn } from './vault.mjs';
import { loadNotes, undelivered, isRetired, kindLabel, normTopic, clip, cmp, PAGE_KINDS, footnotes, labelText, validLabel, uncommented } from './rules.mjs';
import { parse } from './frontmatter.mjs';
import { sourceTexts } from './quotes.mjs';
import { shownBody } from './tldr.mjs';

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

// BM25 with each field's words counted by its weight, so a word in a note's name weighs as three in its body. K1 is
// above the usual 1.2, so a page that keeps using a word outranks one that names it in passing.
const K1 = 2;
const B = 0.75;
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
const noteDoc = n => {
  const body = uncommented(shownBody(n));
  return {
    key: n.key, rel: n.rel, body, topic: n.topic, label: label(n), why: undelivered(n),
    labels: new Map(footnotes(n).labels.filter(validLabel).map(l => [l.id, labelText(l)])),
    line: n.type === 'rule' ? (n.do ? `Do: ${clip(n.do, 150)}` : '') : clip(n.summary, 150), tldr: n.tldr ?? [],
    ...bag([
      [3, [n.slug.replace(/-/g, ' '), ...(n.keywords ?? [])].join(' ')], [2, [n.summary, n.topic, n.do, n.not, n.because, ...(n.tldr ?? [])].join(' ')],
      [1, n.type === 'rule' ? body.split(/^## /m).slice(1).join('\n') : body],
    ]),
  };
};

// A page a browser saved whole keeps the files it shows in <name>_files/, which are part of that one source.
function rawDocs() {
  return filesIn(vaultPath('raw', 'refs')).filter(f => !f.split('/').slice(0, -1).some(d => d.endsWith('_files'))).flatMap(f => {
    const rel = `raw/refs/${f}`;
    let texts;
    try { texts = sourceTexts(rel); } catch { return []; }
    if (!texts) return [];
    const { body } = parse(texts[0]);
    return [{ key: rel, rel, body, topic: '', label: 'raw file', why: null, line: '', ...bag([[3, f.replace(/\.[^./]+$/, '').replace(/[-_/]/g, ' ')], [1, body]]) }];
  });
}

function fits(n, kind) {
  if (kind === 'rule' || kind === 'page') return n.type === kind;
  return n.type === (PAGE_KINDS.includes(kind) ? 'page' : 'rule') && n.kind === kind;
}

// Ranks queries against the notes, best first, each hit with its body, label and the lines a result shows. The notes
// are read once, when the ranker is made. A filter leaves raw/refs/ out.
export function ranker({ domain, kind, topic, raw } = {}) {
  const filtered = domain !== undefined || kind !== undefined || topic !== undefined;
  const notes = loadNotes().filter(n => !isRetired(n) && (domain === undefined || n.domain === domain.toLowerCase())
    && (topic === undefined || n.topic === normTopic(topic)) && (kind === undefined || fits(n, kind)));
  const rank = corpus([...notes.map(noteDoc), ...(raw && !filtered ? rawDocs() : [])]);
  return query => {
    const terms = [...new Set(words(query))];
    return { terms, hits: terms.length ? rank(terms) : [] };
  };
}

export const rankNotes = (query, opts) => ranker(opts)(query);
