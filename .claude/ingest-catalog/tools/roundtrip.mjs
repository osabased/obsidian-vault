// Round trip of the effect settings sheets: reads every `*-layers*.md` page back into property values and compares them
// with a fresh read of the file its footnotes cite, so how much of a reference effect its pages hold is measured.
// Usage: node roundtrip.mjs <vault> [--min <share>] [--page <base slug>] [--thin] [--lost <n>] [--under a|b] [--attrs] [--show <Class.Prop>]
//                           [--mutate "<path>|[unset:]<prop or attr:name>"] [--recipes <file>] [--dir <dir>]
//   (a) the values the sheet alone gives back; (b) the sheet plus the catalog rows it cites, which roblox-vfx reads too.
//   --min fails (exit 1) when the --under share (default b) is under it, or a sheet gives a value or row the file lacks;
//   --thin drops every Size field first, to see the score fall.
//   --recipes takes each sheet's prefixes from regen.mjs's recipes file instead of voting one from its cited rows;
//   --dir scores the sheets in another folder (regen.mjs --out) against the same files.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const VAULT = args[0];
const opt = k => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
if (!VAULT) { console.error('usage: node roundtrip.mjs <vault> [--min <share>] [--page <base slug>] [--thin] [--lost <n>] [--recipes <file>] [--dir <dir>]'); process.exit(2); }
const BUNDLE = 'raw/refs/vfx-open-source-refs';
const DIR = opt('--dir') ?? `${VAULT}/wiki/roblox-dev/vfx-effects`;
const recipes = opt('--recipes') ? JSON.parse(fs.readFileSync(opt('--recipes'), 'utf8')) : {};

const PARTS = new Set(['Part', 'MeshPart', 'WedgePart', 'CornerWedgePart', 'UnionOperation', 'TrussPart']);
const VISUAL = new Set([...PARTS, 'ParticleEmitter', 'Beam', 'Trail', 'Attachment', 'PointLight', 'SpotLight', 'SurfaceLight', 'Sound', 'Decal', 'Texture',
  'SpecialMesh', 'Highlight', 'Fire', 'Smoke', 'Sparkles', 'BillboardGui', 'SurfaceGui', 'ImageLabel', 'Frame', 'TextLabel', 'UIGradient']);
const SCRIPTS = new Set(['Script', 'LocalScript', 'ModuleScript']);
// Properties that don't change how a rebuilt effect looks or moves.
const NOISE = /Surface(Input)?$|^FormFactor$|Param[AB]$|Velocity$|^CollisionGroup|^Sandboxed$|^Locked$|^RootPriority$|^PivotOffset$|^MaterialVariant$|^AudioCanCollide$|^EnableFluidForces$|^CanTouch$|^CanQuery$|^Massless$|^FlipbookIncompatible$|^FlipbookSize[XY]$/;
// On parts and attachments these restate CFrame.
const RESTATE = /^(Position|Orientation|Rotation|Axis|SecondaryAxis)$|^World/;

