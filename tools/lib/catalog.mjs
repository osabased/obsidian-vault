import fs from 'node:fs';
import path from 'node:path';
import { vaultPath, config, toPosix, writeText, withLock, statePath } from './vault.mjs';
import { Refused } from './input.mjs';
import { loadExtractor } from './extractors.mjs';
import { cmp } from './rules.mjs';

// The parts catalog is one JSON row per part (emitter, beam, animation, script, texture…) pulled out of a structured
// source, with its settings, so an agent can start from a real part instead of guessing values. It is searched in its own
// in-memory FTS5 index, apart from the notes': its rows are settings, not prose. extract.mjs writes the rows an
// extractor returns; rows written before it from a folder outside raw/ stay as they are, and may carry a host field.

export const GROUPS = ['effect', 'animation', 'code', 'ui', 'model', 'texture'];

// The fields an extractor gives a row; stampedRows adds id, source_file and file_type. A field that only one format has
// goes under props, so a row reads the same whatever format it came from.
//   part_group  one of GROUPS        part_class  the part's type in its format (a Roblox class, png)        name
//   creator     who made the file, or null      file_class  what the file as a whole holds: a group, or other
//   path        where the part sits in its source
//   props       values set on the part, only those off their default, colors as #rrggbb
//   attrs       values the part's author added beside the format's own properties
//   derived     values counted or measured from the part rather than set on it (keyframes, length, coverage)
const FIELDS = ['creator', 'file_class', 'part_group', 'part_class', 'name', 'path', 'props', 'attrs', 'derived'];
const isObject = x => x !== null && typeof x === 'object' && !Array.isArray(x);

// Why a row an extractor returned can't go in the catalog, or null.
export function rowProblem(r) {
  if (!isObject(r)) return 'it is not an object';
  const extra = Object.keys(r).find(k => !FIELDS.includes(k));
  if (extra) return `it has field ${extra}, which the catalog doesn't take: a field only one format has goes under props`;
  if (!GROUPS.includes(r.part_group)) return `its part_group ${JSON.stringify(r.part_group)} isn't ${GROUPS.join(', ')}`;
  if (typeof r.part_class !== 'string' || !r.part_class) return 'it has no part_class';
  if (typeof r.name !== 'string') return 'it has no name';
  if (r.creator != null && typeof r.creator !== 'string') return 'its creator is not a string';
  if (r.file_class != null && !['other', ...GROUPS].includes(r.file_class)) return `its file_class ${JSON.stringify(r.file_class)} isn't ${GROUPS.join(', ')} or other`;
  if (r.path !== undefined && typeof r.path !== 'string') return 'its path is not a string';
  const notObject = ['props', 'attrs', 'derived'].find(k => r[k] !== undefined && !isObject(r[k]));
  return notObject ? `its ${notObject} is not an object` : null;
}

// The rows as the catalog keeps them. An id is the source's path under raw/refs/ (or raw/) and the row's place in it, so
// ids stay unique however many folders hold a file of one name. added is the day the file came into the vault, and made
// the day it was last saved or made, where its format stamps one.
export function stampedRows(rel, rows, { added, made } = {}) {
  const stem = rel.replace(/^raw\/(?:refs\/)?/, '');
  const fileType = path.posix.extname(rel).slice(1).toLowerCase() || null;
  const filled = x => (x && Object.keys(x).length ? x : undefined);
  return rows.map((r, i) => ({
    id: `${stem}#${i + 1}`, source_file: rel, creator: r.creator ?? null, file_type: fileType, file_class: r.file_class ?? null,
    part_group: r.part_group, part_class: r.part_class, name: r.name, path: r.path || undefined,
    props: filled(r.props), attrs: filled(r.attrs), derived: filled(r.derived), added, made,
  }));
}

// A catalog source's derived text is its rows, a JSON line each, so the secret and instruction scans read what a catalog
// search shows, and the catalog can be put back from derived/.
export const rowsText = rows => rows.map(r => JSON.stringify(r)).join('\n');
export const rowsOf = body => body.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));

