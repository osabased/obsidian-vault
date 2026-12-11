import fs from 'node:fs';
import path from 'node:path';
import { vaultPath, libStamp, logError, shortHash, PENDING_FILE, stateDir, writeState, removeState } from './vault.mjs';
import { parse } from './frontmatter.mjs';
import { noteFrom, isRetired, normTopic, cmp, PAGE_KINDS } from './rules.mjs';
import { words, docFields, weightedFields, K1, B, rawDoc, rawRels, isRawSource } from './search.mjs';
import { hashFile, copyStem } from './sources.mjs';
import { isRacy } from './cache.mjs';
import { checkBudget, withBudget, remaining } from './deadline.mjs';

// Search at thousands of notes spends its time reading and tokenizing every note on each call, so the notes' words are
// kept in a SQLite FTS5 index in .state/index/, which a watcher process (tools/index-watch.mjs, which the MCP launcher
// starts) keeps current as files change. A search reads only the index: FTS5's own bm25 picks a pool of candidates, and
// the notes' BM25 as search.mjs counts it (K1, B, field weights, document frequencies over the filtered notes) ranks the
// pool. On 850 queries against copies of 466 and 1,320 notes (2026-12-08), its hits and scores matched the in-memory
// ranker's exactly; a note outside FTS5's pool could still rank above one inside it, and none did there.
//
// On unless VAULT_INDEX=0, and needs a Node whose SQLite has FTS5; until a watcher has built it, searches rank in the
// previous version's index (see servePrevious()), and otherwise in memory. Notes an index doesn't hold as they are on
// disk rank from their files (see overlay()). A failure while ranking falls back to the in-memory ranker; one while
// reading a hit's body, after the ranker has returned, does not.
//
// With no live watcher, a search first stats every note to catch the index up, which at 25,000 notes on Windows costs
// more than the search: callers that can await call warmIndex() first, which runs the stats at once in the thread pool.

const VERSION = 3;
const DIR = () => vaultPath('.state', 'index');
// Each version of the code keeps its own file: hooks run from .live/ and this folder's tools from tools/, whose stamps
// differ while tools/ has uncommitted changes, and one shared file would be rebuilt by each in turn.
const dbFile = stamp => path.join(DIR(), `index-${shortHash(stamp)}.db`);
// A watcher writes its heartbeat this often, and one older than LIVE_MS is dead.
const BEAT_MS = 5000;
const LIVE_MS = 15000;
// A watcher no search has used for this long exits, and a file of another version this old is deleted.
const IDLE_MS = 2 * 3600e3;
const STALE_FILE_MS = 24 * 3600e3;
// A full stat catches what fs.watch missed (an overflowed buffer, a sync tool writing past it).
const FULL_MS = 10 * 60e3;
// A pending mark is checked on each search this long after it was made: an edit tool marks before it writes.
const PENDING_MS = 10 * 60e3;
// Past this size the pending file keeps only its young marks, which nothing trims while no index reads them.
const PENDING_CAP = 1 << 20;
// FTS5's own bm25 picks this many candidates before the notes' BM25 ranks them.
const POOL = 400;
// A search waits this long for a writer; the watcher, which builds in batches, waits longer.
const READER_BUSY_MS = 250;
const WRITER_BUSY_MS = 5000;
const BATCH = 300;
// A call brings the index up to date within this, or a quarter of a hook's time left if less, and ranks what it left
// from the files; what it indexed by then stays for the next call.
const CATCH_UP_MS = 1000;

const sqlite = (() => {
  if (process.env.VAULT_INDEX === '0') return null;
  try { return process.getBuiltinModule('node:sqlite'); } catch { return null; }
})();

// The words, the parse, the source readers and this file decide what the index holds, so a change to any of them makes a
// new file. test/stamps.test.mjs fails when a file they import is left out.
const stampOf = () => `${VERSION}:${libStamp('search.mjs', 'quotes.mjs', 'frontmatter.mjs', 'rules.mjs', 'digest.mjs', 'tldr.mjs', 'sources.mjs', 'cache.mjs', 'index.mjs')}`;

// Tokens are written as words() gives them, joined by spaces, and the ascii tokenizer splits only on ASCII
// non-alphanumerics, so each token is one FTS5 term, CJK grams and accents included.
const SCHEMA = `
create table if not exists meta(k text primary key, v text) without rowid;
create table if not exists notes(id integer primary key, rel text unique not null, key text, domain text, type text, kind text,
  topic text, retired int, m real, s int, at real, len real, replaces text);
create index if not exists notes_key on notes(key);
create index if not exists notes_replaces on notes(replaces);
create virtual table if not exists nt using fts5(name, mid, body, tokenize='ascii');
`;

function open(stamp, busy) {
  stateDir('index');
  const db = new sqlite.DatabaseSync(dbFile(stamp));
  db.exec(`pragma busy_timeout=${busy}; pragma journal_mode=wal; pragma synchronous=normal;`);
  db.exec(SCHEMA);
  return db;
}

