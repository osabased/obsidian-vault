// Regenerates the effect settings sheets (wiki/roblox-dev/vfx-effects/<slug>-layers*.md) from their files with sheet.mjs
// and layers.mjs, keeping each sheet's front matter and intro, and cuts them into pages as merge.mjs does.
// Usage: node regen.mjs <vault> [--recipes <file>] [--find] [--out <dir>] [--page <slug>,<slug>] [--tools <dir>]
//   A recipe holds the path prefixes a sheet was drawn from, and for a sheet that kept only some containers, which
//   (catalog/sheet-recipes.json by default; the catalog is drawn from the user's files, so it stays out of git).
//   Without --out, compares the regenerated sections with the pages and exits 1 when any differ. --find first looks for
//   the recipe of each sheet that has none, among the prefix sets its sections imply, and adds what reproduces the sheet.
//   With --out, writes the regenerated pages there; the vault is never written but for --find's recipes.
//   --tools runs another copy of sheet.mjs and layers.mjs, such as an older printer's, which took the vault from VAULT.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const VAULT = args[0];
const opt = k => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
if (!VAULT || VAULT.startsWith('--')) { console.error('usage: node regen.mjs <vault> [--recipes <file>] [--find] [--out <dir>] [--page <slug>,<slug>] [--tools <dir>]'); process.exit(2); }
const DIR = `${VAULT}/wiki/roblox-dev/vfx-effects`;
const RECIPES = opt('--recipes') ?? `${VAULT}/catalog/sheet-recipes.json`;
const recipes = fs.existsSync(RECIPES) ? JSON.parse(fs.readFileSync(RECIPES, 'utf8')) : {};
const OUT = opt('--out'), FIND = args.includes('--find');
const TOOLS = opt('--tools') ?? here;
const vaultArg = fs.readFileSync(path.join(TOOLS, 'sheet.mjs'), 'utf8').includes('process.env.VAULT') ? [] : [VAULT];
const env = { ...process.env, VAULT };
const PART = 36000;
const HEADING = /^## .+? layers: (.+?)(?: \(\d+ of \d+\))?$/m;

const pageNo = f => +(f.match(/-layers-(\d+)\.md$/)?.[1] ?? 1);
const baseOf = f => f.replace(/-layers(-\d+)?\.md$/, '');
const files = fs.readdirSync(DIR).filter(f => /-layers(-\d+)?\.md$/.test(f));
const slugs = [...new Set(files.map(baseOf))].filter(s => !opt('--page') || opt('--page').split(',').includes(s)).sort();