// Replaces each source's rows in the catalog with the ones given, in one write; other sources' rows stay as they are.
export function putRows(bySource) {
  const file = catalogFile();
  withLock(statePath('catalog.lock'), () => {
    let old = '';
    try { old = fs.readFileSync(file, 'utf8'); } catch {}
    const kept = old.split('\n').filter(l => l.trim() && !bySource.has(JSON.parse(l).source_file));
    const added = [...bySource.values()].flat().map(r => JSON.stringify(r));
    writeText(file, [...kept, ...added].map(l => `${l}\n`).join(''));
  });
}

// Words a part's name or file rarely uses for what it is. Each group is matched as any one of its words.
export const SYNONYMS = [
  ['lightning', 'thunder', 'electric', 'bolt', 'zap', 'spark'],
  ['slash', 'cut', 'swipe', 'swing', 'crescent'],
  ['explosion', 'explode', 'blast', 'boom', 'burst'],
  ['fire', 'flame', 'fiya', 'burn', 'blaze'],
  ['shockwave', 'wave', 'ring'],
  ['slam', 'pound', 'quake', 'ground', 'crater'],
  ['heal', 'healing', 'regen'],
  ['projectile', 'missile', 'bullet', 'fireball', 'arrow'],
  ['beam', 'ray', 'laser'],
  ['water', 'aqua', 'splash'],
  ['impact', 'hit'],
];
const STOP = new Set(['and', 'the', 'of', 'vfx']);

// "DoubleFireSlashVFXOSBy@Marcid.rbxl" reads as "Double Fire Slash VFX OS By Marcid rbxl".
const words = s => String(s ?? '')
  .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .replace(/[_@#.\-/\\()[\]:,'’"]+/g, ' ').replace(/\s+/g, ' ').trim();

// A term is a whole word, or with prefix the start of one, so "snow" finds "Snowfall": names run words together that the
// splitter can't part. A prefix matches far more ("ray": 160 rows whole, 964 as a prefix), so it ranks after whole words.
const quoted = (t, prefix) => `"${t.replace(/"/g, '""')}"${prefix ? '*' : ''}`;

// Some plugins keep a curve as a binary string attribute (3,904 values such as Size_Curve in the 2026-12 catalog). The
// Roblox extractor writes one as its bytes in hex and, when they divide into them, as float32s, which is how such curves
// are stored, so a search shows the numbers. Binary text from another extractor would print as noise; it shows its size.
// oxlint-disable-next-line no-control-regex
const BINARY = /[\u0000-\u0008\u000E-\u001F�]/;
const shown = v => (v?.binary_len === undefined ? v : `(binary, ${v.binary_len} bytes) ${v.f32 ? `float32s ${v.f32.join('/')}` : `hex ${v.hex.slice(0, 64)}${v.hex.length > 64 ? '…' : ''}`}`);
const readable = x => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'string' && BINARY.test(v) ? `(binary, ${v.length} chars)` : shown(v)]));

// What a part is, apart from where it sits: derived's children, depth and place (at, to) put it in its file.
const content = r => {
  const { children, depth, at, to, ...rest } = r.derived ?? {};
  return rest;
};

export const catalogFile = () => vaultPath(...String(config().catalog?.file || 'catalog/ref.jsonl').split(/[\\/]/));

// Two files compare only on a clock both carry: the day each was made, where its format stamps one, else the day each
// came into the vault. The day a batch was downloaded says nothing of which of its files is newer.
const newerThan = (a, b) => (a.made && b.made ? a.made > b.made : Boolean(a.added && b.added) && a.added > b.added);

// The kinds of effect a text names, as the synonym groups name them. It is matched by whole words, so
// "cutsceneopensource" isn't a cut.
const kindsIn = text => {
  const ws = new Set(words(text).toLowerCase().split(' '));
  return SYNONYMS.filter(g => g.some(w => ws.has(w))).map(g => g[0]);
};
const kindsOf = file => kindsIn(path.posix.basename(file).replace(/\.[^.]*$/, ''));
// What a part's own name and the folders it sits in say it is: "InkSlash/GroundEffects/Slash/InkDust/Water Splash 7" is a
// slash's water splash.
// Kept per row, since filing a file and weighing each entry both ask it.
const partKindsOf = new WeakMap();
const partKinds = r => {
  if (!partKindsOf.has(r)) partKindsOf.set(r, kindsIn(`${r.name ?? ''} ${r.path ?? ''}`));
  return partKindsOf.get(r);
};
const partKey = r => `${r.part_group}\n${r.part_class}`;

