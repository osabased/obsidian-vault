// showNote and tokens are adapted from LihFolk Vault V2 _tools/vault.py (print_section) and _tools/build_index.py (fmt_tok),
// used with permission; changed: a note is named by its key, slug or path, code and comments hold no heading, the text
// above the first heading is a section too, each heading shows its section's size, and the footnotes a section cites
// come with it.
import { parseArgs } from 'node:util';
import { vaultPath, toPosix, filesIn } from './lib/vault.mjs';
import { loadNotes, undelivered, isRetired, kindLabel, normTopic, clip, cmp, joinList, PAGE_KINDS, footnotes, labelText, validLabel, CITATION, keyOf, headingsOf, proseBody, unquoted, trustOf } from './lib/rules.mjs';
import { parse } from './lib/frontmatter.mjs';
import { sourceTexts } from './lib/quotes.mjs';
import { UsageError, failure, readInput, schemaOf, schemaArg, refuse } from './lib/input.mjs';

const KINDS = ['rule', 'taste', 'practice', 'knowledge', 'page', ...PAGE_KINDS];
const USAGE = `usage: node tools/search.mjs "<words>" [--domain <domain>] [--kind <kind>] [--topic <topic>] [--raw] [--limit <n>]
       node tools/search.mjs --note <note> [--heading <words>]
       node tools/search.mjs --help explains the ranking and the options`;
const HELP = `${USAGE.split('\n').slice(0, 2).join('\n')}

Ranks the notes in wiki/ by the words, best match first. A word counts most in a note's name and keywords, then in
its summary, topic and Do, Not and Because lines, then in its body, so a page's keywords work as its synonyms: give it
the words a search for it would use that its text doesn't. Case, accents and plural endings don't count, and common
words such as "the" and "with" match nothing.

  --domain <domain>  only notes in that domain
  --kind <kind>      only rules (rule, or taste, practice or knowledge for one kind) or pages
                     (page, or ${joinList(PAGE_KINDS, 'or')} for one kind)
  --topic <topic>    only notes on that topic
  --raw              the files under raw/refs/ too, which --domain, --kind and --topic leave out
  --limit <n>        at most n results, 10 by default
  --note <note>      instead of words, one note, by its key <domain>/<slug>, a slug no other note has, or its path:
                     its headings, after (top) for the text above the first one, with each section's size in tokens
  --heading <words>  with --note, the section whose heading is the words, to the next heading of its level or
                     higher, and the footnotes it cites; each such section when several share the heading, else the
                     first whose heading holds all the words

A search leaves retired and superseded rules out, which --note reads. A note the hooks don't deliver says why.`;

const FIELDS = [
  { name: 'words', type: 'string', help: ['the words to look for'] },
  { name: 'domain', type: 'string', help: ['only notes in that domain'] },
  { name: 'kind', type: 'string', enum: KINDS, help: ['only notes of this kind; rule or page matches all of its kinds'] },
  { name: 'topic', type: 'string', help: ['only notes on that topic'] },
  { name: 'raw', type: 'boolean', help: ['true to search raw/refs/ too, which the filters leave out'] },
  { name: 'limit', type: 'number', help: ['at most this many results, 10 by default'] },
  { name: 'note', type: 'string', help: ["instead of words, a note's key, unique slug or path: lists its sections and sizes"] },
  { name: 'heading', type: 'string', help: ['with note: the section whose heading is or holds these words'] },
];
const SUMMARY = "Ranks the vault's notes by the words, with each one's path and the line that matched; names and keywords count most. With note, reads one note.";

// The argv form's options, so both forms go through search() alike.
function optionsOf(p) {
  const extra = Object.keys(p).find(k => !FIELDS.some(f => f.name === k));
  if (extra) throw new UsageError(`${extra} isn't a field.`);
  const note = noteArgs(p);
  if (note) return { note };
  const text = k => (p[k] === undefined || typeof p[k] === 'string' ? p[k] : (() => { throw new UsageError(`${k} must be a string.`); })());
  if (typeof p.words !== 'string') throw new UsageError('words must be a string.');
  if (p.raw !== undefined && typeof p.raw !== 'boolean') throw new UsageError('raw must be true or false.');
  if (p.limit !== undefined && typeof p.limit !== 'number') throw new UsageError('limit must be a number.');
  return { words: p.words.trim(), o: { domain: text('domain'), kind: text('kind'), topic: text('topic'), raw: p.raw, limit: p.limit === undefined ? undefined : String(p.limit) } };
}

