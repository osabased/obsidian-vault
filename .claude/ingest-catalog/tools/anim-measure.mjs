// Measures the KeyframeSequences of the reference bundle from their poses: what anim.mjs prints on the pages.
// Each sequence is read by anim.luau (Lune, read-only), matched to its catalog row by path and order, checked against the
// row's counts, then sampled at 60 Hz the way Roblox plays it: each part moves from one of its poses to its next with the
// first pose's easing (raw/refs/creator-docs/reference--engine--classes--PoseBase.md, EasingStyle and EasingDirection).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLE, rowsOf, numOf } from './common.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const JOINTS = ['Torso', 'Head', 'Right Arm', 'Left Arm', 'Right Leg', 'Left Leg'];
const RATE = 60;
const r2 = x => Math.round(x * 100) / 100;
const tally = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };

// Rotation matrices from CFrame components (x y z, then R00 R01 R02 R10 … R22), and quaternions for slerp.
const quatOf = c => {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = c.slice(3);
  const tr = m00 + m11 + m22;
  let w, x, y, z;
  if (tr > 0) { const s = Math.sqrt(tr + 1) * 2; w = s / 4; x = (m21 - m12) / s; y = (m02 - m20) / s; z = (m10 - m01) / s; }
  else if (m00 > m11 && m00 > m22) { const s = Math.sqrt(1 + m00 - m11 - m22) * 2; w = (m21 - m12) / s; x = s / 4; y = (m01 + m10) / s; z = (m02 + m20) / s; }
  else if (m11 > m22) { const s = Math.sqrt(1 + m11 - m00 - m22) * 2; w = (m02 - m20) / s; x = (m01 + m10) / s; y = s / 4; z = (m12 + m21) / s; }
  else { const s = Math.sqrt(1 + m22 - m00 - m11) * 2; w = (m10 - m01) / s; x = (m02 + m20) / s; y = (m12 + m21) / s; z = s / 4; }
  const n = Math.hypot(w, x, y, z) || 1;
  return [w / n, x / n, y / n, z / n];
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const slerp = (a, b, t) => {
  let d = dot(a, b);
  if (d < 0) { b = b.map(v => -v); d = -d; }
  if (d > 0.9995) { const q = a.map((v, i) => v + (b[i] - v) * t); const n = Math.hypot(...q); return q.map(v => v / n); }
  const th = Math.acos(d), s = Math.sin(th);
  return a.map((v, i) => (Math.sin((1 - t) * th) * v + Math.sin(t * th) * b[i]) / s);
};
const angleDeg = (a, b) => (2 * Math.acos(Math.min(1, Math.abs(dot(a, b)))) * 180) / Math.PI;

// Easing as Roblox's PoseEasingStyle names it. Legacy Cubic is taken as CubicV2 (an assumption: the engine's old
// Cubic is said to swap In and Out, which this reader doesn't model).
const bounceOut = t => (t < 1 / 2.75 ? 7.5625 * t * t : t < 2 / 2.75 ? 7.5625 * (t -= 1.5 / 2.75) * t + 0.75 : t < 2.5 / 2.75 ? 7.5625 * (t -= 2.25 / 2.75) * t + 0.9375 : 7.5625 * (t -= 2.625 / 2.75) * t + 0.984375);
const elasticOut = t => (t === 0 || t === 1 ? t : 2 ** (-10 * t) * Math.sin(((t - 0.075) * 2 * Math.PI) / 0.3) + 1);
const cubicOut = t => 1 - (1 - t) ** 3;
const OUT = { Cubic: cubicOut, CubicV2: cubicOut, Bounce: bounceOut, Elastic: elasticOut };
const ease = (style, dir, t) => {
  if (style === 'Constant') return 0;
  const out = OUT[style];
  if (!out) return t;
  if (dir === 'Out') return out(t);
  if (dir === 'In') return 1 - out(1 - t);
  return t < 0.5 ? (1 - out(1 - 2 * t)) / 2 : (1 + out(2 * t - 1)) / 2;
};

// One part's pose at time t, from its own keys (a part a keyframe doesn't pose moves straight through it). Asked
// for times in order, so the key it is between only moves forward.
function sampler(keys) {
  let i = 0;
  return t => {
    if (t <= keys[0].t) return keys[0];
    const last = keys.at(-1);
    if (t >= last.t) return last;
    while (keys[i + 1].t < t) i++;
    const a = keys[i], b = keys[i + 1];
    const u = ease(a.es, a.ed, (t - a.t) / (b.t - a.t));
    return { q: slerp(a.q, b.q, u) };
  };
}

// A 3-sample mean, so a single sample at a Constant pose's jump doesn't read as the move.
const smooth = xs => xs.map((_, i) => (xs[Math.max(0, i - 1)] + xs[i] + xs[Math.min(xs.length - 1, i + 1)]) / 3);

export function measure(seq) {
  const tracks = {};
  for (const k of seq.keys) for (const [name, pose] of Object.entries(k.parts)) {
    (tracks[name] ??= []).push({ t: k.t, q: quatOf(pose.cf), es: pose.es, ed: pose.ed });
  }
  const events = seq.keys.flatMap(k => [...k.markers.map(m => ({ t: k.t, name: m.name })), ...(k.name !== 'Keyframe' ? [{ t: k.t, name: k.name, keyframe: true }] : [])]);
  const joints = JOINTS.filter(j => tracks[j]?.length);
  const length = seq.length;
  const eases = {};
  for (const j of joints) for (const k of tracks[j]) tally(eases, k.es);
  const base = { length, keyframes: seq.keyframes, events, joints, eases, priority: seq.priority };
  if (!(length > 0) || !joints.includes('Torso') || !joints.some(j => /Arm/.test(j))) return { ...base, character: false };
  const n = Math.round(length * RATE);
  const speed = {}, peak = {};
  for (const j of joints) {
    const at = sampler(tracks[j]);
    const qs = Array.from({ length: n + 1 }, (_, i) => at(i / RATE));
    const raw = qs.map((s, i) => (i === 0 ? 0 : angleDeg(qs[i - 1].q, s.q) * RATE));
    raw[0] = raw[1] ?? 0;
    speed[j] = smooth(raw);
  }
  const body = Array.from({ length: n + 1 }, (_, i) => joints.reduce((s, j) => s + speed[j][i], 0));
  const top = Math.max(...body);
  const iPeak = body.indexOf(top);
  // The burst: the stretch around the fastest sample where the body moves at half that speed or more.
  let a = iPeak, b = iPeak;
  while (a > 0 && body[a - 1] >= top / 2) a--;
  while (b < n && body[b + 1] >= top / 2) b++;
  // Beats: every local top of half the peak or more, 0.2 s apart.
  const beats = [];
  for (let i = 0; i <= n; i++) {
    if (body[i] < top / 2 || body[i] < (body[i - 1] ?? -1) || body[i] < (body[i + 1] ?? -1)) continue;
    const prev = beats.at(-1);
    if (prev && i - prev.i < 0.2 * RATE) { if (body[i] > prev.v) beats[beats.length - 1] = { i, v: body[i] }; continue; }
    beats.push({ i, v: body[i] });
  }
  for (const j of joints) {
    const s = speed[j];
    const lo = Math.max(0, a - 0.3 * RATE), hi = Math.min(n, b + 0.3 * RATE);
    let best = lo;
    for (let i = lo; i <= hi; i++) if (s[i] > s[best]) best = i;
    peak[j] = { t: r2(best / RATE), dps: Math.round(s[best]) };
  }
  const strongest = Math.max(...joints.map(j => peak[j].dps));
  const lead = joints.filter(j => peak[j].dps >= strongest * 0.3).sort((x, y) => peak[x].t - peak[y].t || peak[y].dps - peak[x].dps);
  return {
    ...base, character: true,
    peak: r2(iPeak / RATE),
    burst: [r2(a / RATE), r2(b / RATE)],
    beats: beats.map(x => r2(x.i / RATE)),
    lead,
    still: top < 30,
  };
}

// Every KeyframeSequence row of the bundle with its sequence read and measured, and the rows whose counts disagree.
export async function measureBundle(vault, files) {
  const lune = (file, args) => promisify(execFile)('lune', ['run', path.join(here, 'anim.luau'), file, ...args], { maxBuffer: 1 << 30, cwd: vault });
  const out = [], mismatches = [];
  const byFile = new Map();
  for (const r of rowsOf(vault, ...files)) if (r.part_class === 'KeyframeSequence') byFile.set(r.source_file, [...(byFile.get(r.source_file) ?? []), r]);
  // The biggest files first, so one large file read last doesn't hold up the run.
  const size = f => fs.statSync(`${vault}/${BUNDLE}/${f}`).size;
  const queue = files.filter(f => byFile.has(`${BUNDLE}/${f}`)).sort((a, b) => size(b) - size(a));
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let f; (f = queue.shift()); ) {
      const rows = byFile.get(`${BUNDLE}/${f}`).sort((x, y) => numOf(x) - numOf(y));
      const { stdout } = await lune(`${BUNDLE}/${f}`, []);
      // Lune writes an empty table as {}.
      const list = x => (Array.isArray(x) ? x : []);
      const seqs = stdout.split('\n').filter(Boolean).map(l => JSON.parse(l))
        .map(s => ({ ...s, keys: list(s.keys).map(k => ({ ...k, markers: list(k.markers) })) }));
      const byPath = new Map();
      for (const s of seqs) (byPath.get(s.path) ?? byPath.set(s.path, []).get(s.path)).push(s);
      const used = new Map();
      for (const r of rows) {
        const k = used.get(r.path) ?? 0;
        used.set(r.path, k + 1);
        const s = byPath.get(r.path)?.[k];
        const d = r.derived ?? {};
        const why = !s ? 'no sequence at its path' : [
          s.keyframes !== d.keyframes && `keyframes ${s.keyframes} vs ${d.keyframes}`,
          s.poses !== d.poses && `poses ${s.poses} vs ${d.poses}`,
          Math.abs(s.length - (d.length ?? 0)) > 1e-4 && `length ${s.length} vs ${d.length}`,
          JSON.stringify(markersOf(s)) !== JSON.stringify(sortEv((d.markers ?? []).map(([t, name]) => [+(+t).toPrecision(6), name]))) && 'markers',
        ].filter(Boolean).join(', ');
        if (why) mismatches.push(`${r.id}: ${why}`);
        if (s) out.push({ row: r, file: f, m: measure(s), sig: signature(s) });
      }
    }
  }));
  return { measured: out.sort((x, y) => x.file.localeCompare(y.file) || numOf(x.row) - numOf(y.row)), mismatches };
}

const sortEv = ms => ms.sort((a, b) => a[0] - b[0] || a[1].localeCompare(b[1]));
const markersOf = s => sortEv(s.keys.flatMap(k => k.markers.map(m => [+(+k.t).toPrecision(6), m.name]))).slice(0, 40);
// Two rows hold one sequence when their keys and poses are the same; exports, saves and copies of one move are common.
const signature = s => createHash('sha1').update(JSON.stringify(s.keys.map(k => [k.t, Object.entries(k.parts).sort(([a], [b]) => a.localeCompare(b)).map(([n, p]) => [n, p.cf, p.es, p.ed]), k.markers]))).digest('hex');
