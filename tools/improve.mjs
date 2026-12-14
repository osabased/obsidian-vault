import fs from 'node:fs';
import { vaultPath, toolsPath, statePath, filesIn, readJsonSafe, writeText, readJsonl, appendJsonl, withLockAsync, changeRows, shortHash, today } from './lib/vault.mjs';
import { parse } from './lib/frontmatter.mjs';
import { pageHash } from './lib/page-hash.mjs';
import { toolsTree } from './lib/canary.mjs';
import { checkTable, readExams, replay, examsFile } from './lib/improve/replay.mjs';

const USAGE = `usage: node tools/improve.mjs due|nightly [--json]
due hashes the vault's inputs (each page's text, the tools, the list of saved sources, the exams) and compares them with
the last run's. When they changed, it replays the exams through the vault's own lookup, for free, and reports a drop
against the last replay as red. nightly first refreshes the saved sources due (tools/refresh.mjs), then runs due, then
a round only when a reason is red. Each run appends a row to
.state/improve/rounds.jsonl. Neither runs a model or spends anything.`;

// The change journal's kind for a page the loop itself lands, which is never a reason to run again.
export const LOOP_KIND = 'improve';
const SHOWN = 5;
// Five replays of the same vault ranged 781-1,234 ms a question (1.58x), so ms needs a wider margin than chars.
const GROWTH = { chars: 1.05, ms: 2 };
// Below this many ms a question, a slower lookup is scheduling noise, not a regression.
const MS_FLOOR = 25;
// A lock a killed run left is taken over only on the second try, so a start waits briefly before it skips.
const LOCK_WAIT_MS = 1000;

const fail = (msg, code) => { console.error(msg); process.exit(code); };
const args = process.argv.slice(2);
const json = args.includes('--json');
const words = args.filter(a => a !== '--json');
if (words.length !== 1 || !['due', 'nightly'].includes(words[0])) fail(USAGE, 2);
const cmd = words[0];

const INPUTS = () => statePath('improve', 'inputs.json');
const ROUNDS = () => statePath('improve', 'rounds.jsonl');
const LOCK = () => statePath('improve', 'run.lock');