// For each file, the newer files of the same kind that may replace its parts, newest first as a search ranks them: same
// file_class, and every kind its name says, so a fire slash doesn't replace a fire beam.
function replacements(files) {
  const out = new Map();
  for (const [file, a] of files) {
    if (!a.kinds.length) continue;
    const newer = [...files].filter(([f, b]) => f !== file && b.file_class === a.file_class && newerThan(b, a) && a.kinds.every(k => b.kinds.includes(k)))
      .map(([f, b]) => ({ file: f, kind: a.kinds.join(' '), added: b.added, made: b.made, parts: b.parts }))
      .sort((x, y) => cmp(x.file, y.file));
    const by = keyedFirst(keyedFirst(newer, x => x.added), x => x.made);
    if (by.length) out.set(file, by);
  }
  return out;
}
// Each source file's class, kinds, dates, and for each group and class of part it holds, the kinds those parts name.
function filesOf(rows) {
  const files = new Map();
  for (const r of rows) {
    const f = files.get(r.source_file) ?? { file_class: r.file_class ?? null, kinds: kindsOf(r.source_file), added: r.added, made: r.made, parts: new Map() };
    const named = f.parts.get(partKey(r)) ?? new Set();
    named.add(partKinds(r).join(' '));
    f.parts.set(partKey(r), named);
    files.set(r.source_file, f);
  }
  return files;
}

// The rows search and upkeep read. A catalog from before rows were dated may still hold a file's rows under its bare
// name beside the dated ones extract writes under raw/; extract never rewrites those, so the dated copy stands for them.
function liveRows(text) {
  return liveOf(rowsOf(text));
}
export function liveOf(rows) {
  const dated = new Set(rows.filter(r => r.added).map(r => path.posix.basename(r.source_file)));
  return rows.filter(r => r.added || !dated.has(r.source_file));
}

// A part is replaced by a newer file of its file's kind that holds a part of the same group and class naming every kind
// the part names, so a slash file's water splash isn't replaced by a newer slash without one. A part that names no kind
// isn't replaced: nothing says what it is. The label names the part's kinds; the part stays searchable.
function replacerIn(files) {
  const replaced = replacements(files);
  return (file, r) => {
    const kinds = partKinds(r);
    if (!kinds.length) return undefined;
    const by = replaced.get(file)?.find(b => [...(b.parts.get(partKey(r)) ?? [])].some(n => kinds.every(k => n.split(' ').includes(k))));
    return by && { file: by.file, kind: kinds.join(' '), added: by.added, made: by.made };
  };
}

// The items has picks move among the slots such items hold, in arrange's order; the rest keep their places.
function slotted(xs, has, arrange) {
  const moved = arrange(xs.filter(has));
  let i = 0;
  return xs.map(x => (has(x) ? moved[i++] : x));
}
// Newest first among the items with a key, since an item without a date can't be placed against one with.
const keyedFirst = (xs, key) => slotted(xs, key, ys => [...ys].sort((a, b) => cmp(key(b), key(a))));

// Among the best matches of one tier, newer parts come first. Only the first WINDOW move, so a part a search showed
// before stays within its first WINDOW results.
const WINDOW = 20;

