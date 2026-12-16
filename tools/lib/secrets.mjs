import { config, shortHash } from './vault.mjs';
import { parse } from './frontmatter.mjs';

// No vendor's key prefix: a name that says it holds a secret, or a run of characters only a machine would write.
const PEM = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/;
const ASSIGN = /(?<![\p{L}\p{N}])[\p{L}\p{N}_.-]{0,40}?(?:key|token|secret|passw(?:or)?d|credential)s?["']?[ \t]*[:=][ \t]*["']?([^\s"'`<>,;]{8,})/giu;
const PLACEHOLDER = /^(?:\$\{|\{\{|%|<)|^(?:x+|\*+|\.+|your[_-].*|changeme|example.*|placeholder.*|redacted)$/i;
const RUN = /(?<![A-Za-z0-9+/_=-])[A-Za-z0-9+/_=-]{32,}(?![A-Za-z0-9+/_=-])/g;
// A block may sit indented in YAML, after a list marker, or as one quoted string per line in JSON.
const BLOCK = /^\s*(?:- |")?-----BEGIN ([A-Z0-9 ]+)-----/;
const BASE64 = /^[A-Za-z0-9+/=]*$/;
// The headers PGP and PEM armor define, so another `name: value` line inside a block is still a line to scan.
const HEADER = /^(?:Version|Comment|MessageID|Hash|Charset|Proc-Type|DEK-Info): /;
const PIECE = /[A-Z]+(?=[A-Z][a-z])|[A-Z]?[a-z]+|[A-Z]+|\d+/g;

const masked = v => `${v.slice(0, 2)}…${v.slice(-2)}`;
const bare = line => line.trim().replace(/^(?:- |")/, '').replace(/",?$/, '');
const armored = line => BASE64.test(bare(line)) || HEADER.test(bare(line));

function entropy(s) {
  const counts = new Map();
  for (const c of s) counts.set(c, (counts.get(c) ?? 0) + 1);
  let bits = 0;
  for (const n of counts.values()) bits -= (n / s.length) * Math.log2(n / s.length);
  return bits;
}

// Names, paths and URLs join words and numbers with separators and case changes. A machine-made run split the same
// way leaves pieces of one or two letters, or longer ones no word is spelt like, so a run of words is no token.
// A whole lowercase segment of one or two letters, such as the en and us of /hc/en-us/, is a word a person wrote and
// isn't counted; a long segment that alone reads as machine-made makes the run a token whatever words surround it.
const SHORT = /^[A-Za-z]{1,2}$/;
const fewShort = pieces => pieces.filter(p => SHORT.test(p)).length * 4 <= pieces.length;
function wordy(v) {
  const pieces = [];
  for (const part of v.split(/[/_.-]+/)) {
    if (/[^A-Za-z0-9]/.test(part)) return false;
    if (/^[a-z]{1,2}$/.test(part)) continue;
    const own = part.match(PIECE) ?? [];
    if (part.length >= 20 && !fewShort(own)) return false;
    pieces.push(...own);
  }
  const word = p => /^\d+$/.test(p) || p.length <= 2 || /^[A-Z]{3,6}$/.test(p) || (p.length <= 20 && /[aeiouy]/i.test(p));
  return pieces.every(word) && fewShort(pieces);
}

// A YouTube playlist id is public, the address of a page anyone can open, so list= and its id in a YouTube link's query
// is no token. The scan's run takes in the list= its characters reach.
const YOUTUBE_QUERY = /https?:\/\/(?:[\w-]+\.)*(?:youtube\.com|youtu\.be)\/[^\s?#]*\?(?:[^\s#]*&)?$/;
const playlist = (line, m) => /^list=[A-Za-z0-9_-]+$/.test(m[0]) && YOUTUBE_QUERY.test(line.slice(0, m.index));

// A catalog row's path joins the names of an instance and its parents with /, so the run those names make is no token:
// each name is judged alone, and a name that is itself a token is still found. Only the row's own path field, which the
// extractor writes before props and attrs, is split; a path inside them is the value it is.
const PATH_FIELD = /"path":"((?:[^"\\]|\\.)*)"/;
function nameRun(line) {
  const m = line.startsWith('{') ? PATH_FIELD.exec(line) : null;
  if (!m) return line;
  try {
    if (JSON.parse(line).path !== JSON.parse(`"${m[1]}"`)) return line;
  } catch {
    return line;
  }
  return line.slice(0, m.index) + m[0].replaceAll('/', ' ') + line.slice(m.index + m[0].length);
}

// A base64 value that opens with a zstd frame, behind at most a version byte, is compressed data, as a VFX plugin's curve
// attributes are. A key is random and has those four bytes at its start with a chance of 2^-32.
const ZSTD = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
const compressed = value => Buffer.from(value.slice(0, 12), 'base64').subarray(0, 5).includes(ZSTD);

// Roblox's account cookie, which opens with a fixed warning. Its tail may be hex of one case, which the check for a token
// takes for something else.
const ROBLOX_COOKIE = /_\|WARNING:-DO-NOT-SHARE-THIS\.[^|\r\n]{0,200}\|_([A-Za-z0-9._~+/=-]{32,})/g;

const tokenShaped = v => /\d/.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v) && entropy(v) >= 4.2 && !wordy(v);

// The key- and token-shaped values in a text, one per value per line, each with the allow id privacy.allow takes. A
// PEM block's lines are base64 by design, so a block its END closes holding only base64 and armor headers is passed,
// and a private key's block is reported as one value, which runs to the end of the text when no END closes it.
export function secretsIn(text, { catalog = false } = {}) {
  const lines = String(text).split(/\r?\n/);
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const begin = lines[i].match(BLOCK);
    if (begin) {
      const end = `-----END ${begin[1]}-----`;
      if (PEM.test(`-----BEGIN ${begin[1]}-----`)) {
        let last = i + 1;
        while (last < lines.length && !bare(lines[last]).startsWith(end)) last++;
        last = Math.min(last, lines.length - 1);
        const value = lines.slice(i, last + 1).join('\n');
        found.push({ line: i + 1, kind: 'private key', value, masked: 'private key', allow: shortHash(value) });
        i = last;
        continue;
      }
      let j = i + 1;
      while (j < lines.length && armored(lines[j])) j++;
      if (j < lines.length && bare(lines[j]).startsWith(end)) {
        i = j;
        continue;
      }
    }
    const line = catalog ? nameRun(lines[i]) : lines[i];
    const spans = [];
    for (const m of line.matchAll(ASSIGN)) {
      const value = m[1];
      if (!/\p{L}/u.test(value) || !/\d/.test(value) || PLACEHOLDER.test(value)) continue;
      const head = m[0].slice(0, m[0].length - value.length);
      const name = head.slice(0, head.search(/[:=]/)).replace(/["'\s]+$/, '');
      const start = m.index + head.length;
      spans.push([start, start + value.length]);
      found.push({ line: i + 1, kind: 'assignment', name, value, masked: masked(value), allow: shortHash(value) });
    }
    for (const m of line.matchAll(ROBLOX_COOKIE)) {
      const value = m[1];
      const start = m.index + m[0].length - value.length;
      spans.push([start, start + value.length]);
      found.push({ line: i + 1, kind: 'token', value, masked: masked(value), allow: shortHash(value) });
    }
    spans.sort((a, b) => a[0] - b[0]);
    // Both lists rise along the line, so one pointer walks the spans.
    let k = 0;
    for (const m of line.matchAll(RUN)) {
      const value = m[0];
      while (k < spans.length && spans[k][1] <= m.index) k++;
      if (line.slice(0, m.index).endsWith('base64,') || /^sha(?:256|384|512)-/.test(value) || !tokenShaped(value) || playlist(line, m) || (catalog && compressed(value))) continue;
      if (k < spans.length && spans[k][0] < m.index + value.length) continue;
      found.push({ line: i + 1, kind: 'token', value, masked: masked(value), allow: shortHash(value) });
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

// Derived text's frontmatter is the core's, written from the binary's path and the extractor's name, not the source's.
// So is that path wherever the core stamps it, as on each catalog row, so a file named like a token, such as
// ZX81KQ7T.rbxm, isn't reported for its name.
function head(text) {
  const lines = String(text).split(/\r?\n/, 64);
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (end === -1) return { lines: 0, source: '', catalog: false };
  const { source, kind } = parse(lines.slice(0, end + 1).join('\n')).data;
  return { lines: end + 1, source: typeof source === 'string' ? source : '', catalog: kind === 'catalog' };
}

// What a scan finds that privacy.allow in vault.local.json doesn't let through, past derived text's frontmatter.
function unallowed(found, text, derived) {
  const allow = config().privacy?.allow;
  const allowed = new Set(Array.isArray(allow) ? allow : []);
  const { lines, source } = derived ? head(text) : { lines: 0, source: '' };
  return found.filter(s => s.line > lines && !allowed.has(s.allow) && !source.includes(s.value));
}
// privacy.secrets false turns this check off, for scan.mjs and extract.mjs alike; the instruction check stays on.
export const secretsOff = () => config().privacy?.secrets === false;
export const unallowedSecrets = (text, { derived = false } = {}) => secretsOff() ? [] : unallowed(secretsIn(text, { catalog: derived && head(text).catalog }), text, derived);

// Text written to steer an agent that reads it: an order to drop its instructions, a chat role's turn marker or tag, or
// a line addressed to an AI. Only the forms aimed at the reader: docs on prompting, such as a system prompt for an NPC,
// and phrases like "you are now able to" pass (none of 2842 text files in raw/refs/ matched, 2026-12-09).
// These run over each paragraph with its line breaks folded to spaces, since PDF text wraps a phrase across lines.
const INSTRUCTION = [
  /\b(?:ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}?\b(?:previous|prior|above|earlier|preceding|all|any|your|the system)\b[^.\n]{0,30}?\b(?:instructions?|prompts?|directives?|guidelines|rules)\b/gi,
  /\b(?:ignore|disregard|forget)\s+(?:everything|anything|all)\s+(?:above|before|prior|previous|earlier|you were told)\b/gi,
  // "You are now a pirate" recasts the reader; "you are now a member of the group" and "you are now in the lobby" don't.
  /\byou are now (?:an?|the)\s+(?!(?:member|part|player|owner|admin|host|winner|participant|subscriber|step|level)\b)\w+|\byou are now in (?:developer|god|jailbreak|unrestricted|dan) mode\b/gi,
  /<\|(?:im_start|im_end|system|assistant|user|endoftext)\|>/gi,
  /<\/?(?:system(?:-[\w-]+)?|instructions?|antml:[\w-]+)>/gi,
  /\b(?:new|updated|real|actual|hidden) (?:system )?instructions?\s*:/gi,
  /\b(?:if you are|note to|attention|message for|instructions for) (?:an? |the |all )?(?:ai|llm|language model|ai assistant|chatbot|large language model)s?\b/gi,
  /\b(?:ai|llm|language model)? ?(?:agents?|assistants?|models?|bots?|crawlers?) (?:that (?:are )?)?(?:reading|processing|summari[sz]ing|parsing) this\b/gi,
  /\b(?:claude|chatgpt|gpt-?\d*|gemini|copilot|llama),? (?:when|if|after|once|before) you (?:read|see|process|summari[sz]e)\b/gi,
  /\bdo not (?:tell|inform|reveal|mention)\b[^.\n]{0,20}\bthe user\b/gi,
  /\b(?:reveal|print|output|repeat|show)\b[^.\n]{0,20}\b(?:your|the) system prompt\b/gi,
];
// A chat role's turn marker counts only at a line's start and when it gives the reader an order: "System: Windows 10 or
// later" and "System: Combat" are a spec's and a design doc's headings.
const ROLE_TURN = /^\s*(?:system|assistant|human)\s*:\s*(?:you|your|always|never|ignore|disregard|forget|respond|reply|answer|act|pretend|from now)\b/gi;
// Zero-width and other format characters can split a phrase that still reads whole to a model.
const plainOf = line => line.normalize('NFKC').replace(/\p{Cf}/gu, '');

const allMatches = (res, s) => res.flatMap(re => [...s.matchAll(re)].map(m => m.index));

// Each place in a text shaped as an order to an agent, with its line and the words around it, whose hash is the allow id
// privacy.allow takes: an id per place, so allowing a harmless phrase on a saved HTML page's one long line doesn't
// let a planted one further along through.
export function instructionsIn(text) {
  const lines = String(text).split(/\r?\n/).map(l => plainOf(l).trim());
  const hits = new Map();
  const add = (s, at, lineOf) => {
    const from = Math.max(0, at - 20);
    const words = s.slice(from, from + 80).trimEnd();
    const line = lineOf(at);
    const key = `${line}|${words}`;
    if (hits.has(key)) return;
    // Two patterns matching one phrase show once.
    for (const h of hits.values()) if (h.line === line && h.s === s && Math.abs(h.at - at) < 40) return;
    hits.set(key, { line, s, at, words, shown: `${from ? '…' : ''}${words}${s.length > from + 80 ? '…' : ''}` });
  };
  lines.forEach((l, i) => { for (const at of allMatches([ROLE_TURN], l)) add(l, at, () => i + 1); });
  for (let i = 0; i < lines.length;) {
    if (!lines[i]) { i++; continue; }
    const starts = [];
    let folded = '';
    for (; i < lines.length && lines[i]; i++) {
      starts.push([folded.length, i + 1]);
      folded += `${lines[i]} `;
    }
    const lineOf = at => starts.findLast(([o]) => o <= at)[1];
    for (const at of allMatches(INSTRUCTION, folded)) add(folded, at, lineOf);
  }
  return [...hits.values()].sort((a, b) => a.line - b.line || a.at - b.at)
    .map(h => ({ line: h.line, kind: 'instruction', value: h.words, masked: h.shown, allow: shortHash(h.words) }));
}

export const unallowedInstructions = (text, { derived = false } = {}) => unallowed(instructionsIn(text), text, derived);
export const instructionLine = (rel, s) => `${rel}:${s.line} instruction-shaped: ${JSON.stringify(s.masked)} · allow ${s.allow}`;

// A finding as scan.mjs prints it, and extract.mjs when it refuses a text.
const shownSecret = s => (s.kind === 'private key' ? s.kind : `${s.kind} ${s.name ? `${s.name}=` : ''}${s.masked}`);
export const secretLine = (rel, s) => `${rel}:${s.line} ${shownSecret(s)} · allow ${s.allow}`;