// ---- values
const close = (a, b, rel = 1e-3, abs = 2e-3) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));
const digits = s => String(s ?? '').match(/(\d+)\s*$/)?.[1] ?? '';
function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return close(a, b, 1e-4, 1e-6);
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (a && b && typeof a === 'object' && typeof b === 'object') return [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => same(a[k], b[k]));
  if (typeof a === 'string' && typeof b === 'string') {
    if (a.startsWith('ref:') && b.startsWith('ref:')) return a.split(/[.:/]/).at(-1) === b.split(/[.:/]/).at(-1);
    if (/asset|^\d+$/.test(a) && /asset|^\d+$/.test(b)) return digits(a) === digits(b);
  }
  return a === b;
}
const nums = s => String(s).split(' × ').map(Number);
const range = s => {
  s = String(s);
  if (s.startsWith('±')) return [-+s.slice(1), +s.slice(1)];
  const m = s.match(/^(-?[\d.]+(?:e-?\d+)?)-(-?[\d.]+(?:e-?\d+)?)$/);
  return m ? [+m[1], +m[2]] : [+s, +s];
};
const rangeOk = (v, s) => { const d = range(s); const o = [].concat(v); return close(o[0], d[0]) && close(o.at(-1), d[1]); };
// A sheet sequence: "a", "a±e", "a→b", "a→m@t→b", any number of "v±e@t" between the ends at times 0 and 1.
function seqOf(s) {
  const p = String(s).split('→').map((x, i, all) => {
    const [ve, t] = x.split('@');
    const [v, e = 0] = ve.split('±');
    return [i === 0 ? 0 : i === all.length - 1 ? 1 : +t, +v, +e];
  });
  if (p.length === 1) p.push([1, p[0][1], p[0][2]]);
  return { kp: p.map(([t, v]) => [t, v]), envs: p.map(([t, , e]) => [t, e]) };
}
const at = (kp, t) => {
  for (let i = 1; i < kp.length; i++) if (t <= kp[i][0]) { const [t0, v0] = kp[i - 1], [t1, v1] = kp[i]; return t1 === t0 ? v1 : v0 + ((v1 - v0) * (t - t0)) / (t1 - t0); }
  return kp.at(-1)[1];
};
const probes = kp => kp.flatMap(([t], i) => (i ? [t, (t + kp[i - 1][0]) / 2] : [t]));
// A sequence is given back when the sheet's curve stays within 2% of the value's scale at the original's keypoints and
// midpoints, and its envelope (the random spread) with it.
function seqOk(v, s) {
  if (!Array.isArray(v)) return { ok: same(v, +s) };
  const { kp, envs: env } = seqOf(s);
  const scale = Math.max(1, ...v.map(k => Math.abs(k[1])));
  const curve = probes(v).every(t => Math.abs(at(v, t) - at(kp, t)) <= 0.02 * scale);
  // A step (two keypoints at one time) has two spreads there: the sheet's keypoints at that time give both.
  const envOk = k => close(k[2] ?? 0, at(env, k[0]), 0.02, 0.02 * scale) || env.some(([t, e]) => t === k[0] && close(k[2] ?? 0, e, 0.02, 0.02 * scale));
  const envs = v.every(envOk);
  return { ok: curve && envs, why: !curve ? 'curve' : !envs ? 'envelope' : '' };
}
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
function colorsOk(v, s) {
  if (!Array.isArray(v)) return { ok: v === s };
  // A colour's time follows its @; an older sheet without them spaced its colours evenly.
  const cs = String(s).split('→');
  const kp = cs.map((c, i) => [cs.length === 1 ? 0 : i === cs.length - 1 ? 1 : c.includes('@') ? +c.split('@')[1] : i / (cs.length - 1), rgb(c.split('@')[0])]);
  if (kp.length === 1) kp.push([1, kp[0][1]]);
  const orig = v.map(([t, c]) => [t, rgb(c)]);
  const ch = i => ({ o: orig.map(([t, c]) => [t, c[i]]), d: kp.map(([t, c]) => [t, c[i]]) });
  const ok = [0, 1, 2].every(i => { const { o, d } = ch(i); return probes(o).every(t => Math.abs(at(o, t) - at(d, t)) <= 12); });
  return { ok, why: ok ? '' : 'times' };
}

// ---- what a sheet field gives back, per class: property -> (field value or undefined, the file's value) -> ok
const bool = s => s === 'true';
const absent = { Drag: '0', Accel: '[0,0,0]', RotSpeed: '0', Rot: '0', Squash: '0', ZOffset: '0', TimeScale: '1', VelInherit: '0', LockedToPart: 'false',
  Mesh: '', Transp: '0', LightInfluence: '0', Spread: '0', Shape: 'Box/Volume/Outward/1', Flipbook: 'None/Loop/1fps' };
