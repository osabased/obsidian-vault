// Writes the measured timing of the bundle's KeyframeSequences into the vault, or checks what is there.
//   node anim.mjs <vault>           write the sheets, the ranges on the synthesis page and the effect pages' blocks
//   node anim.mjs <vault> --check   recompute every block and fail on any difference, on a timing number written
//                                   outside a block on the animation pages, or on a counted row missing from the sheets
// Every number comes from anim-measure.mjs. Kinds come from the rules in kindOf, then from catalog/anim-kinds.json
// ({"<row id>": "<kind>"}), which sits beside the catalog because the rows it names can't go in tracked files.
import fs from 'node:fs';
import path from 'node:path';
import { measureBundle } from './anim-measure.mjs';
import { BUNDLE, rowsOf, SHEET_PAGE, filesCited, numOf } from './common.mjs';

const [VAULT, ...rest] = process.argv.slice(2);
const CHECK = rest.includes('--check');
const ANIM = `${VAULT}/wiki/roblox-dev/animation`;
const VFX = `${VAULT}/wiki/roblox-dev/vfx-effects`;
const START = '<!-- anim:start -->', END = '<!-- anim:end -->';
const TODAY = new Date().toISOString().slice(0, 10);
const SYNTH = 'reference-move-timing';
const TOOL = '`node .claude/ingest-catalog/tools/anim.mjs`';

// The kinds counted, in the order the pages show them, and those left out with why.
const KINDS = {
  combo: ['Combo hits', 'combo hits (M1 strings)'],
  skill: ['Skills and attack moves', 'skills and single attack moves'],
  paired: ['Grabs, finishers and paired moves', 'grabs, finishers and two-character moves, the attacker\'s side'],
  emote: ['Emotes', 'emotes and taunts'],
  cinematic: ['Cutscenes and showcases', 'cutscenes and showcases: 8 s or longer, or named so'],
};
const LEFT_OUT = ['victim', 'reaction', 'idle', 'locomotion', 'equip', 'still', 'rig', 'empty'];

const overrides = (() => { try { return JSON.parse(fs.readFileSync(`${VAULT}/catalog/anim-kinds.json`, 'utf8')); } catch { return {}; } })();

// The model a sequence belongs to: the path segment above AnimSaves or AnimExports, else the one holding it.
const modelOf = p => { const s = p.split('/'); const i = s.findIndex(x => /^Anim(Saves|Exports)$/.test(x)); return (i > 0 ? s[i - 1] : s.at(-2) ?? '').toLowerCase(); };

const tally = (o, k, n = 1) => { o[k] = (o[k] ?? 0) + n; };
const groupBy = (xs, key) => { const g = new Map(); for (const x of xs) { const k = key(x); g.set(k, [...(g.get(k) ?? []), x]); } return g; };

function kindOf(x, all) {
  if (overrides[x.row.id]) return overrides[x.row.id];
  const { m } = x;
  const name = x.row.name ?? '';
  const model = modelOf(x.row.path);
  if (!(m.length > 0) || m.keyframes < 2) return 'empty';
  if (!m.character) return 'rig';
  if (m.still) return 'still';
  if (/victim|\bvic\b/i.test(name) || /victim|^vic$/.test(model)) return 'victim';
  if (/hit ?reaction|parr(y|ied)|blockbroken|knocked|revive|clash|^block$/i.test(name)) return 'reaction';
  if (m.priority === 'Idle' || /idle/i.test(name)) return 'idle';
  if (m.priority === 'Movement' || /walk|\brun\d*\b|dash|wall ?run|ledge|landed/i.test(name)) return 'locomotion';
  if (/^(un)?equip$/i.test(name)) return 'equip';
  if (m.length >= 8 || /cutscene|cinema|intro|outro/i.test(name)) return 'cinematic';
  if (/^(m1|combat)[ _]?\d|uptilt|downslam/i.test(name)) return 'combo';
  if (/finisher|grab|grip|^user\b/i.test(name) || /^user/.test(model)) return 'paired';
  if (/dance|танец|roar|emote|taunt/i.test(name)) return 'emote';
  // A second character in the same file with a sequence of the same length: one side of a two-character move.
  const twin = all.some(y => y.file === x.file && y !== x && y.m.character && modelOf(y.row.path) !== model && Math.abs(y.m.length - m.length) < 0.05);
  return twin ? 'paired' : 'skill';
}

