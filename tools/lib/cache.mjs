import fs from 'node:fs';
import path from 'node:path';
import { vaultPath, removeState, readJsonSafe, writeText, shortHash, libStamp, toPosix, logError, config, filesIn, filesInAsync, toolWrite, keepReplaced, newId } from './vault.mjs';
import { checkDeadline } from './deadline.mjs';
import { changedFiles } from './git.mjs';

// Reading and hashing every note costs more than a hook may spend, so each note's parsed text is kept in .state/cache/,
// one file per folder of wiki/, and read again only when its size or mtime changes. Each entry also keeps when its text
// was first seen, which settling reads, and whether git last found it unchanged from HEAD. The frontmatter of each copy in
// raw/refs/ is kept the same way, in .refs.json.

const CACHE = ['.state', 'cache'];
// A file saved within this long of being read may change again within the same mtime on a coarse file system, so it
// is read once more on a later call.
export const RACY_MS = 2000;
// Whether a file stat'ed at `at` with this mtime may yet change and keep it, so it must be read again.
export const isRacy = (at, mtimeMs) => Math.abs(at - mtimeMs) < RACY_MS;

// The config names domains in NFC and a folder may be stored NFD, so a folder goes by its NFC name.
const nfc = s => s.normalize('NFC');
const bucketOf = rel => {
  const parts = rel.split('/');
  return parts.length > 2 ? nfc(parts[1]) : '';
};
// Names starting with a dot are never walked, so .root and .refs, which holds the copies in raw/refs/, can't be a folder's file.
const REFS_BUCKET = '.refs';
const safeName = b => (b.startsWith('.') || /^[\p{L}\p{N}_-]+$/u.test(b) ? b : shortHash(b));
const cacheFile = b => vaultPath(...CACHE, `${b === '' ? '.root' : safeName(b)}.json`);
// A domain's notes run to hundreds of megabytes at tens of thousands of notes, past the longest string V8 makes, and one
// changed note would rewrite them all, so the notes of each topic folder are kept in files of their own under .shards/,
// <topic>.json, or <topic>~<i>-<k>.json for part i of k once one file would pass SHARD_CHARS, each note in the part its
// path hashes to, so no one file takes long to parse.
// VAULT_SHARD_CHARS sets it, for tests.
const SHARD_CHARS = Number(process.env.VAULT_SHARD_CHARS) || 32e6;
const MAX_PARTS = 64;
const shardOf = rel => {
  const parts = rel.split('/');
  return parts[0] === 'wiki' && parts.length > 3 ? nfc(parts[2]) : '';
};
const shardDir = b => vaultPath(...CACHE, '.shards', b === '' ? '.root' : safeName(b));
const partOf = (rel, k) => {
  if (k === 1) return 0;
  let h = 2166136261;
  for (let i = 0; i < rel.length; i++) h = Math.imul(h ^ rel.charCodeAt(i), 16777619);
  return (h >>> 0) % k;
};
const partFile = (b, s, i, k) => (s === '' ? cacheFile(b) : path.join(shardDir(b), k === 1 ? `${safeName(s)}.json` : `${safeName(s)}~${i}-${k}.json`));
const nameParts = name => {
  const m = /^(.+?)(?:~(\d+)-(\d+))?\.json$/.exec(name);
  return m && { t: m[1], i: m[3] ? Number(m[2]) : 0, k: m[3] ? Number(m[3]) : 1 };
};
const listShards = names => names.filter(f => f.endsWith('.json') && nameParts(f));
const shardNames = b => {
  try { return listShards(fs.readdirSync(shardDir(b))).map(f => path.join(shardDir(b), f)); } catch { return []; }
};
// One process may read a cache file more than once, as a build does around its TL;DR writes. While something still holds
// an earlier read of it and its size and mtime are the same, that read is used again, so the notes of both share each
// text instead of holding two copies. A weak reference holds it, so a long-lived process doesn't keep the cache in memory.
// A weak reference keeps its target to the end of the synchronous run that made it, so only a read of the current stamp
// is held: a stale cache, read once at a code change, would otherwise stay in memory through the build that replaces it.
const held = new Map();
const keep = (file, st, c) => {
  if (st && c && typeof c === 'object') held.set(file, { m: st.mtimeMs, s: st.size, ref: new WeakRef(c) });
  else held.delete(file);
  return c;
};
const heldRead = (file, st) => {
  const was = held.get(file);
  return st && was && was.m === st.mtimeMs && was.s === st.size ? was.ref.deref() : undefined;
};
const statOf = file => {
  try { return fs.statSync(file, { throwIfNoEntry: false }) ?? null; } catch { return null; }
};
// The stat comes before the read, so a file written in between is read again next time rather than kept as the old one.
const readCacheFile = file => {
  const st = statOf(file);
  const c = heldRead(file, st);
  return c ? { file, c, st, held: true } : { file, c: readJsonSafe(file), st };
};
// A shard can take a large part of a second to parse, so the deadline is checked before each.
const bucketFiles = b => [cacheFile(b), ...shardNames(b)].map(file => {
  checkDeadline();
  return readCacheFile(file);
});
// A note's body is most of its entry, and most hooks read none, so each file keeps its notes' bodies apart, end to end in
// a .body file beside it named by the hash of its text, and each entry the offset and length of its body there. A file's
// entries share one part object, which reads the body file the first time any of their bodies is asked for. The name
// ties the two files: a writer writes the body file before the file naming it, and a body file another writer has since
// removed reads as lost, so its note is read again.
const PART = Symbol('part');
const BODY_GRACE_MS = 60e3;
const parts = new WeakMap();
const partOfFile = (file, c) => {
  if (typeof c?.bodies !== 'string' || c.bodies.includes('/') || c.bodies.includes('\\')) return null;
  if (!parts.has(c)) parts.set(c, { file: path.join(path.dirname(file), c.bodies), text: undefined });
  return parts.get(c);
};
const partText = part => {
  if (part.text === undefined) {
    try { part.text = fs.readFileSync(part.file, 'utf8'); } catch { part.text = null; }
  }
  return part.text;
};
// A note entry's body, or null when its body file is gone or doesn't hold it. A file whose bodies are all empty is
// written with no body file, so an empty body needs none.
export function entryBody(e) {
  const n = e?.note;
  if (typeof n?.body === 'string') return n.body;
  if (n?.bl === 0) return '';
  const text = e[PART] && Number.isInteger(n?.bo) && Number.isInteger(n?.bl) ? partText(e[PART]) : null;
  return text !== null && n.bo >= 0 && n.bo + n.bl <= text.length ? text.slice(n.bo, n.bo + n.bl) : null;
}
// The entries with their bodies taken out, and the bodies end to end. A note whose body is lost is left out, so the next
// call reads it again; an entry that isn't a note's, as .refs keeps, stays as it is.
function pack(notes) {
  const meta = {};
  const chunks = [];
  let at = 0;
  for (const [rel, e] of Object.entries(notes)) {
    if (!e.note || typeof e.note !== 'object' || (typeof e.note.body !== 'string' && !Number.isInteger(e.note.bo))) { meta[rel] = e; continue; }
    const body = entryBody(e);
    if (body === null) continue;
    const { body: _, bo: _o, bl: _l, ...rest } = e.note;
    meta[rel] = { ...e, note: { ...rest, bo: at, bl: body.length } };
    chunks.push(body);
    at += body.length;
  }
  return { meta, text: chunks.join(''), json: JSON.stringify(meta) };
}
const bodyName = (file, text) => `${path.basename(file, '.json')}.${shortHash(text)}.body`;
// Body files of this file but the one it names, once no reader that read an older one is likely still to ask for it.
function sweepBodies(file, keepName) {
  const dir = path.dirname(file);
  const base = `${path.basename(file, '.json')}.`;
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  for (const f of names) {
    if (!f.startsWith(base) || !f.endsWith('.body') || f === keepName || !/^[0-9a-f]+$/.test(f.slice(base.length, -5))) continue;
    const st = statOf(path.join(dir, f));
    if (st && Date.now() - st.mtimeMs > BODY_GRACE_MS) removeState(path.join(dir, f));
  }
}