const F = (fields, k) => fields.get(k) ?? absent[k];
const flip = s => { const [layout, mode, fps] = String(s).split('/'); return { layout, mode, fps: fps?.replace(/fps$/, '') }; };
const EMIT = {
  Enabled: (f, v) => bool(f.get('Enabled')) === v,
  Rate: (f, v) => close(+f.get('Rate'), v),
  Lifetime: (f, v) => rangeOk(v, f.get('Life')),
  Speed: (f, v) => (f.get('Speed')?.startsWith('still') ? Math.max(...v) < 0.05 : rangeOk(v, f.get('Speed')?.split(' ')[0])),
  EmissionDirection: (f, v) => (f.get('Speed')?.split(' ')[1] ?? (f.get('Speed') === 'still' ? 'Top' : undefined)) === v,
  SpreadAngle: (f, v) => rangeOk(v, F(f, 'Spread')),
  Size: (f, v) => seqOk(v, f.get('Size')),
  Transparency: (f, v) => seqOk(v, F(f, 'Transp')),
  Squash: (f, v) => seqOk(v, F(f, 'Squash')),
  Color: (f, v) => colorsOk(v, f.get('Color')),
  LightEmission: (f, v) => close(+f.get('LightEmission'), v),
  Brightness: (f, v) => close(+f.get('Brightness'), v),
  LightInfluence: (f, v) => close(+F(f, 'LightInfluence'), v),
  Orientation: (f, v) => f.get('Orientation') === v,
  Rotation: (f, v) => rangeOk(v, F(f, 'Rot')),
  RotSpeed: (f, v) => rangeOk(v, F(f, 'RotSpeed')),
  Drag: (f, v) => close(+F(f, 'Drag'), v),
  Acceleration: (f, v) => same(JSON.parse(F(f, 'Accel')), v.map(n => +(+n).toPrecision(4))),
  Shape: (f, v) => F(f, 'Shape').split('/')[0] === v,
  ShapeStyle: (f, v) => F(f, 'Shape').split('/')[1] === v,
  ShapeInOut: (f, v) => F(f, 'Shape').split('/')[2] === v,
  ShapePartial: (f, v) => close(+F(f, 'Shape').split('/')[3], v),
  FlipbookLayout: (f, v) => flip(F(f, 'Flipbook')).layout === v,
  FlipbookMode: (f, v, p) => p.FlipbookLayout === 'None' || flip(F(f, 'Flipbook')).mode === v,
  FlipbookFramerate: (f, v, p) => p.FlipbookLayout === 'None' || p.FlipbookMode === 'OneShot' || rangeOk(v, flip(F(f, 'Flipbook')).fps),
  ZOffset: (f, v) => close(+F(f, 'ZOffset'), v),
  LockedToPart: (f, v) => bool(F(f, 'LockedToPart')) === v,
  TimeScale: (f, v) => close(+F(f, 'TimeScale'), v),
  VelocityInheritance: (f, v) => close(+F(f, 'VelInherit'), v),
};
const pair = (s, i) => +String(s).split('/')[i];
const BEAM = {
  Enabled: EMIT.Enabled, Color: EMIT.Color, LightEmission: EMIT.LightEmission, Brightness: EMIT.Brightness, Transparency: EMIT.Transparency,
  Width0: (f, v) => close(pair(f.get('Width'), 0), v), Width1: (f, v) => close(pair(f.get('Width'), 1), v),
  CurveSize0: (f, v) => close(pair(f.get('Curve'), 0), v), CurveSize1: (f, v) => close(pair(f.get('Curve'), 1), v),
  TextureMode: (f, v) => f.get('Tex')?.split(' ')[0] === v,
  TextureLength: (f, v) => close(+f.get('Tex')?.split(' ')[2], v), TextureSpeed: (f, v) => close(+f.get('Tex')?.split(' ')[4], v),
  FaceCamera: (f, v) => bool(f.get('FaceCam')) === v, Segments: (f, v) => +f.get('Segments') === v,
};
const TRAIL = {
  Enabled: EMIT.Enabled, Color: EMIT.Color, LightEmission: EMIT.LightEmission, Brightness: EMIT.Brightness, Transparency: EMIT.Transparency,
  Lifetime: (f, v) => close(+f.get('Life'), v), WidthScale: (f, v) => seqOk(v, f.get('Width')), FaceCamera: BEAM.FaceCamera,
};
const xyzOk = (s, v) => { const d = nums(s ?? '0 × 0 × 0'); return v.every((n, i) => close(n, d[i] ?? 0)); };
const cf = (f, v) => xyzOk(f.get('Pos'), v.pos) && xyzOk(F(f, 'Rot') === '0' ? undefined : f.get('Rot'), v.rot_deg);
const PART = {
  CFrame: cf, Size: (f, v) => xyzOk(f.get('Size'), v), Color: (f, v) => f.get('Color') === v, Material: (f, v) => f.get('Material') === v,
  Transparency: (f, v) => close(+F(f, 'Transp'), v), MeshContent: (f, v) => digits(F(f, 'Mesh')) === digits(v), MeshId: (f, v) => digits(F(f, 'Mesh')) === digits(v),
};
const GIVEN = {
  ParticleEmitter: EMIT, Beam: BEAM, Trail: TRAIL, Attachment: { CFrame: cf },
  SpecialMesh: { MeshType: (f, v) => f.get('Type') === v, MeshId: PART.MeshId, MeshContent: PART.MeshId, Scale: (f, v) => xyzOk(f.get('Scale'), v) },
  Decal: { Face: (f, v) => f.get('Face') === v, Color3: PART.Color, Transparency: PART.Transparency },
  Sound: { SoundId: (f, v) => digits(f.get('Sound')) === digits(v), Volume: (f, v) => close(+f.get('Volume'), v),
    PlaybackSpeed: (f, v) => close(+f.get('PlaybackSpeed'), v), Looped: (f, v) => bool(f.get('Looped')) === v },
};
for (const c of ['Part', 'MeshPart', 'WedgePart', 'UnionOperation']) GIVEN[c] = PART;
GIVEN.Texture = GIVEN.Decal;
for (const c of ['PointLight', 'SpotLight', 'SurfaceLight']) GIVEN[c] = { Enabled: EMIT.Enabled, Color: PART.Color, Brightness: EMIT.Brightness,
  Range: (f, v) => close(+f.get('Range'), v), Angle: (f, v) => close(+f.get('Angle'), v) };
const TEX = new Set(['TextureContent', 'Texture', 'ColorMapContent']);