const files = [...new Set(fs.readFileSync(`${VAULT}/catalog/ref.jsonl`, 'utf8').split('\n')
  .filter(l => l.includes('"KeyframeSequence"') && l.includes(`"${BUNDLE}/`))
  .map(l => JSON.parse(l)).filter(r => r.part_class === 'KeyframeSequence' && r.source_file?.startsWith(`${BUNDLE}/`))
  .map(r => r.source_file.slice(BUNDLE.length + 1)))].sort();
const { measured, mismatches } = await measureBundle(VAULT, files);
if (mismatches.length) { console.error(`${mismatches.length} rows disagree with their catalog counts:\n${mismatches.join('\n')}`); process.exit(1); }
for (const x of measured) x.kind = kindOf(x, measured);
const unknown = measured.filter(x => !KINDS[x.kind] && !LEFT_OUT.includes(x.kind));
if (unknown.length) { console.error(`unknown kinds in catalog/anim-kinds.json: ${unknown.map(x => `${x.row.id}=${x.kind}`).join(', ')}`); process.exit(1); }
const counted = measured.filter(x => KINDS[x.kind]);

// One line per sequence in a file: rows holding the same keys and poses share it. Exports, saves and copies repeat
// one move, in a file and across files; the ranges count each move once, from the first file holding it.
const lines = [...groupBy(counted, x => `${x.file}\n${x.sig}`).values()].map(xs => ({ ...xs[0], rows: xs.map(y => y.row) }));
const firstFile = new Map();
for (const l of lines) if (!firstFile.has(l.sig)) firstFile.set(l.sig, l.file);
for (const l of lines) l.copyOf = firstFile.get(l.sig) === l.file ? null : firstFile.get(l.sig);
const seqs = lines.filter(l => !l.copyOf);
const madeOf = new Map();
for (const r of rowsOf(VAULT, ...files)) if (r.made && !madeOf.has(r.source_file.slice(BUNDLE.length + 1))) madeOf.set(r.source_file.slice(BUNDLE.length + 1), r.made);