const pageKey = rel => rel.replace(/^wiki\//, '').replace(/\.md$/, '');
const named = (list, total = list.length) => `${list.slice(0, SHOWN).join(', ')}${total > SHOWN ? `, and ${total - SHOWN} more` : ''}`;

// A .live copy names its git tree; the working tools/, which the scheduled run uses, has none, so its files are hashed.
function codeHash() {
  const tree = toolsTree();
  if (tree !== 'working') return tree;
  const dir = toolsPath();
  return shortHash(filesIn(dir).sort().map(f => `${f}\0${fs.readFileSync(`${dir}/${f}`, 'utf8').replaceAll('\r\n', '\n')}`).join('\0'));
}

function readInputs() {
  const pages = {};
  for (const f of filesIn(vaultPath('wiki'), '.md').sort()) pages[`wiki/${f}`] = pageHash(parse(fs.readFileSync(vaultPath('wiki', ...f.split('/')), 'utf8')).body);
  let exams = '';
  try { exams = shortHash(fs.readFileSync(examsFile(), 'utf8')); } catch {}
  return { pages, code: codeHash(), sources: filesIn(vaultPath('raw', 'refs')).sort(), exams };
}
const inputsHash = i => shortHash(JSON.stringify([i.pages, i.code, shortHash(i.sources.join('\n')), i.exams]));

// Each page's hash as the loop's latest journaled write left it, null for a page it deleted.
function loopWrites(since) {
  const out = new Map();
  for (const row of changeRows(since)) {
    if (row.kind !== LOOP_KIND || !Array.isArray(row.files)) continue;
    for (const f of row.files) out.set(f.rel, f.after === null ? null : pageHash(parse(f.after).body));
  }
  return out;
}

function pagesChanged(c) {
  const { pages: was } = c.before;
  const { pages: is } = c.now;
  const moved = [...new Set([...Object.keys(was), ...Object.keys(is)])].filter(rel => was[rel] !== is[rel]);
  if (!moved.length) return null;
  const loop = loopWrites(today(new Date(c.before.at)));
  const theirs = moved.filter(rel => !(loop.has(rel) && loop.get(rel) === (is[rel] ?? null)));
  if (!theirs.length) return null;
  const counts = [['added', r => !(r in was)], ['edited', r => r in was && r in is], ['removed', r => !(r in is)]]
    .map(([what, test]) => [what, theirs.filter(test).length]).filter(([, n]) => n).map(([what, n]) => `${n} ${what}`);
  return `${counts.join(', ')}: ${named(theirs.map(pageKey))}`;
}

// A change to an input makes the replay run; it is no fault in itself. A new entry is a name and a detect function.
const CHANGES = checkTable('reason', {
  'first-run': { detect: c => (c.before ? null : 'no inputs recorded yet, so this run records them') },
  'pages-changed': { detect: c => c.before && pagesChanged(c) },
  'code-changed': { detect: c => (c.before && c.before.code !== c.now.code ? `the tools are now ${c.now.code}, against ${c.before.code}` : null) },
  'sources-added': {
    detect(c) {
      if (!c.before) return null;
      const was = new Set(c.before.sources);
      const added = c.now.sources.filter(s => !was.has(s));
      return added.length ? `${added.length} added: ${named(added)}` : null;
    },
  },
  'exams-changed': { detect: c => (c.before && c.before.exams !== c.now.exams ? 'the exams changed' : null) },
}, ['detect']);

// What a replay against the last recorded one flags as red. Only exams both ran are compared.
const common = c => Object.keys(c.replay.per).filter(id => c.last.per?.[id] && typeof c.last.per[id] === 'object');
const mean = (ids, per, field) => ids.reduce((s, id) => s + (Number(per[id][field]) || 0), 0) / ids.length;
const ALARMS = checkTable('reason', {
  'exam-drop': {
    detect(c) {
      const ids = common(c);
      const dropped = ids.filter(id => c.last.per[id].pass === true && !c.replay.per[id].pass);
      return dropped.length ? `${dropped.length} of ${ids.length} exams that passed last time fail now: ${named(dropped)}` : null;
    },
  },
  'passages-longer': {
    detect(c) {
      const ids = common(c);
      if (!ids.length) return null;
      const [was, is] = [mean(ids, c.last.per, 'chars'), mean(ids, c.replay.per, 'chars')];
      return was > 0 && is > GROWTH.chars * was ? `passages average ${Math.round(is)} characters a question, against ${Math.round(was)} last time` : null;
    },
  },
  'lookup-slower': {
    detect(c) {
      const ids = common(c);
      if (!ids.length) return null;
      const [was, is] = [mean(ids, c.last.per, 'ms'), mean(ids, c.replay.per, 'ms')];
      return was > 0 && is > GROWTH.ms * was && is - was > MS_FLOOR ? `a lookup takes ${Math.round(is)} ms, against ${Math.round(was)} ms last time` : null;
    },
  },
}, ['detect']);

const fired = (table, c, red) => Object.entries(table).flatMap(([name, r]) => {
  const detail = r.detect(c);
  return detail ? [{ name, red, detail }] : [];
});

async function due() {
  const before = readJsonSafe(INPUTS());
  const now = readInputs();
  const c = { before: before && typeof before === 'object' && before.pages ? before : null, now };
  const reasons = fired(CHANGES, c, false);
  let result = null;
  if (reasons.length) {
    const exams = readExams();
    if (exams.length) {
      c.replay = result = await replay(exams);
      c.last = readJsonl(ROUNDS()).findLast(r => r.replay?.valid && r.replay.per && typeof r.replay.per === 'object')?.replay ?? null;
      if (c.last) reasons.push(...fired(ALARMS, c, true));
    }
    writeText(INPUTS(), JSON.stringify({ at: new Date().toISOString(), ...now }));
  }
  return { inputs: inputsHash(now), reasons, replay: result };
}

function line(row) {
  if (row.action === 'quiet') return `improve ${row.cmd}: quiet, no input changed since the last run (${row.ms} ms)`;
  if (!row.reasons.length) return `improve ${row.cmd}: ${row.action}${row.error ? `: ${row.error}` : ''} (${row.ms} ms)`;
  const why = row.reasons.map(r => `${r.red ? 'RED ' : ''}${r.name} (${r.detail})`).join('; ');
  const m = row.replay?.metrics;
  const replayed = m ? `replay ${m.pass}/${m.n} passed, ${m.chars_per} characters and ${m.ms_per} ms a question` : 'no exams to replay';
  return `improve ${row.cmd}: ${why}; ${replayed}; ${row.action} (${row.ms} ms)`;
}

const t0 = performance.now();
const finish = (row, code = 0) => {
  const full = { at: new Date().toISOString(), cmd, ...row, spend: 0, ms: Math.round(performance.now() - t0) };
  appendJsonl(ROUNDS(), [full]);
  const red = full.reasons.some(r => r.red);
  console.log(json ? JSON.stringify({ ...full, due: full.reasons.length > 0, red }) : line(full));
  process.exitCode = code;
};

// The sources due are checked first, so a copy refresh saves tonight is a reason tonight. A refresh that fails is recorded
// and the run goes on: the gate still has the pages and tools to look at. refresh is loaded here, so due doesn't load it.
async function refreshDue() {
  try {
    const { refresh } = await import('./refresh.mjs');
    return (await refresh(false)).at(-1);
  } catch (e) {
    return `failed: ${e?.message ?? e}`;
  }
}

try {
  await withLockAsync(LOCK(), async () => {
    const refreshed = cmd === 'nightly' ? { refresh: await refreshDue() } : {};
    const d = { ...refreshed, ...await due() };
    const red = d.reasons.some(r => r.red);
    const action = !d.reasons.length ? 'quiet' : red && cmd === 'nightly' ? 'round not built' : d.replay ? 'replayed' : 'recorded the inputs';
    finish({ ...d, action });
  }, { waitMs: LOCK_WAIT_MS });
} catch (e) {
  if (e?.code === 'ELOCKED') finish({ inputs: null, reasons: [], replay: null, action: 'skipped: another run holds the lock' });
  else {
    finish({ inputs: null, reasons: [], replay: null, action: 'error', error: String(e?.message ?? e) }, 1);
    console.error(`improve ${cmd} failed: ${e?.stack ?? e}`);
  }
}
