import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { vaultPath, toolsPath, statePath, stateDir, filesIn, readJsonSafe, writeText, writeState, removeState, removeDir, readJsonl, appendJsonl, withLockAsync, changeRows, shortHash, today, topOf } from './lib/vault.mjs';
import { parse } from './lib/frontmatter.mjs';
import { pageHash } from './lib/page-hash.mjs';
import { toolsTree } from './lib/canary.mjs';
import { commitsTouching, filesAt, backupBefore, backupFiles, backupRestore } from './lib/git.mjs';
import { checkTable, readExams, replay, pooled, examsFile } from './lib/improve/replay.mjs';

const USAGE = `usage: node tools/improve.mjs due [--json]
due hashes the vault's inputs (each page's text, the tools, the list of saved sources, the exams) and compares them with
the last run's. When they changed, it replays the exams through the vault's own lookup, for free, and reports a drop
against the last replay as red, naming for each dropped exam the commit to tools/ or the page that made it fail, found
by replaying only those exams with the index off. /lint runs it after its refresh. Each run appends a row to .state/improve/rounds.jsonl.
It runs no model and spends nothing.`;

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
if (words.length !== 1 || words[0] !== 'due') fail(USAGE, 2);
const cmd = words[0];

const INPUTS = () => statePath('improve', 'inputs.json');
const ROUNDS = () => statePath('improve', 'rounds.jsonl');
const LOCK = () => statePath('improve', 'run.lock');