// A hand edit or a bad sync merge can leave an entry without its times, which would otherwise fail every call until the
// cache is deleted, so an entry of the wrong shape is a miss.
const sound = e => e !== null && typeof e === 'object' && [e.m, e.s, e.at].every(Number.isFinite);
// An entry kept in a file not its part's, as an older layout or a split another call made at once wrote, is left out, so
// it is read once more.
const fileEntries = ({ file, c, st, held: was }, b, stamp) => {
  if (c?.stamp !== stamp || !c?.notes || typeof c.notes !== 'object') return [];
  if (!was) keep(file, st, c);
  const k = file === cacheFile(b) ? 1 : nameParts(path.basename(file))?.k ?? 1;
  const part = partOfFile(file, c);
  // A file holds one topic's notes, so each entry's part file is one of a few paths; joining a path per entry took a
  // tenth of a hook's time at 25,000 notes.
  const files = new Map();
  const fileOf = (s, i, n) => {
    const id = `${s}\0${i}`;
    if (!files.has(id)) files.set(id, partFile(b, s, i, n));
    return files.get(id);
  };
  return Object.entries(c.notes).filter(([rel, e]) => {
    if (!sound(e)) return false;
    const s = shardOf(rel);
    if (fileOf(s, partOf(rel, s === '' ? 1 : k), s === '' ? 1 : k) !== file) return false;
    if (part && e.note && typeof e.note === 'object') e[PART] = part;
    return true;
  });
};
const readBucket = (b, stamp, files = bucketFiles(b)) => Object.fromEntries(files.flatMap(f => fileEntries(f, b, stamp)));

