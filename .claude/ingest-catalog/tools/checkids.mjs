// Check that every asset id on an effect page is in the file its footnotes cite. Reads only.
//   node checkids.mjs <vault> <page.md>...
// An id is a run of 7+ digits. It passes when it appears in the Lune dump or script source of a cited file.
// A failure is a mistyped id, or one the page took from somewhere other than the file: fix the page or cite the source.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [vault, ...pages] = process.argv.slice(2);
const BUNDLE = 'raw/refs/vfx-open-source-refs/';
const cache = new Map();
const textOf = (file) => {
  if (!cache.has(file)) {
    const full = `${vault}/${BUNDLE}${file}`;
    const run = (mode) => { try { return execFileSync('lune', ['run', path.join(here, 'dump.luau'), full, mode, ''], { encoding: 'utf8', maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
    cache.set(file, run('dump') + run('src'));
  }
  return cache.get(file);
};

let bad = 0;
for (const page of pages) {
  const text = fs.readFileSync(page, 'utf8');
  const files = [...new Set([...text.matchAll(/^\[\^[^\]]+\]:.*?raw\/refs\/vfx-open-source-refs\/(.+?\.rbx[lm]x?)/gm)].map(m => m[1]))];
  const body = text.replace(/^---[\s\S]*?\n---\n/, '');
  const ids = [...new Set([...body.matchAll(/(?<![\d#.])\d{7,}(?!\d)/g)].map(m => m[0]))];
  const dumps = files.map(textOf).join('\n');
  const missing = ids.filter(id => !dumps.includes(id));
  bad += missing.length;
  console.log(`${path.basename(page)}: ${ids.length} ids, ${files.length} files cited, ${missing.length} not in them${missing.length ? ': ' + missing.join(' ') : ''}`);
}
process.exit(bad ? 1 : 0);