export function openCatalog(file = catalogFile()) {
  const sqlite = (() => { try { return process.getBuiltinModule('node:sqlite'); } catch { return null; } })();
  if (!sqlite) throw new Refused(`the parts catalog needs a Node whose built-in node:sqlite has FTS5; this one is ${process.version}.`);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch {
    throw new Refused(`no parts catalog at ${toPosix(file)}, the file catalog.file in vault.config.json names.`);
  }
  const rows = liveRows(text);
  const files = filesOf(rows);
  // A part copied into another file, or repeated in one, is one entry: the same class, settings, attributes and content.
  const byShape = new Map();
  for (const r of rows) {
    const shape = [r.part_class, JSON.stringify(r.props ?? {}), JSON.stringify(r.attrs ?? {}), JSON.stringify(content(r))].join('\n');
    const kept = byShape.get(shape);
    if (!kept) byShape.set(shape, { row: r, files: [r.source_file], names: new Set([r.name]) });
    else {
      if (!kept.files.includes(r.source_file)) kept.files.push(r.source_file);
      kept.names.add(r.name);
    }
  }
  const replacerOf = replacerIn(files);
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(`create virtual table parts using fts5(name, source, path, kind, tokenize = 'porter unicode61');
    create table rows(id integer primary key, json text, files text, grp text);`);
  const putText = db.prepare('insert into parts(rowid, name, source, path, kind) values (?, ?, ?, ?, ?)');
  const putRow = db.prepare('insert into rows(id, json, files, grp) values (?, ?, ?, ?)');
  const dates = [];
  const sources = [];
  db.exec('begin');
  let id = 0;
  for (const { row: r, files: holders, names } of byShape.values()) {
    id++;
    putText.run(id, words([...names].join(' ')), words(holders.join(' ')), words(r.path), words(`${r.part_class} ${r.file_class ?? ''} ${r.creator ?? ''}`));
    putRow.run(id, JSON.stringify(r), JSON.stringify(holders), r.part_group ?? null);
    const newest = k => holders.map(f => files.get(f)[k]).filter(Boolean).sort().at(-1);
    // An entry is replaced only if every file that holds it is.
    const by = holders.map(f => replacerOf(f, r));
    dates[id] = { added: newest('added'), made: newest('made'), replaced_by: by.every(Boolean) ? by[0] : undefined };
    sources[id] = r.source_file;
  }
  db.exec('commit');

  const match = db.prepare(`select parts.rowid as rowid from parts join rows on rows.id = parts.rowid
    where parts match ? and (?2 is null or rows.grp = ?2) order by bm25(parts, 4, 3, 1, 1) limit 400`);
  const rowOf = db.prepare('select json, files from rows where id = ?');
  const synonymsOf = w => SYNONYMS.find(g => g.includes(w)) ?? [w];
  // A replaced part goes after the parts that aren't among those dated on its clock, made days or arrival alone, so it
  // never passes a part it can't be placed against, such as an undated one.
  const sink = (ids, has) => slotted(ids, has, ys => [...ys.filter(x => !dates[x].replaced_by), ...ys.filter(x => dates[x].replaced_by)]);
  const newestFirst = ids => sink(sink(keyedFirst(keyedFirst(ids, x => dates[x].added), x => dates[x].made), x => dates[x].made),
    x => dates[x].added && !dates[x].made);
  // Parts that match the same words of a query are alike enough to put the newest first; a part that matches one of
  // its words isn't like one that matches another.
  const matchIn = db.prepare('select rowid from parts where parts match ? and rowid in (select value from json_each(?))');
  const alikeNewestFirst = (ids, words) => {
    const sets = words.map(q => new Set(matchIn.all(q, JSON.stringify(ids)).map(h => h.rowid)));
    const alike = new Map(ids.map(x => [x, sets.map(s => +s.has(x)).join('')]));
    return [...new Set(alike.values())].reduce((xs, k) => slotted(xs, x => alike.get(x) === k, newestFirst), ids);
  };

  // At most perFile parts from one source file, so one big file can't fill the list.
  function search(query, { top = 5, perFile = 2, group = null } = {}) {
    const terms = [...new Set(words(query).toLowerCase().split(' ').filter(w => w.length > 1 && !STOP.has(w)))];
    if (!terms.length) return [];
    const one = prefix => w => quoted(w, prefix);
    const any = prefix => w => `(${synonymsOf(w).map(s => quoted(s, prefix)).join(' OR ')})`;
    // Every word whole and as typed; then with synonyms; then as prefixes; then any one word. Each tier ranks below the last.
    const tiers = [
      ...[one(false), any(false), one(true), any(true)].map(form => ({ q: terms.map(form).join(' AND ') })),
      ...[any(false), any(true)].map(form => ({ q: terms.map(form).join(' OR '), form })),
    ];
    const asked = new Set();
    const seen = new Set();
    const ranked = [];
    const byWords = [];
    for (const { q, form } of tiers) {
      if (asked.has(q)) continue;
      asked.add(q);
      const fresh = match.all(q, group).map(h => h.rowid).filter(x => !seen.has(x));
      for (const x of fresh) seen.add(x);
      byWords.push(...fresh);
      const head = fresh.slice(0, WINDOW);
      ranked.push(...(form ? alikeNewestFirst(head, terms.map(form)) : newestFirst(head)), ...fresh.slice(WINDOW));
      if (ranked.length >= top * 4) break;
    }
    // Which parts stand for a file goes by words alone: a file's parts share its dates, and one is newer only through
    // another file that holds it too.
    const perSource = new Map();
    const shown = new Set();
    for (const rowid of byWords) {
      const n = perSource.get(sources[rowid]) ?? 0;
      if (n >= perFile) continue;
      perSource.set(sources[rowid], n + 1);
      shown.add(rowid);
    }
    const picked = ranked.filter(x => shown.has(x)).slice(0, top).map(x => ({ ...rowOf.get(x), id: x }));
    const parts = picked.map(p => JSON.parse(p.json));
    const uses = outdatedUses(parts);
    return parts.map((r, i) => ({
      id: r.id, source_file: r.source_file, also_in: JSON.parse(picked[i].files).slice(1), part_class: r.part_class, name: r.name, path: r.path,
      props: readable(r.props ?? {}), attrs: readable(r.attrs ?? {}), holds: content(r), ...dates[picked[i].id], outdated: uses[i],
    }));
  }
  return { search, unique: id, close: () => db.close() };
}

