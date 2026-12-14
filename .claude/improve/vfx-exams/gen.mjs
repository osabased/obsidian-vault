// Writes candidate gate exams for the distilled VFX effect pages, from the catalog's rows alone: each candidate asks for one
// setting of one layer (texture, EmitCount, EmitDelay, flipbook, colour, beam width, trail width curve) or the effect's
// emitter count.
// A page is an effect page with a settings sheet (`<slug>-layers*.md`); its layers are the live catalog rows of the file
// its sheet cites, under the sheet's recipe (catalog/sheet-recipes.json). The page is read only for its title, which
// names the effect in the question, and for the file it cites; the facts come from the rows.
// usage: node gen.mjs <vault> <out.jsonl> [--per <n>] [--page <slug>,<slug>]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EFFECTS, SHEET, effectSlugs, option, spread } from './lib.mjs';

const args = process.argv.slice(2);
const [root, out] = args;
const opt = k => option(args, k);
if (!root || !out) { console.error('usage: node gen.mjs <vault> <out.jsonl> [--per <n>] [--page <slug>,<slug>]'); process.exit(2); }
const PER = Number(opt('--per') ?? 8);
const only = opt('--page')?.split(',');
const DIR = path.join(root, EFFECTS);
const FOLDER = 'raw/refs/vfx-open-source-refs/';
// Some references' asset ids must never be recorded: the pages whose slugs start with a line of this untracked file get
// no asset-id facts. It is required, so a missing list can't let one through.
const noIdsFile = path.join(root, '.state/improve/vfx-exams-no-ids.txt');
if (!fs.existsSync(noIdsFile)) { console.error(`missing ${noIdsFile}: one slug prefix a line, for pages that get no asset-id facts`); process.exit(2); }
const noIds = fs.readFileSync(noIdsFile, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
const LAYERS = new Set(['ParticleEmitter', 'Beam', 'Trail']);

const { liveOf, rowsOf } = await import(pathToFileURL(path.join(root, 'tools/lib/catalog.mjs')).href);
const recipes = JSON.parse(fs.readFileSync(path.join(root, 'catalog/sheet-recipes.json'), 'utf8'));
const rows = liveOf(rowsOf(fs.readFileSync(path.join(root, 'catalog/ref.jsonl'), 'utf8')));
const byFile = Map.groupBy(rows.filter(r => r.source_file?.startsWith(FOLDER)), r => r.source_file);

const files = fs.readdirSync(DIR);
const slugs = effectSlugs(files).filter(s => !only || only.includes(s));

const read = f => fs.readFileSync(path.join(DIR, f), 'utf8');
const sheetsOf = slug => files.filter(f => SHEET.exec(f)?.[1] === slug);
const cited = text => [...text.matchAll(/raw\/refs\/vfx-open-source-refs\/[^·\n]+?(?=\s*(?:·|$))/gm)].map(m => m[0].trim());

// Plain decimals a page prints as they are: up to 3 decimals and 4 significant digits.
const plain = v => typeof v === 'number' && Number.isFinite(v) && /^-?\d+(\.\d{1,3})?$/.test(String(v)) && String(v).replace(/[-.]/g, '').replace(/^0+/, '').length <= 4;
const idOf = p => /(\d{6,})/.exec(String(p.TextureContent ?? p.Texture ?? ''))?.[1];
const hexes = c => (Array.isArray(c) ? [...new Set(c.map(k => String(k[1]).toLowerCase().replace(/^#/, '')))] : []);
const what = cls => ({ ParticleEmitter: 'emitter', Beam: 'beam', Trail: 'trail' })[cls];

function underRecipe(r, recipe) {
  return recipe.prefixes.some(p => {
    const rel = p === '' ? r.path : r.path === p ? '' : r.path.startsWith(`${p}/`) ? r.path.slice(p.length + 1) : null;
    if (rel === null) return false;
    return !recipe.only || recipe.only.some(o => rel === o || rel.startsWith(`${o}/`));
  });
}

function candidates(slug, effect, layers) {
  const out = [];
  const idsOk = !noIds.some(p => slug.startsWith(p));
  // cut: the words that together mark a line holding the fact, which the planted-fault check removes from the page and its sheets.
  const add = (kind, r, q, a, cut) => out.push({ id: `vfx:${slug}:${kind}:${r ? r.id.split('#')[1] : 'all'}`, kind: 'lookup', fact: kind, q, a, cut, page: `roblox-dev/${slug}`, from: 'vfx', row: r?.id ?? null });
  const emitters = layers.filter(r => r.part_class === 'ParticleEmitter');
  if (emitters.length > 1) add('count', null, `I'm rebuilding the ${effect} effect. How many particle emitters does it use in all?`, `${emitters.length} emitters`, [String(emitters.length)]);
  // Layers that share a name are asked about by that name only where they all agree on the value.
  const same = (group, f) => { const v = group.map(f); return v[0] !== undefined && v.every(x => x === v[0]) ? v[0] : undefined; };
  // A layer left with its class name is asked about by the object it sits under.
  const label = r => (r.name.trim() && r.name !== r.part_class ? r.name : `${r.path.split('/').at(-2) ?? ''}`);
  for (const [n, group] of Map.groupBy(layers, label)) {
    const r = group[0], w = what(r.part_class);
    if (!n.trim() || n === r.part_class || group.some(g => g.part_class !== r.part_class)) continue;
    const named = n === r.name, who = named ? `${n} ${w}` : `${w} under ${n}`;
    const p = g => g.props ?? {}, at = g => g.attrs ?? {};
    const id = same(group, g => idOf(p(g)));
    if (idsOk && id) add('texture', r, `Which texture id does the ${who} of the ${effect} effect use?`, `${n} texture ${id}`, [id]);
    // Layers that share a label but differ are asked about one by one, by their row in the settings sheet.
    else if (idsOk)
      for (const g of group.filter(g => idOf(p(g))).slice(0, 3))
        add('texture', g, `Which texture id does row #${g.id.split('#')[1]} of the ${effect} settings sheet, a ${w} ${named ? 'named' : 'under'} ${n}, use?`, `texture ${idOf(p(g))}`, [idOf(p(g))]);
    const widths = g => { const c = p(g).WidthScale; return Array.isArray(c) && c.every(k => typeof k[1] === 'number') ? c.map(k => k[1]).join(' ') : undefined; };
    const curve = same(group, widths);
    const peak = curve && curve.split(' ').find(v => v.replace(/^0\.?0*/, '').length >= 3);
    if (r.part_class === 'Trail' && peak) add('widthscale', r, `How does the width of the ${who} of the ${effect} effect change over its length?`, `${n} Width ${curve}`, [peak]);
    const count = same(group, g => at(g).EmitCount);
    if (Number.isInteger(count) && count > 0) add('emitcount', r, `How many particles does the ${who} of the ${effect} effect emit per burst?`, `${n} EmitCount ${count}`, [n, String(count)]);
    const delay = same(group, g => at(g).EmitDelay);
    if (plain(delay) && delay > 0) add('delay', r, `How long after the ${effect} effect starts does its ${who} fire?`, `${n} EmitDelay ${delay}`, [n, String(delay)]);
    const book = same(group, g => (p(g).FlipbookLayout && p(g).FlipbookLayout !== 'None' ? `${p(g).FlipbookLayout} ${p(g).FlipbookMode ?? 'Loop'}` : undefined));
    if (book) add('flipbook', r, `Which flipbook layout and mode does the ${who} of the ${effect} effect use?`, `${n} ${book}`, [n, book.split(' ')[0]]);
    const hs = same(group, g => hexes(p(g).Color).join(' ') || undefined);
    const cols = hs?.split(' ');
    if (cols && cols.length <= 2) add('color', r, `What colour is the ${who} in the ${effect} effect?`, `${n} #${cols.join(' #')}`, [n, cols[0]]);
    const width = same(group, g => (plain(p(g).Width0) && plain(p(g).Width1) ? `${p(g).Width0}/${p(g).Width1}` : undefined));
    if (r.part_class === 'Beam' && width) add('width', r, `How wide is the ${who} of the ${effect} effect at each end?`, `${n} Width ${width}`, [n, width]);
  }
  // The effect count first, then one of each kind in turn.
  return spread(Map.groupBy(out, c => c.fact).values(), PER);
}

const report = { pages: slugs.length, noFile: [], noLayers: [], exams: 0 };
const lines = [];
for (const slug of slugs) {
  const effect = (/^# (.+)$/m.exec(read(`${slug}.md`))?.[1]?.trim() ?? slug).replace(/^the /i, '');
  const src = [...new Set(sheetsOf(slug).flatMap(f => cited(read(f))))].filter(f => byFile.has(f));
  if (!src.length) { report.noFile.push(slug); continue; }
  const recipe = recipes[slug] ?? { prefixes: [''] };
  const layers = src.flatMap(f => byFile.get(f)).filter(r => LAYERS.has(r.part_class) && underRecipe(r, recipe));
  if (!layers.length) { report.noLayers.push(slug); continue; }
  for (const c of candidates(slug, effect, layers)) lines.push(JSON.stringify(c));
}
report.exams = lines.length;
fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(JSON.stringify({ ...report, noFile: report.noFile.length, noLayers: report.noLayers.length }));
