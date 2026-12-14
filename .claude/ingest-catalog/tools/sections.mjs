// Section sizes of pages, cut at every heading, with the footnote definitions each section cites added to it; also
// flags a footnote cited with no definition (MISSING) and a definition nothing cites (UNUSED), which lint warns on.
import fs from 'node:fs';
let bad = 0;
for (const f of process.argv.slice(2)) {
  const text = fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
  const defs = new Map();
  const body = text.split('\n').filter(l => { const m = /^\[\^([^\]]+)\]:/.exec(l); if (m) { defs.set(m[1], l); return false; } return true; }).join('\n');
  const parts = body.split(/\n(?=#{1,6} )/);
  console.log(f.split(/[\\/]/).pop(), `${text.length} chars`);
  for (const p of parts) {
    const ids = [...new Set([...p.matchAll(/\[\^([^\]\s]+)\]/g)].map(m => m[1]))];
    const size = p.trim().length + ids.reduce((n, id) => n + (defs.get(id)?.length ?? 0) + 1, 0);
    console.log(`  ${String(size).padStart(5)}${size > 1500 ? ' OVER' : '     '}  ${p.trim().split('\n')[0].slice(0, 70)}`);
  }
  const cited = new Set([...body.matchAll(/\[\^([^\]\s]+)\]/g)].map(m => m[1]));
  for (const id of cited) if (!defs.has(id)) { console.log(`  MISSING [^${id}]: cited, no footnote line`); bad++; }
  for (const id of defs.keys()) if (!cited.has(id)) { console.log(`  UNUSED [^${id}]: footnote line nothing cites`); bad++; }
}
if (bad) process.exitCode = 1;