// A note read ignores the search fields, and a search ignores a blank or null note and heading: models send the fields
// they don't use along, even when told not to, and refusing cost them a call each time.
function noteArgs(p) {
  const [note, heading] = ['note', 'heading'].map(k => (p[k] === null || (typeof p[k] === 'string' && !p[k].trim()) ? undefined : p[k]));
  if (note === undefined && heading === undefined) return undefined;
  if (note === undefined) throw new UsageError('heading needs note.');
  for (const [k, x] of [['note', note], ['heading', heading]]) if (x !== undefined && typeof x !== 'string') throw new UsageError(`${k} must be words.`);
  return [note.trim(), heading?.trim()];
}

const STOP = new Set('an and are as at be but by can do does for from has have how in is it its not of on or so than that the then there these they this to was we were what when which who why will with you your'.split(' '));
// Roughly singular, so "buttons" finds "button" and "entries" finds "entry". Both sides fold alike, so a word folded
// wrongly still finds itself.
const stem = w => (w.length > 4 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && /[^isu]s$/.test(w) ? w.slice(0, -1) : w);
const words = s => (String(s ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])
  .filter(w => !STOP.has(w)).map(stem);

// BM25 with each field's words counted by its weight, so a word in a note's name weighs as three in its body.
const K1 = 1.2;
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

function rank(docs, terms) {
  const avg = docs.reduce((s, d) => s + d.len, 0) / docs.length || 1;
  const idf = new Map(terms.map(t => {
    const df = docs.filter(d => d.tf.has(t)).length;
    return [t, Math.log(1 + (docs.length - df + 0.5) / (df + 0.5))];
  }));
  const score = d => terms.reduce((s, t) => {
    const f = d.tf.get(t) ?? 0;
    return s + (f && (idf.get(t) * f * (K1 + 1)) / (f + K1 * (1 - B + (B * d.len) / avg)));
  }, 0);
  return docs.map(d => ({ ...d, score: score(d) })).filter(d => d.score > 0).sort((a, b) => b.score - a.score || cmp(a.key, b.key));
}

const label = n => (n.type === 'rule' ? (n.kind === 'knowledge' ? 'knowledge rule' : 'rule') : n.type === 'page' ? kindLabel(n.kind) : 'note');

