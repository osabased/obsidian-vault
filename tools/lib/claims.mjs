import { vaultPath } from './vault.mjs';
import { footnotes, proseBody, rawFile, bundleOf, locate, isUrl, isSourcePage } from './rules.mjs';
import { saidIn, normText, quoteTexts, readings, markdownText } from './quotes.mjs';
import { fileText, derivedText, hashFile, isAnchor, parseLocator } from './sources.mjs';

export const NO_CLAIMS = new Set(['rules', 'sources', 'see also', 'related', 'checklist', 'docs read']);
export const CITES = /\[\^[^\]\s]+\]|\[\[[^\]\n]+\]\]|\]\([^)\s]+\)|https?:\/\//;

// A table row is data, which the size checks send to raw/refs/, so only prose lines with some words count as claims.
export function claimLines(n) {
  let under = '';
  const out = [];
  for (const line of proseBody(n).split(/\r?\n/)) {
    const t = line.trim();
    const h = /^#{1,6}[ \t]+(.*)$/.exec(t);
    if (h) under = h[1].trim().toLowerCase();
    else if (!NO_CLAIMS.has(under) && !/^(?:\||>|\[\^[^\]\s]+\]:|<!--)/.test(t) && (t.match(/\p{L}/gu)?.length ?? 0) >= 20) out.push(t);
  }
  return out;
}

// A source writes .2 where a page writes 0.2, and 1,000 where it writes 1000, so both are read as one number. A version
// such as 1.2.3 is read whole and as written, so it backs neither 1.2 nor 1.2.30.
const NUMBER = /(?<![\p{L}\p{N}_.,])(?:\d+(?:\.\d+){2,}|\d+(?:,\d{3})*(?:\.\d+)?|\.\d+)(?!\p{N})/gu;
const canon = s => {
  if (/\..*\./.test(s)) return s;
  let n = s.replace(/,/g, '');
  if (n.includes('.')) n = n.replace(/0+$/, '').replace(/\.$/, '');
  n = n.replace(/^0+(?=\d)/, '');
  return n.startsWith('.') ? `0${n}` : n;
};
const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
const NUMBER_WORD = new RegExp(`(?<![\\p{L}])(${WORDS.join('|')})(?![\\p{L}])`, 'gu');

// A page citing a long source checks many values against it, so each text is read once.
const once = f => {
  const seen = new Map();
  return x => {
    if (!seen.has(x)) seen.set(x, f(x));
    return seen.get(x);
  };
};
const normOnce = once(normText);
const numbersIn = once(text => {
  const t = normOnce(text);
  const out = new Set([...t.matchAll(NUMBER)].map(m => canon(m[0])));
  for (const m of t.matchAll(NUMBER_WORD)) out.add(String(WORDS.indexOf(m[1])));
  return out;
});

// What on a claim line has to be in its source as written: code, quoted words and numbers. Its footnote marks, links'
// targets and URLs are the citation, not the claim.
export function exactValues(line) {
  let rest = line.replace(/<!--[\s\S]*?-->/g, ' ').replace(/\[\^[^\]\s]+\]/g, ' ').replace(/\[\[[^\]\n]*\]\]/g, ' ')
    .replace(/\]\([^)\s]*\)/g, ']').replace(/(`[^`\n]+`)|https?:\/\/\S+/g, (_, c) => c ?? ' ')
    .replace(/^\s*\d+[.)]\s/, ' ').replace(/\blines? \d+(?:\s*[-–]\s*\d+)?(?:,\s*\d+(?:\s*[-–]\s*\d+)?)*/gi, ' ')
    .replace(/\bL\d+(?:-L?\d+)?\b/g, ' ').replace(/\b\d{4}-\d\d-\d\d\b/g, ' ')
    .replace(/(?:\(|\b(?:in|since|by|of|from|until|before|after|around|circa|Jan\w*|Feb\w*|Mar\w*|Apr\w*|May|Jun\w*|Jul\w*|Aug\w*|Sep\w*|Oct\w*|Nov\w*|Dec\w*)\s+)(?:19|20)\d\d\b(?![.,]?\d)/gi, ' ');
  const quotes = [];
  rest = rest.replace(/["“]([^"“”\n]{3,}?)["”]/g, (_, q) => { quotes.push(markdownText(q)); return ' '; });
  const code = [];
  rest = rest.replace(/`([^`\n]+)`/g, (_, c) => {
    if (/[\p{L}\p{N}]/u.test(c) && !/^(?:raw|wiki|derived)\/|<[\w-]+>/.test(c)) code.push(c);
    return ' ';
  });
  const numbers = [...new Set([...rest.matchAll(NUMBER)].map(m => m[0]))];
  return [...code.map(text => ({ kind: 'code', text })), ...quotes.map(text => ({ kind: 'quote', text })), ...numbers.map(text => ({ kind: 'number', text }))];
}

const holds = (value, texts) => {
  if (value.kind === 'quote' || value.text.includes('…')) return saidIn(value.text, texts);
  if (value.kind === 'code') return texts.some(t => normOnce(t).includes(normText(value.text)));
  return texts.some(t => numbersIn(t).has(canon(value.text)));
};

// The text between a page's or time's anchor and the next anchor of derived text.
function anchored(body, locator) {
  const want = locator.kind === 'page' ? `[p. ${locator.page}]` : null;
  const lines = body.split('\n');
  const at = lines.findIndex(l => {
    const t = l.trim();
    if (want) return t === want;
    const m = /^\[t=(\d\d+):([0-5]\d):([0-5]\d)\]$/.exec(t);
    return m && Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) === locator.start;
  });
  if (at < 0) return null;
  const end = lines.findIndex((l, i) => i > at && isAnchor(l));
  return lines.slice(at + 1, end < 0 ? lines.length : end).join('\n');
}