const f2 = x => (Math.round(x * 100) / 100).toFixed(2);
const pct = (a, b) => `${Math.round((100 * a) / b)}%`;
const SHORT = { Torso: 'torso', Head: 'head', 'Right Arm': 'R arm', 'Left Arm': 'L arm', 'Right Leg': 'R leg', 'Left Leg': 'L leg' };
const cell = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
const nearest = (t, beats) => beats.reduce((b, v) => (Math.abs(v - t) < Math.abs(b - t) ? v : b), Infinity);
const eventsText = m => {
  const ev = m.events.filter(e => !e.keyframe || e.name !== 'Keyframe');
  if (!ev.length) return '—';
  const shown = ev.slice(0, 5).map(e => `${cell(e.name)}${e.keyframe ? ' (key)' : ''} ${f2(e.t)}`);
  return shown.join(', ') + (ev.length > 5 ? `, +${ev.length - 5}` : '');
};
const poseCount = eases => Object.values(eases).reduce((a, b) => a + b, 0);
const easeShares = (eases, n = Infinity) => Object.entries(eases).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${pct(v, poseCount(eases))}`).join(', ');
const ids = s => s.rows.map(r => `#${numOf(r)}`).join(', ');
// A footnote keeps the date it was first measured on while its text is unchanged.
function dateIn(old, label) {
  const m = new RegExp(`^${label.replace(/[[\]^]/g, '\\$&')}: measured (\\d{4}-\\d\\d-\\d\\d)`, 'm').exec(old ?? '');
  return m?.[1] ?? TODAY;
}
const foot = (label, old, what) => `${label}: measured ${dateIn(old, label)} · anim.mjs: a Lune read (read-only) of the poses ${what}`;
const beatsText = m => (m.beats.length > 6 ? `${m.beats.slice(0, 6).map(f2).join(', ')}, +${m.beats.length - 6}` : m.beats.map(f2).join(', '));
const HEAD = '| Sequence | Rows | Length | Keys | Fastest | Half-speed burst | Beats | Joints in order | Markers and named keys | Easing |\n|---|---|---|---|---|---|---|---|---|---|';
const rowLine = (s, ids, note = '') => `| ${cell(s.row.name)}${note}${s.copyOf ? ` (same as in \`${s.copyOf}\`)` : ''} | ${ids} | ${f2(s.m.length)} | ${s.m.keyframes} | ${f2(s.m.peak)} (${pct(s.m.peak, s.m.length)}) | ${f2(s.m.burst[0])}–${f2(s.m.burst[1])} | ${beatsText(s.m)} | ${s.m.lead.map(j => SHORT[j]).join(', ')} | ${eventsText(s.m)} | ${easeShares(s.m.eases, 2)} |`;
const KEY = 'Times in seconds from the sequence\'s start. Fastest: when the six R6 joints together turn fastest, with its share of the length; it is where the motion peaks, not where a hit lands. Half-speed burst: the stretch around it at half that speed or more. Beats: every top of half the peak speed or more, 0.2 apart. Joints in order: the joints reaching 30% of the strongest joint\'s top speed within the burst, by when they peak. Easing: the two commonest pose easing styles.';

// --- Sheets: every counted sequence, by kind, grouped by file.
function sheet(kind, old) {
  const [title, what] = KINDS[kind];
  const mine = lines.filter(s => s.kind === kind);
  const byFile = groupBy(mine, s => s.file);
  const sections = [];
  let cur = null, n = 0;
  for (const [file, ss] of byFile) {
    n++;
    const made = madeOf.get(file);
    const part = [`**\`${file}\`** (${made ? `last saved ${made}` : 'undated'})[^f${n}]`, '', HEAD,
      ...ss.map(s => rowLine(s, ids(s))), ''];
    const note = foot(`[^f${n}]`, old, `in ${BUNDLE}/${file}; row ids (#n) are this file's rows in catalog/ref.jsonl`);
    const size = part.join('\n').length;
    if (!cur || cur.size + size > 4800) sections.push(cur = { files: [], body: [], foot: [], size: 0 });
    cur.files.push(file); cur.body.push(...part); cur.foot.push(note); cur.size += size + note.length;
  }
  const skeleton = ['---', 'type: page', 'domain: roblox-dev', 'kind: entity', 'topic: animation',
    `summary: 'Measured timing of every KeyframeSequence in the user''s vfx-open-source-refs folder that is one of its ${what.replace(/'/g, "''")}: length, fastest moment, beats, joint order, markers.'`,
    'author: agent', `created: ${TODAY}`, `updated: ${TODAY}`, '---', '', `# Reference move timing: ${title.toLowerCase()}`, ''].join('\n');
  const out = [START, `${mine.filter(s => !s.copyOf).length} sequences in ${mine.reduce((a, s) => a + s.rows.length, 0)} rows: ${what}. Ranges across kinds and how to use them: [[${SYNTH}]]. ${KEY} Each file's age is when it was last saved; the timing is what that file holds, not current practice.`, ''];
  sections.forEach((sec, i) => {
    const a = sec.files[0], b = sec.files.at(-1);
    const n = sec.body.filter(l => l.startsWith('| ') && !l.startsWith('| Sequence')).length;
    out.push(`## ${title}${sections.length > 1 ? `, ${a[0].toUpperCase()}–${b[0].toUpperCase()}${countOf(sections, i)}` : ''}`, '',
      `${n} sequence lines from ${sec.files.length} file${sec.files.length > 1 ? 's' : ''}: ${sec.files.map(f => `\`${f}\``).join(', ')}.`, '', ...sec.body, ...sec.foot, '');
  });
  out.push(`Generated by ${TOOL}; rerun it rather than edit.`, END);
  return { skeleton, block: out.join('\n') };
}
// Two sections can start and end on the same letters; number them then.
function countOf(sections, i) {
  const key = s => `${s.files[0][0].toUpperCase()}${s.files.at(-1)[0].toUpperCase()}`;
  const same = sections.filter(s => key(s) === key(sections[i]));
  return same.length > 1 ? ` (${same.indexOf(sections[i]) + 1})` : '';
}

// --- Ranges by kind for the synthesis page.
const median = xs => { const s = [...xs].sort((a, b) => a - b); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))]; };
const spread = xs => `median ${f2(median(xs))}, middle half ${f2(q(xs, 0.25))}–${f2(q(xs, 0.75))}, all ${f2(Math.min(...xs))}–${f2(Math.max(...xs))}`;
const HIT = /hit|slash|stab|impact|swarm|dismantle|uppercut|strike|punch|kick/i;
function ranges(old) {
  const out = [START, `Generated by ${TOOL} from the sheets' sequences, each counted once however many rows hold it; rerun it rather than edit. Times in seconds.[^r1]`, ''];
  for (const kind of Object.keys(KINDS)) {
    const ss = seqs.filter(s => s.kind === kind);
    if (!ss.length) continue;
    const [title] = KINDS[kind];
    // Rows and files as the kind's sheet counts them, copies included; the ranges below count each sequence once.
    const all = lines.filter(s => s.kind === kind);
    const rows = all.reduce((a, s) => a + s.rows.length, 0);
    const m = ss.map(s => s.m);
    const first = {};
    for (const x of m) tally(first, SHORT[x.lead[0]]);
    const eases = {};
    for (const x of m) for (const [k, v] of Object.entries(x.eases)) tally(eases, k, v);
    const files = [...new Set(all.map(s => s.file))];
    const dated = files.map(f => madeOf.get(f)).filter(Boolean).sort();
    const marked = ss.filter(s => s.m.events.some(e => !e.keyframe));
    const hits = ss.flatMap(s => s.m.events.filter(e => !e.keyframe && HIT.test(e.name)).map(e => ({ s, e, d: e.t - nearest(e.t, s.m.beats), dp: e.t - s.m.peak })));
    const byLength = [...ss].sort((a, b) => a.m.length - b.m.length || a.file.localeCompare(b.file));
    const med = median(m.map(x => x.length));
    const mid = byLength.reduce((b, s) => (Math.abs(s.m.length - med) < Math.abs(b.m.length - med) ? s : b));
    const cite = s => `\`${s.file}\` #${numOf(s.rows[0])} (${cell(s.row.name)}, ${f2(s.m.length)})`;
    out.push(`## ${title}`, '',
      `- ${title}: ${ss.length} sequences, in ${rows} rows of ${files.length} files: [[reference-move-timing-${kind}]]. ${!dated.length ? `All ${files.length} undated` : `Files last saved ${dated[0] === dated.at(-1) ? dated[0] : `${dated[0]} to ${dated.at(-1)}`}${dated.length < files.length ? `, ${files.length - dated.length} undated` : ''}`}.`,
      `- Length: ${spread(m.map(x => x.length))}.`,
      `- Shortest, nearest the median and longest: ${[...new Set([byLength[0], mid, byLength.at(-1)])].map(cite).join('; ')}.`,
      `- Fastest moment: ${spread(m.map(x => x.peak))}; as a share of the length, median ${pct(median(m.map(x => x.peak / x.length)), 1)}.`,
      `- Half-speed burst, how long: ${spread(m.map(x => x.burst[1] - x.burst[0]))}.`,
      `- Beats per sequence: median ${median(m.map(x => x.beats.length))}, all ${Math.min(...m.map(x => x.beats.length))}–${Math.max(...m.map(x => x.beats.length))}; per second, median ${f2(median(m.map(x => x.beats.length / x.length)))}.`,
      `- Joint that peaks first: ${Object.entries(first).sort((a, b) => b[1] - a[1]).map(([j, c]) => `${j} in ${c}`).join(', ')}.`,
      `- Keys per second: ${spread(m.map(x => x.keyframes / x.length)).replace(/(\d+)\.\d\d/g, '$1')}.`,
      `- Pose easing: ${easeShares(eases)} of ${poseCount(eases)} poses.`,
      `- Markers: ${marked.length} of ${ss.length} sequences carry any.${hits.length ? ` ${hits.length} are named for a hit (Hit, Slash, Stab, Impact and the like): ${hits.filter(h => Math.abs(h.d) <= 0.05).length} sit within 0.05 of a beat, ${hits.filter(h => Math.abs(h.dp) <= 0.05).length} within 0.05 of the fastest moment; marker time minus its nearest beat, median ${f2(median(hits.map(h => h.d)))}.` : ''}`,
      '');
  }
  out.push(foot('[^r1]', old, `of each KeyframeSequence in ${BUNDLE}/, matched to its rows in catalog/ref.jsonl; the files and rows are on the sheets linked above`), '', END);
  return out.join('\n');
}

