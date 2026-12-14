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
// Rows cap paths at 12 levels; match on path and class, in file order, which both reads share.
const queue = new Map();
for (const r of mine) {
  const k = `${r.path}\n${r.part_class}`;
  if (!queue.has(k)) queue.set(k, []);
  queue.get(k).push(r.id.replace(/^.*#/, '#'));
}
const cap = p => p.split('/').slice(-12).join('/');
const idOf = x => queue.get(`${cap(x.path)}\n${x.class}`)?.shift() ?? '';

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

// --page: one markdown line per distinct emitter, beam, trail, part, decal, light, sound or placed attachment (identical copies folded into ×n with their ids), only the
// settings that differ from what a new instance has, so a page pastes the file's values instead of copying them by hand.
const EFFECT = new Set(['ParticleEmitter', 'Beam', 'Trail']);
if (flag === '--page') {
  const keep = (k, v) => !(v === undefined || v === '' || (k === 'Drag' && v === 0) || (k === 'Accel' && /^\[0,0,0\]$/.test(v)) || (k === 'RotSpeed' && v === '0')
    || (k === 'Rot' && v === '0') || (k === 'Squash' && v === '0') || (k === 'ZOffset' && v === 0) || (k === 'TimeScale' && v === 1) || (k === 'VelInherit' && v === 0)
    || (k === 'LockedToPart' && v === false) || (k === 'Rot' && v === '0 × 0 × 0') || (k === 'Mesh' && v === '') || (k === 'Transp' && v === 0) || (k === 'Angle' && v === undefined) || (k === 'Flipbook' && /^None\//.test(v)) || (k === 'LightInfluence' && v === 1) || (k === 'Spread' && v === '0') || (k === 'Shape' && v === 'Box/Volume/Outward/1'));
  const groups = new Map();
  for (const x of inst) {
    const p = x.props ?? {};
    let f;
    const xyz = v => (v ?? []).map(n => (Math.abs(n) < 1e-3 ? 0 : r(n))).join(' × ');
    if (['Part', 'MeshPart', 'WedgePart', 'UnionOperation'].includes(x.class)) f = { Size: xyz(p.Size), Color: p.Color, Material: p.Material, Transp: r(p.Transparency ?? 0),
      Mesh: String(p.MeshContent ?? p.MeshId ?? '').replace(/^.*?(\d+)$/, '$1'), Pos: p.CFrame?.pos ? xyz(p.CFrame.pos) : undefined, Rot: p.CFrame?.rot_deg ? xyz(p.CFrame.rot_deg) : undefined };
    else if (x.class === 'SpecialMesh') f = { Type: p.MeshType, Mesh: String(p.MeshId ?? '').replace(/^.*?(\d+)$/, '$1'), Scale: xyz(p.Scale) };
    else if (['Decal', 'Texture'].includes(x.class)) f = { Face: p.Face, Color: p.Color3 ?? p.ColorMap, Transp: r(p.Transparency ?? 0) };
    else if (['PointLight', 'SpotLight', 'SurfaceLight'].includes(x.class)) f = { Enabled: p.Enabled, Color: p.Color, Brightness: r(p.Brightness), Range: r(p.Range), Angle: r(p.Angle) };
    else if (x.class === 'Sound') f = { Sound: tex({ Texture: p.SoundId }), Volume: r(p.Volume), PlaybackSpeed: r(p.PlaybackSpeed), Looped: p.Looped };
    else if (x.class === 'Attachment' && p.CFrame?.pos && [...p.CFrame.pos, ...(p.CFrame.rot_deg ?? [])].some(n => Math.abs(n) > 1e-3)) f = { Pos: xyz(p.CFrame.pos), Rot: xyz(p.CFrame.rot_deg) };
    else if (!['ParticleEmitter', 'Beam', 'Trail'].includes(x.class)) continue;
    if (f) { /* parts, decals, lights, sounds and placed attachments */ }
    else if (x.class === 'ParticleEmitter') f = { Enabled: p.Enabled, Rate: r(p.Rate), Life: range(p.Lifetime), Speed: Math.max(...[].concat(p.Speed)) < 0.05 ? 'still' : `${range(p.Speed)} ${p.EmissionDirection}`, Spread: range(p.SpreadAngle),
      Size: seq(p.Size), Transp: seq(p.Transparency), Color: colors(p.Color), LightEmission: r(p.LightEmission), Brightness: r(p.Brightness), LightInfluence: r(p.LightInfluence), Orientation: p.Orientation,
      Rot: range(p.Rotation), RotSpeed: range(p.RotSpeed), Drag: r(p.Drag), Accel: JSON.stringify(p.Acceleration?.map?.(r) ?? p.Acceleration),
      Shape: `${p.Shape}/${p.ShapeStyle}/${p.ShapeInOut}/${r(p.ShapePartial)}`, Flipbook: p.FlipbookMode === 'OneShot' ? `${p.FlipbookLayout}/OneShot` : `${p.FlipbookLayout}/${p.FlipbookMode}/${range(p.FlipbookFramerate)}fps`,
      Squash: seq(p.Squash), ZOffset: r(p.ZOffset), LockedToPart: p.LockedToPart, TimeScale: r(p.TimeScale), VelInherit: r(p.VelocityInheritance) };
    else if (x.class === 'Beam') f = { Enabled: p.Enabled, Width: `${r(p.Width0)}/${r(p.Width1)}`, Curve: `${r(p.CurveSize0)}/${r(p.CurveSize1)}`, Transp: seq(p.Transparency),
      Color: colors(p.Color), LightEmission: r(p.LightEmission), Brightness: r(p.Brightness), Tex: `${p.TextureMode} len ${r(p.TextureLength)} speed ${r(p.TextureSpeed)}`, FaceCam: p.FaceCamera, Segments: p.Segments };
    else f = { Enabled: p.Enabled, Life: r(p.Lifetime), Width: seq(p.WidthScale), Transp: seq(p.Transparency), Color: colors(p.Color), LightEmission: r(p.LightEmission), Brightness: r(p.Brightness), FaceCam: p.FaceCamera };
    const fields = Object.entries(f).filter(([k, v]) => keep(k, v)).map(([k, v]) => `${k} ${v}`);
    const body = fields.join(', ');
    const a = x.attrs ? Object.entries(x.attrs).filter(([k, v]) => /^Emit|Duration$|^TimeScale_/.test(k) && (v !== 0 || k === 'EmitCount')).map(([k, v]) => `${k} ${Array.isArray(v) ? v.map(r).join('/') : r(v)}`).join(', ') : '';
    // A name may hold a slash ("Images/RealisticSmoke"), so the container is the path less the name, not its last segment.
    const rel = x.path.slice(prefix.length).replace(/^\//, '');
    const own = x.name && rel.endsWith(x.name) ? x.name : rel.split('/').at(-1);
    const where = rel.slice(0, rel.length - own.length).replace(/\/$/, '') || prefix.split('/').at(-1) || '(top)';
    const key = `${where}|${x.class}|${own}|${body}|${a}|${tex(p)}`;
    if (!groups.has(key)) groups.set(key, { where, name: own, cls: x.class, body, fields, a, t: tex(p), ids: [] });
    groups.get(key).ids.push(idOf(x));
  }
  // A layer that shares its name and container with an earlier one prints only what differs from that one.
  let last = null;
  const firstOf = new Map();
  for (const g of groups.values()) {
    if (g.where !== last) { console.log(`\n\`${g.where}\``); last = g.where; }
    const ids = g.ids.filter(Boolean);
    const idText = ids.length > 3 ? `${ids[0]}…${ids.at(-1)}` : ids.join(' ');
    const base = firstOf.get(`${g.where}|${g.cls}|${g.name}`);
    let body = g.body;
    if (base) {
      const have = new Set(base.fields), keys = new Set(g.fields.map(f => f.split(' ')[0]));
      const diff = g.fields.filter(f => !have.has(f)).concat(base.fields.filter(f => !keys.has(f.split(' ')[0])).map(f => `${f.split(' ')[0]} default`));
      body = `as ${base.ids.find(Boolean) ?? 'above'} except ${diff.join(', ') || 'the texture'}`;
    } else firstOf.set(`${g.where}|${g.cls}|${g.name}`, g);
    console.log(`- **${g.name}**${g.cls === 'ParticleEmitter' ? '' : ` (${g.cls})`} ${idText}${g.ids.length > 1 ? ` ×${g.ids.length}` : ''}: ${body}${g.a ? `; ${g.a}` : ''}${g.t || EFFECT.has(g.cls) ? `; tex ${g.t || 'none'}` : ''}`.replace(idText ? '\u0000' : ' :', ':'));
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
