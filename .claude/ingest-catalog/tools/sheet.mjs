// A compact effect sheet for one container of a Roblox file: each instance's settings read with Lune (read-only), joined to
// its catalog row id. Usage: node sheet.mjs <vault> <file under raw/refs/vfx-open-source-refs> <path prefix> [--json | --page]
// Prints one line per instance: positions for parts and attachments, timing and look for emitters, beams and trails,
// lights and sounds, and each script's size (read its text with: lune run dump.luau <file> src <prefix>).
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BUNDLE = 'raw/refs/vfx-open-source-refs';
const [VAULT, name, prefix = '', flag] = process.argv.slice(2);
if (!name) { console.error('usage: node sheet.mjs <vault> <file> <path prefix> [--json | --page]'); process.exit(2); }
const file = `${VAULT}/${BUNDLE}/${name}`;
const out = execFileSync('lune', ['run', path.join(here, 'dump.luau'), file, 'dump', prefix], { encoding: 'utf8', maxBuffer: 1 << 29 });
const inst = out.split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));

// Live rows of this file (catalog.mjs liveRows: dated rows stand for a file; bare-name legacy rows only for undated files).
const rows = fs.readFileSync(`${VAULT}/catalog/ref.jsonl`, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l));
const dated = new Set(rows.filter(r => r.added).map(r => path.posix.basename(r.source_file)));
const mine = rows.filter(r => (r.added || !dated.has(r.source_file)) && r.source_file === `${BUNDLE}/${name}`);
// Rows cap paths at 12 levels; match on path and class, in file order, which both reads share. The catalog leaves some
// instances out (a mesh part that isn't an emitter, in a file that isn't a model), so an instance takes the first row
// of its path and class whose values it shares, not simply the next one. References and CFrames are written
// differently by the two reads, so they aren't compared. Both reads keep every attribute, so one the row has and the
// instance lacks marks another instance too.
const queue = new Map();
for (const r of mine) {
  const k = `${r.path}\n${r.part_class}`;
  if (!queue.has(k)) queue.set(k, []);
  queue.get(k).push(r);
}
const cap = p => p.split('/').slice(-12).join('/');
const plain = v => typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && !v.startsWith('ref:')) || (Array.isArray(v) && v.every(e => typeof e === 'number' || Array.isArray(e)));
const norm5 = v => JSON.stringify(v, (k, n) => (typeof n === 'number' ? +n.toPrecision(5) : n));
const comparable = (x, bag, k, v) => k !== 'Parent' && plain(v) && (plain(x[bag]?.[k]) || (bag === 'attrs' && x.attrs?.[k] === undefined));
const agrees = (x, r) => ['props', 'attrs'].every(bag => Object.entries(r[bag] ?? {}).every(([k, v]) => !comparable(x, bag, k, v) || norm5(v) === norm5(x[bag]?.[k])));
function idOf(x) {
  const q = queue.get(`${cap(x.path)}\n${x.class}`) ?? [];
  const i = q.findIndex(r => agrees(x, r));
  return i < 0 ? '' : q.splice(i, 1)[0].id.replace(/^.*#/, '#');
}

if (flag === '--json') {
  for (const x of inst) console.log(JSON.stringify({ id: idOf(x), ...x }));
  process.exit(0);
}

const r = n => (typeof n === 'number' ? +n.toPrecision(4) : n);
const range = v => (Array.isArray(v) ? (v[0] === v[1] ? `${r(v[0])}` : v[0] === -v[1] ? `±${r(v[1])}` : `${r(v[0])}-${r(v[1])}`) : v);
// A NumberSequence as start, its extreme and where, then end: 0→54@0.5→0.
function seq(v) {
  if (!Array.isArray(v) || !v.length) return v;
  const vals = v.map(k => k[1]);
  const first = vals[0], last = vals.at(-1);
  if (vals.every(x => x === first)) return `${r(first)}${v[0][2] ? `±${r(v[0][2])}` : ''}`;
  let pi = 0;
  for (let i = 0; i < vals.length; i++) if (Math.abs(vals[i] - first) > Math.abs(vals[pi] - first)) pi = i;
  const mid = pi > 0 && pi < v.length - 1 ? `→${r(vals[pi])}@${r(v[pi][0])}` : '';
  return `${r(first)}${mid}→${r(last)}`;
}
const colors = v => (Array.isArray(v) ? [...new Set(v.map(k => k[1]))].join('→') : v);
const tex = p => String(p.TextureContent ?? p.Texture ?? p.ColorMapContent ?? '').replace(/^.*?(\d+)$/, '$1');
const attrText = a => (a ? Object.entries(a).map(([k, v]) => `${k}=${typeof v === 'object' && v?.f32 ? `curve[${v.f32.slice(0, 8).map(r).join(',')}]` : JSON.stringify(v)}`).join(' ') : '');
const pos = c => (c?.pos ? `pos(${c.pos.map(r).join(',')}) rot(${c.rot_deg.map(r).join(',')})` : '');

// --page: one markdown line per distinct layer, part, attachment or other instance that carries settings (identical copies
// folded into ×n with their ids). A line lists what differs from a new instance of its class: the named fields below, then
// every other property by its own name, then after "; " the instance's attributes, so a page holds the file's values.
const EFFECT = new Set(['ParticleEmitter', 'Beam', 'Trail']);
const PARTS = new Set(['Part', 'MeshPart', 'WedgePart', 'CornerWedgePart', 'UnionOperation', 'TrussPart']);
const VISUAL = new Set([...PARTS, ...EFFECT, 'Attachment', 'PointLight', 'SpotLight', 'SurfaceLight', 'Sound', 'Decal', 'Texture', 'SpecialMesh',
  'Highlight', 'Fire', 'Smoke', 'Sparkles', 'BillboardGui', 'SurfaceGui', 'ImageLabel', 'Frame', 'TextLabel', 'UIGradient']);
const SCRIPTS = new Set(['Script', 'LocalScript', 'ModuleScript']);
// Properties that don't change how a rebuilt effect looks or moves; on parts and attachments the others restate CFrame.
const NOISE = /Surface(Input)?$|^FormFactor$|Param[AB]$|Velocity$|^CollisionGroup|^Sandboxed$|^Locked$|^RootPriority$|^PivotOffset$|^MaterialVariant$|^AudioCanCollide$|^EnableFluidForces$|^CanTouch$|^CanQuery$|^Massless$|^FlipbookIncompatible$|^FlipbookSize[XY]$/;
const RESTATE = /^(Position|Orientation|Rotation|Axis|SecondaryAxis)$|^World/;
// Bookkeeping a plugin stamps on every instance.
const ATTR_NOISE = /^RBX|^OldId$|^recolorable$|^_lemonadeUniqueId$/;
const TEXPROPS = ['TextureContent', 'Texture', 'ColorMapContent'];
// The properties each class's named fields print; the rest print by their own names.
const PE = ['Enabled', 'Rate', 'Lifetime', 'Speed', 'EmissionDirection', 'SpreadAngle', 'Size', 'Transparency', 'Color', 'LightEmission', 'Brightness', 'LightInfluence',
  'Orientation', 'Rotation', 'RotSpeed', 'Drag', 'Acceleration', 'Shape', 'ShapeStyle', 'ShapeInOut', 'ShapePartial', 'FlipbookLayout', 'FlipbookMode', 'FlipbookFramerate',
  'Squash', 'ZOffset', 'LockedToPart', 'TimeScale', 'VelocityInheritance'];
const COVERED = {
  ParticleEmitter: PE,
  Beam: ['Enabled', 'Width0', 'Width1', 'CurveSize0', 'CurveSize1', 'Transparency', 'Color', 'LightEmission', 'Brightness', 'TextureMode', 'TextureLength', 'TextureSpeed', 'FaceCamera', 'Segments'],
  Trail: ['Enabled', 'Lifetime', 'WidthScale', 'Transparency', 'Color', 'LightEmission', 'Brightness', 'FaceCamera'],
  SpecialMesh: ['MeshType', 'MeshId', 'MeshContent', 'Scale'],
  Decal: ['Face', 'Color3', 'Transparency'],
  PointLight: ['Enabled', 'Color', 'Brightness', 'Range', 'Angle'],
  Sound: ['SoundId', 'Volume', 'PlaybackSpeed', 'Looped'],
  Attachment: ['CFrame'],
};
for (const c of PARTS) COVERED[c] = ['Size', 'Color', 'Material', 'Transparency', 'MeshContent', 'MeshId', 'CFrame'];
COVERED.Texture = COVERED.Decal;
COVERED.SpotLight = COVERED.SurfaceLight = COVERED.PointLight;

const sameValue = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a))
  : Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((x, i) => sameValue(x, b[i]))
    : a && b && typeof a === 'object' && typeof b === 'object' ? Object.keys({ ...a, ...b }).every(k => sameValue(a[k], b[k])) : a === b);

