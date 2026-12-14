#!/usr/bin/env node
// Lists what the VFX notes' import held and no page of that name holds now: numbers with units, sizes, colours,
// CamelCase setting names, and setting-with-value lines. Also checks the data files and the whole-text dumps.
// Usage: node .claude/reframe-audit/facts-check.mjs <vault> [--list] [--json]
// Exit 1 while anything is missing; --list prints it.
//
// The user's own notes folder is gone, so the notes are read from the copies that remain:
//  - the pre-goal wiki snapshot (.claude/backups/2026-12-08-pre-goal.tgz): the imported pages as they stood on
//    2026-12-08, three days after the import (some were rewritten in between; nothing earlier survives, so what the
//    import itself lost can't be told);
//  - the whole-text dumps: raw/refs/vfx-dump-*.md and .claude/backups/2026-12-09-vfx-dumps/*.md;
//  - the text files copied into raw/refs/vfx-notes (csv, luau, py, json, not the plugin manifests).
// A fact is kept when it stands on the page of the same slug, or in a raw file that page cites by path.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const vault = path.resolve(args.find(a => !a.startsWith('--')) || '.');
const LIST = args.includes('--list');
const JSON_OUT = args.includes('--json');
const VFX_TOPICS = new Set(['vfx', 'vfx-effects', 'vfx-meshes', 'vfx-particles', 'vfx-textures', 'vfx-workflow']);

const walk = (dir, keep, out = []) => {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, keep, out);
    else if (keep(p)) out.push(p);
  }
  return out;
};
const read = p => fs.readFileSync(p, 'utf8');
const body = t => t.replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/<!-- (tldr|age):start -->[\s\S]*?<!-- \1:end -->/g, '');

// Facts: a number with a unit, a WxH size, a colour, or a CamelCase setting name.
const UNITS = 'studs?|s|sec|seconds?|ms|fps|px|MB|KB|GB|TB|deg|degrees?|hz|tris|triangles|verts|vertices|faces|polys|bones|frames?|rows|cols|columns|beams?|segments?|emitters?|particles?|textures?|notes?|files?|layers?|keypoints?|keyframes?|samples?|steps?|parts?|meshes|models?|images?|videos?|clips?|times|fold';
const NUM_UNIT = new RegExp(`(?<![\\w.#])(-?\\d+(?:\\.\\d+)?)\\s?(%|°|${UNITS})(?![A-Za-z])`, 'gi');
const SIZE = /(?<![\w.])(\d{2,5})\s?[x×]\s?(\d{2,5})(?!\w)/g;
const COLOR = /#[0-9a-fA-F]{6}\b/g;
const CAMEL = /\b[A-Z][a-z]+(?:[A-Z][a-z0-9]+)+\b/g;
// Single-word ParticleEmitter / Beam / Trail properties; a CamelCase name is a setting on its own.
const PLAIN_PROPS = /\b(?:Rate|Lifetime|Speed|Drag|Size|Squash|Brightness|Transparency|Color|Segments|Texture|Acceleration|Rotation|Orientation|Shape|Enabled|Width0|Width1|Attachment0|Attachment1)\b/g;

