// Merges workers' staged pages into a vault copy and rebuilds the folder's source page there.
// Usage: node KIT/tools/merge.mjs <vault copy> <date> <staging dir>...
// Copies each staged page (not source-lines.md) into wiki/roblox-dev/vfx-effects/, refusing one whose slug the copy
// already has from elsewhere. Then writes source-vfx-open-source-refs.md from KIT/pilot's: its "Effect pages" section
// becomes a list of every page there that cites a file of the folder, and the workers' source lines are added, skipping a
// file the page already names. Sections stay under SECTION characters (lint's maxSectionChars is 6,000).
import fs from 'node:fs';
import path from 'node:path';

const SECTION = 4500;
const FOLDER = 'raw/refs/vfx-open-source-refs';
const [vault, date, ...dirs] = process.argv.slice(2);
if (!vault || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !dirs.length) { console.error('usage: node merge.mjs <vault copy> <YYYY-MM-DD> <staging dir>...'); process.exit(2); }
const KIT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const target = path.join(vault, 'wiki/roblox-dev/vfx-effects');
const sourceName = 'source-vfx-open-source-refs.md';

const elsewhere = new Set();
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(path.join(d, e.name));
    else if (e.name.endsWith('.md') && path.join(d, e.name) !== path.join(target, e.name)) elsewhere.add(e.name);
  }
})(path.join(vault, 'wiki'));

const items = [], defs = new Map();
let copied = 0;
for (const dir of dirs) {
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    if (name === 'source-lines.md') {
      for (const line of text.split(/\r?\n/)) {
        if (/^- /.test(line)) items.push(line);
        const def = /^\[\^([^\]]+)\]:/.exec(line);
        if (def) defs.set(def[1], line);
      }
      continue;
    }
    if (name === sourceName) continue;
    if (elsewhere.has(name)) { console.error(`skip ${name}: the vault has a page of that slug outside vfx-effects`); continue; }
    for (const [part, partText] of splitLayers(name, text.replace(/\r\n/g, '\n'))) {
      fs.writeFileSync(path.join(target, part), partText);
      copied++;
    }
  }
}