// The cache only saves reading time, so a write that fails (a read-only .state, a full disk, a file another program
// holds) leaves what this call read to this call, and is logged once.
let unsaved = false;

// Two hooks may write one file at once. Each entry it holds is the one read last, and a note gone from the folder this
// call walked is dropped. Only the parts that fresh or dropped name are written, and one left empty is removed, until a
// part would pass SHARD_CHARS, when the topic is split into twice as many parts, or as many as it needs.
function saveBucket(b, stamp, fresh, dropped) {
  const merge = (notes, rels) => {
    for (const rel of rels) {
      const e = fresh[rel];
      if (!e) delete notes[rel];
      else if (!notes[rel] || notes[rel].at <= e.at) notes[rel] = e;
    }
    return notes;
  };
  const entriesOf = file => Object.fromEntries(fileEntries(readCacheFile(file), b, stamp));
  // What was written is what a later read in this process would parse, so it is held as that read.
  const save = (file, { meta, text, json }) => {
    const name = text ? bodyName(file, text) : null;
    if (name && !fs.existsSync(path.join(path.dirname(file), name))) writeText(path.join(path.dirname(file), name), text);
    writeText(file, `{"stamp":${JSON.stringify(stamp)}${name ? `,"bodies":${JSON.stringify(name)}` : ''},"notes":${json}}`);
    const c = { stamp, ...(name && { bodies: name }), notes: meta };
    if (name) {
      const part = { file: path.join(path.dirname(file), name), text };
      parts.set(c, part);
      for (const e of Object.values(meta)) if (e.note && typeof e.note === 'object') e[PART] = part;
    }
    keep(file, statOf(file), c);
    sweepBodies(file, name);
  };
  const remove = file => {
    removeState(file);
    sweepBodies(file, null);
  };
  const write = (file, notes) => {
    if (Object.keys(notes).length) save(file, pack(notes));
    else remove(file);
  };
  let names = [];
  try { names = listShards(fs.readdirSync(shardDir(b))); } catch {}
  for (const [s, rels] of Map.groupBy([...Object.keys(fresh), ...dropped], shardOf)) {
    try {
      const mine = s === '' ? [] : names.filter(f => nameParts(f).t === safeName(s));
      const ks = new Set(mine.map(f => nameParts(f).k));
      const k = s === '' ? 1 : ks.size === 1 ? [...ks][0] : 1;
      let split = ks.size > 1;
      const groups = Map.groupBy(rels, rel => partOf(rel, k));
      const texts = new Map();
      for (const [i, inPart] of split ? [] : groups) {
        const packed = pack(merge(entriesOf(partFile(b, s, i, k)), inPart));
        if (s !== '' && packed.json.length + packed.text.length > SHARD_CHARS && k < MAX_PARTS) split = true;
        texts.set(i, packed);
      }
      if (!split) {
        for (const [i, packed] of texts) {
          if (Object.keys(packed.meta).length) save(partFile(b, s, i, k), packed);
          else remove(partFile(b, s, i, k));
        }
        continue;
      }
      const all = merge(Object.assign({}, ...mine.map(f => entriesOf(path.join(shardDir(b), f)))), rels);
      const size = Object.entries(all).reduce((n, [rel, e]) => n + rel.length + JSON.stringify(e).length + (Number.isInteger(e.note?.bl) ? e.note.bl : 0), 0);
      let next = Math.max(2, k * 2);
      while (next < MAX_PARTS && size / next > SHARD_CHARS / 2) next *= 2;
      next = Math.min(next, MAX_PARTS);
      const byPart = Map.groupBy(Object.entries(all), ([rel]) => partOf(rel, next));
      for (let i = 0; i < next; i++) write(partFile(b, s, i, next), Object.fromEntries(byPart.get(i) ?? []));
      for (const f of mine) if (nameParts(f).k !== next) remove(path.join(shardDir(b), f));
    } catch (e) {
      if (!unsaved) logError('note cache', e);
      unsaved = true;
    }
  }
}

