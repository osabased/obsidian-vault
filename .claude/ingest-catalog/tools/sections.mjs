// Section sizes of pages, cut at every heading, with the footnote definitions each section cites added to it.
import fs from 'node:fs';
for (const f of process.argv.slice(2)) {
  const text = fs.readFileSync(f, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');
  const defs = new Map();
  const body = text.split('\n').filter(l => { const m = /^\[\^([^\]]+)\]:/.exec(l); if (m) { defs.set(m[1], l); return false; } return true; }).join('\n');
  const parts = body.split(/\n(?=#{1,6} )/);
  console.log(f.split(/[\\/]/).pop(), `${text.length} chars`);
  for (const p of parts) {
    const ids = [...new Set([...p.matchAll(/\[\^([^\]\s]+)\]/g)].map(m => m[1]))];
    const size = p.trim().length + ids.reduce((n, id) => n + (defs.get(id)?.length ?? 0) + 1, 0);
    console.log(`  ${String(size).padStart(5)}${size > 1500 ? ' OVER' : '     '}  ${p.trim().split('\n')[0].slice(0, 70)}`);
  }
}
