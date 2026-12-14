import fs from 'node:fs';
import path from 'node:path';
import {
  vaultPath, vaultRel, changesFile, hiddenChangesFile, changeRows, hiddenChangeRows, today, appendJsonl, appendLog, newId, lf, plainText, plainLayout, restore, writeText, writeSettled,
  rewriteText, removeFile, readJsonSafe, writeJson, statePath, withLock, clock, LOCAL_CONFIG, reloadConfig,
} from './vault.mjs';
import { refuse } from './input.mjs';
import { deleteIn } from './json.mjs';
import { withoutTldr, getsTldr } from './tldr.mjs';
import { parseNote } from './rules.mjs';

// What agents change in the vault without the user's click: one row per change in raw/changes/<day>-<session>.jsonl, with
// each file's plain text before and after, so the user can read it in changes.md and undo it. wiki/ isn't in git, so
// these rows are the only way back. An undo is a row too, naming the change it took back.

const JOURNALED = rel => /^wiki\/.+\.md$/i.test(rel) || rel.toLowerCase() === 'vault.local.json';
const readOrNull = file => {
  try { return plainText(fs.readFileSync(file, 'utf8')); } catch { return null; }
};
// The build writes a page's TL;DR, so two texts of such a page that differ in that block alone are the same, and a file
// still holds such a text. On a page the build leaves alone, the block is the user's.
export const sameBare = (a, b) => a === b
  || (a !== null && b !== null && getsTldr(parseNote(b, '')) && withoutTldr(lf(a)) === withoutTldr(lf(b)));
const holds = (file, text) => sameBare(readOrNull(file), text);


const LOCK = () => statePath('changes.lock');

// A row is appended without changes.lock, so a holder that hangs, or a dead one whose pid another process now has, loses
// no row; changes.md is rendered under the lock when it comes free soon, and by a later refresh when it doesn't.
const appendRows = (rows, name, hidden, render = true) => {
  appendJsonl((hidden ? hiddenChangesFile : changesFile)(name), rows);
  if (hidden || !render) return;
  try { changesLocked(writeChanges, 2000); } catch (e) { if (e?.code !== 'ELOCKED') throw e; }
};

// before maps each absolute path a tool wrote to its text before, as recordWrites gives it, or files lists them as plain
// text already. A change that leaves every file as it was is no change. A hidden row, for an edit made from the vault
// folder, goes in a file of its own, unlisted: the edit hook writes it before the edit lands, so a reader that finds the
// note changed finds the row too.
export function journal({ kind, key, name, sid, before, files, said, pick, unattended, hidden }) {
  const plain = x => (x === null || x === undefined ? null : plainText(x));
  const list = files?.map(f => ({ rel: f.rel, before: plain(f.before), after: plain(f.after), ...(f.rebuilt ? { rebuilt: true } : {}) })) ?? [...before].flatMap(([abs, was]) => {
    const rel = vaultRel(abs);
    return rel === null ? [] : [{ rel, before: plain(was), after: readOrNull(abs) }];
  });
  const kept = list.filter(f => JOURNALED(f.rel) && f.before !== f.after);
  if (!kept.length) return null;
  const row = {
    id: newId('c'), at: new Date().toISOString(), kind, key, session: String(sid ?? ''), files: kept,
    ...(said ? { said } : {}), ...(pick ? { pick } : {}), ...(unattended ? { unattended: true } : {}), ...(hidden ? { hidden: true } : {}),
  };
  appendRows([row], name, hidden);
  return row.id;
}

const undoneIds = rows => new Set(rows.filter(r => r.undoes).map(r => r.undoes));

// The change the user undid that wrote this key from these words, so propose doesn't write it again from them.
export function undoneFrom(key, { said, pick }) {
  if (!said && !pick) return null;
  const rows = changeRows();
  const undone = undoneIds(rows);
  return rows.find(r => undone.has(r.id) && r.key === key && ((said && r.said === said) || (pick && r.pick === pick)))?.id ?? null;
}

// The change of this kind to this key the user undid, while every file it wrote still holds what the undo put back: a
// change no words of the user's back would otherwise come back on the next run that finds the same thing. Given text, only
// an undone change that wrote that text counts, and given null, an undone deletion, so a different change to the same page
// still goes through.
export function undoneAsLeft(kind, key, text) {
  const rows = changeRows();
  const undone = undoneIds(rows);
  return rows.findLast(r => undone.has(r.id) && r.kind === kind && r.key === key
    && (text === undefined || r.files.some(f => (text === null ? f.after === null : f.after !== null && sameBare(f.after, text))))
    && r.files.every(f => holds(vaultPath(...f.rel.split('/')), f.before)))?.id ?? null;
}

// The notes lint --fix moved away that the user moved back by undo, while each still holds what the undo put back, so
// the next lint --fix leaves them where the user wants them.
export function undoneMoves() {
  const rows = changeRows();
  const undone = undoneIds(rows);
  return new Set(rows.filter(r => r.kind === 'fix' && undone.has(r.id))
    .flatMap(r => r.files.filter(f => f.before !== null && f.after === null && holds(vaultPath(...f.rel.split('/')), f.before)).map(f => f.rel)));
}