// What a footnote's claim is checked against: { texts, cite, lines } where lines are the whole text file's lines when
// the footnote cites some of them, or { cant } naming why it can't be checked.
const passages = once(key => readPassage(...JSON.parse(key)));
const passageOf = (target, base, fragment) => passages(JSON.stringify([target, base, fragment]));
function readPassage(target, base, fragment) {
  if (isUrl(target)) return { cant: 'url' };
  const rel = rawFile(base);
  if (!rel) return { cant: bundleOf(base) ? 'folder' : 'missing' };
  const cite = fragment === null ? rel : `${rel}#${fragment}`;
  const locator = fragment === null ? null : parseLocator(fragment);
  const found = quoteTexts(rel);
  if (!found.texts) return { cant: found.why };
  if (!locator || locator.problem) return { texts: found.texts, cite };
  if (locator.kind === 'lines') {
    const text = fileText(vaultPath(...rel.split('/')));
    if (text === null) return { texts: found.texts, cite };
    const lines = text.split(/\r?\n/);
    return { texts: readings(rel, lines.slice(locator.from - 1, locator.to).join('\n')), cite, rel, lines };
  }
  const derived = derivedText(hashFile(rel));
  const part = derived && anchored(derived.body, locator);
  return part === null || part === undefined ? { texts: found.texts, cite } : { texts: [part], cite };
}

// Each claim line and what backs it: backed, unbacked (with the values its cited passages lack), read (cites a saved
// source but holds no exact value, so a reader checks it), url, linked, labelled, cant (cites a source with no text to
// check) or uncited. A source page's line with no citation cites the page's own source.
export function checkClaims(n) {
  const { defs, labels } = footnotes(n);
  const byId = new Map(defs.map(d => [d.id, d]));
  const labelIds = new Set(labels.map(l => l.id));
  const own = isSourcePage(n) && typeof n.data.source === 'string' ? n.data.source : null;
  return claimLines(n).map(text => {
    const ids = [...new Set([...text.matchAll(/\[\^([^\]\s]+)\]/g)].map(m => m[1]))];
    let passages;
    if (ids.length) {
      const cited = ids.filter(id => byId.has(id));
      if (!cited.length) return { text, status: ids.some(id => labelIds.has(id)) ? 'labelled' : 'uncited' };
      passages = cited.map(id => {
        const d = byId.get(id);
        const { base, fragment } = locate(d);
        return passageOf(d.target, base, fragment);
      });
    } else if (CITES.test(text)) return { text, status: /\[\[|\]\([^)\s]+\.md\)/.test(text) ? 'linked' : 'url' };
    else if (own) passages = [passageOf(own, own, null)];
    else return { text, status: 'uncited' };
    const readable = passages.filter(p => p.texts);
    if (!readable.length) return { text, status: passages.some(p => p.cant === 'url') ? 'url' : 'cant', why: passages[0].cant };
    const values = exactValues(text);
    if (!values.length) return { text, status: 'read', cites: readable.map(p => p.cite) };
    const missing = values.filter(v => !readable.some(p => holds(v, p.texts)));
    if (!missing.length) return { text, status: 'backed' };
    // A URL beside the saved source may hold what the source lacks, so the line is left to read rather than failed.
    if (readable.length < passages.length) return { text, status: 'read', cites: readable.map(p => p.cite) };
    return { text, status: 'unbacked', missing: missing.map(v => ({ ...v, elsewhere: elsewhere(v, readable) })), cites: readable.map(p => p.cite) };
  });
}

// The first line of a cited text file that holds a value its cited lines lack, so a wrong locator reads as one.
function elsewhere(value, passages) {
  for (const p of passages) {
    if (!p.lines) continue;
    const at = p.lines.findIndex(l => holds(value, readings(p.rel, l)));
    if (at >= 0) return { rel: p.rel, line: at + 1 };
  }
  return null;
}