// --- Effect pages: the timing of the sequences in the one file the page covers.
const pageFiles = new Map(fs.readdirSync(VFX).filter(f => f.endsWith('.md') && !SHEET_PAGE.test(f))
  .map(f => [f.slice(0, -3), filesCited(fs.readFileSync(`${VFX}/${f}`, 'utf8'))]));
const effectPageOf = new Map();
for (const [base, fs_] of pageFiles) if (fs_.length === 1 && !/-files(-\d+)?$|^reference-file-ages$/.test(base)) {
  const was = effectPageOf.get(fs_[0]);
  if (!was || base.length < was.length || (base.length === was.length && base < was)) effectPageOf.set(fs_[0], base);
}
function effectBlock(file, old) {
  const ss = lines.filter(s => s.file === file);
  const made = madeOf.get(file);
  return [START, '## Animation timing', '',
    `Measured from the poses of its KeyframeSequences, ${made ? `as last saved ${made}` : 'undated'}: what this file holds, not current practice. ${KEY} The same columns for every reference move, and ranges by kind: [[${SYNTH}]].[^anim-1]`, '',
    HEAD, ...ss.map(s => rowLine(s, ids(s), ` (${KINDS[s.kind][0].toLowerCase()})`)), '',
    foot('[^anim-1]', old, `in ${BUNDLE}/${file}`), '',
    `Generated by ${TOOL}; rerun it rather than edit.`, END].join('\n');
}
const blockOf = text => { const a = text.indexOf(START), b = text.indexOf(END); return a >= 0 && b > a ? text.slice(a, b + END.length) : null; };
// The synthesis page's prose is written by hand around its block; this is what it starts from.
const SYNTH_SKELETON = ['---', 'type: page', 'domain: roblox-dev', 'kind: synthesis', 'topic: animation',
  "summary: 'Measured timing ranges of the R6 moves in the user''s reference files, by kind of move.'",
  'author: agent', `created: ${TODAY}`, `updated: ${TODAY}`, '---', '', '# Reference move timing', ''].join('\n');
