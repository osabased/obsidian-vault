// showNote is adapted from LihFolk Vault V2 _tools/vault.py (print_section), used with permission; changed: a note is
// named by its key, slug or path, code and comments hold no heading, the text above the first heading is a section too,
// each heading shows its section's size, the footnotes a section cites come with it, and a short note prints whole.
import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { vaultPath, toPosix, toolsPath, recordUse } from './lib/vault.mjs';
import { loadNotes, undelivered, isRetired, markBy, clip, joinList, PAGE_KINDS, CITATION, keyOf, headingsOf, uncommented, proseBody, unquoted, trustOf } from './lib/rules.mjs';
import { tokens, inTldr } from './lib/tldr.mjs';
import { KINDS, words, label, rankNotes } from './lib/search.mjs';
import { UsageError, failure, readInput, schemaOf, schemaArg, refuse } from './lib/input.mjs';
import { openCatalog, catalogFile, GROUPS } from './lib/catalog.mjs';
import { warmIndex } from './lib/index.mjs';

const USAGE = `usage: node tools/search.mjs "<words>" [--domain <domain>] [--kind <kind>] [--topic <topic>] [--raw] [--limit <n>]
       node tools/search.mjs --note <note> [--heading <words>]
       node tools/search.mjs "<words>" --catalog [--group <group>] [--limit <n>]
       node tools/search.mjs --help explains the ranking and the options`;
const HELP = `${USAGE.split('\n').slice(0, 3).join('\n')}

Ranks the notes in wiki/ by the words, best match first. A word counts most in a note's name and keywords, then in
its summary, topic, TL;DR and Do, Not and Because lines, then in its body, so a page's keywords work as its synonyms:
give it the words a search for it would use that its text doesn't. The three best pages show their TL;DR bullets in
place of the summary line, and the three best results print the section that holds the most of the words, up to
1200 tokens, when it holds two of them or the only one. Case, accents and plural endings don't count, and common words such as "the" and "with"
match nothing.

  --domain <domain>  only notes in that domain
  --kind <kind>      only rules (rule, or taste, practice or knowledge for one kind) or pages
                     (page, or ${joinList(PAGE_KINDS, 'or')} for one kind)
  --topic <topic>    only notes on that topic
  --raw              the files under raw/refs/ too, a binary through its derived text and never an image,
                     which --domain, --kind and --topic leave out
  --limit <n>        at most n results, 10 by default
  --note <note>      instead of words, one note, by its key <domain>/<slug>, a slug no other note has, or its path:
                     a note under 4000 tokens prints whole; a longer one lists its headings, after (top) for the text
                     above the first one, with each section's size in tokens
  --heading <words>  with --note, the section whose heading is the words, to the next heading of its level or
                     higher, and the footnotes it cites; each such section when several share the heading, else the
                     first whose heading holds all the words
  --catalog          instead of the notes, the parts catalog (vault.config.json's catalog.file): parts pulled out of
                     reference files, each with its exact settings, its source file and the other files that hold it,
                     5 by default and at most 2 from one file; a word also finds its synonyms, such as thunder for
                     lightning, and the start of a longer name
  --group <group>    with --catalog, only parts of one kind: ${joinList(GROUPS, 'or')}

A search leaves retired and superseded rules out, which --note reads. A note the hooks don't deliver says why.`;

const FIELDS = [
  { name: 'words', type: 'string', help: ['words to look for'] },
  { name: 'domain', type: 'string', help: ['only notes in that domain'] },
  { name: 'kind', type: 'string', enum: KINDS, help: ['only notes of this kind; rule or page match all their kinds'] },
  { name: 'topic', type: 'string', help: ['only notes on that topic'] },
  { name: 'raw', type: 'boolean', help: ['true to search raw/refs/ too; filters skip it'] },
  { name: 'limit', type: 'number', help: ['at most this many results, 10 by default'] },
  { name: 'note', type: 'string', help: ["instead of words, a note's key, unique slug or path: whole if short, else sections and sizes"] },
  { name: 'heading', type: 'string', help: ['with note: the section whose heading is or holds these words'] },
];
// Offered only where a catalog file exists, so a vault without one pays nothing for them in every session's tool list.
const CATALOG_FIELDS = [
  { name: 'catalog', type: 'boolean', help: ['true: search the parts catalog instead, real effect, animation and script parts with exact settings; use before making one'] },
  { name: 'group', type: 'string', enum: GROUPS, help: ['with catalog: only this kind'] },
];
const SUMMARY = "Ranks the vault's notes by the words, each with its path and matched line; names and keywords count most. With note, reads it.";

