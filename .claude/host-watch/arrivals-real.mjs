// Read-only check that the Claude Code adapter's arrivals() parses real transcripts: runs it over the 30 newest main
// transcripts under ~/.claude/projects and prints, per file, what it found. Passing: every file parses (no "error"
// lines), and files with SessionStart hooks show contexts.
// Run: node .claude/host-watch/arrivals-real.mjs [count]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { arrivals } from '../../tools/adapters/claude-code/adapter.mjs';

const root = path.join(os.homedir(), '.claude', 'projects');
const count = Number(process.argv[2] ?? 30);
const files = fs.readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory())
  .flatMap(d => fs.readdirSync(path.join(root, d.name)).filter(f => f.endsWith('.jsonl')).map(f => path.join(root, d.name, f)))
  .map(file => ({ file, mtime: fs.statSync(file).mtimeMs }))
  .sort((a, b) => b.mtime - a.mtime).slice(0, count);

const total = { files: 0, errors: 0, contexts: 0, results: 0, uses: 0, settled: 0, cancelled: 0, prompts: 0, withContexts: 0 };
for (const { file } of files) {
  total.files++;
  try {
    const a = arrivals(file, 0, 64 << 20);
    if (!a) throw new Error('unreadable');
    const settled = a.uses.filter(u => u.settled).length;
    const hooks = [...new Set(a.contexts.flatMap(c => c.hooks))].join(',');
    console.log(`${path.basename(file).slice(0, 8)} v${a.version ?? '?'} ${(a.size / 1e6).toFixed(1)}MB contexts ${a.contexts.length}${hooks ? ` (${hooks})` : ''} results ${a.results.size} uses ${a.uses.length} settled ${settled} cancelled ${a.cancelled.length} prompts ${a.prompts.length}`);
    total.contexts += a.contexts.length;
    total.results += a.results.size;
    total.uses += a.uses.length;
    total.settled += settled;
    total.cancelled += a.cancelled.length;
    total.prompts += a.prompts.length;
    if (a.contexts.length) total.withContexts++;
  } catch (e) {
    total.errors++;
    console.log(`${path.basename(file)} error ${e.message}`);
  }
}
console.log(JSON.stringify(total));
