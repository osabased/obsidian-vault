// Stamps each effect page drawn from the reference bundle with how old its files are and what in them today's engine
// has replaced, so an agent reading the page doesn't take a dated build for current practice. The stamp is a marked
// block written from the catalog, the saved API reference and the saved particle beta announcement; rerun this after
// any of those changes.
//   node age.mjs <vault>            write the blocks
//   node age.mjs <vault> --check    exit 1 naming each page whose block is missing or differs from what would be written
//   --page <slug>,<slug>            only those pages
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import { BUNDLE, SHEET_PAGE, baseOf, rowsOf } from './common.mjs';

const args = process.argv.slice(2);
const VAULT = args[0];
if (!VAULT || VAULT.startsWith('--')) { console.error('usage: node age.mjs <vault> [--check] [--page <slug>,<slug>]'); process.exit(2); }
const CHECK = args.includes('--check');
const only = args.includes('--page') ? new Set(args[args.indexOf('--page') + 1].split(',')) : null;
const DIR = `${VAULT}/wiki/roblox-dev/vfx-effects`;
const BETA_PAGE = 'source-roblox-devforum-particle-detail-warp-beta';
const GLOBALS = ['raw/refs/creator-docs/reference--engine--globals--RobloxGlobals.md', 'raw/refs/creator-docs/reference--engine--globals--LuaGlobals.md'];
const START = '<!-- age:start -->';
const END = '<!-- age:end -->';
// The TL;DR prefers a section whose heading says key, so the age reaches a session that reads only the TL;DR.
const HEADING = '## Key caveats on age and build';

// The vault's own reading of what the API reference marks deprecated, from the vault given, not this checkout.
const { outdatedUses, catalogAges } = await import(pathToFileURL(`${VAULT}/tools/lib/catalog.mjs`).href);

// A name may hold a parenthesis ("name (1).rbxl"), so only the extension ends it.
const FILE = new RegExp(`${BUNDLE}/([^\\]#·\\n|]+?\\.rbx[lm]x?)\\b`, 'g');
const filesCited = text => [...new Set([...text.matchAll(FILE)].map(m => m[1]))].sort();

// Globals the saved reference tags Deprecated, with what it says to use instead.
const deprecatedGlobals = GLOBALS.filter(f => fs.existsSync(`${VAULT}/${f}`)).flatMap(f => fs.readFileSync(`${VAULT}/${f}`, 'utf8').split(/^## /m).slice(1)
  .filter(s => /^Tags:.*\bDeprecated\b/m.test(s))
  .map(s => ({ name: /^(\w+) \(function\)/.exec(s)?.[1], instead: /^Deprecated:[\s\S]*?`([\w.]+)\(?\)?`/m.exec(s)?.[1], doc: f }))
  .filter(g => g.name)
  .map(g => (g.instead === g.name ? { ...g, instead: undefined } : g)));
// A call, not a method, a field or a script's own function of that name.
const callOf = new RegExp(`(?<![\\w.:])(?<!function\\s+)(${deprecatedGlobals.map(g => g.name).join('|')})\\s*\\(`, 'g');

const code = src => src.replace(/--\[(=*)\[[\s\S]*?\]\1\]/g, '').replace(/--.*$/gm, '').replace(/\[(=*)\[[\s\S]*?\]\1\]/g, '""')
  .replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, '""');

// Each deprecated global a file's scripts call: how many calls, in how many scripts. Lune reads the file; nothing runs.
// Roblox's own player and character scripts, saved into a place along with the effect: their calls are not the author's.
const STOCK = /(^|\/)(PlayerModule|Animate|Health|RbxCharacterSounds|ChatScript|BubbleChat)(\/|$)/;