// dir comes normalized and a listed name holds no separator, so a file's path is the two joined by one; path.join on
// each took a twentieth of a hook's time at 25,000 notes.
function mdFiles(dir, deep) {
  const out = [];
  const walk = d => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch {}
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = d + path.sep + e.name;
      if (e.isDirectory()) { if (deep) walk(full); } else if (e.isFile() && /\.md$/i.test(e.name)) out.push(full);
    }
  };
  walk(dir);
  return out;
}

// Each bucket named, or every one when buckets is null, with the notes its folder of wiki/ holds.
function walks(root, buckets) {
  let tops = [];
  try { tops = fs.readdirSync(root, { withFileTypes: true }); } catch {}
  const dirs = new Map(tops.filter(e => e.isDirectory() && !e.name.startsWith('.')).map(e => [nfc(e.name), e.name]));
  const names = buckets
    ? [...new Set(buckets.filter(b => typeof b === 'string').map(nfc))].filter(b => b && !b.startsWith('.'))
    : ['', ...dirs.keys()];
  return names.map(b => ({ b, files: b === '' ? mdFiles(root, false) : dirs.has(b) ? mdFiles(path.join(root, dirs.get(b)), true) : [] }));
}

// On Windows a stat opens the file, so at thousands of notes, stats taken one at a time are most of a hook's time, and
// taken at once they cost a fraction of it. A hook awaits this and hands the result to cachedNotes. While the stats run
// in the thread pool, this thread reads the cache files, which queued behind the stats would wait for all of them, and
// hands each bucket's entries to warm, so work on cached notes is done by the time the stats are; what warm returns is
// held to the end, as warmed. A file whose stat failed for any reason but its absence is left out, so cachedNotes stats
// it again and meets the error itself.
export async function noteStats(buckets, stamp, warm) {
  const walked = walks(vaultPath('wiki'), buckets);
  const files = walked.flatMap(w => w.files);
  const pending = Promise.all(files.map(f => fs.promises.stat(f).catch(e => (e.code === 'ENOENT' || e.code === 'ENOTDIR' ? null : undefined))));
  const olds = new Map(walked.map(({ b }) => [b, readBucket(b, stamp)]));
  const warmed = warm?.(olds);
  const stats = await pending;
  return { walked, stamp, olds, warmed, stats: new Map(files.map((f, i) => [f, stats[i]]).filter(([, st]) => st !== undefined)) };
}

