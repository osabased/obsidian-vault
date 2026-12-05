// The benchmark's parts that both tools/bench.mjs and bench/run.mjs need: the seeded generator, the splits and where
// they live, a set's version, and the paired bound a climb's held-out score is.
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './vault.mjs';

// mulberry32: small, seeded and the same on every machine.
export function rng(seed) {
  let a = [...String(seed)].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761) >>> 0, 1779033703);
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(xs, rand) {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const mean = xs => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : 0);

export const SPLITS = ['search', 'holdout', 'confirm'];

// The splits, cached answers and scored runs live outside the vault folder, so no file a climb's try can change, and no
// snapshot it takes, holds a held-out task.
export function privateDir() {
  const given = config().bench.privateDir;
  return given ? path.resolve(given.replace(/^~(?=$|[\\/])/, os.homedir())) : path.join(os.homedir(), '.vault-bench');
}
export const splitFile = (name, split) => path.join(privateDir(), 'splits', name, `${split}.json`);

// Each category's tasks, shuffled with the seed, are dealt to holdout and confirm by share and the rest to search, so
// each split keeps the set's mix of categories.
export function splitTasks(tasks, { seed = 7, holdout = 1 / 3, confirm = 1 / 3 } = {}) {
  const rand = rng(`split-${seed}`);
  const out = Object.fromEntries(SPLITS.map(s => [s, []]));
  const byCategory = new Map();
  for (const t of tasks) byCategory.set(t.category ?? 'none', [...(byCategory.get(t.category ?? 'none') ?? []), t]);
  for (const c of [...byCategory.keys()].sort()) {
    const ts = shuffle(byCategory.get(c), rand);
    const h = Math.round(ts.length * holdout);
    const k = Math.min(ts.length - h, Math.round(ts.length * confirm));
    out.holdout.push(...ts.slice(0, h));
    out.confirm.push(...ts.slice(h, h + k));
    out.search.push(...ts.slice(h + k));
  }
  return out;
}

// What a task's answers and grades depend on, so cached answers are kept only while it stays the same.
export function setVersion(tasks) {
  const parts = tasks.map(t => [t.id, t.prompt, t.points, t.answer_key, t.grader_notes ?? null]);
  return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 8);
}

// The points-weighted mean of each task's difference, and its 95% bootstrap interval over tasks. A climb scores a try
// by the lower bound, so a try that is better only by luck rarely beats one that is better for sure.
export function pairedBound(rows, { n = 4000, seed = 7 } = {}) {
  const weighted = xs => {
    const points = xs.reduce((s, r) => s + r.points, 0);
    return points ? xs.reduce((s, r) => s + r.points * r.d, 0) / points : 0;
  };
  if (!rows.length) return { mean: 0, lo: 0, hi: 0 };
  const rand = rng(seed);
  const means = Array.from({ length: n }, () => weighted(Array.from(rows, () => rows[Math.floor(rand() * rows.length)]))).sort((a, b) => a - b);
  return { mean: weighted(rows), lo: means[Math.floor(0.025 * n)], hi: means[Math.floor(0.975 * n)] };
}
