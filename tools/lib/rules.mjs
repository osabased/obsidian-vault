import fs from 'node:fs';
import path from 'node:path';
import v8 from 'node:v8';
import { parse, yamlQuote } from './frontmatter.mjs';
import { validGlob, overlapping, entryParts, globListProblems } from './glob.mjs';
import { config, vaultPath, shortHash, libStamp, toPosix, today, inside, plural, isVaultOnly, memo, readJson, statePath, logError, isMap, rulesOn } from './vault.mjs';
import { cachedNotes, cleanFromGit, noteStats, cachedFiles, entryBody } from './cache.mjs';
import { SEMVER, SCHEMES, fitOf, checkedFit, movedOnFrom, projectVersions, rootOutside, osvPackage, compareFor, comparable, compareSemver } from './versions.mjs';
import { checkDeadline } from './deadline.mjs';
import { stripTldr } from './tldr.mjs';
import { FENCES, heading, splitSections, leadPattern, linkSpans, digest, ruleLines, DIGESTED, sectionTargets, markHash } from './digest.mjs';

export { leadPattern };

export const LIST_FIELDS = ['applies_to', 'triggers', 'keywords', 'tools'];
// Slugs and domains take lowercase letters, modifier letters (ー, 々, ʻ), letters of scripts with no case (CJK and the
// like), digits and combining marks, read in NFC, so a name never has an uppercase letter and two spellings of one name
// compare equal.
export const KEY_RE = /^[\p{Ll}\p{Lm}\p{Lo}\p{Nd}\p{M}-]+\/[\p{Ll}\p{Lm}\p{Lo}\p{Nd}\p{M}-]+$/u;
const PREFERENCE_BASES = ['stated', 'inferred', 'pick', 'reading'];
export const BASES = { taste: PREFERENCE_BASES, practice: PREFERENCE_BASES, knowledge: ['stated', 'failure', 'source'] };
export const RULE_KINDS = Object.keys(BASES);
export const PAGE_WHERE = 'page must be a page under wiki/, like wiki/<domain>/<topic>/<slug>.md.';
export const PAGE_KINDS = ['topic', 'concept', 'entity', 'guide', 'synthesis', 'source'];
// A note sits in its domain's folder for its topic, and one with no topic in general/.
const topicFolder = topic => normTopic(topic) || 'general';
// The folder a note goes in, or null for a file that is neither a rule nor a page.
export const noteFolder = n => (n.type === 'rule' || n.type === 'page' ? topicFolder(n.topic) : null);
export const rulePath = (key, topic) => `wiki/${key.replace('/', `/${topicFolder(topic)}/`)}.md`;
export const joinList = (xs, word) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${word} ${xs.at(-1)}`);
export const wrongBasis = (kind, basis) => (kind === 'knowledge' ? `a knowledge rule's basis must be ${joinList(BASES.knowledge, 'or')}`
  : BASES.knowledge.includes(basis) ? `basis ${basis} is for knowledge rules; set kind: knowledge` : `basis must be ${joinList(BASES.taste, 'or')}`);
export const isUrl = s => typeof s === 'string' && /^https?:\/\/\S+$/i.test(s);
export const normTopic = s => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
export const validDay = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
// A kebab-case word, which a slug is whole; unanchored, so a pattern can find one inside text.
export const SLUG = /[\p{Ll}\p{Lm}\p{Lo}\p{Nd}\p{M}]+(?:-[\p{Ll}\p{Lm}\p{Lo}\p{Nd}\p{M}]+)*/u;
export const KEBAB = new RegExp(`^${SLUG.source}$`, 'u');
// A topic names the note's folder, so it is one kebab-case word or none.
export const topicError = topic => {
  const t = normTopic(topic);
  return !t || KEBAB.test(t) ? null : `topic ${t} must be lowercase-kebab-case, since it names the note's folder: use ${t.replace(/[^\p{L}\p{Nd}\p{M}]+/gu, '-').replace(/^-|-$/g, '') || 'ui-design'}.`;
};
// Most names are plain ASCII, which NFC leaves as it is, and a hook at tens of thousands of notes normalizes each.
const nfc = s => {
  const t = String(s);
  return /[\u0080-￿]/.test(t) ? t.normalize('NFC') : t;
};
const HEAD = [
  '# Rules',
  "Follow these unless the user's current request or the project's own instructions say otherwise. If an edit is refused with rules, apply them and retry the edit.",
];

export const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const byKey = ([a], [b]) => cmp(a, b);

