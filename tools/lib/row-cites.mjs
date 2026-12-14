import fs from 'node:fs';
import { config, vaultPath, statePath, readJsonSafe, writeJson, shortHash, plural } from './vault.mjs';
import { catalogFile, liveOf } from './catalog.mjs';
import { escapeRegExp } from './rules.mjs';
import { pageHash } from './page-hash.mjs';

// How a page cites the rows of the one catalog file it names. Each format is a pattern and what it gives for a match: the
// row numbers (the n of an id's #n) it cites. A new way of citing is a new entry here. A colour like #000000 is not
// one: a number cites only when no word character comes before the # or after the digits.
const CITATION_FORMATS = [
  [/(?<![\w&])#(\d{1,5})(?:[ ]?[-–][ ]?#?(\d{1,5}))?\b/g, m => range(+m[1], m[2] === undefined ? +m[1] : +m[2])],
];
const range = (from, to) => (to >= from && to - from < 500 ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : [from, to]);

const ROW_COLUMN = /^\|[^\n]*\|[ ]*Rows?[ ]*\|/m;
const SHOWN = 8;

const citedRows = body => {
  const out = new Set();
  for (const [pattern, rows] of CITATION_FORMATS) for (const m of body.matchAll(pattern)) for (const n of rows(m)) out.add(n);
  return out;
};

// The catalog's live lines by file. A line is read as text: parsing every row took most of the time this check adds. A
// row's id and source_file are the first fields extract writes.
function linesByFile(text) {
  const rows = [];
  for (const line of text.split('\n')) {
    const file = fieldOf(line, '"source_file":"');
    if (file !== null) rows.push({ source_file: file, added: line.includes(',"added":'), line });
  }
  const byFile = new Map();
  for (const { source_file, line } of liveOf(rows)) (byFile.get(source_file) ?? byFile.set(source_file, []).get(source_file)).push(line);
  return byFile;
}

// A file's rows by row number, each as a hash of its line less the dates extract stamps on it, which say when a file
// came into the vault, not what a part holds.
const DATES = /,"(?:added|made)":(?:"[^"]*"|[^,}]+)/g;
const hashedRows = lines => new Map((lines ?? []).map(line => {
  const id = fieldOf(line, '"id":"');
  return [+id.slice(id.lastIndexOf('#') + 1), shortHash(line.replace(DATES, ''))];
}));

// A page names a file when its text holds the file's name as the catalog writes it, so any name extract can catalog is
// found, brackets and quotes included. A legacy row's bare name counts only after a /, as the end of a path. One
// pattern of every name searches a page in a tenth of the time of a search per name; a lookaround in it made it slower
// than that search, so the ends of a match are checked after.
function namesIn(files) {
  const pattern = new RegExp([...files].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|') || '(?!)', 'g');
  const ends = (body, at, file) => (file.includes('/') ? !/[\w/]/.test(body[at - 1] ?? '') : body[at - 1] === '/') && !/\w/.test(body[at + file.length] ?? '');
  return body => [...new Set([...body.matchAll(pattern)].filter(m => ends(body, m.index, m[0])).map(m => m[0]))];
}

const fieldOf = (line, mark) => {
  const at = line.indexOf(mark);
  return at < 0 ? null : line.slice(at + mark.length, line.indexOf('"', at + mark.length));
};

// Warnings for pages that cite catalog rows which are gone, or which changed since the page was last seen agreeing with
// them. .state/row-cites.json holds, for each such page, the page's hash and a hash of each row it cited then; a page
// whose own text changed since is taken as re-checked and gets its rows recorded again.
export function lintRowCites(notes, add) {
  const catalogRel = String(config().catalog?.file || 'catalog/ref.jsonl').replace(/\\/g, '/');
  let text;
  try { text = fs.readFileSync(catalogFile(), 'utf8'); } catch { return; }
  const pages = notes.filter(n => n.type === 'page' && (n.body.includes(catalogRel) || ROW_COLUMN.test(n.body)));
  const file = statePath('row-cites.json');
  const before = readJsonSafe(file) ?? {};
  const here = new Set(notes.map(n => n.rel));
  const after = Object.fromEntries(Object.entries(before).filter(([rel]) => !here.has(rel) && fs.existsSync(vaultPath(...rel.split('/')))));
  const lines = linesByFile(text);
  const hashes = new Map();
  const rowsIn = name => hashes.get(name) ?? hashes.set(name, hashedRows(lines.get(name))).get(name);
  const named = namesIn([...lines.keys()]);

  for (const n of pages) {
    const rows = citedRows(n.body);
    if (!rows.size) continue;
    const seen = before[n.rel];
    const names = [...named(n.body), ...(seen && !lines.has(seen.file) ? namesIn([seen.file])(n.body) : [])];
    if (names.length !== 1) continue;
    const [name] = names;
    const now = rowsIn(name);
    const cites = [...rows].sort((a, b) => a - b);
    const list = ns => `${ns.slice(0, SHOWN).map(x => `#${x}`).join(', ')}${ns.length > SHOWN ? ` and ${ns.length - SHOWN} more` : ''}`;
    const gone = cites.filter(x => !now.has(x));
    if (gone.length) add('warn', n.rel, `cites ${plural(gone.length, 'row')} of ${name} that ${catalogRel} no longer holds: ${list(gone)}. Cite the rows it holds now, or drop what the page quotes from them`);

    const hash = pageHash(n.body);
    const same = seen?.page === hash && seen.file === name;
    const kept = same ? seen.rows : {};
    const baseline = Object.fromEntries(cites.map(x => [x, kept[x] ?? now.get(x)]).filter(([, h]) => h));
    const changed = cites.filter(x => now.has(x) && baseline[x] !== now.get(x));
    if (changed.length) add('warn', n.rel, `rows of ${name} that it cites changed in ${catalogRel} since this page last agreed with them: ${list(changed)}. Check what the page quotes from them, then edit the page to say you did`);
    after[n.rel] = { page: hash, file: name, rows: baseline };
  }
  if (JSON.stringify(after) !== JSON.stringify(before)) writeJson(file, after);
}