const strip = t => t.replace(/!\[\[[^\]]*\]\]/g, ' ').replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[([^\]]*)\]\]/g, '$1').replace(/\[\^[^\]]*\]/g, ' ').replace(/`/g, '');
function factsOf(text) {
  const out = new Set();
  const t = strip(text);
  for (const m of t.matchAll(NUM_UNIT)) out.add(`${Number(m[1])}${m[2].toLowerCase()}`);
  for (const m of t.matchAll(SIZE)) out.add(`${m[1]}x${m[2]}`);
  for (const m of t.matchAll(COLOR)) out.add(m[0].toLowerCase());
  for (const m of t.matchAll(CAMEL)) out.add(`set:${m[0]}`);
  return out;
}

// Setting lines: a line that names a setting and carries numbers. Kept when one line of the page names the same
// settings and carries the same numbers, in any order, so a table reshaped into bullets still passes.
const numsOf = l => new Set([...l.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?![\w])/g)].map(m => String(Number(m[0]))));
const propsOf = l => new Set([...l.matchAll(CAMEL), ...l.matchAll(PLAIN_PROPS)].map(m => m[0]));
function settingLines(text) {
  const out = [];
  for (const raw of strip(text).split('\n')) {
    const l = raw.trim();
    if (!l || l.startsWith('---') || /^\|[\s:|-]+\|$/.test(l)) continue;
    const n = numsOf(l), p = propsOf(l);
    if (n.size && p.size) out.push({ line: l.length > 160 ? `${l.slice(0, 157)}...` : l, n, p });
  }
  return out;
}
class LineIndex {
  constructor(text) {
    this.by = new Map();
    for (const e of settingLines(text)) for (const n of e.n) (this.by.get(n) || this.by.set(n, []).get(n)).push(e);
  }
  has(e) {
    let best = null;
    for (const n of e.n) { const c = this.by.get(n); if (!c) return false; if (!best || c.length < best.length) best = c; }
    return best.some(c => [...e.n].every(n => c.n.has(n)) && [...e.p].every(p => c.p.has(p)));
  }
}

// Pages today, by slug (the VFX pages are all in roblox-dev). A page merged into another is read against that one.
const MERGED = { 'texture-library-2': 'texture-library' };
const bySlug = new Map();
for (const p of walk(path.join(vault, 'wiki'), p => p.endsWith('.md'))) bySlug.set(path.basename(p, '.md'), p);
const allText = [...bySlug.values()].map(read).join('\n');
const pageOf = slug => bySlug.get(MERGED[slug] || slug);
const rel = p => path.relative(vault, p).replace(/\\/g, '/');

// Raw markdown files a page cites by path, whole text.
const citedText = text => {
  const out = [];
  for (const m of new Set([...text.matchAll(/raw\/refs\/([^\s)\]|`'"\\]+\.md)/g)].map(x => x[1]))) {
    const p = path.join(vault, 'raw', 'refs', m);
    if (fs.existsSync(p)) out.push(read(p));
  }
  return out.join('\n');
};

const rows = [];
// Documented corrections: a source fact the page deliberately replaced. Listed as corrected, not missing.
const here = path.dirname(fileURLToPath(import.meta.url));
const exceptions = JSON.parse(read(path.join(here, 'exceptions.json')));
const corrected = [];
const check = (id, srcText, slug) => {
  const file = pageOf(slug);
  const text = file ? read(file) : '';
  const cited = file ? citedText(text) : '';
  const own = factsOf(text), viaCite = factsOf(cited);
  const ownLines = new LineIndex(text), citeLines = new LineIndex(cited);
  const missing = [];
  let onPage = 0, pointer = 0;
  for (const f of factsOf(srcText)) { if (own.has(f)) onPage++; else if (viaCite.has(f)) pointer++; else missing.push(f); }
  for (const e of settingLines(srcText)) {
    if (ownLines.has(e)) onPage++; else if (citeLines.has(e)) pointer++; else missing.push(`line: ${e.line}`);
  }
  const keep = [];
  for (const m of missing) {
    const ex = exceptions.find(e => e.id === id && m === e.fact || (m.startsWith('line: ') && m.includes(e.fact)));
    if (ex) corrected.push({ id, fact: m, why: ex.why }); else keep.push(m);
  }
  rows.push({ id, page: file ? rel(file) : null, onPage, pointer, missing: keep });
};

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reframe-audit-'));
const tgz = path.join(vault, '.claude', 'backups', '2026-12-08-pre-goal.tgz');
if (fs.existsSync(tgz)) {
  // GNU tar (Git Bash) reads "C:" as a remote host and needs --force-local; bsdtar has no such flag.
  const gnu = /GNU/.test(spawnSync('tar', ['--version'], { encoding: 'utf8' }).stdout || '');
  const fwd = s => s.replace(/\\/g, '/');
  const r = spawnSync('tar', [...(gnu ? ['--force-local'] : []), '-xzf', fwd(tgz), '-C', fwd(tmp), 'wiki/roblox-dev'], { encoding: 'utf8' });
  if (r.status !== 0) { console.error('tar failed:', r.stderr); process.exit(2); }
  const base = path.join(tmp, 'wiki', 'roblox-dev');
  for (const p of walk(base, p => p.endsWith('.md'))) {
    const r = path.relative(base, p).replace(/\\/g, '/');
    if (VFX_TOPICS.has(r.split('/')[0])) check(`snapshot:${r}`, body(read(p)), path.basename(p, '.md'));
  }
} else { console.error('missing', tgz); process.exit(2); }
fs.rmSync(tmp, { recursive: true, force: true });