// Models send the fields they don't use along, blank or null, even when told not to, and refusing cost them a call each
// time, so such a field counts as not given.
const given = x => (x === null || (typeof x === 'string' && !x.trim()) ? undefined : x);

// The argv form's options, so both forms go through search() alike.
function optionsOf(input) {
  const extra = Object.keys(input).find(k => ![...FIELDS, ...CATALOG_FIELDS].some(f => f.name === k));
  if (extra) throw new UsageError(`${extra} isn't a field.`);
  const p = Object.fromEntries(Object.entries(input).map(([k, x]) => [k, k === 'words' ? x : given(x)]));
  const note = noteArgs(p);
  if (note) return { note };
  if (p.catalog !== undefined && typeof p.catalog !== 'boolean') throw new UsageError('catalog must be true or false.');
  const text = k => (p[k] === undefined || typeof p[k] === 'string' ? p[k] : (() => { throw new UsageError(`${k} must be a string.`); })());
  if (typeof p.words !== 'string') throw new UsageError('words must be a string.');
  if (p.raw !== undefined && typeof p.raw !== 'boolean') throw new UsageError('raw must be true or false.');
  if (p.limit !== undefined && typeof p.limit !== 'number') throw new UsageError('limit must be a number.');
  return { words: p.words.trim(), o: { domain: text('domain'), kind: text('kind'), topic: text('topic'), raw: p.raw, limit: p.limit === undefined ? undefined : String(p.limit), catalog: p.catalog, group: text('group') } };
}