// wiki/ isn't in git, so a note's text the cache is about to forget, as a shell command or an editor changed or removed
// it, is kept with the text that took its place, and a turn's end records it as a change undo takes back. A vault tool's
// write is journaled by the tool, and a note first read into a new cache was never seen before, so neither is kept.
function replaced(rel, e, text, st, now) {
  const mark = toolWrite(rel);
  // A note gone since a tool removed it is the tool's, but not once the cache has read it again since.
  if (mark && (st ? mark.m === st.mtimeMs && mark.s === st.size : mark.m === null && mark.at >= (e?.at ?? 0))) return null;
  const body = e ? entryBody(e) : null;
  const was = e && body !== null ? { h: e.h, at: e.at, note: e.note, body } : null;
  return { id: `${now}-${newId('r')}`, rel, at: now, ...(e ? { was, wasHash: e.h } : {}), text };
}

// The notes under wiki/<bucket>/ for each bucket named, or under all of wiki/ when buckets is null, as
// { rel, m, s, h, seen, at, clean, note }, where note is what read(rel, text) gave when the text was last read.
// stamp names the reader's version, so a cache another version of read wrote is read afresh. pre is noteStats() for
// the same buckets, taken just before; a file its stats don't hold is stat'ed here.
export function cachedNotes(buckets, read, stamp, pre) {
  const root = vaultPath('wiki');
  const stats = pre?.stats ?? new Map();
  const out = [];
  // The walk joins each file onto root, so its path starts with root's; path.relative on each cost tens of milliseconds
  // at 25,000 notes.
  const under = root + path.sep;
  const relOf = full => (full.startsWith(under) ? full.slice(under.length) : path.relative(root, full)).split(path.sep).join('/');
  for (const { b, files } of pre?.walked ?? walks(root, buckets)) {
    const old = (pre?.stamp === stamp && pre.olds.get(b)) || readBucket(b, stamp);
    const found = {};
    const fresh = {};
    let whole = false;
    const known = Object.keys(old).length > 0;
    const gone = [];
    // A walk the deadline stops keeps what it read, and drops none of the notes it didn't reach.
    try {
      for (const full of files) {
        checkDeadline();
        const rel = `wiki/${relOf(full)}`;
        const e = old[rel];
        let st;
        let text;
        // A file another program holds for a moment keeps its last entry, but a note never read can't be served.
        try {
          st = stats.has(full) ? stats.get(full) : fs.statSync(full, { throwIfNoEntry: false });
          if (!st) continue;
          // A file dated in the future would otherwise never be trusted.
          if (e && e.m === st.mtimeMs && e.s === st.size && !isRacy(e.at, e.m)) {
            found[rel] = e;
            continue;
          }
          text = fs.readFileSync(full, 'utf8');
        } catch (err) {
          if (err.code === 'ENOENT') continue;
          if (!e) throw err;
          found[rel] = e;
          continue;
        }
        const same = e && e.m === st.mtimeMs && e.s === st.size;
        const now = Date.now();
        const h = shortHash(text);
        const kept = e?.h === h;
        if (!kept && (e || known)) gone.push(replaced(rel, e, text, st, now));
        found[rel] = fresh[rel] = { m: st.mtimeMs, s: st.size, h, seen: kept ? e.seen : now, at: now, ...(kept && same && e.clean !== undefined ? { clean: e.clean } : {}), note: read(rel, text) };
      }
      whole = true;
    } finally {
      const dropped = whole ? Object.keys(old).filter(rel => !found[rel]) : [];
      for (const rel of dropped) gone.push(replaced(rel, old[rel], null, null, Date.now()));
      // Kept before the cache forgets them, and in one file, since a file each cost seconds when a checkout changed
      // hundreds of notes.
      keepReplaced(gone.filter(Boolean));
      if (Object.keys(fresh).length || dropped.length) saveBucket(b, stamp, fresh, dropped);
    }
    for (const [rel, e] of Object.entries(found)) out.push({ rel, ...e });
  }
  return out;
}