// Statements are prepared once per connection: indexing a note runs four of them, at a full build 100,000 or so.
const prepared = new WeakMap();
function stmt(db, sql) {
  let m = prepared.get(db);
  if (!m) prepared.set(db, (m = new Map()));
  let s = m.get(sql);
  if (!s) m.set(sql, (s = db.prepare(sql)));
  return s;
}

const getMeta = (db, k) => stmt(db, 'select v from meta where k = ?').get(k)?.v ?? null;
const setMeta = (db, k, v) => stmt(db, 'insert into meta(k, v) values(?, ?) on conflict(k) do update set v = excluded.v').run(k, String(v));

function tx(db, fn) {
  db.exec('begin immediate');
  try {
    const out = fn();
    db.exec('commit');
    return out;
  } catch (e) {
    try { db.exec('rollback'); } catch {}
    throw e;
  }
}

// Every .md under wiki/, by its rel as cache.mjs spells it, from directory listings alone: no file is opened.
function listWiki() {
  const root = vaultPath('wiki');
  const out = new Map();
  const walk = (d, rel) => {
    checkBudget();
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch {}
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = `${d}${path.sep}${e.name}`;
      if (e.isDirectory()) walk(full, `${rel}${e.name}/`);
      else if (e.isFile() && /\.md$/i.test(e.name)) out.set(`${rel}${e.name}`, full);
    }
  };
  walk(root, 'wiki/');
  return out;
}
const fullOf = rel => vaultPath(...rel.split('/'));
const inWiki = rel => /^wiki\/(?:[^/.][^/]*\/)*[^/.][^/]*\.md$/i.test(rel);
const isRaw = rel => rel.startsWith('raw/');
// A stat on NTFS or APFS answers by any case, so a note renamed only in case would be indexed under both names: a wiki
// file is there only under a name its folder lists, from listed when the caller listed them.
function listedAs(rel, listed) {
  if (!inWiki(rel)) return true;
  if (listed) return listed.has(rel);
  try { return fs.readdirSync(path.dirname(fullOf(rel))).includes(path.posix.basename(rel)); } catch { return false; }
}
// SQLite binds only scalars, and a half-typed note's frontmatter can hold anything.
const str = x => (typeof x === 'string' ? x : null);

const clearNote = (db, id) => stmt(db, 'delete from nt where rowid = ?').run(id);

