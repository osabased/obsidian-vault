#!/usr/bin/env node
// Mechanical checks behind the structural rows of the §6 audit: authorship, kinds, labels, footnotes, links, embeds
// and the image bundle. Usage: node .claude/reframe-audit/structure-check.mjs <vault> [--hash] [--list]
// --hash re-hashes every file the bundle lists (about 30,000 files; slow). Prints one line per check, then details
// with --list. Exit 1 when a check that the plan requires fails.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = process.argv.slice(2);
const vault = path.resolve(args.find(a => !a.startsWith('--')) || '.');
const HASH = args.includes('--hash'), LIST = args.includes('--list');
const TOPICS = ['vfx', 'vfx-effects', 'vfx-meshes', 'vfx-particles', 'vfx-textures', 'vfx-workflow'];
const read = p => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const front = t => Object.fromEntries([...(t.match(/^---\n([\s\S]*?)\n---/)?.[1] || '').matchAll(/^(\w+):\s*(.*)$/gm)].map(m => [m[1], m[2]]));

const pages = [];
for (const topic of TOPICS) {
  const dir = path.join(vault, 'wiki', 'roblox-dev', topic);
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.md'))) {
    const text = read(path.join(dir, f));
    pages.push({ slug: f.slice(0, -3), topic, text, fm: front(text) });
  }
}
const allSlugs = new Set(), aliasOf = new Map();
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.md')) {
      const slug = e.name.slice(0, -3); allSlugs.add(slug);
      const fm = front(read(p));
      for (const a of (fm.aliases || '').matchAll(/'([^']+)'|"([^"]+)"/g)) aliasOf.set((a[1] || a[2]).toLowerCase(), slug);
    }
  }
})(path.join(vault, 'wiki'));

const results = [];
const check = (id, what, ok, detail = [], required = true) => results.push({ id, what, ok, detail, required });
const count = (arr, f) => { const o = {}; for (const x of arr) o[f(x)] = (o[f(x)] || 0) + 1; return o; };

check('pages', `${pages.length} pages in ${TOPICS.length} topics of roblox-dev`, pages.length > 0, [JSON.stringify(count(pages, p => p.topic))]);
check('author', 'every page is author: agent (the user answered "mark the pages author: agent")', pages.every(p => p.fm.author === 'agent'),
  pages.filter(p => p.fm.author !== 'agent').map(p => `${p.slug}: ${p.fm.author}`));
check('kinds', `kinds: ${JSON.stringify(count(pages, p => p.fm.kind))}`, true, pages.filter(p => p.fm.kind === 'guide').map(p => `guide: ${p.topic}/${p.slug}`), false);
check('one-topic-page', 'each topic folder has exactly one kind: topic page', TOPICS.every(t => pages.filter(p => p.topic === t && p.fm.kind === 'topic').length === 1),
  TOPICS.map(t => `${t}: ${pages.filter(p => p.topic === t && p.fm.kind === 'topic').length}`));

// A line that defines the labels ("Labels: **Seen** …, **Measured** …") is a legend, not a claim.
const bold = pages.filter(p => p.text.split('\n').some(l => /\*\*Measured\*\*|\*\*Measured \d/.test(l) && !/\bLabels: \*\*Seen\*\*/.test(l) && !/\[\^/.test(l)));
check('measured-labels', 'no line with a bold "Measured" label is left without a footnote', bold.length === 0, bold.map(p => p.slug));

const unlabelled = pages.filter(p => p.fm.created === '2026-12-05' && ['concept', 'entity', 'guide'].includes(p.fm.kind) && !/^\[\^[^\]]+\]:/m.test(p.text));
check('page-footnote', 'every concept, entity and guide page carries a footnote (the page-level `unverified` one, or a cite or label)', unlabelled.length === 0, unlabelled.map(p => `${p.topic}/${p.slug}`));

const noRules = pages.filter(p => p.fm.kind === 'source' && !/^## Rules\s*$/m.test(p.text));
check('source-rules', 'every source page has a ## Rules section (empty is fine)', noRules.length === 0, noRules.map(p => `${p.topic}/${p.slug}`));

const bad = [];
for (const p of pages) for (const m of p.text.replace(/`[^`\n]*`/g, '').matchAll(/(?<!!)\[\[([^\]|#\\]+)\\?(?:#[^\]|]*)?(?:\\?\|[^\]]*)?\]\]/g)) {
  const t = m[1].trim(), slug = t.split('/').pop().replace(/\.md$/, '');
  if (t.startsWith('raw/')) { if (!fs.existsSync(path.join(vault, t)) && !fs.existsSync(path.join(vault, t + '.md'))) bad.push(`${p.slug} -> ${t}`); }
  else if (!allSlugs.has(slug) && !aliasOf.has(t.toLowerCase())) bad.push(`${p.slug} -> ${t}`);
}
check('wikilinks', 'every wikilink resolves to a page, alias or raw file', bad.length === 0, bad);

let embeds = 0; const missing = [];
for (const p of pages) for (const m of p.text.matchAll(/!\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g)) {
  embeds++; const t = m[1].trim();
  if (!fs.existsSync(path.join(vault, t)) && !fs.existsSync(path.join(vault, 'raw', 'refs', t))) missing.push(`${p.slug} -> ${t}`);
}
check('embeds', `every embed target exists (${embeds} embeds)`, missing.length === 0, missing);

const src = path.join(vault, 'raw', 'refs', 'vfx-notes');
const listed = [...read(path.join(src, 'source.md')).matchAll(/^\s+- '([0-9a-f]{64})\s+(.+)'$/gm)].map(m => ({ sha: m[1], rel: m[2] }));
const onDisk = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? walk(p) : e.name !== 'source.md' && onDisk.push(path.relative(src, p).replace(/\\/g, '/')); } })(src);
const listedSet = new Set(listed.map(l => l.rel));
const onDiskSet = new Set(onDisk);
const unlisted = onDisk.filter(f => !listedSet.has(f)), gone = listed.filter(l => !onDiskSet.has(l.rel)).map(l => l.rel);
check('bundle-files', `source.md lists ${listed.length} files, ${onDisk.length} are on disk`, !unlisted.length && !gone.length, [...unlisted.map(f => `unlisted: ${f}`), ...gone.map(f => `not on disk: ${f}`)]);
if (HASH) {
  const wrong = listed.filter(l => crypto.createHash('sha256').update(fs.readFileSync(path.join(src, l.rel))).digest('hex') !== l.sha).map(l => l.rel);
  check('bundle-hashes', 'every listed hash matches its file', wrong.length === 0, wrong);
}
const pageSrc = pages.find(p => p.slug === 'source-vfx-notes');
const claimed = Number(pageSrc?.text.match(/(\d[\d,]*) files/)?.[1].replace(/,/g, ''));
check('bundle-page', `the bundle's source page says ${claimed} files, the bundle lists ${listed.length}`, claimed === listed.length);

for (const r of results) console.log(`${r.ok ? 'ok  ' : r.required ? 'FAIL' : 'info'} ${r.id}: ${r.what}${r.ok || !r.detail.length ? '' : ` (${r.detail.length})`}`);
if (LIST) for (const r of results) for (const d of r.detail.slice(0, 40)) console.log(`  ${r.id}: ${d}`);
process.exit(results.some(r => r.required && !r.ok) ? 1 : 0);
