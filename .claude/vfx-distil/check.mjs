// Pass/fail: is raw/refs/vfx-open-source-refs distilled? Every file the catalog classes as an effect is cited by a page's
// footnote, or named on the folder's source page with a line of its own, and that source page exists.
// Usage: node .claude/vfx-distil/check.mjs [vault root, default the main checkout]
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] ?? 'C:/Users/Lowle/vaults/vault');
const FOLDER = 'raw/refs/vfx-open-source-refs';

// Dated rows only: legacy rows keyed by a bare file name repeat them (tools/lib/catalog.mjs, liveRows).
const effectFiles = new Set();
for (const line of fs.readFileSync(path.join(root, 'catalog/ref.jsonl'), 'utf8').split('\n')) {
  if (!line.includes(FOLDER)) continue;
  const r = JSON.parse(line);
  if (r.source_file?.startsWith(`${FOLDER}/`) && r.file_class === 'effect') effectFiles.add(r.source_file);
}

const pages = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.md')) pages.push(fs.readFileSync(p, 'utf8'));
  }
})(path.join(root, 'wiki'));

const sourcePage = pages.find(t => /^source:\s*['"]?raw\/refs\/vfx-open-source-refs\/?['"]?\s*$/m.test(t.split(/\n---/)[0]));
const footnotes = pages.flatMap(t => [...t.matchAll(/^\[\^[^\]]+\]:.*?(raw\/refs\/vfx-open-source-refs\/[^·\n]+?)\s*(?:·|$)/gm)].map(m => m[1].trim()));
const cited = new Set(footnotes);
// A source line names its file in backticks, by its name or its path in the folder; a longer name holding it doesn't count.
const named = new Set((sourcePage ?? '').split('\n').filter(l => /^\s*(?:[-*]|\|)/.test(l)).flatMap(l => [...l.matchAll(/`([^`]+)`/g)].map(m => m[1])));

const missing = [];
for (const f of effectFiles) {
  if (cited.has(f)) continue;
  if (named.has(path.posix.basename(f)) || named.has(f.slice(FOLDER.length + 1))) continue;
  missing.push(f.slice(FOLDER.length + 1));
}

const covered = effectFiles.size - missing.length;
console.log(`source page: ${sourcePage ? 'yes' : 'NO'}`);
console.log(`effect files accounted for: ${covered}/${effectFiles.size}`);
if (missing.length) console.log(`missing (first 10): ${missing.slice(0, 10).join(' | ')}`);
const pass = Boolean(sourcePage) && effectFiles.size > 0 && missing.length === 0;
console.log(pass ? 'PASS' : 'FAIL');
process.exit(pass ? 0 : 1);