// A rule's lead is its Do, Not and Because lines, which count in their own field, so its body counts from its first
// section.
const noteDoc = n => ({
  key: n.key, rel: n.rel, body: n.body, topic: n.topic, label: label(n), why: undelivered(n),
  labels: new Map(footnotes(n).labels.filter(validLabel).map(l => [l.id, labelText(l)])),
  line: n.type === 'rule' ? (n.do ? `Do: ${clip(n.do, 150)}` : '') : clip(n.summary, 150),
  ...bag([
    [3, [n.slug.replace(/-/g, ' '), ...(n.keywords ?? [])].join(' ')], [2, [n.summary, n.topic, n.do, n.not, n.because].join(' ')],
    [1, n.type === 'rule' ? n.body.split(/^## /m).slice(1).join('\n') : n.body],
  ]),
});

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

// The sentence that holds the most of the words, unless its words only repeat the line shown above it. A citation of a
// trust label shows the label, so the reader can tell a measured claim from an unverified one.
function snippet(body, terms, shown, labels = new Map()) {
  const seen = ` ${words(shown).join(' ')} `;
  let best = '';
  let most = 0;
  let coded = false;
  let fenced = false;
  // A citation may follow a sentence's full stop, so a sentence ends after it.
  for (const line of body.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    for (const s of line.split(/(?<=[.!?](?:\[\^[^\]\s]+\])*)\s+/)) {
      const text = s.trim().replace(/^(?:[-*+>]|#+|\d+\.)\s+/, '');
      const ws = words(text);
      if (!ws.length || seen.includes(` ${ws.join(' ')} `)) continue;
      const n = new Set(ws.filter(w => terms.includes(w))).size;
      if (n > most) [best, most, coded] = [text, n, fenced || /^\s*(```|~~~)/.test(line)];
    }
  }
  // A footnote's own line already gives its label, and a [^id] in code cites nothing. Code is blanked in place, so a
  // citation's offsets hold in the sentence. The sentence is clipped before its labels go in, so a long one keeps them.
  const prose = coded || /^\[\^[^\]\s]+\]:/.test(best) ? '' : best.replace(/`[^`]*`/g, m => ' '.repeat(m.length));
  const found = [...prose.matchAll(CITATION)].filter(m => labels.has(m[1]));
  let text = best;
  for (const m of found.toReversed()) text = text.slice(0, m.index) + text.slice(m.index + m[0].length);
  const cites = new Set(found.map(m => m[1]));
  return best && `${clip(text, 160)}${[...cites].map(id => ` (${labels.get(id)})`).join('')}`;
}

// Tokens as bytes / 4, which English Markdown averages, in tens below a thousand.
const tokens = text => {
  const t = Buffer.byteLength(text) / 4;
  return Math.round(t / 10) >= 100 ? `~${(t / 1000).toFixed(1)}k tok` : `~${Math.round(t / 10) * 10 || 10} tok`;
};

// Search prints a note's key and path as the disk spells them, so either finds the note in any case. Two notes of one
// key, which lint reports, are each found by their path.
function noteNamed(ref) {
  const notes = loadNotes();
  const fold = s => String(s).normalize('NFC').toLowerCase();
  const given = fold(ref.replace(/\\/g, '/'));
  const root = `${fold(toPosix(vaultPath()))}/`;
  const rel = given.startsWith(root) ? given.slice(root.length) : given;
  const want = keyOf(ref);
  const by = (field, w) => notes.filter(n => n[field] && fold(n[field]) === w);
  // A note that moved still answers to the key it had before, after the notes that have it now.
  const found = rel.endsWith('.md') ? by('rel', rel) : !want.includes('/') ? by('slug', want) : by('key', want).length ? by('key', want) : by('moved_from', want);
  if (found.length === 1) return found[0];
  if (found.length) {
    const shared = n => found.filter(m => m.key === n.key).length > 1;
    refuse(`${ref} names ${joinList(found.map(n => (shared(n) ? n.rel : n.key)).sort(), 'and')}; give the one you mean.`);
  }
  const near = notes.map(n => n.key).filter(k => fold(k).includes(want)).sort().slice(0, 10);
  return refuse(`no note is ${ref}. ${near.length ? `Notes whose name holds it: ${near.join(', ')}.` : 'Search for it by its words.'}`);
}

const LEAD = '(top)';
// Each section to read: the heading's whose words are the words, all of them when several share a name, else the first
// whose words hold them all. A heading copied from the listing, its marks and size included, is its own words.
function sectionsNamed(secs, heading) {
  const q = heading.replace(/^#+[ \t]*/, '').replace(/[ \t]+·[ \t]+~[\d.]+k? tok$/, '').trim();
  const want = words(q);
  const exact = secs.filter(s => s.text.toLowerCase() === q.toLowerCase() || (want.length && words(s.text).join(' ') === want.join(' ')));
  // A section inside one already read comes with it.
  if (exact.length) return exact.filter((s, i) => !exact.slice(0, i).some(o => o.line < s.line && s.end <= o.end));
  const holds = s => (want.length ? want.every(w => words(s.text).includes(w)) : s.text.toLowerCase().includes(q.toLowerCase()));
  return secs.filter(holds).slice(0, 1);
}

// A note's sections with each one's size: the text above its first heading, then each heading's. Or the sections a
// heading names, with the footnotes they cite, which may sit in another section. The head line says how far the note
// can be trusted. Footnotes and citations read as footnotes() reads them, so a section brings what the vault counts it
// as citing, and a footnote-shaped line the user said stays in their words.
function showNote(ref, heading) {
  const n = noteNamed(ref);
  const lines = n.body.split(/\r?\n/);
  const heads = headingsOf(n.body);
  const DEF = /^\[\^([^\]\s]+)\]:/;
  const def = proseBody(n).split(/\r?\n/).map(l => DEF.exec(l)?.[1]);
  const citing = unquoted(n).split(/\r?\n/).map(l => l.replace(DEF, ''));
  const text = s => lines.slice(s.line, s.end).filter((_, i) => !def[s.line + i]).join('\n');
  const lead = { level: 0, text: LEAD, line: 0, end: heads[0]?.line ?? lines.length };
  const secs = [...(text(lead).trim() ? [lead] : []), ...heads];
  const why = undelivered(n);
  const gone = n.superseded_by ? `superseded by ${n.superseded_by}` : isRetired(n) ? `retired on ${n.retired}` : why && `not delivered: ${why}`;
  const trust = trustOf(n);
  const top = [[n.key, label(n), n.topic && `topic ${n.topic}`, trust && `trust: ${trust}`, gone].filter(Boolean).join(' · '),
    `   ${toPosix(vaultPath(...n.rel.split('/')))}`];
  const name = s => (s.level ? `${'  '.repeat(s.level - 1)}${'#'.repeat(s.level)} ${s.text}` : s.text);
  if (heading === undefined) return [...top, ...secs.map(s => `${name(s)} · ${tokens(text(s))}`)].join('\n');
  const found = sectionsNamed(secs, heading);
  if (!found.length) refuse(`${n.key} has no heading holding "${heading}". ${secs.length ? `Its headings: ${secs.map(s => s.text).join(', ')}.` : 'It has none.'}`);
  const defs = new Map(lines.flatMap((l, i) => (def[i] ? [[def[i], l]] : [])));
  const cited = [...new Set(found.flatMap(s => [...citing.slice(s.line, s.end).join('\n').matchAll(CITATION)].map(m => m[1])))].filter(id => defs.has(id));
  return [...top, '', found.map(s => text(s).trimEnd()).join('\n\n'), ...(cited.length ? ['', ...cited.map(id => defs.get(id))] : [])].join('\n');
}

function fits(n, kind) {
  if (kind === 'rule' || kind === 'page') return n.type === kind;
  return n.type === (PAGE_KINDS.includes(kind) ? 'page' : 'rule') && n.kind === kind;
}

function search(query, o) {
  if (!query) throw new UsageError();
  const limit = o.limit === undefined ? 10 : /^\d+$/.test(o.limit) && Number(o.limit) > 0 ? Number(o.limit) : null;
  if (!limit || (o.kind !== undefined && !KINDS.includes(o.kind))) throw new UsageError();
  const filtered = o.domain !== undefined || o.kind !== undefined || o.topic !== undefined;
  const notes = loadNotes().filter(n => !isRetired(n) && (o.domain === undefined || n.domain === o.domain.toLowerCase())
    && (o.topic === undefined || n.topic === normTopic(o.topic)) && (o.kind === undefined || fits(n, o.kind)));
  const terms = [...new Set(words(query))];
  const hits = terms.length ? rank([...notes.map(noteDoc), ...(o.raw && !filtered ? rawDocs() : [])], terms) : [];
  if (!hits.length) return `No notes${o.raw ? ' or files under raw/refs/' : ''} match "${query}".`;
  const out = hits.slice(0, limit).flatMap((h, i) => {
    const snip = snippet(h.body, terms, h.line, h.labels);
    return [
      `${i + 1}. ${h.key} · ${h.label}${h.topic ? ` · topic ${h.topic}` : ''}${h.why ? ` · not delivered: ${h.why}` : ''}`,
      ...(h.line ? [`   ${h.line}`] : []),
      `   ${toPosix(vaultPath(...h.rel.split('/')))}`,
      ...(snip ? [`   > ${snip}`] : []),
    ];
  });
  const more = hits.length - limit;
  if (more > 0) out.push(`${more} more matched. Raise --limit to see ${more > 1 ? 'them' : 'it'}.`);
  return out.join('\n');
}

const OPTIONS = {
  domain: { type: 'string' }, kind: { type: 'string' }, topic: { type: 'string' }, raw: { type: 'boolean' }, limit: { type: 'string' },
  note: { type: 'string' }, heading: { type: 'string' }, help: { type: 'boolean' },
};

// The output is returned rather than printed before an exit: a pipe on POSIX is written asynchronously, so exiting at
// once could cut a long section short.
function main(argv) {
  if (schemaArg(argv)) return JSON.stringify(schemaOf(SUMMARY, FIELDS));
  if (argv[0] === '--json') {
    if (argv.length > 1) throw new UsageError();
    const { words: w, o, note } = optionsOf(readInput());
    return note ? showNote(...note) : search(w, o);
  }
  let args;
  try { args = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); } catch { throw new UsageError(); }
  const { values, positionals } = args;
  if (values.help) return HELP;
  const note = noteArgs(values);
  return note ? showNote(...note) : search(positionals.join(' ').trim(), values);
}

try {
  console.log(main(process.argv.slice(2)));
} catch (e) {
  const f = failure(e, 'search', USAGE);
  console.error(f.message);
  process.exitCode = f.code;
}
