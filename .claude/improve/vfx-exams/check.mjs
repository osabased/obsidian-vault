// The check on the gate's exams for the distilled VFX effect pages. It fails while an effect page has fewer than --min (1)
// exams in the gate's store, while an exam fails on today's pages, or while a planted fault goes uncaught: each exam's
// fact is cut from its page and sheets (the lines holding all its `cut` words) in a copy of the vault, and the exam must
// then fail. Faults on different pages are planted together, one exam a page a round; the copy runs this checkout's tools.
// With --pick, the exams come from --exams (gen.mjs's candidates), and up to --per caught exams a page are written to
// the --pick file, kinds spread, for seed-exams.mjs to install; coverage is then judged on the picked exams.
// usage: node check.mjs <vault> [--exams <file>] [--min 1] [--copy <dir>] [--pick <out.jsonl> --per 2]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EFFECTS, SHEET, effectSlugs, option, spread } from './lib.mjs';

const args = process.argv.slice(2);
const opt = k => option(args, k);
const root = path.resolve(args[0] ?? '');
if (!args[0] || args[0].startsWith('--')) { console.error('usage: node check.mjs <vault> [--exams <file>] [--min 1] [--copy <dir>] [--pick <out.jsonl> --per 2]'); process.exit(2); }
const MIN = Number(opt('--min') ?? 1);
const PER = Number(opt('--per') ?? 2);
const pickOut = opt('--pick');
const tools = path.resolve(import.meta.dirname, '../../../tools');

const pages = effectSlugs(fs.readdirSync(path.join(root, EFFECTS)));
const slugOf = e => e.page.split('/')[1];

// The copy: the vault without git and worktrees, raw/ hard-linked (the faults touch only pages), and this checkout's tools.
const SKIP = new Set(['.git', '.codegraph', '.live', 'x', 'node_modules', 'tools']);
function copyTree(src, dst, link) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) { if (s !== path.join(root, '.claude', 'worktrees')) copyTree(s, d, link); continue; }
    if (!e.isFile()) continue;
    if (link) { try { fs.linkSync(s, d); continue; } catch {} }
    fs.copyFileSync(s, d);
    const st = fs.statSync(s);
    fs.utimesSync(d, st.atime, st.mtime);
  }
}
const own = opt('--copy');
const copy = own ? path.resolve(own) : fs.mkdtempSync(path.join(os.tmpdir(), 'vfx-exams-'));
const t0 = performance.now();
if (!own || !fs.existsSync(path.join(copy, 'vault.config.json'))) {
  for (const e of fs.readdirSync(root, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const s = path.join(root, e.name), d = path.join(copy, e.name);
    if (e.isDirectory()) copyTree(s, d, e.name === 'raw');
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}
fs.rmSync(path.join(copy, 'tools'), { recursive: true, force: true });
copyTree(tools, path.join(copy, 'tools'), false);
// A page edited within settleSeconds is held back from lookups; the faults are edits.
const localFile = path.join(copy, 'vault.local.json');
const local = fs.existsSync(localFile) ? JSON.parse(fs.readFileSync(localFile, 'utf8')) : {};
fs.writeFileSync(localFile, JSON.stringify({ ...local, delivery: { ...local.delivery, settleSeconds: 0 } }, null, 2));
const copyMs = performance.now() - t0;

const { replay, positions } = await import(pathToFileURL(path.join(copy, 'tools/lib/improve/replay.mjs')).href);
const { readJsonl } = await import(pathToFileURL(path.join(copy, 'tools/lib/vault.mjs')).href);
const exams = readJsonl(opt('--exams') ?? path.join(root, '.state/improve/exams.jsonl')).filter(e => e.from === 'vfx');
const dir = path.join(copy, EFFECTS);
const files = fs.readdirSync(dir);
const filesOf = slug => files.filter(f => f === `${slug}.md` || SHEET.exec(f)?.[1] === slug);
// A line holds a word where the grader would find it.
const holds = (line, w) => positions(line.toLowerCase(), w.toLowerCase()).length > 0;

function plant(group) {
  const saved = new Map();
  const cut = {};
  for (const e of group) {
    cut[e.id] = 0;
    for (const f of filesOf(slugOf(e))) {
      const p = path.join(dir, f);
      // A group holds one exam a page, so each file is cut once from its saved text.
      const text = fs.readFileSync(p, 'utf8');
      saved.set(p, { text, st: fs.statSync(p) });
      const lines = text.split('\n');
      const kept = lines.filter(l => !e.cut.every(w => holds(l, w)));
      cut[e.id] += lines.length - kept.length;
      if (kept.length < lines.length) fs.writeFileSync(p, kept.join('\n'));
    }
  }
  return { cut, undo: () => { for (const [p, { text, st }] of saved) { fs.writeFileSync(p, text); fs.utimesSync(p, st.atime, st.mtime); } } };
}

const t1 = performance.now(), c1 = process.cpuUsage();
const today = await replay(exams);
const failing = exams.filter(e => !today.per[e.id].pass);
const passing = exams.filter(e => today.per[e.id].pass);
const byPage = Map.groupBy(passing, slugOf);
const rounds = Math.max(0, ...[...byPage.values()].map(l => l.length));
const caught = new Set(), uncaught = [];
for (let k = 0; k < rounds; k++) {
  const group = [...byPage.values()].map(l => l[k]).filter(Boolean);
  const { cut, undo } = plant(group);
  try {
    const r = await replay(group);
    for (const e of group) {
      if (cut[e.id] && !r.per[e.id].pass) caught.add(e.id);
      else uncaught.push(`${e.id} (${cut[e.id] ? 'still passes' : 'no line holds its fact'})`);
    }
  } finally { undo(); }
}
const cpu = process.cpuUsage(c1);

let judged = exams;
if (pickOut) {
  // Spread the picks over kinds: the page's first caught exam of each kind in turn.
  judged = pages.flatMap(slug => {
    const mine = (byPage.get(slug) ?? []).filter(e => caught.has(e.id));
    return spread(Map.groupBy(mine, e => e.fact).values(), PER);
  });
  fs.writeFileSync(pickOut, judged.map(e => JSON.stringify(e)).join('\n') + '\n');
}
const count = Map.groupBy(judged, slugOf);
const thin = pages.filter(p => (count.get(p)?.length ?? 0) < MIN);
if (!own) fs.rmSync(copy, { recursive: true, force: true });

const lines = [
  `${pages.length} effect pages, ${exams.length} exams; ${pages.length - thin.length} pages have ${MIN} or more${pickOut ? ` picked (${judged.length} written to ${pickOut})` : ''}, ${pages.filter(p => (count.get(p)?.length ?? 0) >= 2).length} have 2 or more`,
  `${passing.length}/${exams.length} pass on today's pages; ${caught.size}/${passing.length} planted faults caught in ${rounds} rounds`,
  `copy ${Math.round(copyMs)} ms; replays ${Math.round(performance.now() - t1)} ms wall, ${Math.round((cpu.user + cpu.system) / 1000)} ms CPU`,
];
const red = [
  ...thin.map(p => `page ${p} has ${count.get(p)?.length ?? 0} exams`),
  ...(pickOut ? [] : [...failing.map(e => `${e.id} fails on today's pages`), ...uncaught.map(u => `uncaught fault: ${u}`)]),
];
console.log(lines.join('\n'));
if (red.length) { console.log(`RED, ${red.length}:\n${red.join('\n')}`); process.exit(1); }
console.log('GREEN');