// merge.mjs's splitLayers: a page past PART characters is cut at its ## sections into <slug>-layers.md, -2.md, …
function splitLayers(name, text) {
  const m = /^(---\n[\s\S]*?\n---\n)([\s\S]*)$/.exec(text);
  if (!m || m[2].length <= PART) return [[name, text]];
  const slug = name.slice(0, -3);
  const [head, ...secs] = m[2].split(/\n(?=## )/);
  const parts = [[]];
  for (const s of secs) {
    if (parts.at(-1).length && parts.at(-1).join('\n').length + s.length > PART - head.length - 400) parts.push([]);
    parts.at(-1).push(s);
  }
  const names = parts.map((_, i) => (i ? `${slug}-${i + 1}` : slug));
  const title = (/^# (.*)$/m.exec(head) ?? [, slug])[1];
  return parts.map((secsOfPart, i) => {
    const front = i ? m[1].replace(/^summary: .*$/m, `summary: 'Part ${i + 1} of ${parts.length} of ${title}: ${secsOfPart.length} more containers, starting at [[${slug}]].'`)
      .replace(/^keywords: .*\n/m, '') : m[1];
    const intro = i ? `# ${title}, part ${i + 1}\n\nPart ${i + 1} of ${parts.length} of the sheet that starts at [[${slug}]].\n`
      : `${head.trimEnd()}\n\nThe sheet runs on over ${parts.length} pages: ${names.slice(1).map(n => `[[${n}]]`).join(', ')}.\n`;
    return [`${names[i]}.md`, `${front}${intro}\n${secsOfPart.join('\n').trimEnd()}\n`];
  });
}

// The prefix sets a sheet may have been drawn from: each section's heading is its container's path under one of them,
// and its first cited row names an instance whose path holds that container. Sets that explain every section, fewest
// first; none holds another's container (a run over both would print it twice) unless nested is set.
function prefixSets(sections, inst, nested) {
  const options = sections.map(s => {
    const where = HEADING.exec(s)?.[1];
    const x = inst.get(/^\| [^|]+ \| (#\d+)/m.exec(s)?.[1]);
    if (!where || !x) return [];
    const box = x.name && x.path.endsWith(`/${x.name}`) ? x.path.slice(0, -x.name.length - 1) : x.path.split('/').slice(0, -1).join('/');
    const out = new Set();
    if (where === '(top)') out.add(box);
    if (box === where) out.add('');
    if (box.endsWith(`/${where}`)) out.add(box.slice(0, -where.length - 1));
    if (box.split('/').at(-1) === where) out.add(box);
    return [...out];
  }).filter(o => o.length);
  const nests = (a, b) => a === b || a === '' || b === '' || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
  const sets = new Map();
  (function walk(k, chosen) {
    if (sets.size >= 40) return;
    while (k < options.length && options[k].some(o => chosen.includes(o))) k++;
    if (k === options.length) return void sets.set([...chosen].sort().join('\n'), chosen);
    for (const o of options[k]) if (!chosen.some(c => (nested ? c === o : nests(c, o)))) walk(k + 1, [...chosen, o]);
  })(0, []);
  return [...sets.values()].sort((a, b) => a.length - b.length);
}
const perms = a => (a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p])));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'regen-'));
let same = 0, found = 0;
const differ = [];
for (const slug of slugs) {
  const texts = files.filter(f => baseOf(f) === slug).sort((p, q) => pageNo(p) - pageNo(q)).map(p => fs.readFileSync(`${DIR}/${p}`, 'utf8').replace(/\r\n/g, '\n'));
  const old = texts.flatMap(t => t.replace(/^---\n[\s\S]*?\n---\n/, '').split(/\n(?=## )/).slice(1)).map(s => s.trimEnd());
  const effect = /^## (.+?) layers: /.exec(old[0] ?? '')?.[1];
  const tag = /\[\^(.+?)\d+\]:/.exec(old[0] ?? '')?.[1];
  const foot = /measured (\d{4}-\d\d-\d\d) · Lune read, read-only, of raw\/refs\/vfx-open-source-refs\/(.+?)\s*$/m.exec(old[0] ?? '');
  if (!effect || !tag || !foot) { differ.push([slug, `can't read its effect name, footnote tag or footnote from its first section`]); continue; }
  const file = foot[2];
  const pageLines = new Map();
  const linesOf = pre => pageLines.get(pre) ?? pageLines.set(pre, execFileSync('node', [path.join(TOOLS, 'sheet.mjs'), ...vaultArg, file, pre, '--page'], { encoding: 'utf8', maxBuffer: 1 << 29, env })).get(pre);
  // A sheet joins the --page lines of each prefix in one layers.mjs run. Nested prefixes print a container's own layers
  // from each run, which a sheet lists once; two rigs under sibling prefixes may hold the same layer, listed twice.
  const gen = ({ prefixes, only }) => {
    const nested = prefixes.some(a => prefixes.some(b => a !== b && (a === '' || b.startsWith(`${a}/`))));
    let where = null;
    const seen = new Set();
    const kept = prefixes.map(linesOf).join('').split('\n').filter(l => {
      const m = /^`(.+)`$/.exec(l);
      if (m) where = m[1];
      if (only && where !== null && !only.includes(where)) return false;
      return !nested || !l.startsWith('- ') || (!seen.has(`${where}\n${l}`) && seen.add(`${where}\n${l}`));
    });
    fs.writeFileSync(path.join(tmp, 'lines'), kept.join('\n'));
    const made = execFileSync('node', [path.join(TOOLS, 'layers.mjs'), path.join(tmp, 'lines'), effect, tag, file, foot[1]], { encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'inherit'] });
    return made.split(/\n(?=## )/).map(s => s.trimEnd());
  };
  const match = secs => secs.join('\n') === old.join('\n');
  let recipe = recipes[slug];
  if (!recipe && FIND) {
    const inst = new Map(execFileSync('node', [path.join(here, 'sheet.mjs'), VAULT, file, '', '--json'], { encoding: 'utf8', maxBuffer: 1 << 29 })
      .split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)).filter(x => x.id).map(x => [x.id, x]));
    const wheres = [...new Set(old.map(s => HEADING.exec(s)?.[1]).filter(Boolean))];
    const tries = [...prefixSets(old, inst, false).flatMap(perms).map(prefixes => ({ prefixes })),
      ...prefixSets(old, inst, true).flatMap(perms).map(prefixes => ({ prefixes, only: wheres }))].slice(0, 90);
    recipe = tries.find(r => match(gen(r)));
    if (recipe) { recipes[slug] = recipe; found++; }
  }
  if (!recipe) { differ.push([slug, 'no recipe (--find looks for one)']); continue; }
  const fresh = gen(recipe);
  if (!OUT) {
    if (match(fresh)) { same++; continue; }
    const i = fresh.findIndex((s, k) => s !== old[k]);
    const a = (old[i] ?? '').split('\n'), b = (fresh[i] ?? '').split('\n');
    const j = b.findIndex((l, k) => l !== a[k]);
    differ.push([slug, `section ${i + 1} of ${old.length} (now ${fresh.length}), line ${j + 1}:\n    page: ${(a[j] ?? '(none)').slice(0, 220)}\n    now:  ${(b[j] ?? '(none)').slice(0, 220)}`]);
    continue;
  }
  // The first page's front matter and intro, less the TL;DR block build.mjs writes and the line splitLayers adds.
  const m = /^(---\n[\s\S]*?\n---\n)([\s\S]*)$/.exec(texts[0]);
  const head = m[2].split(/\n(?=## )/)[0].replace(/<!-- tldr:start -->[\s\S]*?<!-- tldr:end -->\n*/, '').replace(/\n\nThe sheet runs on over \d+ pages: .*\n?/, '\n').trimEnd();
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, text] of splitLayers(`${slug}-layers.md`, `${m[1]}${head}\n\n${fresh.join('\n\n')}\n`)) fs.writeFileSync(path.join(OUT, name), text);
  same++;
}
fs.rmSync(tmp, { recursive: true, force: true });
if (found) fs.writeFileSync(RECIPES, JSON.stringify(recipes, null, 1) + '\n');
console.log(`${OUT ? `wrote ${same} sheets to ${OUT}` : `${same} of ${slugs.length} sheets regenerate identically`}${found ? `; found ${found} recipes` : ''}`);
for (const [slug, why] of differ) console.log(`  ${slug}: ${why}`);
if (differ.length) process.exit(1);
