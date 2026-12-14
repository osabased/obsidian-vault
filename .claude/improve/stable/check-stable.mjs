// usage: EDIT=1 node check-stable.mjs <copy> [pages=60]
// The replay-stability check: edit N wiki pages of a copy of the vault (EDIT=1 appends a line; without it only their mtime
// is bumped, which didn't reproduce the fault), replay at once, then replay again. Passing means both replays give every
// exam the same passages. Exit 0 when they match, 1 when any exam's passages differ. Writes the copy's wiki and .state/
// only, and refuses a hard-linked page, so never point it at the vault itself. WAIT=<ms> waits before the first replay.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const [copy, nArg] = process.argv.slice(2);
const n = Number(nArg ?? 60);
const pages = [];
const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.md')) pages.push(p); } };
walk(path.join(copy, 'wiki'));
for (const p of pages.sort().filter((_, i) => i % Math.max(1, Math.floor(pages.length / n)) === 0).slice(0, n)) {
  if (fs.statSync(p).nlink > 1) throw new Error(`${p} is hard-linked; refusing to touch it`);
  if (process.env.EDIT) fs.appendFileSync(p, '\nStability probe line.\n'); else { const now = new Date(); fs.utimesSync(p, now, now); }
}
const run = tag => {
  const out = path.join(os.tmpdir(), `vault-stable-${tag}.json`);
  const r = spawnSync(process.execPath, [path.join(here, 'run-once.mjs'), copy, out], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`${tag} replay failed: ${r.stderr}`);
  return JSON.parse(fs.readFileSync(out, 'utf8'));
};
if (process.env.WAIT) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.WAIT));
const a = run('first');
const b = run('second');
const diff = Object.keys(a.res).filter(id => a.res[id].hash !== b.res[id]?.hash);
const flips = diff.filter(id => a.res[id].pass !== b.res[id].pass);
console.log(`first ${a.pass}/${a.n}, second ${b.pass}/${b.n}; passages differ in ${diff.length}, pass flips in ${flips.length}${flips.length ? `: ${flips.join(', ')}` : ''}`);
process.exit(diff.length ? 1 : 0);