// What the index holds of one note or source file as it is on disk: its row's columns after rel, in the order the
// update below sets them, and its fields' tokens joined. Null when the file is gone.
function derive(rel, listed) {
  let st, fields, row;
  try {
    st = listedAs(rel, listed) ? fs.statSync(fullOf(rel), { throwIfNoEntry: false }) : null;
    if (!st?.isFile()) st = null;
    else if (isRaw(rel)) {
      // A file with no text is kept as a retired row with no words, so a full stat doesn't read it again until it changes.
      const d = isRawSource(rel) ? rawDoc(rel, hashFile) : null;
      fields = d?.fields ?? [];
      row = [rel, null, 'raw', null, '', d ? 0 : 1, d?.replaces ?? null];
    } else {
      const n = noteFrom(parse(fs.readFileSync(fullOf(rel), 'utf8')), rel);
      fields = weightedFields(n);
      row = [str(n.key), str(n.domain), str(n.type), str(n.kind), str(n.topic), isRetired(n) ? 1 : 0, null];
    }
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  if (!st || !fields) return null;
  const toks = fields.map(([, t]) => words(t));
  const len = fields.reduce((s, [w], i) => s + w * toks[i].length, 0);
  row.push(st.mtimeMs, st.size, Date.now(), len);
  return { row, text: [0, 1, 2].map(i => toks[i]?.join(' ') ?? '') };
}

// One note or source file read from disk into the index, or out of it when the file is gone or, for a source, has no
// text.
function indexFile(db, rel, listed) {
  const old = stmt(db, 'select id from notes where rel = ?').get(rel);
  const d = derive(rel, listed);
  if (!d) {
    if (old) {
      clearNote(db, old.id);
      stmt(db, 'delete from notes where id = ?').run(old.id);
    }
    return;
  }
  const { row } = d;
  let id;
  if (old) {
    id = old.id;
    stmt(db, 'update notes set key=?, domain=?, type=?, kind=?, topic=?, retired=?, replaces=?, m=?, s=?, at=?, len=? where id=?').run(...row, id);
    clearNote(db, id);
  } else {
    id = Number(stmt(db, 'insert into notes(rel, key, domain, type, kind, topic, retired, replaces, m, s, at, len) values(?,?,?,?,?,?,?,?,?,?,?,?)').run(rel, ...row).lastInsertRowid);
  }
  stmt(db, 'insert into nt(rowid, name, mid, body) values(?, ?, ?, ?)').run(id, ...d.text);
}

// A note that fails to index is logged and left out, in a savepoint so the rest of its batch stands; it is tried again
// when its file changes or at the next full stat. between() runs after each batch, which the watcher uses to beat. Past
// the budget it commits what it did and throws EBUDGET. A Set of rels loses each one once it is indexed, so what is left
// in it is what the index doesn't hold as it is on disk.
function indexFiles(db, rels, between = () => {}, listed = null) {
  const list = [...rels];
  for (let i = 0; i < list.length; i += BATCH) {
    let stopped = null;
    const done = [];
    tx(db, () => {
      for (const rel of list.slice(i, i + BATCH)) {
        try { checkBudget(); } catch (e) { stopped = e; break; }
        db.exec('savepoint one');
        try {
          indexFile(db, rel, listed);
          db.exec('release one');
          done.push(rel);
        } catch (e) {
          db.exec('rollback to one');
          db.exec('release one');
          if (e?.code === 'EDEADLINE' || e?.code === 'EBUDGET') { stopped = e; break; }
          logError(`search index: ${rel}`, e);
        }
      }
    });
    if (rels instanceof Set) for (const rel of done) rels.delete(rel);
    if (stopped) throw stopped;
    between();
  }
}

// The rels an edit tool or a vault writer marked, younger than PENDING_MS. The file is a hint: a mark lost to a race
// waits for the next full stat.
function pendingRels() {
  let text = '';
  try { text = fs.readFileSync(PENDING_FILE(), 'utf8'); } catch { return new Set(); }
  const now = Date.now();
  const lines = text.split('\n').filter(Boolean);
  const young = lines.map(l => l.split('\t')).filter(([t, rel]) => rel && now - Number(t) < PENDING_MS);
  if (young.length * 2 < lines.length || text.length > PENDING_CAP) {
    try { writeState(PENDING_FILE(), young.map(x => `${x.join('\t')}\n`).join('')); } catch {}
  }
  return new Set(young.map(([, rel]) => rel));
}

const trimPending = () => {
  if ((fs.statSync(PENDING_FILE(), { throwIfNoEntry: false })?.size ?? 0) > PENDING_CAP) pendingRels();
};

// The mtime of each folder under raw/refs/, by rel: a file added to or removed from a folder changes its mtime.
function refsFolders() {
  const out = {};
  const walk = (d, rel) => {
    let entries;
    try {
      out[rel] = fs.statSync(d).mtimeMs;
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch { return; }
    for (const e of entries) if (e.isDirectory()) walk(path.join(d, e.name), `${rel}/${e.name}`);
  };
  walk(vaultPath('raw', 'refs'), 'raw/refs');
  return out;
}
// raw/refs/ is append-only and large, so a check that isn't full lists it only when a folder's mtime moved since a
// listing found nothing new there, which a stat of each folder tells. The watcher hears of new files there itself.
function refsMoved(db) {
  let seen = null;
  try { seen = JSON.parse(getMeta(db, 'refs') ?? 'null'); } catch {}
  if (!seen) return true;
  for (const [rel, m] of Object.entries(seen)) {
    if (fs.statSync(vaultPath(...rel.split('/')), { throwIfNoEntry: false })?.mtimeMs !== m) return true;
  }
  return false;
}

// What changed since the index last looked: notes added and removed, from a listing; the pending marks and the notes read
// too soon after a save to trust their mtime, with every note in wiki/, or with full every note and source, by a stat.
function toCheck(db, full, every = false) {
  const listed = listWiki();
  const listRaw = full || refsMoved(db);
  // Read before the listing, so a file added while it runs moves a folder past what is recorded.
  const folders = listRaw ? refsFolders() : null;
  if (listRaw) for (const rel of rawRels()) listed.set(rel, fullOf(rel));
  const known = new Map(db.prepare('select rel, m, s, at from notes').all().map(r => [r.rel, r]));
  const todo = new Set([...listed.keys()].filter(r => !known.has(r)));
  for (const rel of known.keys()) if (!listed.has(rel) && (listRaw || !isRaw(rel))) todo.add(rel);
  // Recorded only once a listing finds nothing to index there, so a source a catch-up ran out of time for is listed again.
  if (listRaw && ![...todo].some(isRaw)) try { setMeta(db, 'refs', JSON.stringify(folders)); } catch {}
  const check = full ? [...known.keys()].filter(r => listed.has(r))
    : [...new Set([...pendingRels(), ...[...known].filter(([, r]) => isRacy(r.at, r.m)).map(([rel]) => rel), ...(every ? [...listed.keys()].filter(r => known.has(r)) : [])])];
  const stale = (rel, st) => {
    const k = known.get(rel);
    return !k || !st || st.mtimeMs !== k.m || st.size !== k.s || isRacy(k.at, k.m);
  };
  return { todo, check, stale, listed };
}
// The stats run at once in the thread pool: on Windows a stat costs about 50 µs of the thread that makes it, so 25,000
// notes stat'd one after another took 1.2 s, and at once 0.3 s (2026-12-10).
async function changed(db, full, every = false) {
  const { todo, check, stale, listed } = toCheck(db, full, every);
  const stats = await Promise.all(check.map(rel => fs.promises.stat(listed.get(rel) ?? fullOf(rel)).catch(() => null)));
  check.forEach((rel, i) => { if (stale(rel, stats[i])) todo.add(rel); });
  return { todo, listed };
}
function changedSync(db) {
  const { todo, check, stale, listed } = toCheck(db, false, true);
  check.forEach((rel, i) => {
    if (i % 200 === 0) checkBudget();
    if (stale(rel, fs.statSync(listed.get(rel) ?? fullOf(rel), { throwIfNoEntry: false }))) todo.add(rel);
  });
  return { todo, listed };
}

const watcherOf = db => {
  try { return JSON.parse(getMeta(db, 'watcher') ?? 'null'); } catch { return null; }
};
const isLive = w => w && Date.now() - w.beat < LIVE_MS;

// undefined until a call has looked; then what serves, or null, which warmIndex() keeps for the process: an index, and the
// rels whose rows it doesn't hold as they are on disk, which rank from their files (see overlay()). partial is this
// version's while a catch-up that ran out of time left it behind, which the next call with time resumes.
let cached;
let partial = null;
function built() {
  try { trimPending(); } catch {}
  if (!sqlite) return null;
  const stamp = stampOf();
  if (!fs.existsSync(dbFile(stamp))) return null;
  const db = open(stamp, READER_BUSY_MS);
  if (getMeta(db, 'ready') !== stamp) {
    db.close();
    return null;
  }
  return db;
}
// The tables and columns indexRanker and the catch-up read: preparing them fails on an index whose format differs.
// What words() makes of a sample of folding, stop words, stems and CJK grams. A previous version's index whose terms
// another tokenizer wrote would miss what this one asks for, so it is served only while the two agree here.
const TOKENS = () => shortHash(words('The Naïve CAFÉS were running quickly; 東京タワー x2 isn’t').join(' '));
const PROBES = [
  'select id, rel, key, domain, type, kind, topic, retired, m, s, at, len, replaces from notes limit 0',
  'select bm25(nt, 3, 2, 1), name, mid, body from nt where nt match ? limit 0',
];
// The index an earlier version of this code built, opened read-only, with whether a live watcher keeps it current: after a
// commit that changes the code, the hooks of sessions already open run the new code at once, but only a session started
// since runs a watcher that builds its index, while theirs keep the old one current. This code never writes to it. Of
// several, one a live watcher keeps, then the newest. Null when there is none of this VERSION in a format it can read.
function previous() {
  if (!sqlite) return null;
  const mine = path.basename(dbFile(stampOf()));
  let names = [];
  try { names = fs.readdirSync(DIR()).filter(n => /^index-[\w-]+\.db$/.test(n) && n !== mine); } catch {}
  const at = name => Math.max(...['', '-wal'].map(x => fs.statSync(path.join(DIR(), `${name}${x}`), { throwIfNoEntry: false })?.mtimeMs ?? 0));
  const found = [];
  for (const name of names) {
    let db = null;
    try {
      db = new sqlite.DatabaseSync(path.join(DIR(), name), { readOnly: true });
      db.exec(`pragma busy_timeout=${READER_BUSY_MS}`);
      const stamp = getMeta(db, 'stamp');
      if (stamp?.startsWith(`${VERSION}:`) && getMeta(db, 'ready') === stamp && getMeta(db, 'words') === TOKENS()) {
        for (const sql of PROBES) db.prepare(sql);
        found.push({ db, live: Boolean(isLive(watcherOf(db))), at: at(name), name });
        continue;
      }
    } catch {}
    try { db?.close(); } catch {}
  }
  found.sort((a, b) => b.live - a.live || b.at - a.at);
  for (const f of found.slice(1)) f.db.close();
  return found[0] ?? null;
}

// Rows of a previous version's index this code derives again, spread over its notes, and its smallest sources.
const SAMPLE = 40;
const SAMPLE_RAW = 4;
// Whether this code derives what a previous version's index holds, on a sample of its rows whose files haven't changed:
// most changes to the code leave every row as it was (none of 3,454 rows differed across 12 commits, 2026-12-11), and
// one that changes the format changes most notes, which a sample finds. A change that touches only rare notes passes
// it, and those rank as the previous version derived them until this version's index is built.
function derivesAlike(prev) {
  const { db, dirty, listed } = prev;
  const { n } = db.prepare("select count(*) as n from notes where type is not 'raw'").get();
  const step = Math.max(1, Math.floor(n / SAMPLE));
  const rows = [
    ...db.prepare(`select * from (select row_number() over (order by id) as i, * from notes where type is not 'raw') where i % ? = 0 limit ?`).all(step, SAMPLE),
    ...db.prepare("select * from notes where type = 'raw' and retired = 0 order by s limit ?").all(SAMPLE_RAW),
  ].filter(r => {
    if (dirty.has(r.rel)) return false;
    const st = fs.statSync(fullOf(r.rel), { throwIfNoEntry: false });
    return st && st.mtimeMs === r.m && st.size === r.s;
  });
  const text = db.prepare('select name, mid, body from nt where rowid = ?');
  for (const r of rows) {
    const d = derive(r.rel, listed);
    const stored = text.get(r.id);
    const same = d && stored && ['name', 'mid', 'body'].every((c, i) => (stored[c] ?? '') === d.text[i])
      && [r.key, r.domain, r.type, r.kind, r.topic, r.retired, r.replaces, r.m, r.s].every((v, i) => v === d.row[i]) && r.len === d.row[10];
    if (!same) {
      logError('search index', new Error(`the previous version's index (${prev.name}) holds ${r.rel} otherwise than this code derives it, so it isn't served`));
      return false;
    }
  }
  return true;
}
// The previous version's index, with the rels changed since it was written, when this code derives the rest alike.
function servePrevious(prev, { todo, listed }) {
  const served = { db: prev.db, dirty: todo, listed };
  try {
    if (derivesAlike({ ...served, name: prev.name })) return served;
  } catch (e) {
    prev.db.close();
    throw e;
  }
  prev.db.close();
  return null;
}
const UNCHANGED = () => ({ todo: new Set(), listed: null });

// Whether catchUp ran within the hook's budget. Past it, the index holds what was indexed by then, and the rest ranks
// from its files. A writer holding the lock past the wait is mid-batch: the call ranks what it hasn't indexed from files.
function caughtUp(db, catchUp) {
  let done = true;
  try {
    withBudget(Math.min(CATCH_UP_MS, remaining() / 4), catchUp);
  } catch (e) {
    if (e?.code === 'EBUDGET') done = false;
    else if (!/busy|locked/i.test(String(e?.message))) throw e;
  }
  try {
    if (Date.now() - Number(getMeta(db, 'used') ?? 0) > 60e3) setMeta(db, 'used', Date.now());
  } catch {}
  return done;
}
// This version's index, brought up to date by a stat of every note unless a live watcher keeps it so, with what a hook's
// catch-up left to index; while it isn't built, the previous version's (see servePrevious()). Null when there is neither,
// or a stat outlasts the hook's budget: this call then ranks in memory.
function ready() {
  if (cached !== undefined) return cached;
  if (!partial) {
    const db = built();
    if (!db) {
      const prev = previous();
      if (!prev) return null;
      let changes;
      try {
        changes = prev.live ? UNCHANGED() : withBudget(remaining() / 2, () => changedSync(prev.db));
      } catch (e) {
        prev.db.close();
        if (e?.code === 'EBUDGET') return null;
        throw e;
      }
      return (cached = servePrevious(prev, changes));
    }
    partial = { db, dirty: null, listed: null };
  }
  const state = partial;
  const { db } = state;
  if (caughtUp(db, () => {
    if (!state.dirty) {
      if (isLive(watcherOf(db))) state.dirty = new Set();
      else Object.assign(state, (({ todo, listed }) => ({ dirty: todo, listed }))(changedSync(db)));
    }
    if (state.dirty.size) indexFiles(db, state.dirty, undefined, state.listed);
  })) {
    cached = state;
    partial = null;
  }
  // A stat cut short knows of no change: the index serves as it is.
  if (state.dirty) return state;
  degraded('the hook\'s budget ran out before its stat of the notes, so a note changed since the index was written ranks as it was then');
  return { db, dirty: new Set(), listed: null };
}

// A search that serves less than the notes as they are says so in errors.log, which /lint shows, once per process.
const told = new Set();
function degraded(why) {
  if (told.has(why)) return;
  told.add(why);
  logError('search index', why);
}

// ready() with its stats run at once, for an entry point to await before it ranks: with no live watcher, the stat of
// every note was most of a search's time. Its answer, null included, holds for the process. It throws nothing: after an
// error, ready() tries again.
export async function warmIndex() {
  if (cached !== undefined || partial) return;
  try {
    const db = built();
    if (!db) {
      const prev = previous();
      cached = prev && servePrevious(prev, prev.live ? UNCHANGED() : await changed(prev.db, false, true));
      return;
    }
    if (isLive(watcherOf(db))) {
      caughtUp(db, () => {});
      cached = { db, dirty: new Set(), listed: null };
      return;
    }
    const t = performance.now();
    const { todo, listed } = await changed(db, false, true);
    const state = { db, dirty: todo, listed };
    // The stats can't stop partway, so the budget counts their time, and only indexing what they found can run past it.
    const spent = performance.now() - t;
    if (caughtUp(db, () => withBudget(Math.min(CATCH_UP_MS, remaining() / 4) - spent, () => {
      if (todo.size) indexFiles(db, todo, undefined, listed);
    }))) cached = state;
    else partial = state;
  } catch (e) {
    // ready() tries again within the hook's budget, and says so if it serves less than the notes as they are.
    if (e?.code !== 'EBUDGET') logError('search index', e);
  }
}

// The filter as SQL over notes, as ranker() applies it: retired notes are never searched, and source files only when
// raw asks for them and no filter is set, less the copies a newer one replaces. replaces is a query of the rels a newer
// copy replaces, and rels one of every raw rel.
// The source files sources names: each one, the files under it when a folder, and the copies refresh saved of it,
// <stem>.<8 hex>[-n].<ext> with its extension, as the caller's own test allows them. Matched here and passed as one list:
// a LIKE per name passes SQLite's expression depth of 1000 at 250 names, and a list of patterns is tried on every row.
function namedSources(db, sources, rels) {
  const lc = s => s.toLowerCase();
  const stemOf = rel => lc(`${rel.slice(0, rel.lastIndexOf('/') + 1)}${copyStem(rel)}${path.posix.extname(rel)}`);
  const named = new Set(sources.map(lc));
  const stems = new Set(sources.map(stemOf));
  const reaches = rel => named.has(lc(rel)) || stems.has(stemOf(rel))
    || rel.split('/').slice(2, -1).some((_, i, dirs) => named.has(lc(`raw/refs/${dirs.slice(0, i + 1).join('/')}`)));
  return db.prepare(rels).all().map(r => r.rel).filter(reaches);
}

function filterOf({ domain, domains, kind, topic, raw, sources }, db, { replaces, rels }) {
  const where = ['notes.retired = 0'];
  const args = [];
  if (sources) {
    where.push(`notes.type = 'raw' and notes.rel not in (${replaces})`);
    where.push('notes.rel in (select value from json_each(?))');
    args.push(JSON.stringify(namedSources(db, sources, rels)));
  } else if (raw && domain === undefined && kind === undefined && topic === undefined) {
    where.push(`(notes.type is not 'raw' or notes.rel not in (${replaces}))`);
  } else where.push("notes.type is not 'raw'");
  if (domain !== undefined) { where.push('notes.domain = ?'); args.push(domain.toLowerCase()); }
  if (domains) {
    where.push(domains.length ? `notes.domain in (${domains.map(() => '?').join(', ')})` : '0');
    args.push(...domains);
  }
  if (topic !== undefined) { where.push('notes.topic = ?'); args.push(normTopic(topic)); }
  if (kind === 'rule' || kind === 'page') { where.push('notes.type = ?'); args.push(kind); }
  else if (kind !== undefined) { where.push('notes.type = ? and notes.kind = ?'); args.push(PAGE_KINDS.includes(kind) ? 'page' : 'rule', kind); }
  return { sql: where.join(' and '), args };
}

const quoted = t => `"${t.replace(/"/g, '""')}"`;

// The rels an index doesn't hold as they are on disk, derived from their files into temp tables of its connection, which
// the ranker reads in place of the index's own rows of them: so a change ranks as it is before the index is written, and
// no row is served as it was. A file that fails to derive, or that the budget leaves, is in neither. False when the
// index holds every rel as it is.
function overlay(state) {
  if (!state.dirty.size) return false;
  if (state.view === state.dirty.size) return true;
  const { db } = state;
  db.exec(`create temp table if not exists odirty(id integer primary key);
create temp table if not exists onotes(id integer primary key, rel text, key text, domain text, type text, kind text,
  topic text, retired int, m real, s int, at real, len real, replaces text);
create virtual table if not exists temp.ont using fts5(name, mid, body, tokenize='ascii');
create virtual table if not exists temp.oterms using fts5vocab(temp, ont, instance);
delete from temp.odirty; delete from temp.onotes; delete from temp.ont;`);
  db.prepare('insert into temp.odirty select id from main.notes where rel in (select value from json_each(?))').run(JSON.stringify([...state.dirty]));
  const add = db.prepare('insert into temp.onotes(id, rel, key, domain, type, kind, topic, retired, replaces, m, s, at, len) values(?,?,?,?,?,?,?,?,?,?,?,?,?)');
  const addText = db.prepare('insert into temp.ont(rowid, name, mid, body) values(?, ?, ?, ?)');
  let id = 0;
  let read = 0;
  try {
    withBudget(remaining() / 2, () => {
      for (const rel of state.dirty) {
        checkBudget();
        try {
          const d = derive(rel, state.listed);
          if (d) {
            add.run(--id, rel, ...d.row);
            addText.run(id, ...d.text);
          }
        } catch (e) {
          if (e?.code === 'EDEADLINE' || e?.code === 'EBUDGET') throw e;
          logError(`search index: ${rel}`, e);
        }
        read++;
      }
    });
  } catch (e) {
    if (e?.code !== 'EBUDGET') throw e;
    degraded(`the hook's budget left ${state.dirty.size - read} of ${state.dirty.size} changed notes out of its searches`);
  }
  state.view = state.dirty.size;
  return true;
}

// A hit's body, labels and lines are read from its file when a caller first reads one, so a search that shows ten hits
// reads ten notes, as they are then. A file gone or unreadable since it was indexed reads as empty: the getters run where a
// caller formats its answer, which a throw would cut off. A note whose key another note shares is marked as loadNotes marks it, so undelivered() says so.
// loaded holds what one ranker read, by rel: a lookup ranks each of its questions in the same pages.
function readHit(db, row) {
  if (isRaw(row.rel)) return rawDoc(row.rel, hashFile) ?? { body: '', label: 'raw file', why: null, line: '' };
  let text = '';
  try { text = fs.readFileSync(fullOf(row.rel), 'utf8'); } catch {}
  const n = noteFrom(parse(text), row.rel);
  const clash = stmt(db, 'select rel from notes where key = ? and rel <> ?').all(row.key, row.rel).map(r => r.rel);
  if (clash.length) n.clash = clash;
  return docFields(n);
}
function lazyHit(db, row, score, loaded) {
  const hit = { key: row.key, rel: row.rel, topic: row.topic ?? '', score };
  const load = () => {
    if (!loaded.has(row.rel)) loaded.set(row.rel, readHit(db, row));
    return loaded.get(row.rel);
  };
  for (const k of ['body', 'label', 'why', 'labels', 'line', 'tldr']) {
    Object.defineProperty(hit, k, { get: () => load()[k], enumerable: true, configurable: true });
  }
  return hit;
}

// The index's ranker, with the in-memory ranker's contract: query => { terms, hits, total }, best first, where hits
// holds at most the pool and total counts every match. Null when the index can't serve: off or not built. opts.pool
// narrows the pool, for a caller that wants the first few hits fast, and opts.limit widens it to the hits a caller shows.
export function indexRanker(opts = {}) {
  const state = ready();
  if (!state) return null;
  const { db } = state;
  const over = overlay(state);
  // The index's rows less those the overlay replaces, and the overlay's, each read by the same queries.
  const kept = over ? ' and notes.id not in (select id from temp.odirty)' : '';
  const f = filterOf(opts, db, {
    replaces: `select replaces from main.notes as notes where replaces is not null${kept}${over ? ' union all select replaces from temp.onotes where replaces is not null' : ''}`,
    rels: `select rel from main.notes as notes where type = 'raw'${kept}${over ? " union all select rel from temp.onotes where type = 'raw'" : ''}`,
  });
  const sides = [['main.nt', 'nt', 'main.notes', 'temp.terms', kept], ...(over ? [['temp.ont', 'ont', 'temp.onotes', 'temp.oterms', '']] : [])];
  let docs = 0;
  let lens = 0;
  for (const [, , notes, , not] of sides) {
    const r = db.prepare(`select count(*) as n, sum(len) as len from ${notes} as notes where ${f.sql}${not}`).get(...f.args);
    docs += r.n;
    lens += r.len ?? 0;
  }
  const avgLen = lens / docs || 1;
  // Each term's count in each field of the pool's notes, from FTS5's own position lists: reading the fields' text to
  // count them cost 0.6 s a search once sources of megabytes reached the pool (2026-12-11).
  db.exec('create virtual table if not exists temp.terms using fts5vocab(main, nt, instance)');
  const ask = sides.map(([fts, name, notes, vocab, not]) => ({
    count: db.prepare(`select count(*) as c from ${fts} join ${notes} as notes on notes.id = ${name}.rowid where ${name} match ? and ${f.sql}${not}`),
    pool: db.prepare(`select notes.id, notes.rel, notes.key, notes.topic, notes.len from ${fts}
      join ${notes} as notes on notes.id = ${name}.rowid where ${name} match ? and ${f.sql}${not} order by bm25(${name}, 3, 2, 1) limit ?`),
    counts: db.prepare(`select doc, col, count(*) as n from ${vocab} where term = ? and doc in (select value from json_each(?)) group by doc, col`),
  }));
  const count = match => ask.reduce((c, s) => c + s.count.get(match, ...f.args).c, 0);
  const weights = new Map(['name', 'mid', 'body'].map((c, i) => [c, weightedFields.WEIGHTS[i]]));
  const loaded = new Map();
  return query => {
    const terms = [...new Set(words(query))];
    if (!terms.length || !docs) return { terms, hits: [], total: 0 };
    const idf = new Map(terms.map(t => {
      const df = count(quoted(t));
      return [t, Math.log(1 + (docs - df + 0.5) / (df + 0.5))];
    }));
    const match = terms.map(quoted).join(' OR ');
    const total = count(match);
    const tfs = new Map();
    const rows = ask.flatMap(s => {
      const pool = s.pool.all(match, ...f.args, Math.max(opts.pool ?? POOL, Number(opts.limit) || 0));
      const ids = JSON.stringify(pool.map(r => r.id));
      for (const r of pool) tfs.set(r.id, new Map());
      for (const t of terms) {
        for (const { doc, col, n } of s.counts.all(t, ids)) {
          const tf = tfs.get(doc);
          tf.set(t, (tf.get(t) ?? 0) + n * weights.get(col));
        }
      }
      return pool;
    });
    const hits = rows.map(r => {
      const tf = tfs.get(r.id);
      let score = 0;
      for (const [t, x] of tf) score += (idf.get(t) * x * (K1 + 1)) / (x + K1 * (1 - B + (B * r.len) / avgLen));
      return { r, score };
    }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || cmp(a.r.key, b.r.key)).map(x => lazyHit(db, x.r, x.score, loaded));
    return { terms, hits, total };
  };
}

// Files of other versions that no watcher has touched for a day. One a process still holds fails to delete, which is fine.
function prune(stamp) {
  const mine = path.basename(dbFile(stamp));
  let names = [];
  try { names = fs.readdirSync(DIR()); } catch {}
  for (const name of names) {
    if (!/^index-[\w-]+\.db(?:-wal|-shm)?$/.test(name) || name.startsWith(mine)) continue;
    const file = path.join(DIR(), name);
    try { if (Date.now() - fs.statSync(file).mtimeMs > STALE_FILE_MS) removeState(file); } catch {}
  }
}

// Brings this version's index up to date and marks it ready.
async function build(db, stamp, between) {
  setMeta(db, 'stamp', stamp);
  setMeta(db, 'words', TOKENS());
  const { todo, listed } = await changed(db, true);
  indexFiles(db, todo, between, listed);
  setMeta(db, 'ready', stamp);
}

// Builds this version's index, then exits.
export async function buildIndex() {
  if (!sqlite) throw new Error('the index needs a Node with node:sqlite, and VAULT_INDEX not 0');
  const stamp = stampOf();
  const db = open(stamp, WRITER_BUSY_MS);
  prune(stamp);
  try { await build(db, stamp); } finally { db.close(); }
  trimPending();
}

// Asks this version's watchers to exit at their next beat: the active one finds the row no longer its own, and one on
// standby finds a stop newer than its start, which it would otherwise read as a dead watcher and take over from.
export function stopIndex() {
  if (!sqlite) return;
  const stamp = stampOf();
  if (!fs.existsSync(dbFile(stamp))) return;
  const db = open(stamp, WRITER_BUSY_MS);
  try { setMeta(db, 'watcher', JSON.stringify({ stopped: Date.now() })); } finally { db.close(); }
}

// The watcher: builds the index, then keeps it current from fs.watch, with a full stat every FULL_MS. One watcher runs
// per version; another started while it lives waits on standby and takes over once its heartbeat stops. It exits when
// its parent process (the MCP launcher) is gone, when no search has used the index for IDLE_MS, when wiki/ is gone, or
// when stopIndex() stops it, on standby too.
// onChange runs once the first build is done, and after each batch of changed notes is indexed.
export async function watchIndex({ parent = null, onChange = () => {} } = {}) {
  if (!sqlite) throw new Error('the index needs a Node with node:sqlite, and VAULT_INDEX not 0');
  const stamp = stampOf();
  const db = open(stamp, WRITER_BUSY_MS);
  const root = vaultPath('wiki');
  const parentGone = () => {
    if (!parent) return false;
    try { process.kill(parent, 0); return false; } catch (e) { return e.code !== 'EPERM'; }
  };
  const mine = () => watcherOf(db)?.pid === process.pid;
  const beat = () => setMeta(db, 'watcher', JSON.stringify({ pid: process.pid, stamp, beat: Date.now() }));
  // A beat between batches keeps a long build from looking dead to the next watcher.
  const between = () => {
    if (!mine()) process.exit(0);
    beat();
  };

  const started = Date.now();
  while (isLive(watcherOf(db))) {
    if (parentGone() || !fs.existsSync(root)) process.exit(0);
    await new Promise(r => setTimeout(r, BEAT_MS));
    if (watcherOf(db)?.stopped >= started) process.exit(0);
  }
  beat();
  prune(stamp);
  await build(db, stamp, between);
  setMeta(db, 'used', Date.now());
  onChange();

  const queue = new Set();
  let timer = null;
  let busy = false;
  const flush = async () => {
    timer = null;
    if (busy) { timer = setTimeout(flush, 100); return; }
    if (!mine()) process.exit(0);
    busy = true;
    try {
      const rels = [...queue];
      queue.clear();
      const { todo, listed } = rels.includes('*') ? await changed(db, false) : { todo: new Set(), listed: null };
      for (const rel of rels) if (rel !== '*') todo.add(rel);
      if (todo.size) {
        indexFiles(db, todo, between, listed);
        onChange();
      }
    } catch (e) {
      logError('index watcher', e);
    } finally {
      busy = false;
    }
  };
  const later = () => { timer ??= setTimeout(flush, 150); };
  const watcher = fs.watch(root, { recursive: true }, (_event, name) => {
    const rel = name ? `wiki/${String(name).split(path.sep).join('/')}` : null;
    // A folder renamed or removed, or an event without a name, is caught by a listing.
    queue.add(rel && inWiki(rel) ? rel : '*');
    later();
  });
  watcher.on('error', e => { logError('index watcher', e); process.exit(1); });
  const refs = vaultPath('raw', 'refs');
  if (fs.existsSync(refs)) {
    const rawWatcher = fs.watch(refs, { recursive: true }, (_event, name) => {
      const rel = name ? `raw/refs/${String(name).split(path.sep).join('/')}` : null;
      if (rel && isRawSource(rel)) { queue.add(rel); later(); }
    });
    rawWatcher.on('error', e => logError('index watcher', e));
  }

  let lastFull = Date.now();
  setInterval(async () => {
    if (!mine() || parentGone() || !fs.existsSync(root)) process.exit(0);
    if (Date.now() - Number(getMeta(db, 'used') ?? 0) > IDLE_MS) process.exit(0);
    beat();
    if (Date.now() - lastFull > FULL_MS && !busy) {
      lastFull = Date.now();
      busy = true;
      try {
        const { todo, listed } = await changed(db, true);
        indexFiles(db, todo, between, listed);
      } catch (e) { logError('index watcher', e); } finally { busy = false; }
    }
  }, BEAT_MS);
}