// A sequence as the fewest of its keypoints that stay within 1.5% of its scale (envelope too) of every keypoint it drops:
// `a`, `a±e`, `a→b`, `a→m@t→b`, `a±e→m±f@t→…→b`; the first keypoint is at time 0 and the last at 1.
function seqText(v) {
  if (!Array.isArray(v) || !v.length) return v;
  const env = k => k[2] ?? 0;
  const tol = 0.015 * Math.max(1, ...v.map(k => Math.abs(k[1])));
  const kept = fewest(v, [k => k[1], env], tol);
  const kp = kept.map(i => v[i]);
  const pm = k => (env(k) ? `±${r(env(k))}` : '');
  if (kp.length === 2 && sameValue(kp[0][1], kp[1][1]) && sameValue(env(kp[0]), env(kp[1]))) return `${r(kp[0][1])}${pm(kp[0])}`;
  return kp.map((k, i) => `${r(k[1])}${pm(k)}${i && i < kp.length - 1 ? `@${t3(kp, i)}` : ''}`).join('→');
}
// A ColorSequence the same way, within 5 of 255 on each channel: `#a`, `#a→#b`, `#a→#m@t→#b`.
function colorText(v) {
  if (!Array.isArray(v) || !v.length) return v;
  const ch = i => k => parseInt(k[1].slice(1 + 2 * i, 3 + 2 * i), 16);
  const kp = fewest(v, [ch(0), ch(1), ch(2)], 5).map(i => v[i]);
  if (kp.length === 2 && kp[0][1] === kp[1][1]) return kp[0][1];
  return kp.map((k, i) => `${k[1]}${i && i < kp.length - 1 ? `@${t3(kp, i)}` : ''}`).join('→');
}
// Indexes of the keypoints to keep: the ends, then the dropped keypoint furthest from the line through the kept ones,
// until none is further than tol on any channel. Lines between kept keypoints then stay within tol of the whole curve.
function fewest(v, chans, tol) {
  const kept = [0, v.length - 1].filter((x, i, a) => a.indexOf(x) === i);
  for (;;) {
    let worst = -1, most = tol;
    for (let j = 0; j < v.length; j++) {
      if (kept.includes(j)) continue;
      const hi = kept.findIndex(i => i > j), a = v[kept[hi - 1]], b = v[kept[hi]];
      const w = b[0] === a[0] ? 0 : (v[j][0] - a[0]) / (b[0] - a[0]);
      const dev = Math.max(...chans.map(c => Math.abs(c(v[j]) - (c(a) + (c(b) - c(a)) * w))));
      if (dev > most) { most = dev; worst = j; }
    }
    if (worst < 0) return kept;
    kept.push(worst);
    kept.sort((p, q) => p - q);
  }
}
// A keypoint's time, to 4 significant digits, or as many more as keep it within 1% of the gap to its neighbours: a curve
// may jump within a millionth of the life.
const t3 = (kp, i) => {
  const t = kp[i][0], gap = Math.min(...[kp[i - 1], kp[i + 1]].map(k => Math.abs(k[0] - t)).filter(g => g > 0), 1);
  for (let p = 4; p < 9; p++) if (Math.abs(+t.toPrecision(p) - t) <= 0.01 * gap) return +t.toPrecision(p);
  return t;
};
const digitsOf = s => String(s).match(/(\d+)\s*$/)?.[1] ?? '';
// Text that would break a "Key value, Key value" list or the table goes in JSON quotes, with those characters escaped.
// The page's reader splits settings at ", " and attributes off at "; ", and a table cell ends at "|", so only those are escaped.
const quote = s => JSON.stringify(s).replace(/, /g, '\\u002c ').replace(/; /g, '\\u003b ').replace(/\|/g, '\\u007c');
function fmt(v) {
  if (typeof v === 'number') return String(r(v));
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string') {
    if (v.startsWith('ref:')) return v.split(/[.:/]/).at(-1);
    if (/asset/.test(v) && digitsOf(v)) return digitsOf(v);
    return /[,;|]|^\s|\s$|^$|^"/.test(v) ? quote(v) : v;
  }
  if (v?.f32) return v.f32.map(r).join('/');
  if (v?.hex !== undefined) return `0x${v.hex}`;
  if (Array.isArray(v)) return Array.isArray(v[0]) ? (typeof v[0][1] === 'string' ? colorText(v) : seqText(v)) : v.map(fmt).join('/');
  return quote(JSON.stringify(v));
}
const keyText = k => (/^[\w.-]+$/.test(k) ? k : quote(k).replace(/ /g, '\\u0020'));
const idText = ids => {
  const ns = [...new Set(ids.filter(Boolean).map(i => +i.slice(1)))].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < ns.length;) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === ns[j] + 1) j++;
    out.push(j - i >= 2 ? `#${ns[i]}-#${ns[j]}` : ns.slice(i, j + 1).map(n => `#${n}`).join(' '));
    i = j + 1;
  }
  return out.join(' ');
};