// An attribute as the sheet prints it: numbers and vectors joined by /, a binary curve by its float32s, text as is.
// _lemonadeUniqueId is a plugin's stamp on every instance of one file.
const ATTR_NOISE = /^RBX|^OldId$|^recolorable$|^_lemonadeUniqueId$/;
const listOk = (shown, want) => {
  const got = String(shown).split('/');
  return got.length === want.length && want.every((w, i) => (typeof w === 'number' ? close(+got[i], w) : same(got[i], w)));
};
// A value the sheet prints under its own name: a number, true or false, text (JSON-quoted when it holds , ; or |), an
// instance by its name, an asset by its id, numbers joined by /, a binary curve by its float32s, or a sequence.
function valueOk(shown, v) {
  if (shown === undefined) return false;
  if (String(shown).startsWith('"')) try { shown = JSON.parse(shown); } catch { return false; }
  if (v?.f32) return listOk(shown, v.f32);
  if (v?.hex !== undefined) return shown === `0x${v.hex}`;
  if (Array.isArray(v) && Array.isArray(v[0])) return (typeof v[0][1] === 'string' ? colorsOk(v, shown) : seqOk(v, shown)).ok;
  if (Array.isArray(v)) return listOk(shown, v);
  if (typeof v === 'number') return close(+shown, v);
  if (typeof v === 'boolean') return String(shown) === String(v);
  if (typeof v === 'string' && v.startsWith('ref:')) return v.split(/[.:/]/).at(-1) === String(shown);
  if (typeof v === 'string') return same(String(shown), v);
  return String(shown) === JSON.stringify(v);
}