// What each row uses that its format's current reference marks deprecated, or doesn't list, from the extractor that
// reads its file, which reads the reference under raw/refs/. Asked at search time, so a newer reference counts without
// extracting again. A reference an extractor can't read flags nothing rather than fail the search.
export function outdatedUses(rows) {
  const out = rows.map(() => []);
  const loaded = (config().extractors ?? []).map(loadExtractor).filter(x => x.mod);
  // A file's extractor is the first listed that reads its extension, as extract.mjs picks it.
  const readerOf = r => loaded.find(x => x.mod.extensions.includes(`.${r.file_type}`))?.mod;
  for (const { mod } of loaded) {
    const at = rows.map((r, i) => [r, i]).filter(([r]) => readerOf(r) === mod);
    if (typeof mod.outdated !== 'function' || !at.length) continue;
    let found;
    try {
      found = mod.outdated(at.map(([r]) => r), vaultPath('raw', 'refs'));
    } catch {
      continue;
    }
    at.forEach(([, i], j) => { out[i] = Array.isArray(found?.[j]) ? found[j].filter(x => typeof x === 'string') : []; });
  }
  return out;
}

// How a file's age reads: the day it was made where its format stamps one, else the day it came into the vault.
export const age = x => (x.made ? `made ${x.made}` : `added ${x.added}`);

// For /lint: the catalog's files a newer one of the same kind replaced, with the parts each newer file replaced, and the
// files whose parts use what their format's reference marks deprecated, with each use once. Empty with no catalog.
export function catalogAges(file = catalogFile()) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { replaced: [], outdated: [] }; }
  const rows = liveRows(text);
  const files = filesOf(rows);
  const replacerOf = replacerIn(files);
  const replaced = new Map();
  for (const r of rows) {
    const by = replacerOf(r.source_file, r);
    if (!by) continue;
    const key = `${r.source_file}\n${by.file}`;
    const x = replaced.get(key) ?? { file: r.source_file, added: r.added, made: r.made, by: { ...by, kind: kindsOf(r.source_file).join(' ') }, parts: 0 };
    x.parts++;
    replaced.set(key, x);
  }
  const outdated = new Map();
  outdatedUses(rows).forEach((uses, i) => {
    if (!uses.length) return;
    const x = outdated.get(rows[i].source_file) ?? { file: rows[i].source_file, parts: 0, uses: new Set() };
    x.parts++;
    for (const u of uses) x.uses.add(u);
    outdated.set(rows[i].source_file, x);
  });
  const byFile = (a, b) => cmp(a.file, b.file);
  return { replaced: [...replaced.values()].sort((a, b) => byFile(a, b) || cmp(a.by.file, b.by.file)), outdated: [...outdated.values()].map(x => ({ ...x, uses: [...x.uses].sort() })).sort(byFile) };
}