const pageKey = rel => rel.replace(/^wiki\//, '').replace(/\.md$/, '');
const named = (list, total = list.length) => `${list.slice(0, SHOWN).join(', ')}${total > SHOWN ? `, and ${total - SHOWN} more` : ''}`;

// A .live copy names its git tree; the working tools/, which the scheduled run uses, has none, so its files are hashed.
// files is [path, text] pairs, from the folder or from a commit, which holds no file filesIn would skip.
const filesHash = files => shortHash(files.map(([f, text]) => `${f}\0${text.replaceAll('\r\n', '\n')}`).sort().join('\0'));
const workingTools = () => filesIn(toolsPath()).map(f => [f, fs.readFileSync(toolsPath(...f.split('/')), 'utf8')]);
function codeHash() {
  const tree = toolsTree();
  return tree === 'working' ? filesHash(workingTools()) : tree;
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
const droppedIn = c => common(c).filter(id => c.last.per[id].pass === true && !c.replay.per[id].pass);
const mean = (ids, per, field) => ids.reduce((s, id) => s + (Number(per[id][field]) || 0), 0) / ids.length;
const ALARMS = checkTable('reason', {
  'exam-drop': {
    detect(c) {
      const ids = common(c);
      const dropped = droppedIn(c);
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

// Halves list until each id has one entry of it: inFirst(half, ids) resolves to the ids whose cause lies in that first half.
async function narrow(list, ids, inFirst, out = new Map()) {
  if (!ids.length) return out;
  if (list.length === 1) {
    for (const id of ids) out.set(id, list[0]);
    return out;
  }
  const half = list.slice(0, Math.ceil(list.length / 2));
  const first = await inFirst(half, ids);
  await narrow(half, ids.filter(id => first.has(id)), inFirst, out);
  return narrow(list.slice(half.length), ids.filter(id => !first.has(id)), inFirst, out);
}

const TRACE_COMMITS = 60;
const commitLabel = x => `commit ${x.commit.slice(0, 7)} (${x.subject.length > 72 ? `${x.subject.slice(0, 72)}…` : x.subject})`;

// What made each dropped exam fail, by replaying only those exams. Every arm runs with the index off, since each copy of
// the tools would otherwise build a full index of its own, and in a scratch vault under .state holding a copy of wiki/
// and the config, so the tools copied into it take it as their vault and nothing they write reaches this one. Today's
// tools on today's pages come first: an exam that passes there failed only through the index. Then the last replay's
// tools on today's pages, narrowed to a commit to tools/, and today's tools on the last replay's pages from the wiki
// backup, narrowed to a page. An exam neither fixes alone gets both at once.
async function traced(root, ids, c) {
  if (c.lastInputs !== inputsHash(c.before)) return new Map(ids.map(id => [id, "not traced: the last replay's inputs weren't kept"]));
  writeState(path.join(root, 'vault.config.json'), fs.readFileSync(vaultPath('vault.config.json'), 'utf8'));
  const local = readJsonSafe(vaultPath('vault.local.json'));
  const mine = local && typeof local === 'object' && !Array.isArray(local) ? local : {};
  // The copies are saved just now, and lookups wait out settleSeconds after a save.
  writeState(path.join(root, 'vault.local.json'), JSON.stringify({ ...mine, delivery: { ...mine.delivery, settleSeconds: 0 } }));
  const at = rel => path.join(root, ...rel.split('/'));
  const current = new Map(filesIn(vaultPath('wiki')).map(f => [`wiki/${f}`, fs.readFileSync(vaultPath('wiki', ...f.split('/')), 'utf8')]));
  for (const [rel, text] of current) writeState(at(rel), text);

  const exams = readExams().filter(e => ids.includes(e.id));
  const toolsAt = (name, files) => {
    for (const [f, text] of files) writeState(at(`arms/${name}/tools/${f}`), text);
    return at(`arms/${name}/tools`);
  };
  const passing = async (tools, want) => {
    if (!want.length) return new Set();
    // The note cache trusts a file's size and mtime, which a page put back within the same tick can keep.
    removeDir(at('.state'));
    const replay = pathToFileURL(path.join(tools, 'lib', 'improve', 'replay.mjs')).href;
    const per = await pooled(exams.filter(e => want.includes(e.id)), undefined, { replay, env: { ...process.env, VAULT_INDEX: '0' } });
    return new Set(want.filter(id => per[id]?.pass));
  };

  const cause = new Map();
  const unchecked = [];
  const nowTools = toolsAt('now', workingTools());
  const indexOnly = await passing(nowTools, ids);
  for (const id of indexOnly) cause.set(id, 'not reproduced with the index off');
  let left = ids.filter(id => !indexOnly.has(id));

  let goodTools = c.before.code === c.now.code ? nowTools : null;
  const top = topOf(toolsPath());
  if (left.length && c.before.code !== c.now.code && !top) unchecked.push('tools/ is in no git repository');
  else if (left.length && c.before.code !== c.now.code) {
    const sub = path.relative(top, toolsPath()).split(path.sep).join('/');
    const line = commitsTouching(top, sub, { max: TRACE_COMMITS });
    const hashes = new Map();
    const hashOf = x => hashes.get(x.commit) ?? hashes.set(x.commit, filesHash(filesAt(top, x.commit, sub))).get(x.commit);
    const good = line.findIndex(x => hashOf(x) === c.before.code);
    if (good < 0) unchecked.push(`the last replay's tools match none of the last ${TRACE_COMMITS} commits to tools/`);
    else {
      const newest = line.slice(0, good).findIndex(x => hashOf(x) === c.now.code);
      const arms = line.slice(Math.max(newest, 0), good).reverse();
      if (newest < 0) arms.push({ commit: null });
      const run = x => passing(x.commit ? toolsAt(x.commit, filesAt(top, x.commit, sub)) : nowTools, left);
      goodTools = toolsAt(line[good].commit, filesAt(top, line[good].commit, sub));
      const fixed = await passing(goodTools, left);
      const failsAt = async (half, want) => {
        const pass = await run(half.at(-1));
        return new Set(want.filter(id => !pass.has(id)));
      };
      const found = await narrow(arms, [...fixed], failsAt);
      // A merge's own commits are on its second parent's line; the one that made the exam fail is named in its place.
      for (const merge of new Set([...found.values()].filter(x => x.parents?.length > 1))) {
        const branch = [...commitsTouching(top, sub, { range: `${merge.parents[0]}..${merge.parents[1]}`, max: TRACE_COMMITS }).reverse(), merge];
        await narrow(branch, [...found].filter(([, x]) => x === merge).map(([id]) => id), failsAt, found);
      }
      for (const [id, x] of found) cause.set(id, x.commit ? commitLabel(x) : 'uncommitted changes to tools/');
      left = left.filter(id => !fixed.has(id));
    }
  }

  const changed = [...new Set([...Object.keys(c.before.pages), ...Object.keys(c.now.pages)])].filter(rel => c.before.pages[rel] !== c.now.pages[rel]);
  const gitDir = vaultPath('.claude', 'backups', 'wiki.git');
  const snapshot = left.length && changed.length && fs.existsSync(path.join(gitDir, 'HEAD')) ? backupBefore(gitDir, vaultPath('wiki'), c.before.at) : '';
  if (left.length && changed.length && !snapshot) unchecked.push('no wiki backup is from before the last replay');
  const old = new Map();
  const putBack = async (pages, want, tools = nowTools) => {
    for (const rel of old.keys()) {
      const text = pages.has(rel) ? old.get(rel) : current.get(rel) ?? null;
      if (text === null) removeState(at(rel));
      else writeState(at(rel), text);
    }
    return passing(tools, want);
  };
  if (snapshot) {
    const held = new Set(backupFiles(gitDir, vaultPath('wiki'), snapshot, '.'));
    const wanted = changed.map(rel => rel.slice('wiki/'.length)).filter(f => held.has(f));
    if (wanted.length) backupRestore(gitDir, stateDir('improve', 'trace', 'old'), snapshot, wanted);
    // A page is put back only as the last replay read it: one added since is taken out, and one the backup holds otherwise is left.
    for (const rel of changed) {
      if (!(rel in c.before.pages)) old.set(rel, null);
      else if (held.has(rel.slice('wiki/'.length))) {
        const text = fs.readFileSync(at(`old/${rel.slice('wiki/'.length)}`), 'utf8');
        if (pageHash(parse(text).body) === c.before.pages[rel]) old.set(rel, text);
      }
    }
    if (old.size < changed.length) unchecked.push(`${changed.length - old.size} changed pages aren't in the backup as the last replay read them`);
    const all = [...old.keys()];
    const fixed = all.length ? await putBack(new Set(all), left) : new Set();
    const found = await narrow(all, [...fixed], (half, want) => putBack(new Set(half), want));
    for (const [id, rel] of found) cause.set(id, `page ${pageKey(rel)}`);
    left = left.filter(id => !fixed.has(id));
  }

  if (left.length && goodTools && old.size === changed.length) {
    const both = c.before.code !== c.now.code && old.size ? await putBack(new Set(old.keys()), left, goodTools) : new Set();
    for (const id of left) cause.set(id, both.has(id) ? "the last replay's tools and pages together" : "fails with the index off on the last replay's tools and pages too");
  } else for (const id of left) cause.set(id, `no cause found (${unchecked.join('; ')})`);
  return cause;
}

async function traceDrops(ids, c) {
  const root = vaultPath('.state', 'improve', 'trace');
  removeDir(root);
  try {
    return await traced(stateDir('improve', 'trace'), ids, c);
  } catch (e) {
    return new Map(ids.map(id => [id, `not traced: ${e?.message ?? e}`]));
  } finally {
    removeDir(root);
  }
}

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
      const last = readJsonl(ROUNDS()).findLast(r => r.replay?.valid && r.replay.per && typeof r.replay.per === 'object');
      c.last = last?.replay ?? null;
      c.lastInputs = last?.inputs;
      if (c.last) reasons.push(...fired(ALARMS, c, true));
      const drop = reasons.find(r => r.name === 'exam-drop');
      if (drop) {
        const ids = droppedIn(c);
        const cause = await traceDrops(ids, c);
        drop.detail += `; by cause: ${[...Map.groupBy(ids, id => cause.get(id))].map(([why, list]) => `${why}: ${named(list)}`).join('; ')}`;
        drop.causes = Object.fromEntries(ids.map(id => [id, cause.get(id)]));
      }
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

try {
  await withLockAsync(LOCK(), async () => {
    const d = await due();
    const action = !d.reasons.length ? 'quiet' : d.replay ? 'replayed' : 'recorded the inputs';
    finish({ ...d, action });
  }, { waitMs: LOCK_WAIT_MS });
} catch (e) {
  if (e?.code === 'ELOCKED') finish({ inputs: null, reasons: [], replay: null, action: 'skipped: another run holds the lock' });
  else {
    finish({ inputs: null, reasons: [], replay: null, action: 'error', error: String(e?.message ?? e) }, 1);
    console.error(`improve ${cmd} failed: ${e?.stack ?? e}`);
  }
}