if (flag === '--page') {
  const classes = [...new Set(inst.map(x => x.class).filter(c => VISUAL.has(c)))];
  const defaults = classes.length ? JSON.parse(execFileSync('lune', ['run', path.join(here, 'dump.luau'), file, 'defaults', classes.join(',')], { encoding: 'utf8' })) : {};
  const keep = (k, v) => !(v === undefined || v === '' || (k === 'Drag' && v === 0) || (k === 'Accel' && /^\[0,0,0\]$/.test(v)) || (k === 'RotSpeed' && v === '0')
    || (k === 'Rot' && v === '0') || (k === 'Squash' && v === '0') || (k === 'ZOffset' && v === 0) || (k === 'TimeScale' && v === 1) || (k === 'VelInherit' && v === 0)
    || (k === 'LockedToPart' && v === false) || (k === 'Rot' && v === '0 × 0 × 0') || (k === 'Mesh' && v === '') || (k === 'Transp' && v === 0) || (k === 'Flipbook' && /^None\//.test(v))
    || (k === 'LightInfluence' && v === 0) || (k === 'Spread' && v === '0') || (k === 'Shape' && v === 'Box/Volume/Outward/1'));
  const xyz = v => (v ?? []).map(n => (Math.abs(n) < 1e-3 ? 0 : r(n))).join(' × ');
  const groups = new Map();
  for (const x of inst) {
    if (SCRIPTS.has(x.class)) continue;
    const p = x.props ?? {};
    const attrs = Object.entries(x.attrs ?? {}).filter(([k]) => !ATTR_NOISE.test(k));
    if (!VISUAL.has(x.class) && !attrs.length) continue;
    let f = {};
    if (PARTS.has(x.class)) f = { Size: xyz(p.Size), Color: p.Color, Material: p.Material, Transp: r(p.Transparency ?? 0),
      Mesh: digitsOf(p.MeshContent ?? p.MeshId ?? ''), Pos: p.CFrame?.pos ? xyz(p.CFrame.pos) : undefined, Rot: p.CFrame?.rot_deg ? xyz(p.CFrame.rot_deg) : undefined };
    else if (x.class === 'SpecialMesh') f = { Type: p.MeshType, Mesh: digitsOf(p.MeshContent ?? p.MeshId ?? ''), Scale: xyz(p.Scale) };
    else if (['Decal', 'Texture'].includes(x.class)) f = { Face: p.Face, Color: p.Color3 ?? p.ColorMap, Transp: r(p.Transparency ?? 0) };
    else if (['PointLight', 'SpotLight', 'SurfaceLight'].includes(x.class)) f = { Enabled: p.Enabled, Color: p.Color, Brightness: r(p.Brightness), Range: r(p.Range), Angle: r(p.Angle) };
    else if (x.class === 'Sound') f = { Sound: digitsOf(p.SoundId ?? ''), Volume: r(p.Volume), PlaybackSpeed: r(p.PlaybackSpeed), Looped: p.Looped };
    else if (x.class === 'Attachment') f = p.CFrame?.pos && [...p.CFrame.pos, ...(p.CFrame.rot_deg ?? [])].some(n => Math.abs(n) > 1e-3) ? { Pos: xyz(p.CFrame.pos), Rot: xyz(p.CFrame.rot_deg) } : {};
    else if (x.class === 'ParticleEmitter') f = { Enabled: p.Enabled, Rate: r(p.Rate), Life: range(p.Lifetime),
      Speed: Math.max(...[].concat(p.Speed)) < 0.05 ? `still${p.EmissionDirection === 'Top' ? '' : ` ${p.EmissionDirection}`}` : `${range(p.Speed)} ${p.EmissionDirection}`, Spread: range(p.SpreadAngle),
      Size: seqText(p.Size), Transp: seqText(p.Transparency), Color: colorText(p.Color), LightEmission: r(p.LightEmission), Brightness: r(p.Brightness), LightInfluence: r(p.LightInfluence), Orientation: p.Orientation,
      Rot: range(p.Rotation), RotSpeed: range(p.RotSpeed), Drag: r(p.Drag), Accel: JSON.stringify(p.Acceleration?.map?.(r) ?? p.Acceleration),
      Shape: `${p.Shape}/${p.ShapeStyle}/${p.ShapeInOut}/${r(p.ShapePartial)}`, Flipbook: p.FlipbookMode === 'OneShot' ? `${p.FlipbookLayout}/OneShot` : `${p.FlipbookLayout}/${p.FlipbookMode}/${range(p.FlipbookFramerate)}fps`,
      Squash: seqText(p.Squash), ZOffset: r(p.ZOffset), LockedToPart: p.LockedToPart, TimeScale: r(p.TimeScale), VelInherit: r(p.VelocityInheritance) };
    else if (x.class === 'Beam') f = { Enabled: p.Enabled, Width: `${r(p.Width0)}/${r(p.Width1)}`, Curve: `${r(p.CurveSize0)}/${r(p.CurveSize1)}`, Transp: seqText(p.Transparency),
      Color: colorText(p.Color), LightEmission: r(p.LightEmission), Brightness: r(p.Brightness), Tex: `${p.TextureMode} len ${r(p.TextureLength)} speed ${r(p.TextureSpeed)}`, FaceCam: p.FaceCamera, Segments: p.Segments };
    else if (x.class === 'Trail') f = { Enabled: p.Enabled, Life: r(p.Lifetime), Width: seqText(p.WidthScale), Transp: seqText(p.Transparency), Color: colorText(p.Color), LightEmission: r(p.LightEmission), Brightness: r(p.Brightness), FaceCam: p.FaceCamera };
    const covered = new Set([...(COVERED[x.class] ?? []), ...TEXPROPS]);
    const d = defaults[x.class] ?? {};
    const extras = VISUAL.has(x.class) ? Object.entries(p).filter(([k, v]) => !covered.has(k) && !NOISE.test(k) && !((PARTS.has(x.class) || x.class === 'Attachment') && RESTATE.test(k))
      && !(k in d && sameValue(v, d[k]))) : [];
    const fields = [...Object.entries(f).filter(([k, v]) => keep(k, v)).map(([k, v]) => `${k} ${v}`), ...extras.map(([k, v]) => `${k} ${fmt(v)}`)];
    const body = fields.join(', ');
    // Timing attributes at 0 are left out, all but EmitCount.
    const a = attrs.filter(([k, v]) => !(/^Emit|Duration$|^TimeScale_/.test(k) && v === 0 && k !== 'EmitCount')).map(([k, v]) => `${keyText(k)} ${fmt(v)}`).join(', ');
    // A name may hold a slash ("Images/RealisticSmoke"), so the container is the path less the name, not its last segment.
    // The prefix's own instance goes with its direct children, under the prefix's last segment.
    const rel = x.path.slice(prefix.length).replace(/^\//, '');
    const own = rel === '' ? x.name : x.name && rel.endsWith(x.name) ? x.name : rel.split('/').at(-1);
    const where = rel.slice(0, rel.length - own.length).replace(/\/$/, '') || prefix.split('/').at(-1) || '(top)';
    const t = digitsOf(TEXPROPS.map(k => p[k]).find(Boolean) ?? '');
    const key = `${where}|${x.class}|${own}|${body}|${a}|${t}`;
    if (!groups.has(key)) groups.set(key, { where, name: own, cls: x.class, body, fields, a, t, ids: [] });
    groups.get(key).ids.push(idOf(x));
  }
  // A layer that shares its name and container with an earlier one prints only what differs from that one.
  let last = null;
  const firstOf = new Map();
  for (const g of groups.values()) {
    if (g.where !== last) { console.log(`\n\`${g.where}\``); last = g.where; }
    const ids = idText(g.ids);
    const base = firstOf.get(`${g.where}|${g.cls}|${g.name}`);
    let body = g.body;
    if (base && g.fields.length) {
      const have = new Set(base.fields), keys = new Set(g.fields.map(f => f.split(' ')[0]));
      const diff = g.fields.filter(f => !have.has(f)).concat(base.fields.filter(f => !keys.has(f.split(' ')[0])).map(f => `${f.split(' ')[0]} default`));
      body = `as ${base.ids.find(Boolean) ?? 'above'} except ${diff.join(', ') || 'the texture'}`;
    } else if (!base) firstOf.set(`${g.where}|${g.cls}|${g.name}`, g);
    const tail = `${body}${g.a ? `; ${g.a}` : ''}${g.t || EFFECT.has(g.cls) ? `; tex ${g.t || 'none'}` : ''}`;
    console.log(`- **${/^\s|\s$|^$|^"|\||\*\*/.test(g.name) ? quote(g.name) : g.name}**${g.cls === 'ParticleEmitter' ? '' : ` (${g.cls})`}${ids ? ` ${ids}` : ''}${g.ids.length > 1 ? ` ×${g.ids.length}` : ''}:${tail ? ` ${tail}` : ''}`);
  }
  process.exit(0);
}

for (const x of inst) {
  const p = x.props ?? {};
  const short = x.path.slice(prefix.length).replace(/^\//, '') || x.path;
  const id = idOf(x);
  let line;
  switch (x.class) {
    case 'ParticleEmitter':
      line = [`Enabled=${p.Enabled}`, `Rate=${r(p.Rate)}`, `Life=${range(p.Lifetime)}`, `Speed=${range(p.Speed)}`, `Dir=${p.EmissionDirection}`, `Spread=${range(p.SpreadAngle)}`,
        `Size=${seq(p.Size)}`, `Transp=${seq(p.Transparency)}`, `Color=${colors(p.Color)}`, `LE=${r(p.LightEmission)} Br=${r(p.Brightness)} LI=${r(p.LightInfluence)}`,
        `Orient=${p.Orientation}`, `Rot=${range(p.Rotation)} RotSpeed=${range(p.RotSpeed)}`, `Drag=${r(p.Drag)} Accel=${JSON.stringify(p.Acceleration)}`,
        `Shape=${p.Shape}/${p.ShapeStyle}/${p.ShapeInOut}/${r(p.ShapePartial)}`, `Flipbook=${p.FlipbookLayout}/${p.FlipbookMode}/${range(p.FlipbookFramerate)}`,
        `Squash=${seq(p.Squash)}`, `ZOff=${r(p.ZOffset)}`, `Locked=${p.LockedToPart}`, `TimeScale=${r(p.TimeScale)}`, `VelInherit=${r(p.VelocityInheritance)}`, `tex=${tex(p)}`].join(' ');
      break;
    case 'Beam':
      line = [`Enabled=${p.Enabled}`, `A0=${String(p.Attachment0).split('.').at(-1)} A1=${String(p.Attachment1).split('.').at(-1)}`, `Width=${r(p.Width0)}/${r(p.Width1)}`,
        `Curve=${r(p.CurveSize0)}/${r(p.CurveSize1)}`, `Transp=${seq(p.Transparency)}`, `Color=${colors(p.Color)}`, `LE=${r(p.LightEmission)} Br=${r(p.Brightness)} LI=${r(p.LightInfluence)}`,
        `TexMode=${p.TextureMode} TexLen=${r(p.TextureLength)} TexSpeed=${r(p.TextureSpeed)}`, `FaceCam=${p.FaceCamera} Segments=${p.Segments} ZOff=${r(p.ZOffset)}`, `tex=${tex(p)}`].join(' ');
      break;
    case 'Trail':
      line = [`Enabled=${p.Enabled}`, `A0=${String(p.Attachment0).split('.').at(-1)} A1=${String(p.Attachment1).split('.').at(-1)}`, `Life=${r(p.Lifetime)}`, `Width=${seq(p.WidthScale)}`,
        `Transp=${seq(p.Transparency)}`, `Color=${colors(p.Color)}`, `LE=${r(p.LightEmission)} Br=${r(p.Brightness)}`, `MinLen=${r(p.MinLength)} MaxLen=${r(p.MaxLength)}`, `FaceCam=${p.FaceCamera}`, `tex=${tex(p)}`].join(' ');
      break;
    case 'Attachment': case 'Bone':
      line = pos(p.CFrame);
      break;
    case 'Part': case 'MeshPart': case 'WedgePart': case 'UnionOperation':
      line = `${pos(p.CFrame)} size(${(p.Size ?? []).map(r).join(',')}) transp=${r(p.Transparency ?? 0)} ${p.Material ?? ''} ${p.Color ?? ''} ${p.MeshId ?? p.MeshContent ?? ''} ${p.TextureID ?? ''} anchored=${p.Anchored ?? false}`;
      break;
    case 'Script': case 'LocalScript': case 'ModuleScript':
      line = `${x.source_bytes} bytes`;
      break;
    case 'PointLight': case 'SpotLight': case 'SurfaceLight':
      line = `Enabled=${p.Enabled} Color=${p.Color} Brightness=${r(p.Brightness)} Range=${r(p.Range)} Shadows=${p.Shadows} ${p.Angle !== undefined ? `Angle=${r(p.Angle)} Face=${p.Face}` : ''}`;
      break;
    case 'Sound':
      line = `id=${tex({ Texture: p.SoundId })} Volume=${r(p.Volume)} Speed=${r(p.PlaybackSpeed)} TimePos=${r(p.TimePosition)} Looped=${p.Looped} PlayOnRemove=${p.PlayOnRemove}`;
      break;
    case 'KeyframeSequence':
      line = `keyframes=${x.derived?.keyframe_times?.length} length=${x.derived?.keyframe_times?.at(-1)} markers=${JSON.stringify(x.derived?.markers)}`;
      break;
    default:
      line = Object.entries(p).filter(([k]) => !/Surface|Input$/.test(k)).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ').slice(0, 300);
  }
  const at = attrText(x.attrs);
  console.log(`${id.padEnd(6)} ${x.class.padEnd(15)} ${short} | ${line}${at ? ` | attrs: ${at}` : ''}`);
}