// ---- pages
function readSheets() {
  const bases = new Map();
    // In page order: name-layers.md, then name-layers-2.md, since "as #n" rows point back across pages.
  const pageNo = f => +(f.match(/-layers-(\d+)\.md$/)?.[1] ?? 1);
  for (const f of fs.readdirSync(DIR).filter(f => /-layers(-\d+)?\.md$/.test(f)).sort((p, q) => p.replace(/-layers(-\d+)?\.md$/, '').localeCompare(q.replace(/-layers(-\d+)?\.md$/, '')) || pageNo(p) - pageNo(q))) {
    const base = f.replace(/-layers(-\d+)?\.md$/, '');
    if (opt('--page') && base !== opt('--page')) continue;
    const text = fs.readFileSync(`${DIR}/${f}`, 'utf8');
    const file = text.match(/of raw\/refs\/vfx-open-source-refs\/(.+?)\s*$/m)?.[1];
    if (!file) continue;
    const b = bases.get(base) ?? { file, rows: [] };
    bases.set(base, b);
    let where = null;
    for (const line of text.split('\n')) {
      const h = line.match(/^## .+? layers: (.+?)(?: \(\d+ of \d+\))?$/);
      if (h) { where = h[1]; continue; }
      const m = where && line.match(/^\| (.+?) \| (.*?) \| (.*?) \| (.*?) \|$/);
      if (!m || m[1] === 'Layer' || /^-+$/.test(m[1])) continue;
      const l = m[1].trim().match(/^(.*?)(?: \(([A-Za-z]\w*)\))?\s*(?:×(\d+))?$/);
      const [settings, attrText = ''] = m[3].split('; ');
      const ids = [...m[2].matchAll(/#(\d+)(?:-#(\d+))?/g)].flatMap(([, p, q]) => Array.from({ length: q ? +q - +p + 1 : 1 }, (_, i) => `#${+p + i}`));
      b.rows.push({ where, name: /^".*"$/.test(l[1]) ? JSON.parse(l[1]) : l[1], cls: l[2] ?? 'ParticleEmitter', ids, span: m[2].includes('…'), copies: +(l[3] ?? 1), settings, attrText, tex: m[4].trim() });
    }
  }
  // "as #19 except …" takes row #19 of that name and class in its container ("as above": the first such row) and changes
  // what it lists. Two prefixes' containers of one name share a heading, so the first row there may be another's.
  const unq = k => (k.startsWith('"') ? JSON.parse(k) : k);
  const split = s => (s ? s.split(', ').map(x => [unq(x.split(' ')[0]), x.slice(x.indexOf(' ') + 1)]) : []);
  for (const b of bases.values()) {
    const first = new Map(), byId = new Map();
    for (const r of b.rows) {
      const k = `${r.where}|${r.cls}|${r.name}`;
      const as = r.settings.match(/^as (#\d+|above) except (.*)$/)?.slice(1);
      const base = as && (byId.get(`${k}|${as[0]}`) ?? first.get(k));
      if (as && base) {
        r.fields = new Map(base.fields);
        if (as[1] !== 'the texture') for (const [key, v] of split(as[1])) (v === 'default' ? r.fields.delete(key) : r.fields.set(key, v));
      } else r.fields = new Map(split(r.settings).filter(([, v]) => v !== 'default'));
      if (as && !base) r.orphan = true;
      if (!first.has(k)) first.set(k, r);
      for (const id of r.ids) byId.set(`${k}|${id}`, r);
      r.attrs = new Map(split(r.attrText));
      if (args.includes('--thin')) r.fields.delete('Size');
    }
  }
  return bases;
}

// ---- the file's own values, the catalog rows and new-instance defaults
const dumps = new Map();
function instancesOf(file) {
  if (!dumps.has(file)) {
    // Cached in the temp folder, keyed by the file, the catalog and the two readers, since a full read takes Lune ~2 minutes.
    const stamp = [`${VAULT}/${BUNDLE}/${file}`, `${VAULT}/catalog/ref.jsonl`, path.join(here, 'sheet.mjs'), path.join(here, 'dump.luau')].map(p => { const s = fs.statSync(p); return `${s.size}-${s.mtimeMs}`; }).join('_');
    const cache = path.join(os.tmpdir(), 'roundtrip-cache', `${file.replace(/[^\w.-]/g, '_')}.${createHash('sha1').update(stamp).digest('hex').slice(0, 12)}.jsonl`);
    let out;
    if (fs.existsSync(cache)) out = fs.readFileSync(cache, 'utf8');
    else {
      out = execFileSync('node', [path.join(here, 'sheet.mjs'), VAULT, file, '', '--json'], { encoding: 'utf8', maxBuffer: 1 << 30 });
      fs.mkdirSync(path.dirname(cache), { recursive: true });
      fs.writeFileSync(cache, out);
    }
    dumps.set(file, out.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)));
  }
  return dumps.get(file);
}
const catalog = fs.readFileSync(`${VAULT}/catalog/ref.jsonl`, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));
const dated = new Set(catalog.filter(r => r.added).map(r => path.posix.basename(r.source_file)));
const rowById = new Map(catalog.filter(r => r.added || !dated.has(r.source_file)).map(r => [r.id, r]));

function placeOf(x, prefix) {
  const rel = x.path.slice(prefix.length).replace(/^\//, '');
  const own = rel === '' ? x.name : x.name && rel.endsWith(x.name) ? x.name : rel.split('/').at(-1);
  return { where: rel.slice(0, rel.length - own.length).replace(/\/$/, '') || prefix.split('/').at(-1) || '(top)', own, rel };
}
// The container the sheet was drawn from: the ancestor of its cited parts that puts each where the sheet puts it.
function prefixOf(b, inst) {
  const byId = new Map(inst.filter(x => x.id).map(x => [x.id, x]));
  const votes = new Map();
  for (const r of b.rows) for (const id of r.ids) {
    const x = byId.get(id);
    if (!x) continue;
    const segs = x.path.split('/');
    for (let i = 0; i < segs.length; i++) {
      const p = segs.slice(0, i).join('/');
      if (placeOf(x, p).where === r.where) votes.set(p, (votes.get(p) ?? 0) + 1);
    }
  }
  return [...votes].sort((a, c) => c[1] - a[1] || c[0].length - a[0].length)[0]?.[0];
}

const bases = readSheets();
const instances = [...new Set([...bases.values()].map(b => b.file))].flatMap(f => instancesOf(f));
const classes = [...new Set(instances.map(x => x.class).filter(c => VISUAL.has(c)))];
const anyFile = `${VAULT}/${BUNDLE}/${[...bases.values()][0].file}`;
const defaults = JSON.parse(execFileSync('lune', ['run', path.join(here, 'dump.luau'), anyFile, 'defaults', classes.join(',')], { encoding: 'utf8' }));

const tally = new Map();
const examples = [];
const count = (key, a, b, why, page, eg) => {
  if (opt('--show') === key && !a && examples.length < 12) examples.push({ page, ...eg });
  const t = tally.get(key) ?? { n: 0, a: 0, b: 0, whys: { a: {}, b: {} }, eg: { a: page, b: page } };
  t.n++; t.a += a; t.b += b;
  for (const v of ['a', 'b']) if (!(v === 'a' ? a : b)) { const w = (v === 'b' && why.row) || why.sheet || '-'; t.whys[v][w] = (t.whys[v][w] ?? 0) + 1; t.eg[v] = page; }
  tally.set(key, t);
};
// A value left at its default isn't scored, but a sheet that gives one anyway (an "as #n except" row that leaves out
// "Key default", say) misleads its reader, so each such claim is checked: claimed when the sheet holds a field the
// property's check reads.
const defaultClaims = { n: 0, wrong: [] };
function claimOf(x, r, k, v, check) {
  if (TEX.has(k)) return { claimed: !!digits(r.tex), ok: digits(r.tex) === digits(v) };
  if (!check) return { claimed: r.fields.has(k), ok: r.fields.has(k) && valueOk(r.fields.get(k), v) };
  const read = new Set();
  const res = check({ get: q => (read.add(q), r.fields.get(q)), has: q => (read.add(q), r.fields.has(q)) }, v, x.props ?? {});
  return { claimed: [...read].some(q => r.fields.has(q)), ok: typeof res === 'object' ? res.ok : !!res };
}
function checkDefault(x, r, k, v, check) {
  const { claimed, ok } = claimOf(x, r, k, v, check);
  if (!claimed) return;
  defaultClaims.n++;
  if (!ok) defaultClaims.wrong.push(`${x.path} ${x.class}.${k}: file ${JSON.stringify(v)?.slice(0, 60)}, sheet ${[...r.fields].map(([p, q]) => `${p} ${q}`).join(', ').slice(0, 160)}`);
}
const perBase = [];
const otherAttrs = new Map();
const skipped = { scripts: 0, scriptBytes: 0, other: new Map() };
for (const [base, b] of bases) {
  const inst = instancesOf(b.file);
  const recipe = recipes[base];
  const prefix = recipe?.prefixes[0] ?? prefixOf(b, inst);
  const pres = recipe?.prefixes ?? [prefix];
  if (prefix === undefined) { perBase.push({ base, note: 'no cited row found in the file' }); continue; }
  if (opt('--mutate')) {
    // A change the sheet must not hide: a number far off, a flipped flag, other text, a curve's middle keypoint moved 10% of its scale,
    // or with "unset:" a property dropped, as if the file left it at its default.
    const [mp, mk1] = opt('--mutate').split('|');
    const drop = mk1.startsWith('unset:'), mk0 = mk1.replace(/^unset:/, '');
    const bag = mk0.startsWith('attr:') ? 'attrs' : 'props', mk = mk0.replace(/^attr:/, '');
    const mid = v => Math.floor(v.length / 2);
    const off = v => (typeof v === 'number' ? v + 12345 : typeof v === 'boolean' ? !v : v?.f32 ? { ...v, f32: v.f32.map((n, i) => (i === 1 ? n + 0.5 : n)) }
      : Array.isArray(v) && Array.isArray(v[0]) ? v.map((k, i) => (i !== mid(v) ? k : typeof k[1] === 'string' ? [k[0], k[1] === '#000000' ? '#ffffff' : '#000000', ...k.slice(2)]
        : [k[0], k[1] + 0.1 * Math.max(1, ...v.map(q => Math.abs(q[1]))), ...k.slice(2)]))
        : Array.isArray(v) ? v.map((n, i) => (i === 0 && typeof n === 'number' ? n + 1 : n)) : 'mutated');
    const x = inst.find(i => i.path === mp && i[bag] && mk in i[bag]);
    if (x) { x[bag] = { ...x[bag], [mk]: off(x[bag][mk]) }; if (drop) delete x[bag][mk]; console.log(`mutated ${mp} ${mk1}`); }
  }
  const wheres = new Set(b.rows.map(r => r.where));
  const under = (x, p) => p === '' || x.path === p || x.path.startsWith(`${p}/`);
  // Under several prefixes, an instance sits where the sheet puts it under one of them, else under the deepest.
  const placeIn = x => { const ps = pres.filter(p => under(x, p)); const places = ps.map(p => placeOf(x, p)); return places.find(pl => wheres.has(pl.where)) ?? places.sort((p, q) => q.where.length - p.where.length).at(-1); };
  const universe = inst.filter(x => pres.some(p => under(x, p)) && (!recipe?.only || recipe.only.includes(placeIn(x).where)));
  let n = 0, ga = 0, gb = 0;
  for (const x of universe) {
    if (SCRIPTS.has(x.class)) { skipped.scripts++; skipped.scriptBytes += x.source_bytes ?? 0; continue; }
    const attrs = Object.entries(x.attrs ?? {}).filter(([k]) => !ATTR_NOISE.test(k));
    // Containers and other classes count for the attributes they carry, which effect players read as settings.
    if (!VISUAL.has(x.class) && !attrs.length) { skipped.other.set(x.class, (skipped.other.get(x.class) ?? 0) + 1); continue; }
    const { where, own, rel } = placeIn(x);
    const cands = b.rows.filter(r => r.where === where && r.name === own && r.cls === x.class);
    const num = id => +id.slice(1);
    // Rows without ids (parts, attachments) that share a name are told apart by their values, as a reader would: a value
    // the row gets right counts for it, one it gets wrong against it.
    const d = defaults[x.class] ?? {};
    // A property the file leaves unset is at its default, and a sheet field that gives it (under its own name or the
    // sheet's, such as Transp for Transparency) claims a value for it all the same.
    const unset = Object.keys(d).filter(k => !(k in (x.props ?? {})) && !NOISE.test(k)).map(k => [k, d[k]]);
    const fit = c => [...Object.entries(x.props ?? {}), ...unset].reduce((s, [k, v]) => {
      const { claimed, ok } = claimOf(x, c, k, v, (GIVEN[x.class] ?? {})[k]);
      return s + (claimed ? (ok ? 1 : -1) : 0);
    }, 0) + [...c.attrs].reduce((s, [k, shown]) => s + (k in (x.attrs ?? {}) && valueOk(shown, x.attrs[k]) ? 1 : -1), 0);
    const covers = c => !!x.id && (c.ids.includes(x.id) || (c.span && num(x.id) >= num(c.ids[0]) && num(x.id) <= num(c.ids.at(-1))));
    // Equal fits go to the row with copies left, so identical rows (two rigs' joints under one heading) take one instance each.
    const left = c => ((c.used ?? 0) < (c.ids.length || c.copies) ? 1 : 0);
    const best = list => list.map(c => [c, fit(c), left(c)]).sort((p, q) => q[1] - p[1] || q[2] - p[2])[0]?.[0];
    const r = best(cands.filter(covers)) ?? best(cands);
    const cited = r && covers(r);
    if (r) r.used = (r.used ?? 0) + 1;
    if (r?.span) { r.matched ??= new Set(); if (x.id) r.matched.add(num(x.id)); }
    // A copy inside an id span can't be told from the others, so a reader takes the span's first row for it.
    const rowId = cited && (r.ids.includes(x.id) ? x.id : r.ids[0]);
    const row = rowId ? rowById.get(`vfx-open-source-refs/${b.file}#${rowId.slice(1)}`) : undefined;
    const isContainer = [...wheres].some(w => w === rel || w.startsWith(`${rel}/`)) || rel === '';
    const tick = (key, a, bb, sheet, row, v) => { count(key, a ? 1 : 0, a || bb ? 1 : 0, { sheet, row }, base, { path: x.path, value: JSON.stringify(v)?.slice(0, 160), sheet: r ? `${[...r.fields].map(([p, q]) => `${p} ${q}`).join(', ')}; ${[...r.attrs].map(([p, q]) => `${p} ${q}`).join(', ')}`.slice(0, 300) : '(no row)' }); n++; ga += a ? 1 : 0; gb += a || bb ? 1 : 0; };
    if (VISUAL.has(x.class)) tick(`${x.class}.(exists)`, !!r || isContainer, !!row);
    const given = GIVEN[x.class] ?? {};
    for (const [k, v] of VISUAL.has(x.class) ? [...Object.entries(x.props ?? {}), ...(r ? unset : [])] : []) {
      if (NOISE.test(k) || ((PARTS.has(x.class) || x.class === 'Attachment') && RESTATE.test(k))) continue;
      if (k in d && same(v, d[k])) { if (r) checkDefault(x, r, k, v, given[k]); continue; }
      let a = false, why = r ? 'not on sheet' : 'layer not on sheet';
      if (r && TEX.has(k)) { a = digits(r.tex) === digits(v); why = 'texture'; }
      else if (r && given[k]) { const res = given[k](r.fields, v, x.props); a = typeof res === 'object' ? res.ok : !!res; why = res?.why || 'value'; }
      else if (r && r.fields.has(k)) { a = valueOk(r.fields.get(k), v); why = 'value'; }
      const rowHas = row && k in (row.props ?? {});
      tick(`${x.class}.${k}`, a, rowHas && same(row.props[k], v), why, rowHas && 'row differs', v);
    }
    for (const [k, v] of attrs) {
      const shown = r?.attrs.get(k);
      // The sheet leaves out timing attributes at 0, all but EmitCount.
      const a = shown !== undefined ? valueOk(shown, v) : !!r && v === 0 && k !== 'EmitCount' && /^Emit|Duration$|^TimeScale_/.test(k);
      const rowWhy = !row ? (cited ? 'cited row missing' : 'no cited row') : !(k in (row.attrs ?? {})) ? 'row lacks key' : 'row value differs';
      const named = /^Emit|Duration$|^TimeScale_/.test(k);
      if (!named) { const o = otherAttrs.get(k) ?? { n: 0, classes: new Set(), files: new Set() }; o.n++; o.classes.add(x.class); o.files.add(b.file); otherAttrs.set(k, o); }
      tick(`${x.class}.attr:${named ? k : '(other)'}`, a, !!row && same(row.attrs?.[k], v), r ? 'attr not on sheet' : 'layer not on sheet', rowWhy, v);
    }
  }
  perBase.push({ base, prefix, pres, n, a: ga / n, b: gb / n });
}

let N = 0, A = 0, B = 0;
for (const t of tally.values()) { N += t.n; A += t.a; B += t.b; }
const pct = x => `${(100 * x).toFixed(1)}%`;
console.log(`${bases.size} effect pages, ${new Set([...bases.values()].map(b => b.file)).size} files; ${N} values of visual instances`);
console.log(`(a) sheet alone: ${A} (${pct(A / N)})   (b) sheet + cited rows: ${B} (${pct(B / N)})`);
console.log(`not scored: ${skipped.scripts} scripts (${skipped.scriptBytes} bytes, the sheet gives their size), other instances: ${[...skipped.other].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([c, k]) => `${c} ${k}`).join(', ')}`);
console.log(`\nlost under (${opt("--under") ?? "b"}), by property (count of ${N}; why):`);
const under = opt("--under") ?? "b";
const lost = [...tally].map(([k, t]) => [k, t.n - t[under], t]).filter(([, l]) => l > 0).sort((x, y) => y[1] - x[1]);
for (const [k, l, t] of lost.slice(0, +(opt('--lost') ?? 30))) console.log(`  ${String(l).padStart(5)}  ${k}  (${Object.entries(t.whys[under]).map(([w, c]) => `${w} ${c}`).join(', ')}; e.g. ${t.eg[under]})`);
console.log('\nlowest pages under (b):');
for (const p of perBase.filter(p => p.n).sort((x, y) => x.b - y.b).slice(0, 8)) console.log(`  ${pct(p.b)}  ${p.base}  (a ${pct(p.a)}, ${p.n} values, under "${p.pres.join(" + ")}")`);
for (const p of perBase.filter(p => p.note)) console.log(`  skipped ${p.base}: ${p.note}`);
if (args.includes('--attrs')) {
  console.log('\nattributes outside the timing set (count, classes, files):');
  for (const [k, o] of [...otherAttrs].sort((p, q) => q[1].n - p[1].n).slice(0, 40)) console.log(`  ${String(o.n).padStart(5)}  ${k}  ${[...o.classes].join('/')}  in ${o.files.size} files`);
}
const orphans = [...bases.values()].flatMap(b => b.rows.filter(r => r.orphan));
console.log(`\n"as #n" rows with no earlier row to read from: ${orphans.length}${orphans.length ? ` (e.g. ${orphans[0].name} ${orphans[0].ids[0] ?? ''})` : ''}`);
const spans = [...bases.values()].flatMap(b => b.rows.filter(r => r.span));
const holey = spans.filter(r => r.matched && r.matched.size < +r.ids.at(-1).slice(1) - +r.ids[0].slice(1) + 1);
console.log(`\nid spans: ${spans.length}, of which ${holey.length} cover ids of other rows (e.g. ${holey.slice(0, 3).map(r => `${r.name} ${r.ids.join('…')} holds ${r.matched.size}`).join('; ')})`);
for (const e of examples) console.log(`\n${e.page}  ${e.path}\n  value: ${e.value}\n  sheet: ${e.sheet}`);
if (opt('--prefixes')) fs.writeFileSync(opt('--prefixes'), JSON.stringify(Object.fromEntries(perBase.filter(p => p.prefix !== undefined).map(p => [p.base, { file: bases.get(p.base).file, prefix: p.prefix }])), null, 1));
// The other way round: a row no instance reads as its own, or an id-less row of ×n copies read by some other number of
// instances, describes a layer the file doesn't have.
for (const [base, b] of bases) for (const r of b.rows) {
  if (!r.used) defaultClaims.wrong.push(`${base}: row ${r.where} / ${r.name} (${r.cls}) ${r.ids.join(',')} matches no instance`);
  else if (!r.ids.length && r.used !== r.copies) defaultClaims.wrong.push(`${base}: row ${r.where} / ${r.name} (${r.cls}) ×${r.copies} matches ${r.used} instances`);
}
// A row's id sends its reader to a catalog row, so the row must be the same instance's: one whose values disagree with
// the instance's (a reference and a CFrame are written differently by the two reads, so they aren't compared) is another
// layer's. The ids come from sheet.mjs's join, which checks the same, so this catches a join that stops checking.
const plain = v => typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && !v.startsWith('ref:')) || (Array.isArray(v) && v.every(e => typeof e === 'number' || Array.isArray(e)));
const norm5 = v => JSON.stringify(v, (k, x) => (typeof x === 'number' ? +x.toPrecision(5) : x));
for (const f of new Set([...bases.values()].map(b => b.file))) for (const x of instancesOf(f)) {
  if (!x.id) continue;
  const row = rowById.get(`${BUNDLE.split('/').at(-1)}/${f}${x.id}`);
  const off = !row ? 'no such catalog row' : ['props', 'attrs'].flatMap(bag => Object.entries(row[bag] ?? {}).filter(([k, v]) => k !== 'Parent' && plain(v) && (bag === 'attrs' && x.attrs?.[k] === undefined || plain(x[bag]?.[k])) && norm5(v) !== norm5(x[bag]?.[k]))
    .map(([k, v]) => `${k} ${norm5(x[bag]?.[k]) ?? 'unset'} where its catalog row has ${norm5(v)}`))[0];
  if (off) defaultClaims.wrong.push(`${f} ${x.id}: ${x.path} (${x.class}) has ${off}`);
}
console.log(`\nsheet values given for settings the file leaves at default: ${defaultClaims.n}; values or rows the file doesn't have: ${defaultClaims.wrong.length}`);
for (const w of defaultClaims.wrong.slice(0, +(opt("--lost") ?? 30))) console.log(`  ${w}`);
const min = opt('--min');
if (min !== undefined && defaultClaims.wrong.length) { console.log(`\nFAIL: the sheets give ${defaultClaims.wrong.length} values or rows the file doesn't have`); process.exit(1); }
const kept = under === 'a' ? A : B;
if (min !== undefined && kept / N < +min) { console.log(`\nFAIL: (${under}) ${pct(kept / N)} is under ${pct(+min)}: ${N - kept} values lost`); process.exit(1); }
if (min !== undefined) console.log(`\nPASS: (${under}) ${pct(kept / N)} is at least ${pct(+min)}, and no value or row the file lacks`);