async function globalCalls(file) {
  if (!deprecatedGlobals.length) return [];
  let out;
  try { out = (await promisify(execFile)('lune', ['run', path.join(import.meta.dirname, 'dump.luau'), `${VAULT}/${BUNDLE}/${file}`, 'src', ''], { encoding: 'utf8', maxBuffer: 1 << 29 })).stdout; } catch { return null; }
  const calls = new Map();
  const parts = out.split(/^===== (.*) \(\w+\)$/m);
  for (let i = 1; i < parts.length; i += 2) {
    if (STOCK.test(parts[i])) continue;
    const name = parts[i].split('/').at(-1), src = code(parts[i + 1]);
    const seen = new Set();
    // A script that declares its own wait or spawn calls that, not the global.
    const own = new Set([...src.matchAll(/\blocal\s+(?:function\s+)?(\w+)/g)].map(m => m[1]));
    for (const m of src.matchAll(callOf)) {
      if (own.has(m[1])) continue;
      const x = calls.get(m[1]) ?? calls.set(m[1], { calls: 0, scripts: [] }).get(m[1]);
      x.calls++;
      if (!seen.has(m[1])) { seen.add(m[1]); x.scripts.push(name); }
    }
  }
  return [...calls].map(([name, x]) => ({ ...deprecatedGlobals.find(g => g.name === name), ...x })).sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name));
}

const numOf = r => +r.id.slice(r.id.lastIndexOf('#') + 1);
function ranges(ns) {
  const s = [...new Set(ns)].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j > i ? `#${s[i]}-#${s[j]}` : `#${s[i]}`);
    i = j;
  }
  return out.length > 6 ? `${out.slice(0, 6).join(', ')} and ${out.length - 6} more` : out.join(', ');
}

const ages = catalogAges();
const newerOf = file => ages.replaced.filter(x => x.file === `${BUNDLE}/${file}`).map(x => x.by);
const facts = new Map();
function factsOf(file, calls) {
  const rows = rowsOf(VAULT, file).filter(r => r.added);
  const uses = outdatedUses(rows);
  const deprecated = new Map();
  uses.forEach((u, i) => u.filter(s => /deprecated/.test(s)).forEach(s => (deprecated.get(s) ?? deprecated.set(s, []).get(s)).push(numOf(rows[i]))));
  const emitters = rows.filter(r => r.part_class === 'ParticleEmitter');
  const flipbook = emitters.filter(r => r.props?.FlipbookLayout && r.props.FlipbookLayout !== 'None');
  const x = { rows: rows.length, made: rows.find(r => r.made)?.made, added: rows[0]?.added, deprecated, calls, emitters: emitters.length, flipbook: flipbook.map(numOf), newer: newerOf(file) };
  return x;
}

const tick = s => `\`${s}\``;
const named = xs => { const u = [...new Set(xs)].sort(); return `${xs.length} script${xs.length > 1 ? 's' : ''} (${u.slice(0, 3).map(tick).join(', ')}${u.length > 3 ? ` and ${u.length - 3} more` : ''})`; };
const deprecatedLine = s => s.replace(/^makes (\w+), which is deprecated: use (\w+)$/, (_, a, b) => `makes ${tick(a)}, deprecated: use ${tick(b)}`)
  .replace(/^([\w.]+) is deprecated: use ([\w.]+)$/, (_, a, b) => `sets ${tick(a)}, deprecated: use ${tick(b)}`)
  .replace(/^([\w.]+) is deprecated$/, (_, a) => `sets ${tick(a)}, deprecated`);

