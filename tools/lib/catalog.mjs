import fs from 'node:fs';
import { vaultPath, config, toPosix } from './vault.mjs';
import { Refused } from './input.mjs';

// The parts catalog is one JSON row per part (emitter, beam, animation, script…) pulled out of the binary files in a
// reference folder, with its settings, so an agent can start from a real part instead of guessing values. It is searched
// in its own in-memory FTS5 index, apart from the notes': its rows are settings, not prose. The scripts in
// .claude/evals/ref-catalog/ write it and measure this search against a labelled query set.

export const GROUPS = ['effect', 'animation', 'code', 'ui', 'model'];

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

// Some plugins keep a curve as a binary string attribute (3,904 values such as Size_Curve in the 2026-12 catalog), which
// prints as noise; the reader learns only that the curve exists and its size.
// oxlint-disable-next-line no-control-regex
const BINARY = /[\u0000-\u0008\u000E-\u001F�]/;
const readable = x => Object.fromEntries(Object.entries(x).map(([k, v]) => [k, typeof v === 'string' && BINARY.test(v) ? `(binary, ${v.length} chars)` : v]));

// What a part is, apart from where it sits: derived's children and depth place it in its file.
const content = r => {
  const { children, depth, ...rest } = r.derived ?? {};
  return rest;
};

export const catalogFile = () => vaultPath(...String(config().catalog?.file || 'catalog/ref.jsonl').split(/[\\/]/));

export function openCatalog(file = catalogFile()) {
  const sqlite = (() => { try { return process.getBuiltinModule('node:sqlite'); } catch { return null; } })();
  if (!sqlite) throw new Refused(`the parts catalog needs a Node whose built-in node:sqlite has FTS5; this one is ${process.version}.`);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch {
    throw new Refused(`no parts catalog at ${toPosix(file)}, the file catalog.file in vault.config.json names.`);
  }
  // A part copied into another file, or repeated in one, is one entry: the same class, settings, attributes and content.
  const byShape = new Map();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const r = JSON.parse(line);
    const shape = [r.part_class, JSON.stringify(r.props ?? {}), JSON.stringify(r.attrs ?? {}), JSON.stringify(content(r))].join('\n');
    const kept = byShape.get(shape);
    if (!kept) byShape.set(shape, { row: r, files: [r.source_file], names: new Set([r.name]) });
    else {
      if (!kept.files.includes(r.source_file)) kept.files.push(r.source_file);
      kept.names.add(r.name);
    }
  }
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(`create virtual table parts using fts5(name, source, path, kind, tokenize = 'porter unicode61');
    create table rows(id integer primary key, json text, files text, grp text);`);
  const putText = db.prepare('insert into parts(rowid, name, source, path, kind) values (?, ?, ?, ?, ?)');
  const putRow = db.prepare('insert into rows(id, json, files, grp) values (?, ?, ?, ?)');
  db.exec('begin');
  let id = 0;
  for (const { row: r, files, names } of byShape.values()) {
    id++;
    putText.run(id, words([...names].join(' ')), words(files.join(' ')), words(r.path), words(`${r.part_class} ${r.file_class ?? ''} ${r.creator ?? ''}`));
    putRow.run(id, JSON.stringify(r), JSON.stringify(files), r.part_group ?? null);
  }
  db.exec('commit');

  const match = db.prepare(`select parts.rowid as rowid from parts join rows on rows.id = parts.rowid
    where parts match ? and (?2 is null or rows.grp = ?2) order by bm25(parts, 4, 3, 1, 1) limit 400`);
  const rowOf = db.prepare('select json, files from rows where id = ?');
  const synonymsOf = w => SYNONYMS.find(g => g.includes(w)) ?? [w];

  // At most perFile parts from one source file, so one big file can't fill the list.
  function search(query, { top = 5, perFile = 2, group = null } = {}) {
    const terms = [...new Set(words(query).toLowerCase().split(' ').filter(w => w.length > 1 && !STOP.has(w)))];
    if (!terms.length) return [];
    const one = prefix => w => quoted(w, prefix);
    const any = prefix => w => `(${synonymsOf(w).map(s => quoted(s, prefix)).join(' OR ')})`;
    // Every word whole and as typed; then with synonyms; then as prefixes; then any one word. Each tier ranks below the last.
    const tiers = [
      terms.map(one(false)).join(' AND '), terms.map(any(false)).join(' AND '),
      terms.map(one(true)).join(' AND '), terms.map(any(true)).join(' AND '),
      terms.map(any(false)).join(' OR '), terms.map(any(true)).join(' OR '),
    ];
    const seen = new Set();
    const ranked = [];
    for (const q of new Set(tiers)) {
      for (const h of match.all(q, group)) if (!seen.has(h.rowid)) { seen.add(h.rowid); ranked.push(h.rowid); }
      if (ranked.length >= top * 4) break;
    }
    const perSource = new Map();
    const out = [];
    for (const rowid of ranked) {
      const { json, files } = rowOf.get(rowid);
      const r = JSON.parse(json);
      const n = perSource.get(r.source_file) ?? 0;
      if (n >= perFile) continue;
      perSource.set(r.source_file, n + 1);
      out.push({ id: r.id, source_file: r.source_file, also_in: JSON.parse(files).slice(1), part_class: r.part_class, name: r.name, path: r.path, props: readable(r.props ?? {}), attrs: readable(r.attrs ?? {}), holds: content(r) });
      if (out.length >= top) break;
    }
    return out;
  }
  return { search, unique: id, close: () => db.close() };
}
