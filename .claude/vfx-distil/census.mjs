// Free census: for each effect file in the VFX reference folder, where its timing lives (EmitDelay spread, scripts that
// wait/tween and emit, KeyframeMarkers) or nowhere. Usage: node .claude/vfx-distil/census.mjs [vault root] > out.jsonl
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const run = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(process.argv[2] ?? 'C:/Users/Lowle/vaults/vault');
const FOLDER = 'raw/refs/vfx-open-source-refs';
const files = new Set();
for (const line of fs.readFileSync(path.join(root, 'catalog/ref.jsonl'), 'utf8').split('\n')) {
  if (!line.includes(FOLDER)) continue;
  const r = JSON.parse(line);
  if (r.source_file?.startsWith(`${FOLDER}/`) && r.file_class === 'effect' && /\.rbx[lm]$/.test(r.source_file)) files.add(r.source_file);
}

const queue = [...files];
const results = [];
await Promise.all(Array.from({ length: 8 }, async () => {
  while (queue.length) {
    const f = queue.shift();
    try {
      const { stdout } = await run('lune', ['run', path.join(here, 'census.luau'), path.join(root, f)], { maxBuffer: 1 << 26, windowsHide: true });
      results.push({ ...JSON.parse(stdout.trim().split('\n').pop()), file: f.slice(FOLDER.length + 1) });
    } catch (e) {
      results.push({ file: f.slice(FOLDER.length + 1), ok: false, error: String(e.message).slice(0, 200) });
    }
  }
}));

const source = r => !r.ok ? 'unreadable'
  : r.emitDelayDistinct > 1 || r.timedAttrEmitters > 0 ? (r.timingScripts > 0 ? 'attrs+scripts' : 'attrs')
  : r.timingScripts > 0 ? 'scripts'
  : r.markers > 0 ? 'markers'
  : 'none';
const tally = {};
for (const r of results) {
  r.timing = source(r);
  tally[r.timing] = (tally[r.timing] ?? 0) + 1;
  console.log(JSON.stringify(r));
}
console.error(`files ${results.length}`, JSON.stringify(tally));
console.error(`timing scripts that name an effect in the file: ${results.filter(r => r.timingScriptsNamingEffects > 0).length} files`);
