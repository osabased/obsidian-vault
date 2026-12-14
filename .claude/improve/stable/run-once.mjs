// usage: node run-once.mjs <copy> <out.json> — replay every exam with the copy's own tools, as the nightly gate does,
// and write each exam's pass and a hash of the passages it got.
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
const [copy, out] = process.argv.slice(2);
process.chdir(copy);
const { readExams, replay, KINDS } = await import(pathToFileURL(path.join(copy, 'tools/lib/improve/replay.mjs')).href);
const exams = readExams(path.join(copy, '.state/improve/exams.jsonl'));
const res = {};
const orig = KINDS.lookup.passages;
KINDS.lookup.passages = async e => {
  const t = await orig(e);
  res[e.id] = { hash: crypto.createHash('sha1').update(t.replace(/saved-source-[0-9a-f]{8}/g, 'F')).digest('hex').slice(0, 10) };
  return t;
};
const r = await replay(exams);
for (const [id, p] of Object.entries(r.per)) res[id].pass = p.pass;
fs.writeFileSync(out, JSON.stringify({ pass: r.metrics.pass, n: r.metrics.n, res }));
console.log(`pass ${r.metrics.pass}/${r.metrics.n}`);
