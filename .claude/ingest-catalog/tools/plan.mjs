// Turn the effect list and the file classes into the fan-out plan: per file, its class, weight, proposed page picks
// with slugs, and a batch.
//   node plan.mjs <vault> <effect-list.tsv> <files.tsv> <batches> [done file...] > plan.tsv
// A pick is a first-level group of containers (a move, a skill), largest by unique settings, skipping archive copies.
// A file gets two picks when its second group has at least a third of the first's settings, and none when it has
// fewer than 4 unique settings and no scripts (it gets a line on the source page instead).
// Slugs are checked against every note in the domain and against each other.
import fs from 'node:fs';
import path from 'node:path';

const [vault, listFile, filesFile, nBatches, ...done] = process.argv.slice(2);
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
const taken = new Set(walk(`${vault}/wiki/roblox-dev`).filter(f => f.endsWith('.md')).map(f => path.basename(f, '.md')));
const slugify = s => s.toLowerCase().replace(/\.(rbxl|rbxm|rbxmx)$/, '').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
const unique = s => { let x = s, i = 2; while (taken.has(x) || taken.has(`${x}-layers`)) x = `${s}-${i++}`; taken.add(x); return x; };

const list = new Map(fs.readFileSync(listFile, 'utf8').split('\n').filter(Boolean).map(l => l.split('\t')).map(c => [c[0], c]));
const files = fs.readFileSync(filesFile, 'utf8').split('\n').filter(Boolean).slice(1).map(l => l.split('\t'));
const SKIP = /^(archive|old|backup|unused|storage|assets?|_)$/i;
const rows = [];
for (const [file, rowsClass, fileClass, effects, uniq, scripts] of files) {
  const groups = new Map();
  for (const c of (list.get(file)?.[4] ?? '').split('; ').filter(Boolean)) {
    const m = c.match(/^(.*) (\d+)\/(\d+)u (#\d+)-(#\d+)$/);
    if (!m) continue;
    const top = m[1].split('/')[0];
    if (SKIP.test(top) && m[1].includes('/')) continue;
    const g = groups.get(top) ?? { top, u: 0, ids: [] };
    g.u += +m[3]; g.ids.push(`${m[4]}-${m[5]}`);
    groups.set(top, g);
  }
  const ranked = [...groups.values()].sort((a, b) => b.u - a.u);
  let picks = [];
  if (done.includes(file)) picks = ['(pilot page)'];
  else if (fileClass === 'effect?') picks = [`(check) -> ${unique(slugify(file.split('/').at(-1)))}`];
  else if (+uniq >= 4 || (+scripts > 0 && +effects > 0)) {
    picks = ranked.slice(0, ranked[1] && ranked[1].u * 3 >= ranked[0].u ? 2 : 1).map((g, i) => {
      const base = slugify(file.split('/').at(-1));
      const slug = unique(i === 0 || !base ? base || slugify(g.top) : `${base}-${slugify(g.top)}`);
      return `${g.top} (${g.u}u) -> ${slug}`;
    });
  }
  const weight = +uniq + 15 * +scripts;
  rows.push({ file, rowsClass, fileClass, effects: +effects, uniq: +uniq, scripts: +scripts, weight, picks, action: done.includes(file) ? 'done' : fileClass === 'effect?' ? 'check' : picks.length ? 'pages' : 'source line' });
}
// Largest first into the lightest batch; source-line files go to the batch with the fewest files.
const batches = Array.from({ length: +nBatches }, () => ({ w: 0, n: 0 }));
for (const r of rows.filter(r => ['pages', 'check'].includes(r.action)).sort((a, b) => b.weight - a.weight)) {
  const b = batches.reduce((m, x, i) => (x.w < batches[m].w ? i : m), 0);
  batches[b].w += r.weight; batches[b].n++; r.batch = b + 1;
}
for (const r of rows.filter(r => r.action === 'source line')) {
  const b = batches.reduce((m, x, i) => (x.n < batches[m].n ? i : m), 0);
  batches[b].n++; r.batch = b + 1;
}
console.log(['batch', 'file', 'rows_class', 'file_class', 'action', 'effects', 'unique', 'scripts', 'weight', 'picks'].join('\t'));
for (const r of rows.sort((a, b) => (a.batch ?? 0) - (b.batch ?? 0) || b.weight - a.weight))
  console.log([r.batch ?? 0, r.file, r.rowsClass, r.fileClass, r.action, r.effects, r.uniq, r.scripts, r.weight, r.picks.join('; ')].join('\t'));
console.error(batches.map((b, i) => `batch ${i + 1}: weight ${b.w}, files ${b.n}`).join('\n'));
