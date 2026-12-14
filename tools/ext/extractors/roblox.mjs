import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Reads a Roblox model or place with Lune (https://github.com/lune-org/lune, 0.10), which parses the file without running
// its scripts, and returns its effects, UI objects, animations, meshes and scripts as catalog rows.
export const kinds = ['catalog'];
export const extensions = ['.rbxm', '.rbxl'];
const here = path.dirname(fileURLToPath(import.meta.url));
// roblox.luau does the reading, so the version follows its text (line endings aside): a change there makes lint flag the
// derived files it wrote as stale, with no version to remember to bump.
export const version = `4-${crypto.createHash('sha256').update(fs.readFileSync(path.join(here, 'roblox.luau'), 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 8)}`;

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
    made: typeof head.made === 'number' ? new Date(head.made * 1000).toISOString() : undefined,
    rows: rows.map(p => ({
      creator, file_class, part_group: p.part_group, part_class: p.part_class, name: p.name, path: p.path,
      // An emitter behaves differently under an Attachment than under a Part, and Parent is the Roblox property for it.
      props: p.parent_class ? { ...p.props, Parent: p.parent_class } : p.props,
      attrs: p.attrs, derived: p.derived,
    })),
  };
}

// The engine's API reference as Roblox's creator-docs publish it, a page per class saved under raw/refs/ as
// reference--engine--classes--<Class>.md, a later copy with .<8 hex> before the .md: the class it inherits from, then a
// section per member, each with its tags. A page is read when a row asks for its class, as raw/refs/ holds tens of
// thousands of files.
const PAGE = /^reference--engine--classes--(\w+)(?:\.[0-9a-f]{8}(?:-\d+)?)?\.md$/;
const references = new Map();
function apiOf(refs) {
  if (!references.has(refs)) {
    const pages = new Map();
    let names = [];
    try {
      names = fs.readdirSync(refs, { recursive: true, encoding: 'utf8' });
    } catch {}
    for (const rel of names) {
      const m = PAGE.exec(path.basename(rel));
      if (m) pages.set(m[1], [...(pages.get(m[1]) ?? []), path.join(refs, rel)]);
    }
    references.set(refs, pages.size ? { pages, read: new Map() } : null);
  }
  const api = references.get(refs);
  if (!api) return null;
  const get = cls => {
    if (!api.pages.has(cls)) return null;
    if (!api.read.has(cls)) {
      // Of two saved copies of a page, the later fetch.
      const page = api.pages.get(cls).map(f => fs.readFileSync(f, 'utf8').replace(/\r\n?/g, '\n'))
        .sort((a, b) => (/^fetched: (\S+)/m.exec(b)?.[1] ?? '').localeCompare(/^fetched: (\S+)/m.exec(a)?.[1] ?? ''))[0];
      const [head, ...sections] = page.split(/\n## /);
      const members = new Map();
      for (const sec of sections) {
        const h = /^\w+\.(\w+) \(/.exec(sec);
        if (h) members.set(h[1], deprecation(sec));
      }
      api.read.set(cls, { inherits: /^Inherits: (\w+)/m.exec(head)?.[1], deprecated: deprecation(head), members });
    }
    return api.read.get(cls);
  };
  return get;
}

// A section's Deprecated tag, with what the reference says to use instead where it names it in code, or null.
function deprecation(text) {
  if (!/^Tags:.*\bDeprecated\b/m.test(text)) return null;
  const at = text.search(/^Deprecated: /m);
  const note = at < 0 ? '' : text.slice(at).split('\n\n')[0];
  return { instead: /`([\w.]+)`/.exec(note)?.[1] };
}

// What a row uses that the API reference marks deprecated or doesn't list: its class, the properties set on it and, for
// a script, the classes it makes. With no reference saved, nothing.
export function outdated(rows, refs) {
  const api = apiOf(refs);
  if (!api) return rows.map(() => []);
  const member = (cls, name) => {
    for (let c = api(cls), n = 0; c && n < 50; c = api(c.inherits), n++) if (c.members.has(name)) return { dep: c.members.get(name) };
    return null;
  };
  const deprecated = (name, dep) => `${name} is deprecated${dep.instead && dep.instead !== name ? `: use ${dep.instead}` : ''}`;
  return rows.map(r => {
    const cls = api(r.part_class);
    if (!cls) return [`${r.part_class} isn't in the API reference`];
    const out = cls.deprecated ? [deprecated(r.part_class, cls.deprecated)] : [];
    for (const p of Object.keys(r.props ?? {})) {
      const m = member(r.part_class, p);
      if (!m) out.push(`${r.part_class}.${p} isn't in the API reference`);
      else if (m.dep) out.push(deprecated(`${r.part_class}.${p}`, m.dep));
    }
    for (const c of Array.isArray(r.derived?.creates) ? r.derived.creates : []) {
      const made = api(c);
      if (!made) out.push(`makes ${c}, which isn't in the API reference`);
      else if (made.deprecated) out.push(`makes ${c}, which ${deprecated('', made.deprecated).trim()}`);
    }
    return out;
  });
}
