// Merges workers' staged pages into a vault copy and rebuilds the folder's source page there.
// Usage: node KIT/tools/merge.mjs <vault copy> <date> <staging dir>...
// Copies each staged page (not source-lines.md) into wiki/roblox-dev/vfx-effects/, refusing one whose slug the copy
// already has from elsewhere or that a page not written by an earlier merge holds. Then writes
// source-vfx-open-source-refs.md from KIT/pilot's: its "Effect pages" section becomes a list of every page there that
// cites a file of the folder, and the workers' source lines are added, skipping a file the page already names in
// backticks. Sections stay under SECTION characters (lint's maxSectionChars is 6,000).
// The pages a run writes are listed in the copy's .state/merged-vfx-open-source-refs.json; the next run removes them
// first, so a rerun starts from the copy's own pages. Exits 1 after the merge when it refused a page or a source line.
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

const manifest = path.join(vault, '.state', 'merged-vfx-open-source-refs.json');
const before = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, 'utf8')) : [];
for (const n of before) fs.rmSync(path.join(target, n), { force: true });
const written = new Set(), problems = [];
const write = (name, text) => {
  if (written.has(name)) return void problems.push(`skip ${name}: two staged pages have that name`);
  if (fs.existsSync(path.join(target, name))) return void problems.push(`skip ${name}: vfx-effects has a page of that name the merge didn't write`);
  fs.writeFileSync(path.join(target, name), text);
  written.add(name);
  return true;
};