// A contradiction upkeep found between notes, which it never fixes: a row with no files that changes.md lists until the
// user marks changes seen. The same notes aren't recorded again until one of them changed since, as their mtime shows.
export function recordFound({ keys, what, name, sid, savedOf }) {
  const sorted = [...new Set(keys)].sort();
  return withLock(LOCK(), () => {
    const same = changeRows().findLast(r => r.kind === 'found' && r.keys.join('\n') === sorted.join('\n'));
    if (same && sorted.every(k => savedOf(k) <= Date.parse(same.at))) return { id: same.id, again: true };
    const row = { id: newId('c'), at: new Date().toISOString(), kind: 'found', key: sorted.join(' and '), keys: sorted, what, session: String(sid ?? ''), files: [], unattended: true };
    appendJsonl(changesFile(name), [row]);
    writeChanges();
    return { id: row.id, again: false };
  });
}

const SEEN = () => statePath('changes-seen.json');
// The edit hook journals a page edit before the agent applies it, so a change whose files all still hold their text from
// before it never landed, or was put back by hand, and isn't listed.
const landed = r => !r.files.length || r.files.some(f => !holds(vaultPath(...f.rel.split('/')), f.before));
export function unseenChanges() {
  const seen = String(readJsonSafe(SEEN())?.at ?? '');
  // Files are named for the local day their rows were written, so none from well before the day of seen holds an unseen row.
  // A clone in another timezone names its files for its own day, up to a day either side of the reader's.
  const rows = changeRows(Number.isNaN(Date.parse(seen)) ? '' : today(new Date(Date.parse(seen) - 2 * 864e5)));
  const undone = undoneIds(rows);
  return rows.filter(r => !r.undoes && !undone.has(r.id) && String(r.at) > seen && landed(r));
}

export function markSeen() {
  withLock(LOCK(), () => {
    writeJson(SEEN(), { at: new Date().toISOString() });
    writeChanges();
  });
}

// For a build: changes.md is written under changes.lock, so a build never overwrites a newer one a journal row left.
export const changesLocked = (fn, waitMs) => withLock(LOCK(), fn, { waitMs });

const VERB = { shell: 'saved outside the tools', found: 'found', fix: 'lint fixed', rule: 'new rule', evidence: 'evidence for', reword: 'reworded', retire: 'retired', move: 'moved', page: 'page', domain: 'new domain' };

