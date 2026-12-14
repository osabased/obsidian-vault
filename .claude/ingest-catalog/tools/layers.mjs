// Turn `sheet.mjs --page` output into page sections of at most ~1,500 chars, one container per section (split when long),
// each with its heading and footnote. Usage: node layers.mjs <page-lines file> "<Effect name>" <footnote prefix> <file in bundle> [date]
import fs from 'node:fs';

const [linesFile, effect, fn, file, date = new Date().toISOString().slice(0, 10)] = process.argv.slice(2);
if (!file) { console.error('usage: node layers.mjs <page-lines file> "<Effect name>" <footnote prefix> <file in bundle> [date]'); process.exit(2); }
const LIMIT = 1050;
const blocks = [];
let cur = null;
const unread = [];
for (const line of fs.readFileSync(linesFile, 'utf8').split(/\r?\n/)) {
  const m = line.match(/^`(.+)`$/);
  if (m) { cur = blocks.find(b => b.where === m[1]) ?? (blocks.push({ where: m[1], items: [] }), blocks.at(-1)); continue; }
  const l = line.match(/^- \*\*(.+?)\*\*(.*?) ?((?:#\d+[ …-]*)*)(×\d+)?:(?: (.*?))?(?:; tex (\S+))?$/);
  if (l && cur) cur.items.push({ id: +(l[3].match(/\d+/)?.[0] ?? 1e9), row: `| ${l[1]}${l[2]}${l[4] ? ` ${l[4]}` : ''} | ${l[3].trim()} | ${(l[5] ?? '').replace(/\|/g, '/')} | ${l[6] ?? ''} |` });
  else if (line.startsWith('- ')) unread.push(line);
}
if (unread.length) { console.error(`layers.mjs: ${unread.length} lines read as no layer, e.g.\n${unread.slice(0, 3).join('\n')}`); process.exit(1); }
for (const b of blocks) b.first = Math.min(...b.items.map(i => i.id));
blocks.sort((a, b) => a.first - b.first);
const HEAD = '| Layer | Row | Settings | Texture |\n|---|---|---|---|';
let n = 0;
const out = [];
for (const b of blocks) {
  const chunks = [];
  let c = [];
  for (const { row } of b.items) {
    if (c.length && c.join('\n').length + row.length > LIMIT) { chunks.push(c); c = []; }
    c.push(row);
  }
  if (c.length) chunks.push(c);
  chunks.forEach((c, i) => {
    n++;
    const tag = `${fn}${n}`;
    const part = chunks.length > 1 ? ` (${i + 1} of ${chunks.length})` : '';
    out.push(`## ${effect} layers: ${b.where}${part}\n\nLayers and parts under \`${b.where}\`, with the settings that differ from a new instance's, then after \`;\` their attributes (Pos is the part's place in the file, or the attachment's offset from its part); \`a→b@t→c\` is a sequence passing b at time t of the life, \`±\` its spread, and \`still\` a speed under 0.05.[^${tag}]\n\n${HEAD}\n${c.join('\n')}\n\n[^${tag}]: measured ${date} · Lune read, read-only, of raw/refs/vfx-open-source-refs/${file}\n`);
  });
}
if (!out.length) { console.error(`layers.mjs: no layer lines in ${file}; pass the output of sheet.mjs --page`); process.exit(1); }
console.log(out.join('\n'));
console.error(`wrote ${out.length} layer sections`);