// The block goes before the page's closing footnotes, or replaces the one already there.
function withBlock(text, block) {
  if (text == null) return null;
  const was = blockOf(text);
  if (was) return text.replace(was, () => block);
  const lines = text.replace(/\n+$/, '').split('\n');
  let i = lines.length;
  while (i > 0 && (/^\[\^[^\]]+\]:/.test(lines[i - 1]) || lines[i - 1].trim() === '' || /^ {4}\S/.test(lines[i - 1]))) i--;
  return [...lines.slice(0, i), '', block, '', ...lines.slice(i)].join('\n').replace(/\n{3,}/g, '\n\n') + '\n';
}

// --- Write or check.
const read = f => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null);
const want = new Map();
for (const kind of Object.keys(KINDS)) if (lines.some(s => s.kind === kind)) {
  const f = `${ANIM}/reference-move-timing-${kind}.md`;
  const { skeleton, block } = sheet(kind, read(f));
  want.set(f, { block, skeleton });
}
const synthFile = `${ANIM}/${SYNTH}.md`;
want.set(synthFile, { block: ranges(read(synthFile)), skeleton: SYNTH_SKELETON });
const effectFiles = [...new Set(lines.map(s => s.file))].filter(f => effectPageOf.has(f));
for (const file of effectFiles) {
  const f = `${VFX}/${effectPageOf.get(file)}.md`;
  want.set(f, { block: effectBlock(file, read(f)) });
}