// The 12-09 dumps: each digest page cites its dump; the backup copy must equal the dump but for the frontmatter.
const dumps = path.join(vault, '.claude', 'backups', '2026-12-09-vfx-dumps');
for (const p of walk(dumps, p => p.endsWith('.md'))) {
  const slug = path.basename(p, '.md');
  const raw = path.join(vault, 'raw', 'refs', `vfx-dump-${slug}.md`);
  if (!fs.existsSync(raw)) { check(`dump-backup-only:${slug}.md`, body(read(p)), slug); continue; }
  const a = body(read(p)).trim(), b = body(read(raw)).trim();
  const file = pageOf(slug), cites = file && read(file).includes(`vfx-dump-${slug}`);
  const missing = [];
  if (a !== b) missing.push('dump text differs from its backup');
  if (!cites) missing.push('page does not cite the dump');
  rows.push({ id: `dump:${slug}.md`, page: file ? rel(file) : null, onPage: 0, pointer: missing.length ? 0 : 1, missing });
}

// The text files copied from the notes: each must be named on a page (a study's script or data file).
// Their numbers are constants in helper scripts, not note facts, so they aren't compared.
const notes = path.join(vault, 'raw', 'refs', 'vfx-notes');
for (const p of walk(notes, p => /\.(csv|luau|py|json)$/.test(p) && !/manifest/i.test(p))) {
  const name = path.basename(p), dir = path.basename(path.dirname(p));
  const named = allText.includes(name) || allText.includes(dir);
  rows.push({ id: `data:${path.relative(notes, p).replace(/\\/g, '/')}`, page: null, onPage: named ? 1 : 0, pointer: 0, missing: named ? [] : ['file or its folder is named on no page'] });
}

const sum = k => rows.reduce((a, r) => a + (Array.isArray(r[k]) ? r[k].length : r[k]), 0);
const totals = { sources: rows.length, onPage: sum('onPage'), pointer: sum('pointer'), corrected: corrected.length, missing: sum('missing') };
if (JSON_OUT) console.log(JSON.stringify({ totals, corrected, rows }, null, 1));
else {
  for (const r of rows.filter(r => r.missing.length)) {
    console.log(`${r.id} -> ${r.page || 'no page of that name'}: ${r.missing.length} missing`);
    if (LIST) for (const f of r.missing) console.log(`  ${f}`);
  }
  if (LIST) for (const c of corrected) console.log(`corrected ${c.id}: ${c.fact.slice(0, 80)} (${c.why})`);
  console.log(`\n${totals.sources} sources: ${totals.onPage} facts on the page, ${totals.pointer} only in a raw file the page cites, ${totals.corrected} replaced by a documented correction, ${totals.missing} on no page`);
}
// A correction that matched nothing is stale: the page or the source changed under it.
const unused = exceptions.filter(e => !corrected.some(c => c.id === e.id && (c.fact === e.fact || c.fact.includes(e.fact))));
for (const e of unused) console.log(`unused exception: ${e.id} ${e.fact}`);
process.exit(totals.missing || unused.length ? 1 : 0);
