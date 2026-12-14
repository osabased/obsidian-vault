#!/usr/bin/env node
// Proves facts-check.mjs can fail: on a scratch copy of the wiki, drops one setting row and changes one value,
// and requires both to be listed. Usage: node .claude/reframe-audit/selftest.mjs <vault>
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const vault = path.resolve(process.argv[2] || '.');
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reframe-selftest-'));
fs.cpSync(path.join(vault, 'wiki', 'roblox-dev'), path.join(tmp, 'wiki', 'roblox-dev'), { recursive: true });
fs.mkdirSync(path.join(tmp, '.claude'), { recursive: true });
fs.symlinkSync(path.join(vault, 'raw'), path.join(tmp, 'raw'), 'junction');
fs.symlinkSync(path.join(vault, '.claude', 'backups'), path.join(tmp, '.claude', 'backups'), 'junction');

const run = () => spawnSync('node', [path.join(here, 'facts-check.mjs'), tmp, '--list'], { encoding: 'utf8' }).stdout;
const baseline = run();

// the page to damage: Beam Analysis, a measured study full of setting lines
const page = path.join(tmp, 'wiki', 'roblox-dev', 'vfx-particles', 'beam-analysis.md');
const lines = fs.readFileSync(page, 'utf8').split('\n');
const withValue = lines.map((l, i) => [l, i]).filter(([l]) => /^\|.*[A-Z][a-z]+[A-Z].*\d/.test(l));
if (withValue.length < 2) { console.error('no setting rows on beam-analysis to damage'); process.exit(2); }
const dropped = withValue[0][0];
const changed = withValue[1][0];
lines[withValue[0][1]] = '';
lines[withValue[1][1]] = changed.replace(/\d+(\.\d+)?/, m => String(Number(m) + 7919));
fs.writeFileSync(page, lines.join('\n'));
const damaged = run();
fs.rmSync(tmp, { recursive: true, force: true });

const plain = l => l.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, "$1").replace(/`/g, "").trim().slice(0, 60);
const ok = [
  ['baseline run lists no beam-analysis damage', !/beam-analysis/.test(baseline.split('\n').filter(l => l.startsWith('snapshot:vfx-particles/beam-analysis')).join(''))],
  ['dropped row is listed', damaged.includes(`line: ${plain(dropped)}`)],
  ['changed value is listed', damaged.includes(`line: ${plain(changed)}`)],
];
for (const [name, pass] of ok) console.log(`${pass ? 'PASS' : 'FAIL'} ${name}`);
process.exit(ok.every(([, p]) => p) ? 0 : 1);