// What read(rel) gave for each file named, from .state/cache/<bucket>.json while the file's size and mtime hold, as a Map in
// the order given. Reading every copy in raw/refs/ costs seconds at thousands of copies, so only the ones that changed are
// read. read returns null for a file it can't use, which is never kept, so read sees it again on every call. lstat keys
// the cache, so a file that becomes a link is read again, and so is one whose lstat fails, since read meets the file
// itself. A kept value that fits(value) refuses is read again too. A bucket holds one caller's values, under a dot name.
export function cachedFiles(rels, read, stamp, fits = v => v !== null && typeof v === 'object', bucket = REFS_BUCKET) {
  const old = readBucket(bucket, stamp);
  const found = {};
  const out = new Map();
  const fresh = {};
  let whole = false;
  try {
    for (const rel of rels) {
      checkDeadline();
      const e = old[rel];
      let st = null;
      try { st = fs.lstatSync(vaultPath(...rel.split('/'))); } catch {}
      if (st && e && fits(e.value) && e.m === st.mtimeMs && e.s === st.size && !isRacy(e.at, e.m)) {
        found[rel] = e;
        out.set(rel, e.value);
        continue;
      }
      const value = read(rel);
      if (value === null) continue;
      out.set(rel, value);
      if (!st) continue;
      found[rel] = fresh[rel] = { m: st.mtimeMs, s: st.size, at: Date.now(), value };
    }
    whole = true;
  } finally {
    const dropped = whole ? Object.keys(old).filter(rel => !found[rel]) : [];
    if (Object.keys(fresh).length || dropped.length) saveBucket(bucket, stamp, fresh, dropped);
  }
  return out;
}

// The modified time of every note in wiki/ outside the folders skipped, from a stat of each file: the cache files hold
// whole notes, so reading them all would cost more.
function notesOutside(skip) {
  const root = vaultPath('wiki');
  const skipped = new Set(skip.map(nfc));
  let tops = [];
  try { tops = fs.readdirSync(root, { withFileTypes: true }); } catch {}
  const dirs = tops.filter(e => e.isDirectory() && !e.name.startsWith('.') && !skipped.has(nfc(e.name)));
  return [...mdFiles(root, false), ...dirs.flatMap(e => mdFiles(path.join(root, e.name), true))];
}

export function noteTimes(skip = []) {
  const times = [];
  for (const full of notesOutside(skip)) {
    checkDeadline();
    const st = fs.statSync(full, { throwIfNoEntry: false });
    if (st) times.push(st.mtimeMs);
  }
  return times;
}

// noteTimes with every stat at once, which a hook starts before parsing notes and awaits after.
export async function noteTimesAsync(skip = []) {
  const stats = await Promise.all(notesOutside(skip).map(f => fs.promises.stat(f).catch(e => (e.code === 'ENOENT' ? null : Promise.reject(e)))));
  return stats.filter(Boolean).map(st => st.mtimeMs);
}

// Asks git once which notes differ from HEAD, for the notes whose files changed since it last answered, and keeps the
// answer. A note git can't answer for counts as changed, so it settles the other two ways.
export function cleanFromGit(notes, stamp) {
  const unknown = notes.filter(n => n.clean === undefined);
  if (!unknown.length) return;
  const changed = changedFiles(vaultPath(), [vaultPath('wiki')], { ignored: true });
  const dirty = changed && new Set(changed.map(p => p.toLowerCase()));
  for (const n of unknown) n.clean = Boolean(dirty) && !dirty.has(toPosix(vaultPath(...n.rel.split('/'))).toLowerCase());
  const byBucket = Map.groupBy(unknown, n => bucketOf(n.rel));
  for (const [b, ns] of byBucket) {
    const notes = readBucket(b, stamp);
    const found = {};
    for (const n of ns) if (notes[n.rel]?.h === n.contentHash) found[n.rel] = { ...notes[n.rel], clean: n.clean };
    if (Object.keys(found).length) saveBucket(b, stamp, found, []);
  }
}

// A dot name, so no folder of wiki/ shares the file.
const BUILT = () => vaultPath(...CACHE, '.built.json');
const STOPPED = () => vaultPath(...CACHE, '.stopped.json');
// When a build last finished and last stopped at its budget, or 0 for never.
export const buildTimes = () => Object.fromEntries([['built', BUILT()], ['stopped', STOPPED()]].map(([k, f]) => [k, fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0]));
const CONFIG = '.config';
const CODE = '.derive';

