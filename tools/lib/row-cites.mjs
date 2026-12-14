import fs from 'node:fs';
import path from 'node:path';
import { config, vaultPath, statePath, readJsonSafe, writeJson, shortHash, plural } from './vault.mjs';
import { catalogFile, liveOf } from './catalog.mjs';
import { pageHash } from './page-hash.mjs';

// How a page cites the rows of the one catalog file it names. Each format is a pattern and what it gives for a match: the
// row numbers (the n of an id's #n) it cites. A new way of citing is a new entry here. A colour like #000000 is not
// one: a number cites only when no word character comes before the # or after the digits.
const CITATION_FORMATS = [
  [/(?<![\w&])#(\d{1,5})(?:[ ]?[-–][ ]?#?(\d{1,5}))?\b/g, m => range(+m[1], m[2] === undefined ? +m[1] : +m[2])],
];
const range = (from, to) => (to >= from && to - from < 500 ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : [from, to]);

const FILE_NAME = /\braw\/refs\/[^\n`'"),;]*?\.[A-Za-z0-9]{2,8}\b/g;
const ROW_COLUMN = /^\|[^\n]*\|[ ]*Rows?[ ]*\|/m;
const SHOWN = 8;

const citedRows = body => {
  const out = new Set();
  for (const [pattern, rows] of CITATION_FORMATS) for (const m of body.matchAll(pattern)) for (const n of rows(m)) out.add(n);
  return out;
};

// The rows of the cited files, by file and row number, each as a hash of its line less the dates extract stamps on it,
// which say when a file came into the vault, not what a part holds. A line is read as text: parsing every row of the
// cited files took most of the time this check adds. A row's id and source_file are the first fields extract writes.
const DATES = /,"(?:added|made)":(?:"[^"]*"|[^,}]+)/g;
function rowsOfFiles(text, names) {
  const rows = [];
  for (const line of text.split('\n')) {
    const file = fieldOf(line, '"source_file":"');
    if (file === null || !names.has(path.posix.basename(file))) continue;
    rows.push({ source_file: file, added: line.includes(',"added":'), line });
  }
  const byFile = new Map();
  for (const { source_file, line } of liveOf(rows)) {
    const files = byFile.get(source_file) ?? new Map();
    const id = fieldOf(line, '"id":"');
    files.set(+id.slice(id.lastIndexOf('#') + 1), shortHash(line.replace(DATES, '')));
    byFile.set(source_file, files);
  }
  return byFile;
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
  const cited = pages.map(n => {
    const names = [...new Set(n.body.match(FILE_NAME) ?? [])];
    return { n, names, rows: citedRows(n.body) };
  }).filter(p => p.rows.size && p.names.length);
  const byFile = rowsOfFiles(text, new Set(cited.flatMap(p => p.names.map(f => path.posix.basename(f)))));
  const rowsIn = name => byFile.get(name) ?? [...byFile].find(([f]) => path.posix.basename(f) === path.posix.basename(name))?.[1];

  for (const { n, names, rows } of cited) {
    const seen = before[n.rel];
    const named = names.filter(f => rowsIn(f) || seen?.file === f);
    if (named.length !== 1) continue;
    const [name] = named;
    const now = rowsIn(name) ?? new Map();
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
