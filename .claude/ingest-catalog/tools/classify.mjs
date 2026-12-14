// Classify every Roblox file in the bundle from the classes Lune finds in it, next to the class its catalog rows give.
//   node classify.mjs <vault> <effect-list.tsv> > files.tsv
// Columns: file, rows class, file class, emitters+beams+trails, unique settings (from the effect list), scripts,
// mesh parts, highlights, post effects, keyframe sequences, weight. Weight sizes batches: unique settings plus 15 per script.
// Reads only.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [vault, listFile] = process.argv.slice(2);
const root = `${vault}/raw/refs/vfx-open-source-refs`;
const list = new Map(fs.readFileSync(listFile, 'utf8').split('\n').filter(Boolean).map(l => l.split('\t')).map(c => [c[0], c]));
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
// Every file but the bundle's own source.md; Lune reads only the Roblox ones, the rest keep their rows' class.
const files = walk(root).filter(f => !/[\\/]source\.md$/.test(f));
const SCRIPT = /^(Script|LocalScript|ModuleScript)$/, POST = /^(ColorCorrectionEffect|BloomEffect|BlurEffect|SunRaysEffect|DepthOfFieldEffect)$/;
const GUI = /^(ScreenGui|BillboardGui|SurfaceGui|Frame|ImageLabel|TextLabel)$/;

console.log(['file', 'rows_class', 'file_class', 'effects', 'unique', 'scripts', 'meshparts', 'highlights', 'post', 'kfs', 'weight'].join('\t'));
for (const f of files) {
  const rel = path.relative(root, f).replace(/\\/g, '/');
  let out = '';
  if (!/\.rbx(l|m|mx)$/i.test(f)) { const row = list.get(rel); console.log([rel, row?.[1] ?? '-', 'not roblox', 0, 0, 0, 0, 0, 0, 0, 0].join('\t')); continue; }
  try { out = execFileSync('lune', ['run', path.join(here, 'dump.luau'), f, 'count'], { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { out = 'ERROR'; }
  const n = {};
  for (const line of out.split('\n')) {
    const m = line.match(/^(\w+) (\d+)$/);
    if (m) n[m[1]] = +m[2];
  }
  const sum = re => Object.entries(n).filter(([k]) => re.test(k)).reduce((a, [, v]) => a + v, 0);
  const effects = sum(/^(ParticleEmitter|Beam|Trail)$/), scripts = sum(SCRIPT), mesh = sum(/^MeshPart$/), hl = sum(/^Highlight$/), post = sum(POST), kfs = sum(/^KeyframeSequence$/) || (n.Keyframe ? 1 : 0), gui = sum(GUI);
  const cls = out === 'ERROR' ? 'unreadable' : effects ? 'effect' : (mesh || hl || post) && scripts ? 'effect?' : kfs ? 'animation' : gui ? 'ui' : scripts ? 'code' : 'model';
  const row = list.get(rel);
  // Unique settings summed over containers, so a layer repeated in two containers counts twice.
  const unique = (row?.slice(4).join(' ').match(/\/(\d+)u/g) ?? []).reduce((a, s) => a + +s.slice(1, -1), 0);
  console.log([rel, row?.[1] ?? '-', cls, effects, unique, scripts, mesh, hl, post, kfs, unique + 15 * scripts].join('\t'));
}