// A note read ignores the search fields, and a search ignores a note and heading not given.
function noteArgs({ note, heading }) {
  if (note === undefined && heading === undefined) return undefined;
  if (note === undefined) throw new UsageError('heading needs note.');
  for (const [k, x] of [['note', note], ['heading', heading]]) if (x !== undefined && typeof x !== 'string') throw new UsageError(`${k} must be words.`);
  return [note.trim(), heading?.trim()];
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


// Search prints a note's key and path as the disk spells them, so either finds the note in any case. Two notes of one
// key, which lint reports, are each found by their path.
function noteNamed(ref) {
  const notes = loadNotes();
  const fold = s => String(s).normalize('NFC').toLowerCase();
  const typed = fold(ref.replace(/\\/g, '/'));
  const root = `${fold(toPosix(vaultPath()))}/`;
  const rel = typed.startsWith(root) ? typed.slice(root.length) : typed;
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
// In tokens, as bytes / 4 of the text a whole note prints.
const WHOLE = 4000;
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

// A short note whole; else a note's sections with each one's size: the text above its first heading, then each
// heading's. Or the sections a heading names, with the footnotes they cite, which may sit in another section. The head
// line says how far the note can be trusted. Footnotes and citations read as footnotes() reads them, so a section brings what the vault counts it
// as citing, and a footnote-shaped line the user said stays in their words.
function showNote(ref, heading) {
  const n = noteNamed(ref);
  recordUse('note', [n.key], { vault: FROM_VAULT });
  // Comments are hidden, as Obsidian hides them: a line that held only a comment goes, and a line that held one in its
  // text closes up the gap.
  const raw = n.body.split(/\r?\n/);
  const lines = uncommented(n.body).split(/\r?\n/).map((l, i) => (l === raw[i] ? l : l.replace(/(\S) {2,}/g, '$1 ').trimEnd()));
  const hid = lines.map((l, i) => inTldr(n.tldrSpan, i) || (l !== raw[i] && !l.trim()));
  const heads = headingsOf(n.body);
  const DEF = /^\[\^([^\]\s]+)\]:/;
  const def = proseBody(n).split(/\r?\n/).map(l => DEF.exec(l)?.[1]);
  const citing = unquoted(n).split(/\r?\n/).map(l => l.replace(DEF, ''));
  const text = s => lines.slice(s.line, s.end).filter((_, i) => !def[s.line + i] && !hid[s.line + i]).join('\n');
  const lead = { level: 0, text: LEAD, line: 0, end: heads[0]?.line ?? lines.length };
  const secs = [...(text(lead).trim() ? [lead] : []), ...heads];
  const why = undelivered(n);
  const gone = n.superseded_by ? `superseded by ${n.superseded_by}` : isRetired(n) ? `retired on ${n.retired}` : why ? `not delivered: ${why}` : markBy(n, 'applied') ? `applied at work unprompted by ${markBy(n, 'applied')}, so no session on it is sent it unasked` : null;
  const trust = trustOf(n);
  const top = [[n.key, label(n), n.topic && `topic ${n.topic}`, trust && `trust: ${trust}`, gone].filter(Boolean).join(' · '),
    `   ${toPosix(vaultPath(...n.rel.split('/')))}`];
  const name = s => (s.level ? `${'  '.repeat(s.level - 1)}${'#'.repeat(s.level)} ${s.text}` : s.text);
  // Listing a short note and then reading its sections costs more calls than reading it whole.
  const whole = lines.filter((_, i) => !hid[i]).join('\n').replace(/^\s*\n/, '').trimEnd();
  if (heading === undefined && Buffer.byteLength(whole) / 4 < WHOLE) return [...top, '', whole].join('\n');
  if (heading === undefined) return [...top, ...secs.map(s => `${name(s)} · ${tokens(text(s))}`)].join('\n');
  const found = sectionsNamed(secs, heading);
  if (!found.length) refuse(`${n.key} has no heading holding "${heading}". ${secs.length ? `Its headings: ${secs.map(s => s.text).join(', ')}.` : 'It has none.'}`);
  // A footnote defined twice reads as its first definition, as Markdown renders it.
  const defs = new Map();
  lines.forEach((l, i) => { if (def[i] && !defs.has(def[i])) defs.set(def[i], l); });
  const cited = [...new Set(found.flatMap(s => [...citing.slice(s.line, s.end).join('\n').matchAll(CITATION)].map(m => m[1])))].filter(id => defs.has(id));
  return [...top, '', found.map(s => text(s).trimEnd()).join('\n\n'), ...(cited.length ? ['', ...cited.map(id => defs.get(id))] : [])].join('\n');
}

// In tokens, the most of a best-matching section a search prints.
const SECTION = 1200;
// The section of a hit, by its own text up to the next heading of any level, that holds the most of the words, when it
// holds at least two or all of them: a lookup that reads it in the results needs no further call to open the note.
function bestSection(body, terms, labels = new Map()) {
  const lines = body.split(/\r?\n/);
  const heads = headingsOf(body);
  const own = heads.map((h, i) => ({ ...h, end: heads[i + 1]?.line ?? lines.length }));
  const secs = [{ text: LEAD, level: 0, line: 0, end: heads[0]?.line ?? lines.length }, ...own];
  let best = null, most = 0;
  for (const s of secs) {
    const text = lines.slice(s.line, s.end).join('\n').trim();
    if (!text) continue;
    const n = new Set(words(`${s.level ? s.text : ''} ${text}`).filter(w => terms.includes(w))).size;
    if (n > most) [best, most] = [{ s, text }, n];
  }
  if (!best || most < Math.min(2, terms.length)) return null;
  let text = best.text;
  if (Buffer.byteLength(text) / 4 > SECTION) {
    const kept = [];
    for (const l of text.split('\n')) {
      if (Buffer.byteLength([...kept, l].join('\n')) / 4 > SECTION) {
        // A first paragraph longer than the cap, with no line breaks, is cut rather than dropped.
        if (!kept.some(k => k.trim() && !/^#{1,6}\s/.test(k))) kept.push(clip(l, SECTION * 4 - Buffer.byteLength(kept.join('\n'))));
        break;
      }
      kept.push(l);
    }
    text = `${kept.join('\n')}\n[… section continues; read it with note and heading]`;
  }
  const cited = [...new Set([...best.text.matchAll(CITATION)].map(m => m[1]))].filter(id => labels.has(id));
  return [text, ...cited.map(id => `[^${id}]: ${labels.get(id)}`)].join('\n');
}

// Project sessions run the tools from the .live copy and the vault folder runs the working tools, and the search tool has
// no session to tell them apart by.
const FROM_VAULT = !/[\\/]\.live[\\/]/.test(toolsPath());

// The notes' filters (domain, kind, topic, raw) are ignored, as a note read ignores them.
function searchCatalog(query, o) {
  if (!query) throw new UsageError();
  if (o.group !== undefined && !GROUPS.includes(o.group)) throw new UsageError(`group is one of ${joinList(GROUPS, 'or')}.`);
  const top = o.limit === undefined ? 5 : /^\d+$/.test(o.limit) && Number(o.limit) > 0 ? Number(o.limit) : null;
  if (!top) throw new UsageError();
  const cat = openCatalog();
  const hits = cat.search(query, { top, group: o.group ?? null });
  cat.close();
  if (!hits.length) return `No parts in the catalog match "${query}"${o.group ? ` in group ${o.group}` : ''}.`;
  const json = x => JSON.stringify(x);
  return hits.flatMap((h, i) => [
    `${i + 1}. ${h.name} · ${h.part_class} · ${h.source_file}${h.also_in.length ? ` (also in ${h.also_in.join(', ')})` : ''}`,
    `   id ${h.id} · ${h.path}`,
    ...(h.added ? [`   ${h.made ? `made ${h.made}, ` : ''}added ${h.added}`] : []),
    ...(h.replaced_by ? [`   replaced by ${h.replaced_by.file}, a newer ${h.replaced_by.kind} reference (${h.replaced_by.made ? `made ${h.replaced_by.made}` : `added ${h.replaced_by.added}`})`] : []),
    ...(h.outdated.length ? [`   outdated: ${h.outdated.join('; ')}`] : []),
    ...(Object.keys(h.props).length ? [`   settings ${json(h.props)}`] : []),
    ...(Object.keys(h.attrs).length ? [`   attributes ${json(h.attrs)}`] : []),
    ...(Object.keys(h.holds).length ? [`   holds ${json(h.holds)}`] : []),
  ]).join('\n');
}

async function search(query, o) {
  if (o.catalog) return searchCatalog(query, o);
  if (o.group !== undefined) throw new UsageError('group needs catalog.');
  if (!query) throw new UsageError();
  const limit = o.limit === undefined ? 10 : /^\d+$/.test(o.limit) && Number(o.limit) > 0 ? Number(o.limit) : null;
  if (!limit || (o.kind !== undefined && !KINDS.includes(o.kind))) throw new UsageError();
  await warmIndex();
  const ranked = rankNotes(query, o);
  const { terms, hits } = ranked;
  const total = ranked.total ?? hits.length;
  if (!hits.length) return `No notes${o.raw ? ' or files under raw/refs/' : ''} match "${query}".`;
  recordUse('search', hits.slice(0, limit).map(h => h.key), { vault: FROM_VAULT });
  // The three best pages show their TL;DR bullets in place of the summary line.
  const out = hits.slice(0, limit).flatMap((h, i) => {
    const lines = i < 3 && h.tldr?.length ? h.tldr.map(b => `- ${b}`) : h.line ? [h.line] : [];
    const section = i < 3 && !o.raw ? bestSection(h.body, terms, h.labels) : null;
    const snip = section ? '' : snippet(h.body, terms, lines.join(' '), h.labels);
    return [
      `${i + 1}. ${h.key} · ${h.label}${h.topic ? ` · topic ${h.topic}` : ''}${h.why ? ` · not delivered: ${h.why}` : ''}`,
      ...lines.map(l => `   ${l}`),
      `   ${toPosix(vaultPath(...h.rel.split('/')))}`,
      ...(snip ? [`   > ${snip}`] : []),
      ...(section ? ['', section, ''] : []),
    ];
  });
  const more = total - limit;
  if (more > 0) out.push(`${more} more matched. Raise --limit to see ${more > 1 ? 'them' : 'it'}.`);
  return out.join('\n');
}

const OPTIONS = {
  domain: { type: 'string' }, kind: { type: 'string' }, topic: { type: 'string' }, raw: { type: 'boolean' }, limit: { type: 'string' },
  note: { type: 'string' }, heading: { type: 'string' }, catalog: { type: 'boolean' }, group: { type: 'string' }, help: { type: 'boolean' },
};

// The output is returned rather than printed before an exit: a pipe on POSIX is written asynchronously, so exiting at
// once could cut a long section short.
function main(argv) {
  if (schemaArg(argv)) return JSON.stringify(schemaOf(SUMMARY, fs.existsSync(catalogFile()) ? [...FIELDS, ...CATALOG_FIELDS] : FIELDS));
  if (argv[0] === '--json') {
    if (argv.length > 1) throw new UsageError();
    const { words: w, o, note } = optionsOf(readInput());
    return note ? showNote(...note) : search(w, o);
  }
  let args;
  try { args = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); } catch { throw new UsageError(); }
  const { values, positionals } = args;
  if (values.help) return HELP;
  const p = Object.fromEntries(Object.entries(values).map(([k, x]) => [k, given(x)]));
  const note = noteArgs(p);
  return note ? showNote(...note) : search(positionals.join(' ').trim(), p);
}

try {
  console.log(await main(process.argv.slice(2)));
} catch (e) {
  const f = failure(e, 'search', USAGE);
  console.error(f.message);
  process.exitCode = f.code;
}