function block(files) {
  const lines = [START, ''];
  const docs = new Set();
  for (const file of files) {
    const x = facts.get(file);
    if (!x.rows) { lines.push(`- **${tick(file)}**: no catalog rows, so its age and uses are unread.`); continue; }
    const dep = [...[...x.deprecated.keys()].map(s => tick(/(?:makes |^)([\w.]+)/.exec(s)[1])), ...(x.calls ?? []).map(g => tick(`${g.name}()`))];
    lines.push(`- **${tick(file)}**: ${x.made ? `last saved ${x.made}` : 'undated'}${dep.length ? `; uses deprecated ${dep.join(', ')}` : ''}${x.flipbook.length ? `; flipbooks on ${x.flipbook.length} of ${x.emitters} emitters` : ''}${x.calls === null ? '; its scripts could not be read' : ''}.`);
    lines.push(x.made ? `  - Last saved ${x.made}; in the vault since ${x.added}.` : `  - Undated: the file carries no save date, so how old its build is is unknown; in the vault since ${x.added}.`);
    for (const [s, ids] of x.deprecated) lines.push(`  - Deprecated: ${deprecatedLine(s)} (${ranges(ids)}).`);
    if (!x.calls) lines.push('  - Its scripts could not be read, so deprecated calls in them are unchecked.');
    for (const g of x.calls ?? []) {
      docs.add(g.doc);
      lines.push(`  - Deprecated: its scripts call ${tick(`${g.name}()`)} ${g.calls} time${g.calls > 1 ? 's' : ''} in ${named(g.scripts)}${g.instead ? `: use ${tick(`${g.instead}()`)}` : ''}.[^age-${GLOBALS.indexOf(g.doc) + 1}]`);
    }
    if (x.flipbook.length) lines.push(`  - Flipbooks: ${x.flipbook.length} of its ${x.emitters} emitters animate a flipbook sheet (${ranges(x.flipbook)}), what the Detail, Warp and AlphaErosion beta is for: [[${BETA_PAGE}]].`);
    for (const by of x.newer) lines.push(`  - A newer reference of the same kind (${by.kind}): ${tick(path.basename(by.file))}, ${by.made ? `last saved ${by.made}` : `undated, in the vault since ${by.added}`}.`);
  }
  lines.push('', `Generated by \`node .claude/ingest-catalog/tools/age.mjs\` from the catalog and the saved API reference; rerun it rather than edit. The settings on this page are what the file holds, not current practice.`, '');
  for (const d of GLOBALS.filter(d => docs.has(d))) lines.push(`[^age-${GLOBALS.indexOf(d) + 1}]: ${d}`);
  if (docs.size) lines.push('');
  lines.push(END);
  return lines.join('\n');
}

