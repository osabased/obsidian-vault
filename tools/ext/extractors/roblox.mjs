import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Reads a Roblox model or place with Lune (https://github.com/lune-org/lune, 0.10), which parses the file without running
// its scripts, and returns its effects, UI objects, animations, meshes and scripts as catalog rows.
export const kinds = ['catalog'];
export const extensions = ['.rbxm', '.rbxl'];
export const version = '1';

const here = path.dirname(fileURLToPath(import.meta.url));

const FX = ['ParticleEmitter', 'Beam', 'Trail', 'Fire', 'Smoke', 'Sparkles', 'Explosion'];
const GUI = ['Frame', 'ImageLabel', 'ImageButton', 'TextLabel', 'TextButton', 'TextBox', 'ScrollingFrame', 'ViewportFrame', 'CanvasGroup', 'VideoFrame'];
const SCRIPT = ['Script', 'LocalScript', 'ModuleScript'];
const sum = (c, ks) => ks.reduce((s, k) => s + (c[k] ?? 0), 0);

// Some packs mark a mesh part as an emitter with attributes a VFX plugin reads, so the mesh is the effect.
const emitterMesh = r => r.part_group === 'model' && r.attrs && (r.attrs.IsEmitter === true || r.attrs.EmitCount !== undefined);

// What the file holds as a whole, from its class counts: a pack of effects often carries a rig or a few scripts too, so
// the kind with the most weight leads. Measured on the 135 files of the 2026-12 reference folder.
function fileClass(c, rows) {
  const total = Object.values(c).reduce((s, n) => s + n, 0);
  const fxScore = sum(c, FX) + rows.filter(emitterMesh).length;
  const ui = sum(c, GUI);
  const ks = c.KeyframeSequence ?? 0;
  // Hundreds of CFrameValues and nothing else of a known kind: the layout of a Moon Animator save.
  const moon = (c.CFrameValue ?? 0) >= 100 && !fxScore && !ks && !c.Animation && ui <= 2 ? c.CFrameValue : 0;
  // An Animation only points at an uploaded animation, so it weighs a quarter of a KeyframeSequence.
  const animScore = ks + (c.Animation ?? 0) / 4 + moon + (ks && fxScore < 10 ? (c.Keyframe ?? 0) / 10 : 0);
  const sc = sum(c, SCRIPT);
  const mesh = sum(c, ['MeshPart', 'SpecialMesh']);
  if (fxScore >= 3 && fxScore >= 2 * animScore) return 'effect';
  if (ui >= 3 && ui > animScore) return 'ui';
  if (animScore >= 1) return 'animation';
  if (ui >= 1 && (ui >= 3 || total <= 50)) return 'ui';
  if (fxScore >= 1) return 'effect';
  if (sc >= 1 && mesh === 0 && total <= sc * 3 + 5) return 'code';
  if (mesh >= 1 || (c.Part ?? 0) + (c.Model ?? 0) > 0) return 'model';
  return sc >= 1 ? 'code' : 'other';
}

// The creator, where the file names one ("...By<Name>", "<Name>'s ...") or a credit label inside it is only an @handle.
export function creatorOf(file, credit) {
  const stem = path.basename(file, path.extname(file)).trim();
  const m = /(?:[a-z]By|By@|\s(?:by|b y))\s*@?([A-Za-z][A-Za-z0-9_]*)\s*$/.exec(stem) ?? /^([A-Za-z]+)'s\s/.exec(stem)
    ?? credit.map(t => /^@([A-Za-z][A-Za-z0-9_]{2,})$/.exec(t.trim())).find(Boolean);
  return m ? m[1].toLowerCase() : null;
}

export async function extract(file) {
  let out;
  try {
    out = execFileSync('lune', ['run', path.join(here, 'roblox.luau'), file], { cwd: here, encoding: 'utf8', maxBuffer: 1 << 29, windowsHide: true });
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('it needs Lune 0.10 on PATH (https://github.com/lune-org/lune)');
    throw e;
  }
  return rowsFrom(file, out.split('\n').filter(l => l.trim()).map(l => JSON.parse(l)));
}

// The result for the lines roblox.luau printed: the file's line, then a line per part.
export function rowsFrom(file, [head, ...parts]) {
  if (!head?.ok) throw new Error(`Lune couldn't read it: ${head?.error ?? 'no output'}`);
  const file_class = fileClass(head.counts, parts);
  // Lune writes an empty list as {}.
  const creator = creatorOf(file, Array.isArray(head.credit_text) ? head.credit_text : []);
  // Every place carries Roblox's default TextChatService, and a mesh in a file that isn't a model is scenery or a piece
  // of a rig there, unless it is an emitter.
  const rows = parts.filter(p => !p.path.startsWith('TextChatService/') && (file_class === 'model' || p.part_group !== 'model' || emitterMesh(p)));
  return {
    kind: 'catalog',
    rows: rows.map(p => ({
      creator, file_class, part_group: p.part_group, part_class: p.part_class, name: p.name, path: p.path,
      // An emitter behaves differently under an Attachment than under a Part, and Parent is the Roblox property for it.
      props: p.parent_class ? { ...p.props, Parent: p.parent_class } : p.props,
      attrs: p.attrs, derived: p.derived,
    })),
  };
}