export function renderChanges() {
  const open = unseenChanges().reverse();
  return [
    '# Changes',
    '',
    'What agents changed in the vault on their own since you last marked changes seen, newest first. To take one back, ask an agent to undo its id, or run `node tools/undo.mjs <id>`. To mark them all seen, run `node tools/undo.mjs --seen`.',
    '',
    ...(open.length
      ? open.map(r => `- ${[
        clock(new Date(r.at)), `\`${r.id}\``, `${VERB[r.kind] ?? r.kind} ${r.key}${r.what ? `: ${r.what}` : ''}`,
        ...(r.unattended ? ['unattended'] : []), ...(r.files.length ? [r.files.map(f => f.rel).join(', ')] : []),
      ].join(' · ')}`)
      : ['Nothing new.']),
    '',
  ].join('\n');
}

export const writeChanges = () => writeText(vaultPath('changes.md'), renderChanges());
export const refreshChanges = waitMs => {
  if (renderChanges() !== readOrNull(vaultPath('changes.md'))) changesLocked(writeChanges, waitMs);
};

// The user may change vault.local.json after a domain is added, such as by setting a mode, so a domain's undo takes out
// just its entry while that still holds what the change wrote, but for the domain's own mode, which goes with it; null
// when it doesn't, or the file won't parse.
function withoutDomain(f, name) {
  if (f.rel !== LOCAL_CONFIG || f.after === null) return null;
  let raw;
  let added;
  try {
    raw = fs.readFileSync(f.abs, 'utf8');
    added = JSON.parse(f.after).domains?.[name];
    const entry = JSON.parse(raw.replace(/^﻿/, '')).domains?.[name];
    const own = e => (e && typeof e === 'object' ? JSON.stringify({ ...e, autonomy: undefined, proposals: undefined }) : null);
    if (added === undefined || own(entry) !== own(added)) return null;
  } catch {
    return null;
  }
  return deleteIn(raw, ['domains', name]);
}

// Every file must still hold what the change wrote, but for a domain's entry in vault.local.json, which is taken out alone,
// so an undo never loses an edit made since. A file the change made is removed; the rest get their text back in the
// layout the file has now, or, for a note the change moved away, in the layout and day of the file it moved to.
// vault.local.json is read and written under config.lock, which set-mode and add-domain write it under.
export function undoChange(id, { sid, name }) {
  return withLock(statePath('propose.lock'), () => withLock(LOCK(), () => withLock(statePath('config.lock'), () => {
    const rows = changeRows();
    const row = rows.find(r => r.id === id && !r.undoes) ?? hiddenChangeRows().find(r => r.id === id && !r.undoes);
    if (!row) refuse(`there's no change \`${id}\` in raw/changes/.`);
    if (undoneIds(rows).has(id)) refuse(`\`${id}\` is already undone.`);
    if (!row.files.length && row.kind === 'shell') refuse(`\`${id}\` recorded ${row.rel} saved outside the vault's tools, when no copy of its text from before was left to put back.`);
    if (!row.files.length) refuse(`\`${id}\` records what upkeep found and changed nothing, so there's nothing to undo. Mark changes seen once the user has read it.`);
    if (row.kind === 'domain') {
      const dir = vaultPath('wiki', row.key);
      const held = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.md')).map(f => `wiki/${row.key}/${f.replace(/\\/g, '/')}`) : [];
      if (held.length) refuse(`${row.key} holds ${held.sort().join(', ')}, which an undo would leave in no domain. Move or delete ${held.length === 1 ? 'it' : 'them'} first.`);
    }
    const now = row.files.map(f => ({ ...f, abs: vaultPath(...f.rel.split('/')) }));
    for (const f of now) {
      if (holds(f.abs, f.after)) continue;
      f.without = row.kind === 'domain' ? withoutDomain(f, row.key) : null;
      if (f.without === null) refuse(`${f.rel} changed since \`${id}\`, so undoing it would lose the newer text. Leave it, or change it back by hand.`);
    }
    // A note moves within its domain, and a slug is used once in a domain.
    const noteKey = rel => `${rel.split('/')[1]}/${rel.slice(rel.lastIndexOf('/') + 1)}`;
    const movedTo = f => now.find(g => g.before === null && noteKey(g.rel) === noteKey(f.rel) && fs.existsSync(g.abs));
    // A file the change made goes last, so a note moved back can still take its layout and day from it.
    for (const f of [...now.filter(g => g.before !== null || g.without), ...now.filter(g => g.before === null && !g.without)]) {
      if (f.without) {
        writeText(f.abs, f.without);
        continue;
      }
      if (f.before === null) {
        removeFile(f.abs);
        continue;
      }
      let raw = null;
      try { raw = fs.readFileSync(f.abs, 'utf8'); } catch {}
      const to = raw === null ? movedTo(f) : null;
      if (to) {
        rewriteText(f.abs, restore(f.before, plainLayout(fs.readFileSync(to.abs, 'utf8'))), to.abs);
        continue;
      }
      const text = restore(f.before, raw === null ? { eol: '\n', bom: false } : plainLayout(raw));
      (f.rel.startsWith('wiki/') ? writeSettled : writeText)(f.abs, text);
    }
    if (now.some(f => f.rel === LOCAL_CONFIG)) reloadConfig();
    // An undone hidden row is copied into the list's files, where the readers that keep an undone change from coming back
    // look; changes.md leaves it out, as it does every undone change.
    appendJsonl(changesFile(name), [...(row.hidden ? [row] : []), { id: newId('c'), at: new Date().toISOString(), undoes: id, session: String(sid ?? '') }]);
    appendLog([`undid ${id} (${VERB[row.kind] ?? row.kind} ${row.key}) · session ${name}`]);
    writeChanges();
    return { row, files: now.map(f => f.rel) };
  })));
}

// Notes saved outside the vault's tools, as the turn's end finds them, each as { at, key, session, files, from }, or
// with no copy of its text from before as { at, key, session, rel, hash, what, files: [] }, which undo refuses. They
// are written in batches, and changes.md is rendered once after the last.
export function appendShellRows(rows, { name, hidden }) {
  if (!rows.length) return [];
  const out = rows.map(r => ({ id: newId('c'), kind: 'shell', ...r, ...(hidden ? { hidden: true } : {}) }));
  appendRows(out, name, hidden, false);
  return out.map(r => r.id);
}

// The changes to a note, by its path or key, hidden ones too, newest first, with whether each is undone.
export function changesTo(page) {
  const want = (path.isAbsolute(page) ? vaultRel(page) ?? page : String(page)).replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
  const rows = changeRows();
  const undone = undoneIds(rows);
  const mine = r => !r.undoes && (String(r.key).toLowerCase() === want || [r.rel, ...(r.files ?? []).map(f => f.rel)].some(rel => typeof rel === 'string' && rel.toLowerCase() === want));
  const seen = new Set();
  return [...rows, ...hiddenChangeRows()].filter(r => mine(r) && !seen.has(r.id) && seen.add(r.id))
    .sort((a, b) => (String(a.at) < String(b.at) ? 1 : -1)).map(r => ({ ...r, undone: undone.has(r.id) }));
}

export const changeCount = () => {
  const n = unseenChanges().length;
  return n ? `changes ${n}` : '';
};