// derived.json and the pages' TL;DRs are products of the code that writes them too: a commit that changes how derive
// reads the chains or the notes, or how a block is rendered, must not keep what the old code wrote. This names that
// code, as the note cache's stamp names its reader. A page's TL;DR fingerprint holds it too, so a build this stamp
// starts renders the blocks again.
export const codeStamp = () => libStamp('sources.mjs', 'rules.mjs', 'frontmatter.mjs', 'tldr.mjs', 'digest.mjs');

// The path of each file in raw/refs/, hashed. Derive reads every copy there, and a copy pulled from another machine
// changes no note, so a build skips derive only while this holds too. Paths alone, not sizes and times: raw/ is
// append-only, so a changed source arrives as a new copy at a new path, and stat-ing each of 30k files cost session
// start about 2 s warm and its whole 10 s timeout cold (2026-12-07).
export function refStats() {
  checkDeadline();
  return shortHash(filesIn(vaultPath('raw', 'refs')).sort().join('\n'));
}

// refStats with every folder's listing asked for at once, which a hook starts before parsing notes and awaits after.
export async function refStatsAsync() {
  const files = await filesInAsync(vaultPath('raw', 'refs'));
  checkDeadline();
  return shortHash(files.sort().join('\n'));
}

// What each folder of wiki/ held, as one hash per folder of its notes' paths and texts, the config a build reads,
// raw/refs/ as refStats gives it, and the code that derives from them. A domain's paths differ per machine and shape no generated file.
function fingerprints(notes, refs) {
  const c = config();
  const domains = Object.fromEntries(Object.entries(c.domains).map(([d, { paths, ...x }]) => [d, x]));
  const by = Map.groupBy(notes, n => bucketOf(n.rel));
  return new Map([
    [CONFIG, shortHash(JSON.stringify({ ...c, domains }))],
    [REFS_BUCKET, refs],
    [CODE, codeStamp()],
    ...[...by].map(([b, ns]) => [b, shortHash(ns.map(n => `${n.rel}\0${n.contentHash}`).sort().join('\n'))]),
  ]);
}

function changedSince(file, notes, buckets, refs) {
  const built = readJsonSafe(file);
  if (!built || typeof built !== 'object') return true;
  const now = fingerprints(notes, refs);
  const names = buckets ? new Set([CONFIG, REFS_BUCKET, CODE, ...buckets.map(nfc)]) : new Set([...Object.keys(built), ...now.keys()]);
  return [...names].some(b => (built[b] ?? '') !== (now.get(b) ?? ''));
}

// Whether the config, raw/refs/, the derive code, or a note in the folders walked, changed since the last build that markBuilt recorded.
export const changedSinceBuild = (notes, buckets, refs = refStats()) => changedSince(BUILT(), notes, buckets, refs);

export function markBuilt(notes, refs = refStats()) {
  writeText(BUILT(), JSON.stringify(Object.fromEntries(fingerprints(notes, refs))));
  removeState(STOPPED());
}

// The generated files and derived.json keep no part of a build, so once the note cache and the TL;DRs hold all they can,
// a build stopped at its budget stops at the same place in every later session start: 6 s a start at 25,000 notes in
// .claude/evals/scale/. Session start records a stop with markStopped and skips the build while changedSinceStopped
// finds the same notes, for up to an hour: a build with no budget, the index watcher's or build.mjs's, finishes it, and
// where neither runs, a start an hour on takes it up where the caches left it.
const STOP_HOLD_MS = 3600_000;
export const markStopped = (notes, refs = refStats()) => writeText(STOPPED(), JSON.stringify(Object.fromEntries(fingerprints(notes, refs))));
export function changedSinceStopped(notes, buckets, refs = refStats()) {
  const at = fs.statSync(STOPPED(), { throwIfNoEntry: false })?.mtimeMs;
  return !at || Math.abs(Date.now() - at) > STOP_HOLD_MS || changedSince(STOPPED(), notes, buckets, refs);
}