// A plain lowercase ASCII path or key, the most common reference by far, comes back as the rest would make it.
const PLAIN_KEY = /^(?:wiki\/)?([a-z0-9_-][a-z0-9_/-]*?)(?:\.md)?$/;
export function toKey(ref) {
  const plain = typeof ref === 'string' && PLAIN_KEY.exec(ref);
  if (plain && plain[1] !== 'wiki/') return plain[1];
  let s = String(ref).trim().replace(/^`+|`+$/g, '').trim().replace(/\.+$/, '');
  // An unquoted [[link]] in the frontmatter reads as a list in a list, which leaves [link].
  const link = s.match(/^\[\[?([^\]|#]+)[^\]]*\]\]?$/);
  if (link) s = link[1];
  return nfc(s.trim().replace(/\\/g, '/').replace(/^\.?\/?wiki\//i, '').replace(/\.md$/i, '').toLowerCase());
}

// A note's key is its domain and name, whichever folder of the domain holds it.
export const keyOf = ref => {
  const parts = toKey(ref).split('/');
  return parts.length > 2 ? `${parts[0]}/${parts.at(-1)}` : parts.join('/');
};

// The vault root as the disk spells it, which doesn't change while a tool runs.
let realRoot;
const rootOnDisk = () => (realRoot ??= fs.realpathSync.native(vaultPath()));

// A file's frontmatter and body, or null when it can't be read.
export function parsedFile(rel) {
  try { return parse(fs.readFileSync(vaultPath(...rel.split('/')), 'utf8')); } catch { return null; }
}

// A build looks up each source once per citation, thousands of times for one file at thousands of notes, so inside
// withDiskMemo each path is looked up once. Nothing it runs may write the files it looks up.
let diskMemo = null;
export function withDiskMemo(fn) {
  if (diskMemo) return fn();
  diskMemo = new Map();
  try { return fn(); } finally { diskMemo = null; }
}

// A file's or folder's path from the vault root as the disk spells it, so each has one spelling, with its stat; null
// when there's nothing at the path.
export function diskRel(ref) {
  if (!diskMemo) return diskRelNow(ref);
  if (!diskMemo.has(ref)) diskMemo.set(ref, diskRelNow(ref));
  return diskMemo.get(ref);
}
function diskRelNow(ref) {
  try {
    // A footnote's #locator makes most lookups miss, and a stat that misses throws nothing, where realpath's error costs more than the call.
    const stat = fs.statSync(vaultPath(ref), { throwIfNoEntry: false });
    if (!stat) return null;
    const real = fs.realpathSync.native(vaultPath(ref));
    return { rel: path.relative(rootOnDisk(), real).split(path.sep).join('/'), stat };
  } catch {
    return null;
  }
}

// A file's path from the vault root as the disk spells it; null when there's no such file.
export const vaultFile = ref => {
  const at = diskRel(ref);
  return at?.stat.isFile() ? at.rel : null;
};

// Spelled as the disk spells it, so two pages that name one file name it the same way.
export const rawFile = ref => {
  const rel = typeof ref === 'string' ? vaultFile(ref) : null;
  return rel?.startsWith('raw/') ? rel : null;
};

// V8's linear engine runs a trigger in time proportional to the text, where backtracking took 17 s on one long line. The
// flag is refused in NODE_OPTIONS, so it is set here.
v8.setFlagsFromString('--enable-experimental-regexp-engine');

// The trigger as a linear-time RegExp, or null when it doesn't compile or the engine refuses it (see regexError).
export function tryRegex(source) {
  try { return new RegExp(source, 'l'); } catch { return null; }
}

// Why a trigger can't be used, or null when it can.
export function regexError(source) {
  try { new RegExp(source, 'l'); return null; } catch (e) {
    return /linear time/.test(e.message)
      ? `trigger ${source} can't run in linear time. The linear regex engine refuses backreferences, lookaheads, counted repeats like {1000}, and the i and u flags`
      : `bad regex in triggers: ${source}`;
  }
}

export const escapeRegExp = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const mentions = (word, text) => new RegExp(`(?<!\\w)${escapeRegExp(word)}(?!\\w)`, 'i').test(text);

// An item that isn't text, such as `- a: b` read as a map, is the note's error (itemErrors), not a string.
const asList = v => (v === null || v === undefined ? [] : Array.isArray(v) ? v.filter(x => typeof x === 'string') : null);
// Obsidian writes a list-type property as a list even when it holds one link.
const single = v => (Array.isArray(v) && v.length === 1 ? v[0] : v);

export const parseNote = (text, rel) => noteFrom(parse(text), rel);

// A note from the cache reads its body only when something asks for it: most hooks never do, and bodies are most of the
// cache. Each note of one read shares its getter, so the body is read once; a spread of a note reads it. On the read
// itself the body isn't enumerable, so loadNotes spreads the read without reading it.
function setBody(v) { Object.defineProperty(this, 'body', { value: v, writable: true, configurable: true, enumerable: true }); }
const lazyBody = (note, get, enumerable = true) => Object.defineProperty(note, 'body', { configurable: true, enumerable, get, set: setBody });
const once = load => {
  let body;
  return () => (body ??= load());
};
// What digest() read from a note's body, for the note it was read for alone, so a copy with another body reads its own.
const digests = new WeakMap();

// The build writes a page's TL;DR block, so every reader of body sees the page without it, its lines blank. A note
// from the cache comes with its block already taken out, in tldrSpan, and with its digest; one whose body the cache kept
// apart comes without it, and load reads it.
export function noteFrom({ data, body: text, bodyLine = 1, ok, errors, ...given }, rel, load) {
  const { body, tldr, span } = 'tldrSpan' in given ? { body: text, tldr: given.tldr, span: given.tldrSpan } : stripTldr(text);
  const parts = nfc(rel).replace(/^wiki\//i, '').replace(/\.md$/i, '').split('/');
  const lines = given.digest ?? ruleLines(body);
  const successor = single(data.superseded_by);
  const before = single(data.moved_from);
  const note = {
    rel,
    key: parts.length > 1 ? `${parts[0]}/${parts.at(-1)}` : parts[0],
    domain: parts.length > 1 ? parts[0] : '',
    folder: parts.slice(1, -1).join('/'),
    slug: parts.at(-1),
    depth: parts.length,
    ok,
    parseErrors: errors,
    data,
    body,
    // The file's line number of the body's first line.
    bodyLine,
    tldr,
    tldrSpan: span,
    type: data.type,
    kind: single(data.kind) ?? (data.type === 'page' ? null : 'taste'),
    as_of: data.as_of ?? null,
    always: data.always === true,
    author: single(data.author) ?? (data.type === 'page' ? 'agent' : null),
    requires: data.requires ?? null,
    package: data.package ?? null,
    checked_with: data.checked_with ?? null,
    retired: data.retired ?? null,
    moved_from: typeof before === 'string' && before.trim() ? toKey(before) : null,
    topic: typeof data.topic === 'string' ? normTopic(data.topic) : '',
    summary: typeof data.summary === 'string' ? data.summary.trim() : '',
    superseded_by: typeof successor === 'string' && successor.trim() ? toKey(successor) : null,
    do: lines.do,
    not: lines.not,
    because: lines.because,
  };
  for (const f of LIST_FIELDS) note[f] = asList(data[f]);
  if (typeof body !== 'string' && load) lazyBody(note, once(load), false);
  if (given.digest) digests.set(note, given.digest);
  return note;
}

export const sentence = s => (/[.!?…]$/.test(s) ? s : `${s}.`);

export const ruleText = n => [
  `Do: ${sentence(n.do)}`, `Not: ${sentence(n.not)}`,
  ...(n.because ? [`Because: ${sentence(n.because)}`] : []),
  ...(n.kind === 'knowledge' ? [`As of ${n.as_of}.`] : []),
].join(' ');

export const ruleTextParts = n => (n.kind === 'knowledge' ? 'Do, Not, Because and the as_of date' : 'Do, Not and Because');

export const clip = (s, max) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

// Lint, its topic count and liveRules each ask about the same parsed notes, so each note is checked once.
const checked = new WeakMap();
export function noteErrors(n) {
  if (!checked.has(n)) checked.set(n, checkNote(n));
  return checked.get(n);
}

function targetError(entry, namespaces) {
  const namespace = typeof entry === 'string' ? entryParts(entry).namespace : 'file';
  return namespace === 'file' || Object.hasOwn(namespaces, namespace)
    ? `bad glob in applies_to: ${entry}`
    : `applies_to names namespace ${namespace}, which vault.config.json doesn't declare under namespaces`;
}

const shownItem = x => (isMap(x) ? Object.entries(x).map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join(', ')
  : typeof x === 'string' ? x : JSON.stringify(x));

export function notTextError(f, x) {
  const item = shownItem(x);
  const quoted = yamlQuote(item);
  const how = quoted[0] === '"' ? 'Double-quote' : 'Single-quote';
  return isMap(x) ? `${f} item ${item} reads as a key and value, not text. ${how} an item that holds ": ", as in ${quoted}`
    : `${f} item ${item} isn't text. ${how} it, as in ${quoted}`;
}

// YAML reads an unquoted `- TextSize: 1[0-9]` as a map, as Obsidian does, so a list item is checked for text before
// anything reads it.
function itemErrors(data) {
  return [...LIST_FIELDS, 'superseded_by'].flatMap(f => (Array.isArray(data[f]) ? data[f] : []).filter(x => typeof x !== 'string').map(x => notTextError(f, x)));
}

function listErrors(n) {
  const { namespaces } = config();
  const globs = n.applies_to ?? [];
  return [
    ...itemErrors(n.data),
    ...LIST_FIELDS.filter(f => n[f] === null).map(f => `${f} must be a list`),
    ...globs.filter(g => !validGlob(g, namespaces)).map(g => targetError(g, namespaces)),
    ...globListProblems(globs, namespaces),
    ...(n.tools ?? []).filter(x => !/^\S+$/.test(x)).map(x => `tools must name each tool exactly, with no spaces: ${x === '' ? '(empty)' : x}`),
    ...(n.triggers ?? []).map(t => regexError(t)).filter(Boolean),
  ];
}

export const hasChannel = n => n.always === true || ['applies_to', 'keywords', 'tools'].some(f => n[f]?.length);

const EVENTS = ['introduced', 'fixed', 'last_affected', 'limit'];
export { isMap };
export const filled = x => typeof x === 'string' && x.trim() !== '';
const oneEvent = e => isMap(e) && Object.keys(e).length === 1 && EVENTS.includes(Object.keys(e)[0]) && filled(Object.values(e)[0]);

// The shape of OSV's affected entries (https://ossf.github.io/osv-schema/). Which ecosystems exist is the version
// readers' business, so the name isn't checked against any.
function requiresErrors(req) {
  if (req === null) return [];
  if (!Array.isArray(req) || !req.every(isMap)) return ['requires must be a list of { package, ranges } entries, as in OSV affected'];
  return req.flatMap((r, i) => {
    const at = `requires entry ${i + 1}`;
    const errs = [];
    if (!isMap(r.package) || !filled(r.package.ecosystem) || !filled(r.package.name)) errs.push(`${at}: package needs an ecosystem and a name`);
    if (!Array.isArray(r.ranges) || !r.ranges.length || !r.ranges.every(isMap)) return [...errs, `${at}: ranges must be a list of { type, events }`];
    for (const { type, events } of r.ranges) {
      if (!SCHEMES.includes(type)) errs.push(`${at}: a range type must be ${joinList(SCHEMES, 'or')}`);
      if (!Array.isArray(events) || !events.length || !events.every(oneEvent)) {
        errs.push(`${at}: each event is one of introduced, fixed, last_affected or limit, with a version`);
        continue;
      }
      if (type !== 'SEMVER') continue;
      for (const [[k, v]] of events.map(e => Object.entries(e))) if (!SEMVER.test(v) && !(k === 'introduced' && v === '0')) errs.push(`${at}: ${v} is not a semver version`);
    }
    return [...new Set(errs)];
  });
}

export const packageId = p => {
  const pkg = osvPackage(p);
  return pkg ? `${pkg.ecosystem}/${pkg.name}` : null;
};
export const PACKAGE_SHAPE = 'package must be an ecosystem and a name, as in OSV: package: { ecosystem: npm, name: <name> }';

// checked_with is read as delivery reads it, so a version the rule's ecosystem can't compare, which would leave the rule
// version unknown in every project, is an error.
function packageErrors(n) {
  const errs = [];
  const pkg = osvPackage(n.package);
  if (n.package !== null && !pkg) errs.push(PACKAGE_SHAPE);
  if (n.checked_with !== null && !filled(n.checked_with)) errs.push("checked_with must be the version the rule was checked with, in quotes, such as '1.4.0'");
  else if (n.checked_with !== null && n.package === null) errs.push('checked_with needs package, the library whose version it gives');
  else if (n.checked_with !== null && pkg) {
    const compare = compareFor(n.domain, pkg.ecosystem);
    if (compare === compareSemver && !SEMVER.test(n.checked_with)) errs.push(`checked_with must be a whole semver version, in quotes, such as '1.4.0', since ${pkg.ecosystem} versions are semver: ${n.checked_with} isn't one`);
    else if (compare && !comparable(compare, n.checked_with)) errs.push(`checked_with ${n.checked_with} isn't a version the ${pkg.ecosystem} reader can compare`);
  }
  return errs;
}

const alwaysErrors = n => (n.data.always != null && typeof n.data.always !== 'boolean' ? ['always must be true or false'] : []);
const openErrors = n => (n.data.open != null && typeof n.data.open !== 'boolean' ? ['open must be true or false'] : []);

function checkNote(n) {
  const errs = n.clash ? [`${joinList(n.clash, 'and')} ${n.clash.length > 1 ? 'have' : 'has'} this note's name too. Rename one: each name is used once in a domain`] : [];
  if (!n.ok) return [...errs, 'no frontmatter'];
  errs.push(...n.parseErrors);
  if (!KEBAB.test(n.slug) || (n.domain && !KEBAB.test(n.domain))) errs.push('file and folder names must be lowercase-kebab-case');
  if (n.type !== 'rule' && n.type !== 'page') errs.push('type must be rule or page');
  if (n.domain && n.data.domain !== undefined && (typeof n.data.domain === 'string' ? nfc(n.data.domain) : n.data.domain) !== n.domain) errs.push(`domain is ${n.data.domain} but the note is in wiki/${n.domain}/`);
  if (n.data.domain === undefined) errs.push('no domain');
  if (n.type === 'page') {
    return [...errs, ...listErrors(n), ...alwaysErrors(n), ...openErrors(n), ...(['user', 'agent'].includes(n.author) ? [] : ['author must be user or agent']), ...requiresErrors(n.requires)];
  }
  if (n.type !== 'rule') return errs;
  if (isVaultOnly(n.domain)) errs.push(`${n.domain} is vault-only, so it holds pages only. Put the rule in a domain that reaches projects, or in global`);
  if (!BASES[n.kind]) errs.push(`kind must be ${joinList(RULE_KINDS, 'or')}`);
  else if (!BASES[n.kind].includes(n.data.basis)) errs.push(wrongBasis(n.kind, n.data.basis));
  if (n.kind === 'knowledge') {
    if (!validDay(n.as_of)) errs.push('a knowledge rule needs as_of, the day it was last checked, as YYYY-MM-DD');
    else if (n.as_of > today()) errs.push(`as_of ${n.as_of} is in the future`);
    errs.push(...requiresErrors(n.requires), ...packageErrors(n));
  } else if (BASES[n.kind]) {
    if (n.as_of !== null) errs.push(`as_of is only for knowledge rules; ${n.kind} rules never expire`);
    if (n.requires !== null) errs.push(`requires is for knowledge rules and pages; a ${n.kind} rule holds whatever the version`);
    if (n.package !== null || n.checked_with !== null) errs.push(`package and checked_with are for knowledge rules; a ${n.kind} rule holds whatever the version`);
  }
  if (n.retired !== null && !validDay(n.retired)) errs.push('retired must be the day the rule was retired, as YYYY-MM-DD');
  if (n.data.retired_because !== undefined && !filled(n.data.retired_because)) errs.push('retired_because must say in one line why the rule was retired');
  if (n.data.moved_from !== undefined && (!n.moved_from || !KEY_RE.test(n.moved_from) || n.moved_from === n.key)) {
    errs.push('moved_from must name the key the rule had before its move, as <domain>/<slug>');
  }
  if (n.author !== null) errs.push('author is only for pages');
  if (n.data.open !== undefined) errs.push('open is only for pages');
  if (!hasChannel(n)) errs.push('a rule needs keywords, applies_to, tools or always: true, or nothing brings it up');
  if (!n.do) errs.push('no **Do:** line');
  if (!n.not) errs.push('no **Not:** line');
  errs.push(...listErrors(n), ...alwaysErrors(n));
  const sup = n.data.superseded_by;
  const badItem = Array.isArray(sup) && sup.some(x => typeof x !== 'string');
  if (sup != null && typeof single(sup) !== 'string' && !badItem) errs.push('superseded_by must name one note');
  return errs;
}

// The cache keeps the body with its TL;DR block taken out, so a note and the cache share one copy of it. A string cut
// from a text holds all of it in V8, and the digest's links are cut from a copy of the body with its code taken out, so
// the whole read is copied: otherwise a note read afresh holds its file's text and that copy too, gigabytes at 25,000
// notes.
const parsed = (rel, text) => {
  const note = parse(text);
  const { body, tldr, span } = stripTldr(note.body);
  return structuredClone({ ...note, body, tldr, tldrSpan: span, digest: digest(body, rel) });
};
// The cache keeps what parsed() read, in cache.mjs's shape, so a change to either, or to frontmatter.mjs, tldr.mjs or
// digest.mjs, makes it read every note again.
const stamp = () => shortHash(`${libStamp('frontmatter.mjs', 'cache.mjs', 'tldr.mjs', 'digest.mjs')}\0${parsed}`);
// A body file the cache lost, as a write another hook made at once can, is read from the note, as the cache would.
const bodyFromFile = rel => {
  try { return stripTldr(parse(fs.readFileSync(vaultPath(...rel.split('/')), 'utf8')).body).body; } catch { return ''; }
};

// What noteFrom read from each note's text, by its hash, while a note of an earlier loadNotes in this process still holds
// it, so a second load costs neither the reading nor a second copy of each body. Each note holds its read under BASE.
const BASE = Symbol('read');
const reads = new Map();
const readOf = e => {
  const was = reads.get(e.rel);
  const kept = was?.h === e.h ? was.ref.deref() : undefined;
  if (kept) return kept;
  const read = noteFrom(e.note, e.rel, () => entryBody(e) ?? bodyFromFile(e.rel));
  reads.set(e.rel, { h: e.h, ref: new WeakRef(read) });
  return read;
};
// What is worked out from a note's body alone is kept with its read, so each later load's note finds it, unless the note
// is a copy with another body or path.
const bodyGetter = n => Object.getOwnPropertyDescriptor(n, 'body')?.get;
export const sameRead = n => {
  const r = n[BASE];
  if (!r || r.rel !== n.rel) return n;
  const got = bodyGetter(r);
  return (got ? got === bodyGetter(n) : r.body === n.body) ? r : n;
};

// The notes under wiki/<domain>/ for each domain given, or every note in wiki/. pre is noteStats() of the same domains.
export function loadNotes(domains, pre) {
  const notes = cachedNotes(domains ?? null, parsed, stamp(), pre)
    .map(e => {
      checkDeadline();
      const read = readOf(e);
      // A read is a plain object with no symbol keys, so copying its keys gives what a spread would; a spread of
      // thousands of reads, each in dictionary mode, cost a tenth of a hook's time at 25,000 notes.
      const n = {};
      for (const k in read) n[k] = read[k];
      n[BASE] = read;
      n.saved = e.m;
      n.size = e.s;
      n.seen = e.seen;
      n.clean = e.clean;
      n.contentHash = e.h;
      const get = bodyGetter(read);
      if (get) lazyBody(n, get);
      if (digests.has(read)) digests.set(n, digests.get(read));
      return n;
    });
  // A key names one note, so two notes in two folders of a domain with one name would each answer for the other.
  const rels = new Map();
  for (const n of notes) rels.set(n.key, [...(rels.get(n.key) ?? []), n.rel]);
  for (const n of notes) if (rels.get(n.key).length > 1) n.clash = rels.get(n.key).filter(r => r !== n.rel);
  const resolve = resolver(notes);
  for (const n of notes) if (n.superseded_by) n.superseded_by = resolve(n.superseded_by);
  return notes.sort((a, b) => cmp(a.key, b.key));
}

// loadNotes with every note stat'ed at once, which a hook awaits. The cached notes are read while the stats run, and the
// result holds those reads, which reads keeps only weakly, until loadNotes finds them there.
const warmReads = olds => [...olds.values()].flatMap(old => Object.entries(old).map(([rel, e]) => {
  checkDeadline();
  return readOf({ rel, ...e });
}));
export const loadNotesAsync = async domains => loadNotes(domains, await noteStats(domains ?? null, stamp(), warmReads));

// The keys a note answers to: its own, and the one it had before a move.
export const noteKeys = n => (n.moved_from ? [n.key, n.moved_from] : [n.key]);

// Each key to its note, a note's own key before the old key of a moved one, and the first note sorted by key first.
export function notesByKey(notes) {
  const by = new Map();
  for (const n of notes) if (!by.has(n.key)) by.set(n.key, n);
  for (const n of notes) if (n.moved_from && !by.has(n.moved_from)) by.set(n.moved_from, n);
  return by;
}

// A key a note had before a move still finds it.
export function readNote(key, notes = loadNotes()) {
  const k = nfc(key);
  return KEY_RE.test(k) ? notesByKey(notes).get(k) ?? null : null;
}

export const knownDomain = d => d === 'global' || Object.hasOwn(config().domains, d);

// Why a note never reaches a session, or null when it does. A superseded note says so on its own.
export function undelivered(n) {
  if (n.depth < 2) return 'it is not in a domain folder, wiki/<domain>/';
  if (!knownDomain(n.domain)) return `${n.domain} isn't a domain in vault.config.json or vault.local.json`;
  return noteErrors(n)[0] ?? null;
}

// A retired field that isn't a day is an error, which undelivered names, not a retirement.
export const isRetired = n => Boolean(n.superseded_by || validDay(n.retired));
export const isLive = n => n.type === 'rule' && rulesOn() && !isRetired(n) && !undelivered(n);

// How the rule a key names ended: its note is gone or retired. A note there but not delivered, such as one half-typed in
// Obsidian, may still come back, so it hasn't ended.
export function ruleEnded(key, notes = loadNotes()) {
  const n = readNote(key, notes);
  return n?.type !== 'rule' ? 'deleted' : isRetired(n) ? 'retired' : null;
}
export const isTopicPage = n => n.type === 'page' && n.kind === 'topic';
export const isSourcePage = n => n.type === 'page' && n.kind === 'source';
// The keys of the entity pages a synthesis page compares, as its compares field names them.
export const comparedKeys = (n, resolve) => (Array.isArray(n.data.compares) ? n.data.compares.filter(filled).map(x => resolve(keyOf(x))) : []);

export function byTopic(notes) {
  const used = new Map();
  for (const n of notes.filter(x => x.topic)) {
    const mine = used.get(n.domain) ?? used.set(n.domain, new Map()).get(n.domain);
    (mine.get(n.topic) ?? mine.set(n.topic, []).get(n.topic)).push(n);
  }
  return used;
}

// Each domain's live rules by topic, so lint and propose's help agree on which topics are in use.
export const topicNotes = (notes = loadNotes()) => byTopic(notes.filter(isLive));

// Each domain's topics: the ones vault.config.json lists, in its order, then the others its live rules and pages have.
export function domainTopics(notes = loadNotes()) {
  const { domains } = config();
  const used = topicNotes(notes);
  const pages = byTopic(notes.filter(n => n.type === 'page' && n.depth > 1 && !noteErrors(n).length));
  return new Map([...new Set(['global', ...Object.keys(domains)])].map(d => {
    const known = (domains[d]?.topics ?? []).map(normTopic).filter(Boolean);
    const more = [...(used.get(d)?.keys() ?? []), ...(pages.get(d)?.keys() ?? [])].sort();
    return [d, [...new Set([...known, ...more])]];
  }));
}

// The rules in the vault, read from the notes as they are now.
export function liveRules(notes = loadNotes()) {
  const rules = {};
  // Linking every page took a tenth of a prompt's time at 25,000 notes, so it waits for a live rule to need it.
  let more;
  const pageOf = n => (more ??= morePages(notes))(n);
  for (const n of notes.filter(isLive)) {
    const text = ruleText(n);
    rules[n.key] = {
      domain: n.domain, topic: n.topic, rel: n.rel, text,
      // Only the delivered wording counts, so an edit to a rule's evidence or globs doesn't deliver it again.
      hash: shortHash(text),
      kind: n.kind, always: n.always, applies_to: n.applies_to, triggers: n.triggers, keywords: n.keywords, tools: n.tools,
      requires: n.requires, package: n.package, checked_with: n.checked_with, contentHash: n.contentHash, page: pageOf(n),
    };
  }
  return rules;
}

// The one page a delivered rule points to for more: a page it is drawn from, linked either way, before its topic's page.
function morePages(notes) {
  const pages = notes.filter(n => n.type === 'page' && !n.superseded_by && !undelivered(n));
  if (!pages.length) return () => null;
  const byKey = new Map(pages.map(p => [p.key, p]));
  const refs = refPages(notes, resolver(notes));
  const topicPage = new Map();
  for (const p of pages.filter(isTopicPage).sort((a, b) => cmp(a.key, b.key))) {
    const at = `${p.domain}\n${normTopic(p.topic)}`;
    if (!topicPage.has(at)) topicPage.set(at, p);
  }
  return n => {
    const drawn = [...(refs.get(n.key) ?? [])].map(k => byKey.get(k)).filter(Boolean)
      .sort((a, b) => (a.kind === 'topic') - (b.kind === 'topic') || cmp(a.key, b.key));
    return (drawn[0] ?? topicPage.get(`${n.domain}\n${normTopic(n.topic)}`))?.rel ?? null;
  };
}

// Obsidian saves a note every few seconds while the user types, so a note waits rather than reach sessions half-written,
// until its text has held for settleSeconds or its file was last saved that long ago. A checkout or a sync gives every
// file a fresh mtime without changing its text, and committed text isn't half-typed, so a note git finds unchanged from
// HEAD is settled too; git is asked only about notes the other two tests leave waiting.
export function settledNotes(notes = loadNotes()) {
  const held = settledByTime();
  if (notes.some(n => n.clean === undefined && !held(n))) cleanFromGit(notes, stamp());
  return notes.filter(n => n.clean || held(n));
}

// The first two of those tests, which need no git.
export function settledByTime() {
  const now = Date.now();
  const window = config().delivery.settleSeconds * 1000;
  return n => n.saved <= now - window || now - n.seen >= window;
}

export const settledRules = (notes = loadNotes()) => liveRules(settledNotes(notes));

// A check's mark on a page names the model it found knows the page (known_by) or applies it at work unprompted
// (applied_by), beside the hash of the text it checked (known_hash, applied_hash). A mark counts only while the page's
// text hashes the same, so an edit ends it. The hash is the cache's, so a hook reads no body for it.
const markHashOf = n => digests.get(n)?.markHash ?? markHash(n.body);
export function markBy(n, mark) {
  const by = n.type === 'page' ? n.data?.[`${mark}_by`] : null;
  return typeof by === 'string' && by.trim() && String(n.data[`${mark}_hash`]) === markHashOf(n) ? by.trim() : null;
}
// The marks on a page whose text changed since its check, which lint lists for a re-check.
export const staleMarks = n => (n.type === 'page'
  ? ['known', 'applied'].filter(m => typeof n.data?.[`${m}_by`] === 'string' && String(n.data[`${m}_hash`]) !== markHashOf(n)) : []);

// A page the model in recheck.model answers right with no vault. Upkeep leaves it be; delivery doesn't, since knowing a
// fact isn't applying it at work.
export const knownNow = n => markBy(n, 'known') === config().recheck.model;

// What a session's unprompted delivery leaves out: the pages its model applies at work unprompted. model gives the
// session's model id, or nothing when it isn't known, which leaves every page in; it is asked only once a page has an
// applied mark, since the adapter may read a transcript for it.
export function appliedFor(model) {
  let id;
  return n => {
    const by = markBy(n, 'applied');
    if (!by) return false;
    id ??= (typeof model === 'function' ? model() : model) || '';
    return by === id;
  };
}

// The pages the hooks point sessions to, read from the notes as they are now, less those hidden leaves out.
export function livePages(notes = loadNotes(), hidden = () => false) {
  const pages = {};
  for (const n of notes) {
    if (n.type !== 'page' || n.superseded_by || !(n.keywords?.length || n.applies_to?.length) || undelivered(n) || hidden(n)) continue;
    pages[n.key] = {
      rel: n.rel, domain: n.domain, kind: n.kind, summary: n.summary, keywords: n.keywords, applies_to: n.applies_to, triggers: n.triggers,
      requires: n.requires, contentHash: n.contentHash,
    };
  }
  return pages;
}

export const kindLabel = kind => (PAGE_KINDS.includes(kind) ? `${kind} page` : 'page');
// Where lint and a page change say a note goes, for a note noteFolder gives a folder.
export const notePlace = (n, domain) => `${n.topic ? `a note on topic ${n.topic}` : 'a note with no topic'} goes in wiki/${domain}/${noteFolder(n)}/`;

// A bare line leaves out the summary, for the pages past what a refusal describes.
export const pageLine = (k, p, bare = false) => `- ${k} (${kindLabel(p.kind)}): ${p.summary && !bare ? `${clip(sentence(p.summary), 150)} ` : ''}${toPosix(vaultPath(...p.rel.split('/')))}${labelled(p)}`;

let corrupt = false;

// .state/derived.json, or null when it is missing. Refresh and build write it, and build rewrites a corrupt one, so a
// corrupt one reads as missing and is logged once, by name, rather than fail every hook until the user finds the file.
export function readDerived() {
  const file = statePath('derived.json');
  try {
    const got = readJson(file, null);
    if (got === null || isMap(got)) return got;
    throw new Error('not a JSON object');
  } catch (e) {
    if (!corrupt) logError(`.state/derived.json is corrupt, so it is read as empty until a build rewrites it`, e);
    corrupt = true;
    return null;
  }
}

// A note's unverified entry holds only while the note says what build read, so an edit to cite the new copy clears it at
// once and a save that leaves the text as it was keeps it.
export const unverifiedNow = (derived, n) => {
  const e = derived?.unverified?.[n.key];
  return isMap(e) && typeof e.contentHash === 'string' && e.contentHash === n.contentHash ? e : null;
};

// What a project's lockfiles and .state/derived.json say of the notes a hook matched, read only when a note asks.
// A missing derived.json means nothing is unverified, and readDerived reads a corrupt one as missing. A hook
// that delivers for several projects passes the first one's context as shared, so derived.json is read once. fallback
// is rootOutside's root for no hits, worked out from cwd when not given.
export function deliveryFor(hits, shared, cwd, fallback) {
  let versions;
  let derived;
  return {
    get versions() { return (versions ??= projectVersions(hits, cwd, fallback)); },
    get derived() { return shared ? shared.derived : (derived ??= readDerived() ?? {}); },
  };
}

// The notes a project gets, as [key, note] entries, { key, note } items or a map of notes by key: those its lockfile
// rules out are dropped, and the rest carry labels for a version the lockfile can't settle and for a source that changed
// since the note's copy. A label changes a rule's hash, which the markers hold, so a rule shown before is shown again.
// An unverified entry holds as unverifiedNow says, the same test review lists them by. ctx is deliveryFor's, which
// every caller passes, so none delivers without the labels.
export function deliverable(items, ctx) {
  const one = (key, note) => {
    checkDeadline();
    const fit = noteFit(note, () => ctx.versions);
    if (fit?.fit === 'mismatch') return null;
    const u = unverifiedNow(ctx.derived, { key, contentHash: note.contentHash });
    const labels = [
      ...(fit?.fit === 'unknown' ? ['version unknown'] : []),
      ...(u ? [validDay(u.since) ? `source changed on ${u.since}` : 'source changed'] : []),
    ];
    if (!fit && !labels.length) return note;
    const hash = labels.length ? { hash: shortHash(`${note.text ?? note.rel}\0${labels.join(' · ')}`) } : {};
    return { ...note, fit: fit?.fit ?? null, labels, ...hash };
  };
  if (!Array.isArray(items)) {
    return Object.fromEntries(Object.entries(items).flatMap(([k, n]) => { const x = one(k, n); return x ? [[k, x]] : []; }));
  }
  return items.flatMap(it => {
    const [key, note] = Array.isArray(it) ? it : [it.key, it.note];
    const x = one(key, note);
    return !x ? [] : Array.isArray(it) ? [[key, x]] : [{ ...it, note: x }];
  });
}

// An empty requires list requires nothing.
export const hasRequires = n => Array.isArray(n.requires) && n.requires.length > 0;

export const namesPackage = n => n.kind === 'knowledge' && Boolean(packageId(n.package));

// The rules whose version checked_with gives: a requires the user wrote wins over the checked_with propose filled. /lint
// offers to retire one once a project moves past it.
export const checkedWithOnly = n => namesPackage(n) && Boolean(n.checked_with) && !hasRequires(n);

// Null for a note neither gives.
export function noteFit(n, versions) {
  if (hasRequires(n)) return fitOf(n.requires, n.domain, versions());
  return checkedWithOnly(n) ? checkedFit(n.package, n.checked_with, n.domain, versions()) : null;
}

// The versions in the projects given that have moved past the one a rule was checked with.
export const pastVersions = (n, versions) => (checkedWithOnly(n) ? movedOnFrom(n.package, n.checked_with, n.domain, versions) : []);

// Within a rank, a note its project's version settles comes before one it can't.
export const byFit = (a, b) => Number(a?.fit === 'unknown') - Number(b?.fit === 'unknown');

// For each pair of two domains' paths where one holds the other, the folder each domain's globs sit under when both
// are read from the outer one, since the gate matches a domain's globs from its own folder. Two domains with markers
// meet in a folder that holds both markers, read from the same root; where a marker folder sits in another domain's
// path can't be known ahead, so that pair isn't listed.
function nestedFolders(da, db) {
  const paths = d => config().domains[d]?.paths ?? [];
  const marked = d => Array.isArray(config().domains[d]?.markers) && config().domains[d].markers.length > 0;
  const nested = paths(da).flatMap(pa => paths(db).flatMap(pb => {
    const bUnderA = inside(pa, pb);
    if (bUnderA !== null) return [['', bUnderA]];
    const aUnderB = inside(pb, pa);
    return aUnderB !== null ? [[aUnderB, '']] : [];
  }));
  return marked(da) && marked(db) ? [['', ''], ...nested] : nested;
}

// The globs two rules on one topic share, when both can gate one file: a domain's rules meet its own and global's,
// and another domain's when their project folders nest.
export function sharedFiles(a, b) {
  if (!a.topic || a.topic !== b.topic) return null;
  const [as, bs] = [a.applies_to ?? [], b.applies_to ?? []];
  if (a.domain === b.domain || [a.domain, b.domain].includes('global')) return overlapping(as, bs);
  for (const folders of nestedFolders(a.domain, b.domain)) {
    const pair = overlapping(as, bs, folders);
    if (pair) return pair;
  }
  return null;
}

export const maxChars = kind => (kind === 'knowledge' ? config().delivery.maxKnowledgeRuleChars : config().delivery.maxRuleChars);

// The labels deliverable gave a note, after its clipped text, so a cut never drops one.
const labelled = x => (x.labels ?? []).map(l => ` · ${l}`).join('');

// more: false leaves out the page, where the line goes beyond this machine or the user reads it in Obsidian.
export const ruleLine = (k, r, more = true) => `- ${k}: ${clip(r.text, maxChars(r.kind))}${labelled(r)}${more && r.page ? ` More: ${toPosix(vaultPath(...r.page.split('/')))}` : ''}`;

// For a rule a refusal has no room to show in full: enough to tell whether to open the note.
export const rulePointer = (k, r) => `- ${k}: ${clip(r.text, 70)}${labelled(r)} ${toPosix(vaultPath(...r.rel.split('/')))}`;

const pointToIndex = max => list => `(Left out to stay within ${max} characters: ${list}. \`${toPosix(vaultPath('index.md'))}\` lists the rest.)`;

// Fits a hook's output to delivery.maxContextChars, since an agent may replace a longer one with a file path and a
// preview. Sections come in rank order; a plain string is one item. A section is { noun, items, head?, render? }: its
// text is `head` and the kept items on lines, or render(kept). Items are kept from the top while they fit; the first
// section that loses one ends the fill, and one line says what was left out: leftOut(list), which by default says that
// index.md lists the rest. `tail` is kept whatever the budget. `gap` sets the sections apart, a blank line by default.
// Returns the text and, for each section passed, how many of its items the text holds.
export function fitContext(sections, { max = config().delivery.maxContextChars, tail = '', gap = '\n\n', leftOut = pointToIndex(max) } = {}) {
  const all = sections.map(s => (typeof s === 'string' || !s ? { noun: 'note', items: s ? [s] : [] } : s));
  const join = parts => parts.filter(Boolean).join(gap);
  const body = (s, n) => (n ? (s.render ? s.render(s.items.slice(0, n)) : [s.head, ...s.items.slice(0, n)].filter(Boolean).join('\n')) : '');
  const overflow = kept => {
    const counts = new Map();
    all.forEach((s, i) => { if (s.items.length > kept[i]) counts.set(s.noun, (counts.get(s.noun) ?? 0) + s.items.length - kept[i]); });
    const left = [...counts].map(([noun, n]) => plural(n, noun));
    return left.length ? leftOut(joinList(left, 'and')) : '';
  };
  const render = kept => join([...all.map((s, i) => body(s, kept[i])), overflow(kept), tail]);
  const full = all.map(s => s.items.length);
  if (render(full).length <= max) return { text: render(full), kept: full };
  // The line's worst case, with every item left out, is reserved so it always fits.
  const reserve = join([overflow(all.map(() => 0)), tail]).length + gap.length;
  const kept = all.map(() => 0);
  let used = 0;
  for (let i = 0; i < all.length; i++) {
    const cost = n => (n ? body(all[i], n).length + (used ? gap.length : 0) : 0);
    let n = 0;
    while (n < all[i].items.length && used + cost(n + 1) + reserve <= max) n++;
    kept[i] = n;
    if (n < all[i].items.length) break;
    used += cost(n);
  }
  return { text: render(kept), kept };
}

export function domainOrder(domains) {
  const known = Object.keys(config().domains);
  const rank = d => (d === 'global' ? -1 : known.includes(d) ? known.indexOf(d) : known.length);
  return [...new Set(domains)].sort((a, b) => rank(a) - rank(b) || cmp(a, b));
}

export const domainTitle = d => (d === 'global' ? 'Every project' : config().domains[d]?.title ?? 'not in the config');

const isRule = line => line.startsWith('- ');
const alwaysEntries = rules => Object.entries(rules).filter(([, r]) => r.always).sort((a, b) => byFit(a[1], b[1]) || byKey(a, b));
export const alwaysIn = (rules, reaches) => alwaysEntries(rules).filter(([, r]) => reaches(r));

// The keys go in the order their rule lines do.
function alwaysLines(rules, reaches) {
  const entries = alwaysIn(rules, reaches);
  const lines = [];
  const keys = [];
  for (const d of domainOrder(entries.map(([, r]) => r.domain))) {
    const mine = entries.filter(([, r]) => r.domain === d);
    if (!mine.length) continue;
    lines.push('', `## ${d}`, ...mine.map(([k, r]) => ruleLine(k, r)));
    keys.push(...mine.map(([k]) => k));
  }
  return { lines, keys };
}

export function alwaysSize(rules, reaches) {
  const { lines } = alwaysLines(rules, reaches);
  if (!lines.length) return { lines: 0, bytes: 0 };
  const all = [...HEAD, ...lines];
  return { lines: all.length, bytes: Buffer.byteLength(all.join('\n')) };
}

// The always rules' block for a session start, and the rules it holds: rules that don't fit are left to active.md.
export function alwaysContext(reaches, rules = liveRules()) {
  const { lines, keys } = alwaysLines(rules, reaches);
  if (!lines.length) return { text: '', keys: [] };
  const { activeMaxLines, activeMaxBytes, maxContextChars } = config().delivery;
  const fits = xs => xs.length <= activeMaxLines && Buffer.byteLength(xs.join('\n')) <= Math.min(activeMaxBytes, maxContextChars);
  if (fits([...HEAD, ...lines])) return { text: [...HEAD, ...lines].join('\n'), keys };
  const tail = shown => ['', `(${keys.length - shown} more didn't fit. See ${toPosix(vaultPath('active.md'))}.)`];
  const out = [...HEAD];
  let shown = 0;
  for (const line of lines) {
    const next = shown + (isRule(line) ? 1 : 0);
    if (!fits([...out, line, ...tail(next)])) break;
    out.push(line);
    shown = next;
  }
  while (out.length > HEAD.length && !isRule(out.at(-1))) out.pop();
  // The lines kept are the first ones, so the rules shown are the first keys.
  return { text: [...out, ...tail(shown)].join('\n'), keys: keys.slice(0, shown) };
}

// The topics a session start names, which a subagent hears too.
export function scopeTopics(scope, notes) {
  const all = domainTopics(notes);
  return [...new Set(scope.flatMap(d => all.get(d) ?? []))];
}

// Whether scopeTopics names any. A domain whose config lists a topic settles it without reading every note's topic, which
// took a tenth of a prompt's time at 25,000 notes.
export const hasScopeTopics = (scope, notes) => scope.some(d => (config().domains[d]?.topics ?? []).some(t => normTopic(t)))
  || scopeTopics(scope, notes).length > 0;

// A background lookup costs the main agent a call to start it and another to read its reply.
const FOREGROUND = 'in the foreground (run_in_background: false)';
const WHY_CHECK = 'even when you think you know: the vault holds the names, limits and rules that memory gets wrong.';

// A session whose agent has the plugin's lookup agent, named by lookup, asks it, which keeps the pages out of the
// session's context. The trigger is the topic, not doubt: benchmark sessions asked about APIs newer
// than their training but answered familiar-seeming tasks from memory, and missed what the vault held.
export function indexNote(topics, lookup = null) {
  if (!topics.length) return '';
  const read = `read \`${toPosix(vaultPath('index.md'))}\` and the pages it lists, or call the vault's \`search\` tool`;
  const check = lookup ? `ask the \`${lookup}\` agent ${FOREGROUND}, ${WHY_CHECK} Read a page yourself only to edit it; without that agent, ${read}.` : `${read}, ${WHY_CHECK}`;
  return [
    `Vault: \`${toPosix(vaultPath())}\` is the user's knowledge base, on ${joinList(topics, 'and')}. Before you answer or write code on one of these topics, ${check}`,
    `File a useful answer that draws on the vault back as a page, as \`${toPosix(vaultPath('reference', 'notes.md'))}\` says under Pages.`,
  ].join(' ');
}

// Session start's line reaches the agent once, and benchmark sessions told only there still answered single-prompt tasks
// from memory, so each typed prompt repeats the trigger.
export const lookupNudge = lookup => `Vault: if this request touches one of the vault's topics, ask the \`${lookup}\` agent ${FOREGROUND} before you answer, ${WHY_CHECK}`;

export function renderActive(rules) {
  const out = [
    '# Always-on rules',
    '',
    "Generated by tools/build.mjs from the notes in wiki/. Do not edit. Sessions load these at start: global rules in every session, the others in the sessions their domain reaches.",
  ];
  const entries = alwaysEntries(rules);
  if (!entries.length) out.push('', 'None yet.');
  for (const d of domainOrder(entries.map(([, r]) => r.domain))) {
    out.push('', `## ${d} · ${domainTitle(d)}`, '', ...entries.filter(([, r]) => r.domain === d).map(([k, r]) => ruleLine(k, r, false)));
  }
  return `${out.join('\n')}\n`;
}

// A note is linked by its path from the vault root. Only superseded_by can name a key with no note, and only a rule
// takes it, so that link points where the rule would go.
export const linkTo = (key, rel = rulePath(key)) => `[[${rel.replace(/\.md$/i, '')}|${key.split('/').at(-1)}]]`;

// Obsidian writes a bare [[slug]] when no other note has that name, and the tools write a note's path from the vault
// root. A key, or a path through a folder of the domain the note isn't in, still names the note, and so does the key
// a note had before a move.
// Most loads resolve nothing, so the maps are made at the first call.
export function resolver(notes) {
  let maps;
  const memo = new Map();
  const made = () => {
    if (maps) return maps;
    const bySlug = new Map();
    for (const n of notes) bySlug.set(n.slug, bySlug.has(n.slug) ? null : n.key);
    return (maps = { bySlug, byPath: new Map(notes.map(n => [toKey(n.rel), n.key])), known: notesByKey(notes) });
  };
  const resolve = k => {
    const { bySlug, byPath, known } = made();
    const at = byPath.get(k);
    if (at !== undefined) return at;
    if (!k.includes('/')) return bySlug.get(k) ?? k;
    const key = keyOf(k);
    return known.get(key)?.key ?? key;
  };
  // One target is linked from many notes, so each is resolved once.
  return k => {
    if (!memo.has(k)) memo.set(k, resolve(k));
    return memo.get(k);
  };
}

// Lint and the index each read a note's sections several ways, so each body is split once.
const split = new WeakMap();
const sections = n => {
  if (!split.has(n)) split.set(n, splitSections(n.body));
  return split.get(n);
};
// The body with each fenced code block blanked to spaces, so its lines keep their numbers but hold no markup.
export const unfenced = body => body.replace(FENCES, blank);

// An unclosed comment runs to the end of the note, as it does in Obsidian.
const COMMENTS = /<!--[\s\S]*?(?:-->|(?![\s\S]))|%%[\s\S]*?(?:%%|(?![\s\S]))/g;
const uncoded = body => unfenced(body).replace(/`[^`\n]*`/g, blank);
// The body with each HTML and Obsidian comment outside code blanked to spaces, so its lines keep their numbers.
export function uncommented(body) {
  let out = body;
  for (const m of uncoded(body).matchAll(COMMENTS)) out = out.slice(0, m.index) + blank(m[0]) + out.slice(m.index + m[0].length);
  return out;
}

// Each heading outside code and comments, with its level, its text, the line it is on and the line its section ends
// before: the next heading of its level or higher. Section reads cut a body by these.
export function headingsOf(body) {
  // Inline code is masked rather than blanked, so a heading that ends in code isn't cut short. Masking keeps each line's
  // length, so a heading's text is read where it sits on the line, with its code kept.
  const lines = unfenced(body).replace(/`[^`\n]*`/g, s => '\0'.repeat(s.length)).replace(COMMENTS, blank).split(/\r?\n/);
  const shown = uncommented(body).split(/\r?\n/);
  const found = lines.flatMap((l, line) => {
    const m = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/d.exec(l);
    return m ? [{ level: m[1].length, text: shown[line].slice(...m.indices[2]).replace(/\s{2,}/g, ' ').trim(), line }] : [];
  });
  return found.map((h, i) => ({ ...h, end: found.slice(i + 1).find(x => x.level <= h.level)?.line ?? lines.length }));
}
// The cache's digest answers for the sections it read, so a hook reads no body for them.
export const linksUnder = (n, title) => ((DIGESTED.includes(title) && digests.get(n)?.links[title]) || sectionTargets(sections(n), title, n.rel)).map(toKey);

const sectionNamed = (n, title) => sections(n).slice(1).find(s => heading(s).toLowerCase() === title.toLowerCase()) ?? '';
export const hasSection = (n, title) => sectionNamed(n, title) !== '';
export const sectionLines = (n, title) => sectionNamed(n, title).split(/\r?\n/).slice(1);

const byUser = a => typeof a === 'string' && a.trim().toLowerCase() === 'user';
export const isUserPage = n => n.type === 'page' && byUser(n.author);
const BASIS_TRUST = { stated: "the user's", pick: "the user's", inferred: "agent's generalization", reading: "agent's reading" };
// How far a note can be trusted as a whole, in the words each reader shows: a knowledge rule's date, any other rule's
// basis, a page the user wrote; '' when the note says nothing. A claim's own trust is in the footnotes it cites.
export function trustOf(n) {
  if (n.type !== 'rule') return isUserPage(n) ? 'you said' : '';
  if (n.kind === 'knowledge') return n.as_of ? `as of ${n.as_of}` : '';
  return Object.hasOwn(BASIS_TRUST, n.data.basis) ? BASIS_TRUST[n.data.basis] : '';
}
// Any note marked author: user, as the edit guard reads it; null for a note that doesn't exist yet.
export const wroteByUser = n => byUser(n?.author);
// A page agents outside the vault folder may write directly: every page but one the user closed. Any value of open but
// true closes it, so a slip in the user's spelling of false still closes the page. False for no note.
export const isOpen = n => n?.type === 'page' && (n.data?.open === undefined || n.data.open === true);
// The edit guard and lint --fix read the file as it is, so any note marked author: user counts, a malformed one too.
export const authoredByUser = text => byUser(single(parse(text).data.author));

export const AGENT_NOTES = /^## agent notes\s*$/i;
export const TOP_HEADING = /^#{1,2}(?:\s|$)/;

// Where `## Agent notes` starts and ends in a note's lines: the heading's index, and the index of the next `# ` or `## `
// heading or the end. A heading inside a code fence doesn't count.
export function agentNotesSpan(lines) {
  let fence = null;
  let at = -1;
  for (let i = 0; i < lines.length; i++) {
    const f = lines[i].match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (fence) {
      if (f && f[0] === fence[0] && f.length >= fence.length) fence = null;
    } else if (f) {
      fence = f;
    } else if (at < 0) {
      if (AGENT_NOTES.test(lines[i])) at = i;
    } else if (TOP_HEADING.test(lines[i])) {
      return { at, end: i };
    }
  }
  return at < 0 ? null : { at, end: lines.length };
}

// What the user wrote on a page of their own: the body without the agent's notes.
export function userWords(text) {
  const lines = parse(text).body.split('\n');
  const span = agentNotesSpan(lines);
  return (span ? [...lines.slice(0, span.at), ...lines.slice(span.end)] : lines).join('\n');
}

// An Evidence line is <day> · <kind> · session <id> · <what backs it>, the last part as propose.mjs's evidenceLine
// writes it for the kind. A stated line quoting a page of the user's has that page's path where the session goes.
// A line in another form comes back without a kind. id is the proposal's, the last in the brackets that end the line.
const EVIDENCE_KINDS = ['stated', 'correction', 'source', 'failure', 'choice', "agent's reading"];
const evidenceLines = n => [...sectionNamed(n, 'evidence').matchAll(/^- .*$/gm)].map(([line]) => {
  const m = line.match(/^- [^·]*· ([^·]*)· (?:session ([^\s·]+)|(wiki\/.+?\.md)(?= · |\s*$))(?: · (.*))?/);
  const cite = m?.[4] ?? '';
  return { line: line.trim(), day: line.match(/^- (\d{4}-\d\d-\d\d)\b/)?.[1], kind: m?.[1].trim(), session: m?.[2], note: m?.[3], cite, id: cite.match(/\((?:[^()]*; proposed as )?([^();\s]+)\)[ \t]*$/)?.[1] };
});

// The fit of each note for the projects given, for rankPair, or undefined when they hold no project root, so as_of
// decides. The lockfiles are read at the first note asked about, so a ranking that never asks reads none.
export function fitIn(hits, cwd) {
  const fallback = rootOutside(hits, cwd);
  if (!hits.some(h => typeof h.root === 'string') && !fallback) return undefined;
  let versions;
  return n => noteFit(n, () => (versions ??= projectVersions(hits, cwd, fallback)));
}

// The session prefixes the Evidence lines give, first seen first, leaving out the lines of the proposals in skip and the
// lines of the kinds in skipKinds.
export const evidenceSessions = (n, skip, skipKinds) => [...new Set(evidenceLines(n).flatMap(e => (skip?.has(e.id) || skipKinds?.has(e.kind) ? [] : e.session ?? [])))];
export const evidenceSources = n => evidenceLines(n).filter(e => e.kind === 'source').flatMap(e => e.cite.match(/^(.+?) · dated /)?.[1] ?? []);

const PREFERENCE_RANK = ['stated', 'pick', 'inferred', 'reading'];
const newestEvidence = n => evidenceLines(n).flatMap(e => e.day ?? []).sort().at(-1) ?? '';
// Each test, a note's value where higher wins and what to say when it decides, in the order AGENTS.md's Evidence
// section gives.
const RANKS = {
  taste: {
    tests: [
      [n => -PREFERENCE_RANK.indexOf(n.data.basis), (w, l) => `basis ${w.data.basis} over ${l.data.basis}`],
      [n => evidenceLines(n).length, (w, l) => `${plural(evidenceLines(w).length, 'Evidence line')} to ${evidenceLines(l).length}`],
      [newestEvidence, (w, l) => `evidence from ${newestEvidence(w)} over ${newestEvidence(l) || 'no date'}`],
    ],
    tie: 'same basis, Evidence count and newest Evidence date',
  },
  knowledge: { tests: [[n => n.as_of, (w, l) => `as_of ${w.as_of} over ${l.as_of}`]], tie: 'same as_of' },
};

// A note with no requires holds for any version, so it ranks with a match.
const FIT_RANK = { match: 2, none: 2, unknown: 1, mismatch: 0 };
const fitName = f => f?.fit ?? 'none';
const fitWins = f => ({ match: `version match (${f?.why})`, none: 'no version requirement', unknown: 'version unknown' })[fitName(f)];
const fitLoses = f => ({ unknown: 'version unknown', mismatch: 'mismatch' })[fitName(f)];

// Taste and practice rules are both the user's preferences, so they rank against each other.
const rankGroup = kind => (kind === 'knowledge' ? kind : 'taste');

// Which of two rules that may contradict to recommend first, or null for a preference and a knowledge rule, which
// aren't ranked against each other. fit gives a note's fit for the project the ranking is for; without it, versions
// tie and as_of decides.
export function rankPair(a, b, { fit } = {}) {
  const rank = rankGroup(a.kind) === rankGroup(b.kind) ? RANKS[rankGroup(a.kind)] : null;
  if (!rank) return null;
  const tests = a.kind === 'knowledge' && fit ? [[n => FIT_RANK[fitName(fit(n))], (w, l) => `${fitWins(fit(w))} over ${fitLoses(fit(l))}`], ...rank.tests] : rank.tests;
  for (const [value, why] of tests) {
    const [x, y] = [value(a), value(b)];
    if (x !== y) return x > y ? { first: a, last: b, why: why(a, b) } : { first: b, last: a, why: why(b, a) };
  }
  return { first: null, why: rank.tie };
}

// The quotes of the user's words, of sources and of recorded rows, with what each is checked against. A line from a
// row, whose id comes before the proposal's, quotes the row rather than the session; any other line gives the
// proposal's id, whose inbox row holds the quote. A line lint can't read comes back as the line alone.
export const evidenceQuotes = n => evidenceLines(n).flatMap(({ line, kind, session, note, cite }) => {
  if (!EVIDENCE_KINDS.includes(kind) || (note && kind !== 'stated')) return [{ line }];
  if (!['stated', 'correction', 'source'].includes(kind)) return [];
  const m = cite.match(/^(?:(.+?) · dated [^·]* · )?["“](.*)["”](?: \(([^()]*)\))?[ \t]*$/);
  if (!m || (kind === 'source') !== (m[1] !== undefined)) return [{ line }];
  const [, source, quote, ids = ''] = m;
  if (!ids.includes(';')) return [{ session, note, source, quote, id: ids || undefined }];
  const pick = kind === 'stated' && ids.match(/^(\S+); proposed as \S+$/)?.[1];
  return pick ? [{ pick, quote }] : [{ line }];
});

// A line in any other form comes back without a session, so lint can say it can't check it.
export const youSaid = n => [...sectionNamed(n, 'you said').matchAll(/^- .*$/gm)].map(([line]) => {
  const m = line.match(/^- [^·]*· session ([^\s·]+) · ["“](.*)["”][ \t]*$/);
  return { line: line.trim(), session: m?.[1], quote: m?.[2] };
});

// The user's quoted words are left out: a broken link there could be fixed only by editing them.
export const QUOTED = ['evidence', 'you said'];

// Fences and quoted sections are blanked rather than cut, so an offset into what the checks read is one into the body,
// and lint --fix can change what a check found in place.
const blank = s => s.replace(/[^\n]/g, ' ');
// Neither text is kept: each is another copy of the body, which at tens of thousands of notes passes the heap. What is
// read from them is kept instead, each string once however many notes name it, and as a copy of its own, since a string
// cut from a text can hold all of that text.
export const proseBody = n => unfenced(n.body).split(/^(?=## )/m)
  .map(s => (s.startsWith('## ') && QUOTED.includes(heading(s.slice(3)).toLowerCase()) ? blank(s) : s)).join('');
const unquotedOf = prose => prose.replace(/`[^`\n]*`/g, blank);
export const unquoted = n => unquotedOf(proseBody(n));

const interned = new Map();
const own = s => {
  if (typeof s !== 'string') return s;
  if (!interned.has(s)) interned.set(s, structuredClone(s));
  return interned.get(s);
};

export const noteLinkSpans = n => linkSpans(unquoted(n), n.rel);
const linksOf = new WeakMap();
export const noteLinks = n => {
  const r = sameRead(n);
  if (!linksOf.has(r)) linksOf.set(r, noteLinkSpans(n).map(s => own(s.target)));
  return linksOf.get(r);
};
export const linkedKeys = (n, resolve) => noteLinks(n).map(t => resolve(toKey(t)));

// Each edit parses the text it's given afresh, so the edits to one file apply one after another, and an edit for a link
// another one already rewrote finds nothing left to change.
export function editBody(text, rel, edits) {
  const n = parseNote(text, rel);
  const at = text.length - n.body.length;
  return edits(n).sort((a, b) => b.at - a.at)
    .reduce((t, e) => `${t.slice(0, at + e.at)}${e.text}${t.slice(at + e.at + e.length)}`, text);
}

// A note moving to another folder keeps where its ./ and ../ links point by naming each from the vault root.
export const rebase = fromRel => text => editBody(text, fromRel, n => noteLinkSpans(n)
  .filter(s => !s.wiki && s.raw !== s.target && !s.target.startsWith('../')).map(s => ({ at: s.at, length: s.raw.length, text: s.target })));

// Rewrites the links whose target picks gives to name note. A link keeps its heading and alias. One with no alias gets
// the note's name, escaped in a table row as Obsidian escapes it.
export function relink(rel, picks, note) {
  const to = note.rel.replace(/\.md$/i, '');
  return text => editBody(text, rel, n => noteLinkSpans(n).filter(s => picks(s.target)).map(s => {
    if (!s.wiki) return { at: s.at, length: s.raw.length, text: note.rel };
    const row = /^\s*\|/.test(n.body.slice(n.body.lastIndexOf('\n', s.at) + 1, s.at));
    const alias = /\\?\|/.test(s.rest) ? '' : `${row ? '\\|' : '|'}${note.slug}`;
    return { at: s.at, length: s.raw.length + s.rest.length, text: `${to}${s.rest}${alias}` };
  }));
}

// A footnote's target is a file under raw/ or a URL, in backticks or not, then ` · ` and its date when it has one.
// It may end in a #locator, which fragment holds without the #, or null when the target has none. A footnote may give a
// trust label instead, which names no source, so it goes in labels rather than defs: { id, kind, day, how } with kind
// measured, rule of thumb or unverified. Labels are read in lowercase only, so each is spelled one way.
// Definitions are read with inline code kept, so a target in backticks survives. A citation may sit before a colon,
// so only a definition's own [^id]: at the start of its line is left out of the citations.
export const CITATION = /\[\^([^\]\s]+)\]/g;
const footnotesOf = new WeakMap();
export function footnotes(n) {
  const r = sameRead(n);
  if (footnotesOf.has(r)) return footnotesOf.get(r);
  const prose = proseBody(n);
  const defs = [];
  const labels = [];
  for (const m of prose.matchAll(/^\[\^([^\]\s]+)\]:[ \t]*(.*)$/gm)) {
    const label = trustLabel(m[2]);
    if (label) {
      labels.push({ id: m[1], ...label });
      continue;
    }
    const raw = m[2].split(' · ')[0].trim();
    const target = raw.replace(/^`([^`]*)`$/, '$1');
    const hash = target.indexOf('#');
    defs.push({
      id: m[1], target, raw, at: m.index + m[0].length - m[2].length,
      base: hash < 0 ? target : target.slice(0, hash), fragment: hash < 0 ? null : target.slice(hash + 1),
    });
  }
  const citations = [...unquotedOf(prose).replace(/^\[\^[^\]\s]+\]:/gm, '').matchAll(CITATION)].map(m => m[1]);
  const owned = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, own(v)]));
  const read = { defs: defs.map(owned), labels: labels.map(owned), citations: citations.map(own) };
  footnotesOf.set(r, { ...read, cited: new Set(read.citations) });
  return footnotesOf.get(r);
}

function trustLabel(text) {
  const [head, ...rest] = text.split(' · ').map(s => s.trim());
  if (head === 'rule of thumb' || head === 'unverified') return { kind: head, day: null, how: null };
  // A footnote that goes on in words after measured names its source in them, so only one word may follow: the date.
  const m = /^measured(?:\s+(\S+))?$/.exec(head);
  if (!m) return null;
  return { kind: 'measured', day: m[1] ?? null, how: rest.join(' · ') || null };
}

// A measured label counts, and shows, only with a date.
export const validLabel = l => l.kind !== 'measured' || validDay(l.day);

export const labelText = l => (l.kind === 'measured' ? ['measured', l.day, l.how && `· ${l.how}`].filter(Boolean).join(' ') : l.kind);

// A file whose name holds a # is taken whole, so only a target that names no such file is split at it. A caller that
// locates many footnotes passes a memo of rawFile, since each lookup costs a realpath.
export const locate = (d, fileOf = rawFile) => (isUrl(d.target) || !fileOf(d.target) ? { base: d.base, fragment: d.fragment } : { base: d.target, fragment: null });

const isFileAt = (...xs) => fs.statSync(vaultPath(...xs), { throwIfNoEntry: false })?.isFile() ?? false;

// A folder under raw/refs/ holding a manifest such as llms.txt and no source.md is a doc set: one source, whose pages
// each have their own url and copies.
export const manifestNames = () => [].concat(config().docSets?.manifests ?? []).filter(m => filled(m) && !/[\\/]/.test(m));
// The names in a folder, read once per folder for one caller. stat ignores case on Windows and macOS, and a manifest
// counts only under the name the config gives it, as isManifest in sources.mjs reads it.
export const folderNames = () => memo(dir => {
  try { return new Set(fs.readdirSync(vaultPath(...dir.split('/')))); } catch { return new Set(); }
});
const hasManifest = (dir, names) => manifestNames().some(m => isFileAt(...dir.split('/'), m) && names(dir).has(m));
export const isDocSet = (folder, names = folderNames()) => !isFileAt(...folder.split('/'), 'source.md') && hasManifest(folder, names);

// A folder under raw/refs/ holding a source.md is one source, a bundle, and so is a doc set; so is the outermost such
// folder around a path in it. The path may be a file, the folder, or the folder with a slash or a different case; the
// folder comes back as the disk spells it, or null when the path is in no bundle or doc set.
export function bundleOf(ref, names = folderNames()) {
  if (typeof ref !== 'string' || !ref) return null;
  const at = diskRel(ref);
  const parts = at?.rel.split('/');
  if (parts?.[0] !== 'raw' || parts[1] !== 'refs') return null;
  const dirs = at.stat.isDirectory() ? parts : parts.slice(0, -1);
  return bundleAbove(dirs.join('/'), names);
}

// The outermost bundle or doc set at or above a folder under raw/refs/ spelled as the disk spells it, or null.
export function bundleAbove(folder, names = folderNames()) {
  const dirs = folder.split('/');
  for (let i = 3; i <= dirs.length; i++) {
    const dir = dirs.slice(0, i).join('/');
    if (isFileAt(dir, 'source.md') || hasManifest(dir, names)) return dir;
  }
  return null;
}

// A source as one item: the bundle a path is in, else the file under raw/.
export function sourceItem(ref) {
  const file = rawFile(ref);
  const bundle = bundleOf(file ?? ref);
  return { file, bundle, rel: bundle ?? file };
}

export const sourceOf = s => (typeof s.data.source === 'string' ? s.data.source : s.key);

// /ingest saves a web page as a file whose frontmatter gives its url, and saves it again when it changes. A file that
// can't be read gives none.
export function savedUrl(rel) {
  const url = rel.endsWith('.md') ? frontmatterOf(rel)?.url : null;
  return isUrl(url) ? url : null;
}

// A file's frontmatter as parse gives it, without its body, read from its head, since a saved page can run to megabytes
// below it; null when it can't be read. The head's last line may be cut short, so it is left out, and a head that holds no
// closing line is read whole.
const HEAD_BYTES = 65536;
export function parsedHead(rel) {
  const file = vaultPath(...rel.split('/'));
  const fields = ({ data, ok, errors }) => ({ data, ok, errors });
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(HEAD_BYTES);
    const n = fs.readSync(fd, buf, 0, HEAD_BYTES, 0);
    const text = buf.toString('utf8', 0, n);
    if (n < HEAD_BYTES) return fields(parse(text));
    if (text.replace(/^﻿/, '').split(/\r?\n/, 1)[0].trim() !== '---') return fields(parse(''));
    const head = parse(text.slice(0, text.lastIndexOf('\n') + 1));
    return fields(head.ok ? head : parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}
export const frontmatterOf = rel => parsedHead(rel)?.data ?? null;

// One web page however a note spells it: without its #fragment or a trailing slash, and with its host in lowercase.
export function normUrl(u) {
  try {
    const url = new URL(u);
    url.hash = '';
    return url.href.replace(/\/$/, '');
  } catch {
    return u;
  }
}

// The sources a page draws on, each once however it's named, a file saved from a web page as that page's URL: the ones
// its footnotes cite and the sources of the source pages it links. The source pages it draws on are the ones it links
// and the ones whose source a footnote cites, not every page on a source it reached through a link.
let urlStamp;
const URL_STAMP = () => (urlStamp ??= libStamp('frontmatter.mjs', 'rules.mjs'));
export function citedSources(notes, resolve) {
  const itemOf = memo(ref => (isUrl(ref) ? {} : sourceItem(ref)));
  // Pages cite the same few files over and over, and each lookup asks the disk.
  const urls = new Map();
  let urlOf = savedUrl;
  const idOf = memo(ref => {
    const { bundle, rel } = itemOf(ref);
    if (rel && !urls.has(rel)) urls.set(rel, urlOf(bundle ? `${bundle}/source.md` : rel));
    const url = rel ? urls.get(rel) : isUrl(ref) ? ref : null;
    return url ? normUrl(url) : rel ?? ref;
  });
  // Each locator on one file is a target of its own, and most name no file, so a target with a # is first looked for in
  // its folder's listing, read once a folder, and only one found there costs a realpath.
  const names = folderNames();
  const fold = process.platform === 'win32' || process.platform === 'darwin';
  const lower = memo(dir => new Set([...names(dir)].map(x => x.toLowerCase())));
  const listed = ref => {
    const parts = ref.split(/[\\/]/);
    const base = parts.pop();
    const dir = parts.join('/');
    return names(dir).has(base) || (fold && lower(dir).has(base.toLowerCase()));
  };
  const fileOf = memo(ref => (ref.includes('#') && !listed(ref) ? null : rawFile(ref)));
  const defIds = new Map();
  const defId = d => {
    if (!defIds.has(d.target)) defIds.set(d.target, idOf(locate(d, fileOf).base));
    return defIds.get(d.target);
  };
  // Each saved file's url, once read, is kept by its size and mtime, since opening hundreds of files costs more than the
  // rest of the index together.
  const rels = new Set();
  const want = ref => {
    const { bundle, rel } = itemOf(ref);
    if (rel) rels.add(bundle ? `${bundle}/source.md` : rel);
  };
  for (const n of notes) {
    checkDeadline();
    if (isSourcePage(n)) want(sourceOf(n));
    for (const d of footnotes(n).defs) if (d.target) want(locate(d, fileOf).base);
  }
  const saved = cachedFiles([...rels].filter(r => r.endsWith('.md')), rel => ({ url: savedUrl(rel) }), URL_STAMP(), v => v !== null && typeof v === 'object', '.urls');
  urlOf = rel => (saved.has(rel) ? saved.get(rel).url : savedUrl(rel));
  const idAt = new Map(notes.filter(isSourcePage).map(n => [n.key, idOf(sourceOf(n))]));
  const order = new Map([...idAt.keys()].map((k, i) => [k, i]));
  const keysOf = new Map();
  for (const [k, id] of idAt) keysOf.set(id, [...(keysOf.get(id) ?? []), k]);
  const linkKey = memo(t => resolve(toKey(t)));
  return n => {
    const cited = new Set(footnotes(n).defs.flatMap(d => (d.target ? [defId(d)] : [])));
    const linked = new Set(noteLinks(n).map(linkKey).filter(k => idAt.has(k)));
    const pages = [...new Set([...linked, ...[...cited].flatMap(id => keysOf.get(id) ?? [])])].sort((a, b) => order.get(a) - order.get(b));
    return {
      sources: new Set([...cited, ...[...linked].map(k => idAt.get(k))]),
      pages: new Set(pages),
    };
  };
}

// A source page is one source, so it shows no count.
function drawsOn(notes, resolve) {
  const cited = citedSources(notes, resolve);
  return n => {
    if (isSourcePage(n)) return '';
    const count = cited(n).sources.size;
    // Measured claims are the citations of measured labels, so one footnote cited by two sentences counts twice.
    const { labels, citations } = footnotes(n);
    const ids = new Set(labels.filter(l => l.kind === 'measured' && validLabel(l)).map(l => l.id));
    const measured = citations.filter(id => ids.has(id)).length;
    return ` · ${[count && plural(count, 'source'), measured && `${measured} measured`].filter(Boolean).join(' · ') || 'no sources'}`;
  };
}

// /ingest links a page and its rules both ways, but a link added by hand in Obsidian may be on one side only.
function refPages(notes, resolve) {
  const pages = new Set(notes.filter(n => n.type === 'page').map(n => n.key));
  const refs = new Map();
  const add = (rule, page) => refs.set(rule, (refs.get(rule) ?? new Set()).add(page));
  for (const n of notes) {
    checkDeadline();
    if (n.type === 'page') for (const k of linksUnder(n, 'Rules')) add(resolve(k), n.key);
    else if (n.type === 'rule') for (const k of linksUnder(n, 'Examples').map(resolve)) if (pages.has(k)) add(n.key, k);
  }
  return refs;
}

function indexLine(n, refs, sources, link) {
  checkDeadline();
  if (n.type === 'page') {
    const [why] = noteErrors(n);
    return `- ${link(n.key)} · ${kindLabel(n.kind)}${isOpen(n) ? '' : ' · closed'}${sources(n)}${why ? ` · not valid: ${why}` : ''} · ${n.summary ? clip(n.summary, 150) : '(no summary)'}`;
  }
  const why = isRetired(n) ? null : undelivered(n);
  const ended = [...(validDay(n.retired) ? [`retired on ${n.retired}`] : []), ...(n.superseded_by ? [`superseded by ${link(n.superseded_by)}`] : [])];
  const gone = ended.length ? ` · ${ended.join(' · ')}` : why ? ` · not delivered: ${why}` : rulesOn() ? '' : ' · not delivered: rules are off';
  const kind = n.kind === 'knowledge' ? ` · knowledge as of ${n.as_of ?? '(no date)'}` : '';
  const from = [...(refs.get(n.key) ?? [])].sort(cmp);
  return `- ${link(n.key)}${gone}${kind} · Do: ${clip(n.do || '(missing)', 100)}${from.length ? ` · from ${from.map(link).join(', ')}` : ''}`;
}

// Notes with no topic get a section of their own after the topics, so no topic a note names can merge with it.
// Its heading is capitalized and topic headings lowercase, so they can't read the same either.
const NO_TOPIC = Symbol('No topic');
// A topic's pages come before its rules, in PAGE_KINDS order: sessions read the pages, the topic page first, and the
// hooks deliver the rules.
const kindRank = n => (n.type !== 'page' ? PAGE_KINDS.length + 1 : PAGE_KINDS.includes(n.kind) ? PAGE_KINDS.indexOf(n.kind) : PAGE_KINDS.length);
const pagesFirst = (a, b) => kindRank(a) - kindRank(b) || cmp(a.key, b.key);

export function renderIndex(notes) {
  const { domains } = config();
  const resolve = resolver(notes);
  const refs = refPages(notes, resolve);
  const sources = drawsOn(notes, resolve);
  const relOf = new Map(notes.map(n => [n.key, n.rel]));
  const link = key => linkTo(key, relOf.get(key));
  const out = [
    '# Index', '',
    'Generated by tools/build.mjs from the notes in wiki/. Do not edit. To find notes by their words rather than their topic, run `node tools/search.mjs "<words>"` from the vault folder; `--help` lists its filters.',
  ];
  const nested = notes.filter(n => n.depth > 1);
  const sections = domainOrder([...Object.keys(domains), ...nested.map(n => n.domain)])
    .map(d => [d, `## ${d} · ${domainTitle(d)}`, nested.filter(n => n.domain === d)]);
  const top = notes.filter(n => n.depth === 1);
  if (top.length) sections.push(['', '## (top level)', top]);
  for (const [d, head, mine] of sections) {
    out.push('', head);
    if (!mine.length) {
      out.push('', 'No notes yet.');
      continue;
    }
    const topics = (domains[d]?.topics ?? []).map(normTopic);
    const groups = new Map();
    for (const n of mine) {
      const g = n.topic || NO_TOPIC;
      groups.set(g, [...(groups.get(g) ?? []), n]);
    }
    const rank = g => (g === NO_TOPIC ? topics.length + 1 : topics.includes(g) ? topics.indexOf(g) : topics.length);
    for (const g of [...groups.keys()].sort((a, b) => rank(a) - rank(b) || cmp(a, b))) {
      out.push('', `### ${typeof g === 'symbol' ? g.description : g}`, '', ...groups.get(g).sort(pagesFirst).map(n => indexLine(n, refs, sources, link)));
    }
  }
  return `${out.join('\n')}\n`;
}
