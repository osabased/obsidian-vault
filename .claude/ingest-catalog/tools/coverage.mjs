// Which effect instances of a catalog bundle the pages cover, from the folder listing, the live rows and the pages' row ids.
// Usage: node coverage.mjs <vault> <bundle folder under raw/refs> <pages dir> [--list]
//   default: per file, effect rows, unique settings, covered (cited, or an exact copy of a cited row), listed on the source page.
//   --list: per file, its effect containers (rows grouped under the first two meaningful path segments) with counts, for page picks.
// Reads only; writes nothing.
import fs from 'node:fs';
import path from 'node:path';

const [vault, bundle, pagesDir, mode] = process.argv.slice(2);
if (!pagesDir) { console.error('usage: node coverage.mjs <vault> <bundle> <pages dir> [--list]'); process.exit(2); }
const EFFECT = new Set(['ParticleEmitter', 'Beam', 'Trail']);
const SKIP = new Set(['Workspace', 'ReplicatedStorage', 'ReplicatedFirst', 'ServerStorage', 'ServerScriptService', 'StarterPack', 'StarterGui',
  'StarterPlayer', 'StarterPlayerScripts', 'StarterCharacterScripts', 'Lighting', 'Modules', 'Effects', 'Assets', 'VFX', 'FX', 'Folder', 'Model', 'Storage']);

const root = `${vault}/raw/refs/${bundle}`;
const files = fs.readdirSync(root, { recursive: true, withFileTypes: true }).filter(d => d.isFile())
  .map(d => path.posix.relative(root.replace(/\\/g, '/'), path.join(d.parentPath ?? d.path, d.name).replace(/\\/g, '/')));

// Live rows: dated rows stand for a file; bare legacy rows only for files with no dated row (as catalog.mjs liveRows).
const all = fs.readFileSync(`${vault}/catalog/ref.jsonl`, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));
const dated = new Set(all.filter(r => r.added).map(r => r.source_file));
const rows = all.filter(r => r.source_file.startsWith(`raw/refs/${bundle}/`) && (r.added || !dated.has(r.source_file)));
const byFile = new Map();
for (const r of rows) { const f = r.source_file.slice(`raw/refs/${bundle}/`.length); if (!byFile.has(f)) byFile.set(f, []); byFile.get(f).push(r); }

const sig = r => `${r.part_class}|${r.name}|${JSON.stringify(r.props)}|${JSON.stringify(r.attrs ?? {})}`;
const num = r => +r.id.replace(/^.*#/, '');

if (mode === '--list') {
  for (const f of files) {
    const fx = (byFile.get(f) ?? []).filter(r => EFFECT.has(r.part_class));
    const scripts = (byFile.get(f) ?? []).filter(r => /Script$/.test(r.part_class)).length;
    const cls = byFile.get(f)?.[0]?.file_class ?? 'no rows';
    if (!fx.length) { console.log(`${f}\t${cls}\t0 effect rows\tscripts ${scripts}`); continue; }
    const groups = new Map();
    for (const r of fx) {
      const segs = (r.path ?? r.name).split('/').filter(s => !SKIP.has(s));
      const key = segs.slice(0, Math.min(2, segs.length - 1)).join('/') || '(root)';
      if (!groups.has(key)) groups.set(key, { n: 0, uniq: new Set(), lo: Infinity, hi: 0 });
      const g = groups.get(key); g.n++; g.uniq.add(sig(r)); g.lo = Math.min(g.lo, num(r)); g.hi = Math.max(g.hi, num(r));
    }
    const list = [...groups].sort((a, b) => b[1].uniq.size - a[1].uniq.size)
      .map(([k, g]) => `${k} ${g.n}/${g.uniq.size}u #${g.lo}-#${g.hi}`).join('; ');
    console.log(`${f}\t${cls}\t${fx.length} effect rows\tscripts ${scripts}\t${list}`);
  }
  process.exit(0);
}

// Pages: each footnote names the file it read; ids are #n, and ranges #a–#b or #a-#b. The ids in the definitions
// themselves are read with their section, through the reference to them.
const pages = fs.readdirSync(pagesDir).filter(n => n.endsWith('.md')).map(n => fs.readFileSync(path.join(pagesDir, n), 'utf8'));
const cited = new Map(); // file -> Set of row numbers
const listed = new Set();
for (const text of pages) {
  const isSource = /^kind:\s*source/m.test(text);
  for (const f of files) {
    if (isSource && text.includes(f)) listed.add(f);
  }
  if (isSource) continue;
  // A line's ids belong to the files its own footnotes name, so a list of files with a footnote each credits each file
  // with its own line. A line with no footnote takes the files its section's footnotes name; a page that names one file
  // gives it every id on the page.
  const fileOf = new Map();
  for (const m of text.matchAll(/^\[\^([^\]]+)\]:(.*)$/gm)) fileOf.set(m[1], files.filter(f => m[2].includes(`raw/refs/${bundle}/${f}`)));
  const onPage = [...new Set([...fileOf.values()].flat())];
  for (const sec of text.split(/\n(?=## )/)) {
    const body = sec.replace(/^\[\^[^\]]+\]:.*$/gm, '');
    const filesIn = t => [...new Set([...t.matchAll(/\[\^([^\]]+)\]/g)].flatMap(m => fileOf.get(m[1]) ?? []))];
    const refs = filesIn(body);
    const sectionOwners = refs.length ? refs : onPage.length === 1 ? onPage : [];
    for (const line of body.split('\n')) {
      const own = filesIn(line);
      const owners = own.length ? own : sectionOwners;
      // A row id is #n not followed by a hex digit, so colours such as #343eff don't count.
      for (const m of line.matchAll(/#(\d+)(?![0-9a-fA-F])(?:\s*[–-]\s*#(\d+)(?![0-9a-fA-F]))?/g)) {
        const a = +m[1], b = m[2] ? +m[2] : a;
        for (const f of owners) { const s = cited.get(f) ?? new Set(); for (let i = a; i <= b; i++) s.add(i); cited.set(f, s); }
      }
    }
  }
}

let tot = { fx: 0, uniq: 0, cov: 0, ucov: 0, files: 0, filesCov: 0, filesListed: 0 };
for (const f of files) {
  const fx = (byFile.get(f) ?? []).filter(r => EFFECT.has(r.part_class));
  const ids = cited.get(f) ?? new Set();
  const citedSigs = new Set(fx.filter(r => ids.has(num(r))).map(sig));
  const cov = fx.filter(r => citedSigs.has(sig(r))).length;
  const uniq = new Set(fx.map(sig));
  const ucov = [...uniq].filter(s => citedSigs.has(s)).length;
  tot.fx += fx.length; tot.uniq += uniq.size; tot.cov += cov; tot.ucov += ucov; tot.files++;
  if (cov) tot.filesCov++; if (listed.has(f)) tot.filesListed++;
  if (cov || process.argv.includes('--all')) console.log(`${f}\teffect rows ${fx.length}\tunique ${uniq.size}\tcovered ${cov} (${ucov} unique)\tlisted ${listed.has(f) ? 'yes' : 'no'}`);
}
console.log(`TOTAL files ${tot.files} (with a page ${tot.filesCov}, on the source page ${tot.filesListed}) · effect rows ${tot.fx} covered ${tot.cov} · unique settings ${tot.uniq} covered ${tot.ucov}`);
