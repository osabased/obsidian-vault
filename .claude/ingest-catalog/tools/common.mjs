// What the effect sheets are printed by (sheet.mjs), read back by (roundtrip.mjs) and cut into pages by (merge.mjs,
// regen.mjs), held once: the round trip measures the sheets only while both sides apply the same rules.
import fs from 'node:fs';

export const BUNDLE = 'raw/refs/vfx-open-source-refs';
export const EFFECT = new Set(['ParticleEmitter', 'Beam', 'Trail']);
export const PARTS = new Set(['Part', 'MeshPart', 'WedgePart', 'CornerWedgePart', 'UnionOperation', 'TrussPart']);
export const VISUAL = new Set([...PARTS, ...EFFECT, 'Attachment', 'PointLight', 'SpotLight', 'SurfaceLight', 'Sound', 'Decal', 'Texture', 'SpecialMesh',
  'Highlight', 'Fire', 'Smoke', 'Sparkles', 'BillboardGui', 'SurfaceGui', 'ImageLabel', 'Frame', 'TextLabel', 'UIGradient']);
export const SCRIPTS = new Set(['Script', 'LocalScript', 'ModuleScript']);
// Properties that don't change how a rebuilt effect looks or moves; on parts and attachments RESTATE's restate CFrame.
export const NOISE = /Surface(Input)?$|^FormFactor$|Param[AB]$|Velocity$|^CollisionGroup|^Sandboxed$|^Locked$|^RootPriority$|^PivotOffset$|^MaterialVariant$|^AudioCanCollide$|^EnableFluidForces$|^CanTouch$|^CanQuery$|^Massless$|^FlipbookIncompatible$|^FlipbookSize[XY]$/;
export const RESTATE = /^(Position|Orientation|Rotation|Axis|SecondaryAxis)$|^World/;
// Bookkeeping a plugin stamps on every instance (_lemonadeUniqueId on every instance of one file).
export const ATTR_NOISE = /^RBX|^OldId$|^recolorable$|^_lemonadeUniqueId$/;

// A bundle path a page cites. A name may hold a parenthesis ("name (1).rbxl"), so only the extension ends it.
export const FILE = new RegExp(`${BUNDLE}/([^\\]#·\\n|]+?\\.rbx[lm]x?)\\b`, 'g');
export const filesCited = text => [...new Set([...text.matchAll(FILE)].map(m => m[1]))].sort();
// A catalog row's number in its file, from its id ("<folder>/<file>#<n>").
export const numOf = r => +r.id.slice(r.id.lastIndexOf('#') + 1);

// The catalog rows of the files named. Rows from before rows were dated name their file bare, so its full path finds only
// the live ones. Lines are picked by their text before parsing, since the catalog runs to tens of MB.
export function rowsOf(vault, ...files) {
  const sources = new Set(files.map(f => `${BUNDLE}/${f}`));
  const marks = [...sources].map(s => `"source_file":${JSON.stringify(s)}`);
  return fs.readFileSync(`${vault}/catalog/ref.jsonl`, 'utf8').split('\n').filter(l => marks.some(m => l.includes(m))).map(l => JSON.parse(l)).filter(r => sources.has(r.source_file));
}

// Where an instance's values and its catalog row's differ, to 5 digits. References and CFrames are written differently by
// the two reads, so they aren't compared; both keep every attribute, so one the row has and the instance lacks differs.
const plain = v => typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && !v.startsWith('ref:')) || (Array.isArray(v) && v.every(e => typeof e === 'number' || Array.isArray(e)));
const norm5 = v => JSON.stringify(v, (k, n) => (typeof n === 'number' ? +n.toPrecision(5) : n));
export const disagreements = (x, row) => ['props', 'attrs'].flatMap(bag => Object.entries(row[bag] ?? {})
  .filter(([k, v]) => k !== 'Parent' && plain(v) && (plain(x[bag]?.[k]) || (bag === 'attrs' && x.attrs?.[k] === undefined)) && norm5(v) !== norm5(x[bag]?.[k]))
  .map(([k, v]) => `${k} ${norm5(x[bag]?.[k]) ?? 'unset'} where its catalog row has ${norm5(v)}`));

// The container a sheet lists an instance under, and its name there. A name may hold a slash ("Images/RealisticSmoke"),
// so the container is the path less the name, not its last segment; the prefix's own instance goes with its direct
// children, under the prefix's last segment.
export function placeOf(x, prefix) {
  const rel = x.path.slice(prefix.length).replace(/^\//, '');
  const own = rel === '' ? x.name : x.name && rel.endsWith(x.name) ? x.name : rel.split('/').at(-1);
  return { where: rel.slice(0, rel.length - own.length).replace(/\/$/, '') || prefix.split('/').at(-1) || '(top)', own, rel };
}

export const SHEET_PAGE = /-layers(-\d+)?\.md$/;
export const pageNo = f => +(f.match(/-layers-(\d+)\.md$/)?.[1] ?? 1);
export const baseOf = f => f.replace(SHEET_PAGE, '');

// A generated layers page can run past lint's maxPageChars (40,000), where lint stops checking its sections and an agent
// can't read it whole. Such a page is cut at its ## sections, each kept whole with its footnote, into <slug>.md and
// <slug>-2.md, <slug>-3.md…; the first part keeps the keywords and links the rest, the rest link back.
export function splitLayers(name, text) {
  const PART = 36000;
  const m = /^(---\n[\s\S]*?\n---\n)([\s\S]*)$/.exec(text);
  if (!name.endsWith('-layers.md') || !m || m[2].length <= PART) return [[name, text]];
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