// The section goes before the page's first ## heading, so it is read before the build plan it qualifies.
function stamped(text, files) {
  const section = files ? `${HEADING}\n\n${block(files)}\n` : '';
  const at = text.indexOf(START);
  if (at >= 0) {
    const from = text.lastIndexOf(HEADING, at);
    const to = text.indexOf(END, at) + END.length;
    return files ? text.slice(0, from) + section.trimEnd() + text.slice(to) : text.slice(0, from) + text.slice(to).replace(/^\n+/, '');
  }
  if (!files) return text;
  const body = text.indexOf('\n---', 4) + 4;
  const first = text.slice(body).search(/^## /m);
  const pos = first < 0 ? text.length : body + first;
  return `${text.slice(0, pos)}${section}\n${text.slice(pos)}`;
}

// A sheet points to its effect page's section, so a session that lands on the sheet sees the warning too.
const POINTER = (base, files) => `${START}\nHow old ${files.map(tick).join(', ')} ${files.length > 1 ? 'are' : 'is'} and what in ${files.length > 1 ? 'them' : 'it'} is deprecated or flipbook-built: [[${base}#Key caveats on age and build]]. The settings below are what the file holds, not current practice.\n${END}`;
function pointed(text, pointer) {
  const at = text.indexOf(START);
  if (at >= 0) return text.slice(0, at) + pointer + text.slice(text.indexOf(END, at) + END.length);
  const tl = text.indexOf('<!-- tldr:end -->');
  const pos = tl >= 0 ? tl + '<!-- tldr:end -->'.length : text.indexOf('\n---', 4) + 4;
  return `${text.slice(0, pos)}\n\n${pointer}${text.slice(pos)}`;
}

// The files only the bundle's file lists cite have no effect page to carry their block, so one page lists them.
const AGES = 'reference-file-ages';
const LIST_POINTER = `${START}\nHow old each file is and what in it is deprecated or flipbook-built: its effect page's "Key caveats on age and build", or [[${AGES}]] for a file with no effect page.\n${END}`;
const PER_SECTION = 25;
function agesPage(files, old) {
  const created = /^created: (.+)$/m.exec(old ?? '')?.[1] ?? new Date().toISOString().slice(0, 10);
  const lines = files.map(file => block([file]).split('\n').find(l => l.startsWith('- **')));
  const out = ['---', 'type: page', 'domain: roblox-dev', 'kind: entity', 'topic: vfx-effects',
    "summary: 'How old each vfx-open-source-refs file with no effect page is, what in it is deprecated, and which of its emitters animate flipbooks.'",
    'author: agent', `created: ${created}`, `updated: ${/^updated: (.+)$/m.exec(old ?? '')?.[1] ?? created}`, '---', '',
    '# Age and build of the reference files with no effect page', '',
    `Generated by \`node .claude/ingest-catalog/tools/age.mjs\` from the catalog and the saved API reference; rerun it rather than edit. Each line is what the file holds, not current practice; flipbook emitters are what the Detail, Warp and AlphaErosion beta is for: [[source-roblox-devforum-particle-detail-warp-beta]]. What each file is: [[vfx-open-source-refs-files]], [[vfx-open-source-refs-files-2]].`, ''];
  for (let i = 0; i < lines.length; i += PER_SECTION) {
    const part = files.slice(i, i + PER_SECTION);
    out.push(`## Key caveats on age and build, ${part[0][0].toUpperCase()}–${part.at(-1)[0].toUpperCase()}`, '', ...lines.slice(i, i + PER_SECTION), '');
  }
  return out.join('\n');
}

const pages = fs.readdirSync(DIR).filter(f => f.endsWith('.md')).sort();
// A page citing more files than this lists the bundle rather than describing an effect, and gets no block (62 files
// made one page 52k characters); a block already on it is taken off.
const MAX_FILES = 3;
const cited = new Map(pages.filter(f => !SHEET_PAGE.test(f)).map(f => [f.slice(0, -3), filesCited(fs.readFileSync(`${DIR}/${f}`, 'utf8'))]));
const filesOf = new Map([...cited].filter(([, x]) => x.length && x.length <= MAX_FILES));
const lists = new Set([...cited].filter(([, x]) => x.length > MAX_FILES).map(([b]) => b));
const stampedFiles = new Set([...filesOf.values()].flat());
const listOnly = [...new Set([...lists].flatMap(b => cited.get(b)))].filter(x => !stampedFiles.has(x)).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
const wanted = [...new Set([...[...filesOf].filter(([b]) => !only || only.has(b)).flatMap(([, x]) => x), ...(only && !only.has(AGES) ? [] : listOnly)])];
const queue = [...wanted];
await Promise.all(Array.from({ length: 8 }, async () => { for (let file; (file = queue.shift()); ) facts.set(file, factsOf(file, await globalCalls(file))); }));
const stale = [];
let written = 0;
for (const f of pages) {
  const slug = f.slice(0, -3);
  const sheet = SHEET_PAGE.test(f);
  const base = sheet ? baseOf(f) : slug;
  const files = filesOf.get(base);
  const list = !sheet && lists.has(base);
  if ((!files && !list) || (only && !only.has(slug) && !only.has(base))) continue;
  const text = fs.readFileSync(`${DIR}/${f}`, 'utf8');
  const next = list ? pointed(text, LIST_POINTER) : sheet ? pointed(text, POINTER(base, files)) : stamped(text, files);
  if (next === text) continue;
  stale.push(slug);
  if (!CHECK) { fs.writeFileSync(`${DIR}/${f}`, next); written++; }
}
if (!only || only.has(AGES)) {
  const file = `${DIR}/${AGES}.md`;
  const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  const next = agesPage(listOnly, old);
  if (next !== old) { stale.push(AGES); if (!CHECK) { fs.writeFileSync(file, next); written++; } }
}
if (CHECK) {
  if (stale.length) { console.log(`${stale.length} page(s) without a current age block:\n${stale.map(s => `  ${s}`).join('\n')}`); process.exit(1); }
  console.log(`every page drawn from ${BUNDLE} carries a current age block`);
} else console.log(`wrote ${written} page(s)`);