// A generated layers page can run past lint's maxPageChars (40,000), where lint stops checking its sections and an agent
// can't read it whole. Such a page is cut at its ## sections, each kept whole with its footnote, into <slug>.md and
// <slug>-2.md, <slug>-3.md…; the first part keeps the keywords and links the rest, the rest link back.
function splitLayers(name, text) {
  const PART = 36000;
  const m = /^(---\n[\s\S]*?\n---\n)([\s\S]*)$/.exec(text);
  if (!name.endsWith('-layers.md') || !m || m[2].length <= PART) return [[name, text]];
  const slug = name.slice(0, -3);
  const [head, ...secs] = m[2].split(/\n(?=## )/);
  const parts = [[]];
  for (const s of secs) {
    if (parts.at(-1).length && parts.at(-1).join('\n').length + s.length > PART - head.length - 400) parts.push([]);
    parts.at(-1).push(s);
  }
  const names = parts.map((_, i) => (i ? `${slug}-${i + 1}` : slug));
  const title = (/^# (.*)$/m.exec(head) ?? [, slug])[1];
  return parts.map((secsOfPart, i) => {
    const front = i ? m[1].replace(/^summary: .*$/m, `summary: 'Part ${i + 1} of ${parts.length} of ${title}: ${secsOfPart.length} more containers, starting at [[${slug}]].'`)
      .replace(/^keywords: .*\n/m, '') : m[1];
    const intro = i ? `# ${title}, part ${i + 1}\n\nPart ${i + 1} of ${parts.length} of the sheet that starts at [[${slug}]].\n`
      : `${head.trimEnd()}\n\nThe sheet runs on over ${parts.length} pages: ${names.slice(1).map(n => `[[${n}]]`).join(', ')}.\n`;
    return [`${names[i]}.md`, `${front}${intro}\n${secsOfPart.join('\n').trimEnd()}\n`];
  });
}

const pilot = fs.readFileSync(path.join(KIT, 'pilot', sourceName), 'utf8').replace(/\r\n/g, '\n');
const [, front, body] = /^(---\n[\s\S]*?\n---\n)([\s\S]*)$/.exec(pilot);
const sections = body.split(/\n(?=## )/);
const named = body;

const frontOf = t => (/^---\n([\s\S]*?)\n---/.exec(t) ?? [, ''])[1];
const pages = fs.readdirSync(target).filter(n => n.endsWith('.md') && n !== sourceName && !/-layers(-\d+)?\.md$/.test(n))
  .map(n => ({ slug: n.slice(0, -3), text: fs.readFileSync(path.join(target, n), 'utf8') }))
  .filter(p => new RegExp(`^\\[\\^[^\\]]+\\]:.*${FOLDER}/`, 'm').test(p.text))
  .map(p => ({ slug: p.slug, summary: (/^summary:\s*['"]?(.*?)['"]?\s*$/m.exec(frontOf(p.text)) ?? [, ''])[1].replace(/''/g, "'") }))
  .sort((a, b) => a.slug.localeCompare(b.slug));

const chunk = (lines, size) => {
  const out = [[]];
  for (const l of lines) {
    if (out.at(-1).length && out.at(-1).join('\n').length + l.length > size) out.push([]);
    out.at(-1).push(l);
  }
  return out.filter(c => c.length);
};
const span = c => `${c[0].replace(/^- (\[\[|`)/, '').slice(0, 1).toUpperCase()}–${c.at(-1).replace(/^- (\[\[|`)/, '').slice(0, 1).toUpperCase()}`;

const effectChunks = chunk(pages.map(p => `- [[${p.slug}]]: ${p.summary}`), SECTION);
const effectSections = effectChunks.map((c, i) => `## Effect pages from vfx-open-source-refs, ${span(c)}\n${c.join('\n')}[^sp${i + 1}]\n\n[^sp${i + 1}]: measured ${date} · Lune read, read-only, of the files each page cites in ${FOLDER}\n`);

const baseOf = l => (/^- `([^`]+)`/.exec(l) ?? [, ''])[1].split('/').pop();
const fresh = items.filter(l => baseOf(l) && !named.includes(baseOf(l))).sort((a, b) => baseOf(a).localeCompare(baseOf(b)));
const otherChunks = chunk(fresh, SECTION);
const otherSections = otherChunks.map(c => {
  const used = [...new Set(c.flatMap(l => [...l.matchAll(/\[\^([^\]]+)\]/g)].map(m => m[1])))].filter(k => defs.has(k));
  return `## Other files in vfx-open-source-refs, ${span(c)}\n${c.join('\n')}\n\n${used.map(k => defs.get(k)).join('\n')}\n`;
});

const kept = sections.filter(s => !s.startsWith('## Effect pages from vfx-open-source-refs'));
const at = kept.findIndex(s => s.startsWith('## Packs and non-effect files'));
const out = [...kept.slice(0, at), ...effectSections, ...otherSections, ...kept.slice(at)].map(s => s.trimEnd()).join('\n\n') + '\n';
fs.writeFileSync(path.join(target, sourceName), front.replace(/^updated: .*$/m, `updated: ${date}`) + '\n' + out.replace(/^\n+/, ''));

// The topic page lists its sources; the source page is how a session reaches the effect pages, so it goes there too.
const topicPath = path.join(target, 'vfx-effects.md');
let topic = fs.readFileSync(topicPath, 'utf8');
if (!topic.includes(`[[${sourceName.slice(0, -3)}`)) {
  topic = topic.replace(/^## Sources\n/m, `## Sources\n- [[${sourceName.slice(0, -3)}|VFX open-source refs]]: the user's Roblox effect files, with a page per effect\n`);
}
fs.writeFileSync(topicPath, topic.replace(/^updated: .*$/m, `updated: ${date}`));
console.log(`copied ${copied} pages; source page lists ${pages.length} effect pages in ${effectSections.length} sections and ${fresh.length} new file lines (${items.length - fresh.length} skipped as already named) in ${otherSections.length} sections`);
