// Reduces a real vault's notes and rows to their SHAPES and writes test/fixtures/shapes.json.
// usage: node test/census.mjs <vault-folder>   (read-only on the vault; the output holds no text from it)
// A shape keeps key names, value types and styles, enum values the tools themselves define, and heading names the
// tools themselves read. Everything else a user wrote (titles, bodies, slugs, domains, topics, urls) is dropped.
import fs from 'node:fs';
import path from 'node:path';
import { parse } from '../tools/lib/frontmatter.mjs';

if (!process.argv[2]) throw new Error('usage: node test/census.mjs <vault folder>');
const VAULT = path.resolve(process.argv[2]);
const OUT = path.join(import.meta.dirname, 'fixtures', 'shapes.json');

// Words the tools define; any other value of these fields is reported as 'other'.
const ENUMS = {
  type: ['rule', 'page'],
  kind: ['taste', 'practice', 'knowledge', 'topic', 'concept', 'entity', 'guide', 'synthesis', 'source', 'rule', 'evidence', 'page', 'reword', 'retire', 'move', 'domain', 'fix', 'undo', 'found', 'stated', 'failure', 'correction', 'choice'],
  author: ['agent', 'user'],
  basis: ['stated', 'inferred', 'pick', 'reading', 'failure', 'source'],
  source: ['agent', 'pick'],
  why: ['unreleased', 'skipped', 'ignored', 'unattended', 'drafted'],
  status: ['user', 'provisional'],
  consent: ['prompt', 'code'],
  change: ['reword', 'retire', 'move'],
  how: ['replaces', 'confirms', 'kept', 'dropped', 'deferred'],
  decision: ['kept', 'dropped', 'deferred'],
};
const HEADINGS = ['Do', 'Not', 'Because', 'Examples', 'Evidence', 'You said', "Agent's reading", 'Agent notes', 'Rules', 'TL;DR'];
const KEY_OK = /^[a-zA-Z][a-zA-Z_]{0,23}$/;
const NOTE_ENUMS = ['type', 'kind', 'author', 'basis'];

const kindOfString = s => (s === '' ? 'empty' : /^\d{4}-\d\d-\d\d$/.test(s) ? 'day' : /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(s) ? 'ts' : 'str');

// A value's type as data, to depth 3: a scalar kind, {list: [item types]} or {map: {key: type}}.
export function describe(v, depth = 0) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'string') return kindOfString(v);
  if (typeof v === 'number') return 'num';
  if (typeof v === 'boolean') return 'bool';
  if (depth >= 3) return Array.isArray(v) ? 'list' : 'map';
  if (Array.isArray(v)) return { list: [...new Set(v.map(x => JSON.stringify(describe(x, depth + 1))))].sort().map(s => JSON.parse(s)) };
  return { map: Object.fromEntries(Object.keys(v).sort().map(k => [KEY_OK.test(k) ? k : '?', describe(v[k], depth + 1)])) };
}

// How a top-level frontmatter key was written, which the parser reads differently.
function styles(text) {
  const out = {};
  const m = text.replace(/^﻿/, '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return out;
  const lines = m[1].split(/\r?\n/);
  lines.forEach((line, i) => {
    const k = line.match(/^([A-Za-z_][\w-]*):[ \t]*(.*)$/);
    if (!k) return;
    const rest = k[2].replace(/\s+#.*$/, '');
    out[k[1]] = rest === '' ? (/^\s*-/.test(lines[i + 1] ?? '') ? 'block-list' : /^\s+\S/.test(lines[i + 1] ?? '') ? 'block-map' : 'bare')
      : rest[0] === '[' ? 'flow-list' : rest[0] === '{' ? 'flow-map' : rest[0] === '"' ? 'dq' : rest[0] === "'" ? 'sq' : /^[|>]/.test(rest) ? 'block-scalar' : 'plain';
  });
  return out;
}

const enumOf = (field, v) => (typeof v === 'string' ? (ENUMS[field].includes(v) ? v : 'other') : describe(v));

export function noteShape(rel, text) {
  const parts = rel.replace(/^wiki\//, '').split('/');
  const fm = parse(text);
  const shape = { depth: parts.length, ok: fm.ok, crlf: /\r\n/.test(text), bom: text.startsWith('﻿') };
  if (!fm.ok) return shape;
  const st = styles(text);
  shape.keys = {};
  for (const [k, v] of Object.entries(fm.data)) {
    const name = KEY_OK.test(k) ? k : '?';
    shape.keys[name] = { t: NOTE_ENUMS.includes(k) && typeof v === 'string' ? `enum(${enumOf(k, v)})` : describe(v), style: st[k] ?? '?' };
  }
  shape.keys = Object.fromEntries(Object.entries(shape.keys).sort());
  shape.headings = [...new Set([...fm.body.matchAll(/^#{1,3} +(.*?)\s*$/gm)].map(h => (HEADINGS.includes(h[1]) ? h[1] : 'other')))].sort();
  shape.ruleLines = ['Do', 'Not', 'Because'].filter(w => new RegExp(`^\\*\\*${w}:\\*\\*`, 'm').test(fm.body));
  return shape;
}

export function rowShape(dir, row) {
  const keys = {};
  for (const [k, v] of Object.entries(row)) {
    keys[KEY_OK.test(k) ? k : '?'] = ENUMS[k] && typeof v === 'string' ? `enum(${enumOf(k, v)})` : describe(v);
  }
  return { dir, keys: Object.fromEntries(Object.entries(keys).sort()) };
}

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : e.name.endsWith('.md') ? [path.join(dir, e.name)] : []));
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  const notes = new Map();
  for (const f of walk(path.join(VAULT, 'wiki'))) {
    const rel = path.relative(VAULT, f).split(path.sep).join('/');
    const s = JSON.stringify(noteShape(rel, fs.readFileSync(f, 'utf8')));
    notes.set(s, (notes.get(s) ?? 0) + 1);
  }
  const rows = new Map();
  for (const dir of ['inbox', 'picks', 'queue', 'changes']) {
    const d = path.join(VAULT, 'raw', dir);
    for (const f of fs.existsSync(d) ? fs.readdirSync(d).filter(x => x.endsWith('.jsonl')) : []) {
      for (const line of fs.readFileSync(path.join(d, f), 'utf8').split('\n')) {
        if (!line.trim()) continue;
        let row;
        try { row = JSON.parse(line); } catch { continue; }
        if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
        const s = JSON.stringify(rowShape(dir, row));
        rows.set(s, (rows.get(s) ?? 0) + 1);
      }
    }
  }
  const out = {
    notes: [...notes].map(([s, n]) => ({ n, ...JSON.parse(s) })).sort((a, b) => b.n - a.n),
    rows: [...rows].map(([s, n]) => ({ n, ...JSON.parse(s) })).sort((a, b) => b.n - a.n),
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`${out.notes.length} note shapes from ${[...notes.values()].reduce((a, b) => a + b, 0)} notes; ${out.rows.length} row shapes from ${[...rows.values()].reduce((a, b) => a + b, 0)} rows`);
}