const items = [], defs = new Map();
let copied = 0;
for (const dir of dirs) {
  for (const name of fs.readdirSync(dir).filter(n => n.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    if (name === 'source-lines.md') {
      for (const line of text.split(/\r?\n/)) {
        if (/^- `[^`]+`/.test(line)) items.push(line);
        else if (/^- /.test(line)) problems.push(`skip a line of ${dir}/source-lines.md: it doesn't start with a file name in backticks: ${line.slice(0, 80)}`);
        const def = /^\[\^([^\]]+)\]:/.exec(line);
        if (def) defs.set(def[1], line);
      }
      continue;
    }
    if (name === sourceName) continue;
    if (elsewhere.has(name)) { problems.push(`skip ${name}: the vault has a page of that slug outside vfx-effects`); continue; }
    for (const [part, partText] of splitLayers(name, text.replace(/\r\n/g, '\n'))) {
      if (write(part, partText)) copied++;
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
const named = new Set([...body.matchAll(/`([^`]+)`/g)].map(m => m[1].split('/').pop()));

const frontOf = t => (/^---\n([\s\S]*?)\n---/.exec(t) ?? [, ''])[1];
const pages = fs.readdirSync(target).filter(n => n.endsWith('.md') && n !== sourceName && !/-layers(-\d+)?\.md$/.test(n))
  .map(n => ({ slug: n.slice(0, -3), text: fs.readFileSync(path.join(target, n), 'utf8') }))
  .filter(p => new RegExp(`^\\[\\^[^\\]]+\\]:.*${FOLDER}/`, 'm').test(p.text))
  .map(p => ({ slug: p.slug, summary: (/^summary:\s*['"]?(.*?)['"]?\s*$/m.exec(frontOf(p.text)) ?? [, ''])[1].replace(/''/g, "'") }))
  .sort((a, b) => a.slug.localeCompare(b.slug));

// cost: a line's length with whatever goes under the section for it (its footnote definitions).
const chunk = (lines, size, cost = l => l.length + 1) => {
  const out = [[]];
  let used = 0;
  for (const l of lines) {
    if (out.at(-1).length && used + cost(l) > size) { out.push([]); used = 0; }
    out.at(-1).push(l);
    used += cost(l);
  }
  return out.filter(c => c.length);
};
const span = c => `${c[0].replace(/^- (\[\[|`)/, '').slice(0, 1).toUpperCase()}–${c.at(-1).replace(/^- (\[\[|`)/, '').slice(0, 1).toUpperCase()}`;

const effectChunks = chunk(pages.map(p => `- [[${p.slug}]]: ${p.summary}`), SECTION);
const effectSections = effectChunks.map((c, i) => `## Effect pages from vfx-open-source-refs, ${span(c)}\n${c.join('\n')}[^sp${i + 1}]\n\n[^sp${i + 1}]: measured ${date} · Lune read, read-only, of the files each page cites in ${FOLDER}\n`);

const baseOf = l => /^- `([^`]+)`/.exec(l)[1].split('/').pop();
const fresh = items.filter(l => !named.has(baseOf(l))).sort((a, b) => baseOf(a).localeCompare(baseOf(b)));
const defsOf = l => [...new Set([...l.matchAll(/\[\^([^\]]+)\]/g)].map(m => m[1]))].filter(k => defs.has(k));
const otherChunks = chunk(fresh, SECTION, l => l.length + 1 + defsOf(l).reduce((n, k) => n + defs.get(k).length + 1, 0));
const otherSections = otherChunks.map(c => {
  const used = [...new Set(c.flatMap(defsOf))];
  return `## Other files in vfx-open-source-refs, ${span(c)}\n${c.join('\n')}\n\n${used.map(k => defs.get(k)).join('\n')}\n`;
});

const kept = sections.filter(s => !s.startsWith('## Effect pages from vfx-open-source-refs'));
const at = kept.findIndex(s => s.startsWith('## Packs and non-effect files'));
const join = secs => secs.map(s => s.trimEnd()).join('\n\n') + '\n';
// Past lint's maxPageChars the source page can't be read whole, so the other files' lines then go on pages of their own,
// vfx-open-source-refs-files.md, -2.md…, which the source page links. They aren't kind source: lint warns on two source
// pages on one source.
const PAGE = 36000, FILES = 'vfx-open-source-refs-files';
let middle = [...effectSections, ...otherSections];
if (join([...kept, ...middle]).length > PAGE) {
  const parts = [[]];
  for (const s of otherSections) {
    if (parts.at(-1).length && join(parts.at(-1)).length + s.length > PAGE - 1000) parts.push([]);
    parts.at(-1).push(s);
  }
  const names = parts.map((_, i) => (i ? `${FILES}-${i + 1}` : FILES));
  const spanOf = secs => `${/, (\S+)–/.exec(secs[0])[1]}–${/–(\S+)\n/.exec(secs.at(-1))[1]}`;
  parts.forEach((secs, i) => {
    const sp = spanOf(secs);
    const fm = `---\ntype: page\ndomain: roblox-dev\nkind: entity\ntopic: vfx-effects\nsummary: 'Files ${sp} of the user''s vfx-open-source-refs folder that have no effect page of their own: what each holds.'\nauthor: agent\ncreated: ${date}\nupdated: ${date}\n---\n`;
    const intro = `# Other files in vfx-open-source-refs, ${sp}\n\nFiles ${sp} of [[${sourceName.slice(0, -3)}|the VFX open-source refs]] that have no effect page of their own, with what each holds${parts.length > 1 ? `. Part ${i + 1} of ${parts.length}: ${names.filter((_, j) => j !== i).map(n => `[[${n}]]`).join(', ')} hold the rest` : ''}.\n`;
    write(`${names[i]}.md`, `${fm}\n${intro}\n${join(secs)}`);
  });
  middle = [...effectSections, `## Other files in vfx-open-source-refs\nThe files with no effect page of their own, with what each holds, are on ${names.map((n, i) => `[[${n}]] (${spanOf(parts[i])})`).join(', ')}.\n`];
}
const out = join([...kept.slice(0, at), ...middle, ...kept.slice(at)]);
write(sourceName, front.replace(/^updated: .*$/m, `updated: ${date}`) + '\n' + out.replace(/^\n+/, ''));

// The topic page lists its sources; the source page is how a session reaches the effect pages, so it goes there too.
const topicPath = path.join(target, 'vfx-effects.md');
let topic = fs.readFileSync(topicPath, 'utf8');
if (!topic.includes(`[[${sourceName.slice(0, -3)}`)) {
  topic = topic.replace(/^## Sources\n/m, `## Sources\n- [[${sourceName.slice(0, -3)}|VFX open-source refs]]: the user's Roblox effect files, with a page per effect\n`);
}
fs.writeFileSync(topicPath, topic.replace(/^updated: .*$/m, `updated: ${date}`));
console.log(`copied ${copied} pages; source page lists ${pages.length} effect pages in ${effectSections.length} sections and ${fresh.length} new file lines (${items.length - fresh.length} skipped as already named) in ${otherSections.length} sections`);
fs.mkdirSync(path.dirname(manifest), { recursive: true });
fs.writeFileSync(manifest, JSON.stringify([...written].sort(), null, 1) + '\n');
for (const p of problems) console.error(p);
if (problems.length) process.exit(1);
