// Which staged keywords would pull prompts away from the vault's existing pages. The prompt hook matches a keyword as a
// whole phrase (mentions in tools/lib/rules.mjs), so a clash is a staged keyword that an existing page's keyword contains:
// every prompt naming the old page's keyword then names the new page's too. A one-word keyword matches every prompt that
// uses the word. An old keyword inside a new one ("layers" in "Healing layers") takes nothing from the old page.
// Usage: node KIT/tools/keywords.mjs <vault> <staging dir>...   Exits 1 on a clash.
import fs from 'node:fs';
import path from 'node:path';

const [vault, ...dirs] = process.argv.slice(2);
if (!vault || !dirs.length) { console.error('usage: node keywords.mjs <vault> <staging dir>...'); process.exit(2); }
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.md') ? [path.join(d, e.name)] : []);
const keywordsOf = f => {
  const m = /^keywords:\s*\[(.*)\]\s*$/m.exec(fs.readFileSync(f, 'utf8').split(/\r?\n---/)[0] ?? '');
  return m ? [...m[1].matchAll(/'([^']*)'|"([^"]*)"|([^,\s][^,]*)/g)].map(x => (x[1] ?? x[2] ?? x[3]).trim()).filter(Boolean) : [];
};
const mentions = (kw, text) => new RegExp(`(?<!\\w)${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w)`, 'i').test(text);

const staged = dirs.flatMap(walk);
const stagedNames = new Set(staged.map(f => path.basename(f)));
const holders = new Map();
for (const f of walk(path.join(vault, 'wiki'))) {
  if (stagedNames.has(path.basename(f))) continue;
  for (const kw of keywordsOf(f)) (holders.get(kw) ?? holders.set(kw, []).get(kw)).push(path.basename(f, '.md'));
}
let bad = 0;
for (const f of staged) {
  const kws = keywordsOf(f);
  const name = path.basename(f, '.md');
  const clashes = kws.flatMap(kw => [...holders].filter(([old]) => mentions(kw, old)).map(([old, pages]) => `"${kw}" ~ "${old}" (${pages.slice(0, 3).join(', ')})`));
  const bare = kws.filter(kw => /^[A-Z]?[a-z]+$/.test(kw.trim()));
  if (clashes.length || bare.length) bad++;
  console.log(`${clashes.length || bare.length ? 'FAIL' : 'ok  '} ${name}: ${JSON.stringify(kws)}${clashes.length ? `; clashes ${clashes.join('; ')}` : ''}${bare.length ? `; one word: ${bare.join(', ')}` : ''}`);
}
process.exit(bad ? 1 : 0);
