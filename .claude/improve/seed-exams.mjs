// Writes the gate's exams: the 50 re-check probes and the 28 source exams, as .state/improve/exams.jsonl rows.
// usage: node .claude/improve/seed-exams.mjs <vaultRoot> [probes.json]
import fs from 'node:fs';
import path from 'node:path';

const [root, probesFile = path.join(root ?? '', '.claude/evals/model-recheck/probes.json')] = process.argv.slice(2);
if (!root) { console.error('usage: node .claude/improve/seed-exams.mjs <vaultRoot> [probes.json]'); process.exit(2); }
const here = import.meta.dirname;
const rows = [];
for (const [key, items] of Object.entries(JSON.parse(fs.readFileSync(probesFile, 'utf8'))))
  items.forEach((p, i) => rows.push({ id: `page:${key}:${i + 1}`, q: p.q, a: p.a, from: 'page', page: key }));
for (const e of JSON.parse(fs.readFileSync(path.join(here, 'source-exams', 'exams.json'), 'utf8')))
  rows.push({ id: `source:${e.id}`, q: e.q, a: e.a, ...(e.must_not?.length ? { must_not: e.must_not } : {}), from: 'source', source: e.source, page: e.page ?? null });
const out = path.join(root, '.state', 'improve', 'exams.jsonl');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
console.log(`${rows.length} exams written to ${out}`);