const stale = [];
for (const [f, w] of want) {
  const old = read(f);
  const next = withBlock(old ?? w.skeleton, w.block);
  if (blockOf(old ?? '') !== w.block) stale.push(`${path.relative(VAULT, f)}: ${old == null ? 'missing' : blockOf(old) ? 'block differs' : 'no block'}`);
  if (next == null) continue;
  if (!CHECK && next !== old) fs.writeFileSync(f, next);
}

// A timing number in the animation pages' own prose must come from a block.
const prose = [];
for (const f of want.keys()) {
  if (!f.startsWith(ANIM)) continue;
  const text = read(f);
  if (!text) continue;
  const blocks = new Set(text.split(START).slice(1).flatMap(x => x.split(END)[0].match(/\d+(?:\.\d+)?/g) ?? []));
  const outside = text.split(START).map((x, i) => (i ? x.split(END).slice(1).join(END) : x)).join('\n').replace(/^---[\s\S]*?\n---\n/, '');
  for (const m of outside.matchAll(/\b\d+(?:\.\d+)?(?=\s?(?:s|sec|seconds?)\b)/g)) if (!blocks.has(m[0])) prose.push(`${path.relative(VAULT, f)}: ${m[0]} s is not in a block`);
}

// Coverage: every counted row is listed on its kind's sheet.
const listed = new Set();
for (const kind of Object.keys(KINDS)) {
  const text = read(`${ANIM}/reference-move-timing-${kind}.md`) ?? '';
  const block = blockOf(text) ?? '';
  for (const sec of block.split(/^\*\*`/m).slice(1)) {
    const file = sec.slice(0, sec.indexOf('`'));
    for (const m of sec.matchAll(/#(\d+)/g)) listed.add(`${BUNDLE.split('/').at(-1)}/${file}#${m[1]}`);
  }
}
const unlisted = counted.filter(x => !listed.has(x.row.id));
const covered = counted.length - unlisted.length;
const why = {}, by = {};
for (const x of measured) tally(KINDS[x.kind] ? by : why, x.kind);

console.log(`rows ${measured.length} in ${files.length} files; counted ${counted.length} (${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ')}) as ${lines.length} lines, ${seqs.length} distinct sequences`);
console.log(`left out: ${LEFT_OUT.filter(k => why[k]).map(k => `${k} ${why[k]}`).join(', ')}`);
console.log(`coverage: ${covered} of ${counted.length} counted rows on a sheet`);
console.log(`effect pages: ${effectFiles.length} files with counted sequences have one; ${[...new Set(lines.map(s => s.file))].length - effectFiles.length} have none`);
if (CHECK) {
  for (const s of [...stale, ...prose, ...unlisted.map(x => `${x.row.id} is not on its sheet`)]) console.log(`FAIL ${s}`);
  const ok = !stale.length && !prose.length && covered === counted.length;
  console.log(ok ? 'anim check: green' : `anim check: RED (${stale.length} stale, ${prose.length} loose numbers, ${counted.length - covered} rows not listed)`);
  process.exit(ok ? 0 : 1);
} else console.log(`wrote ${stale.length} pages`);
