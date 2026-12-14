import { isDeepStrictEqual } from 'node:util';
import { plainText, restore, shortHash, inVaultFolder, readJsonSafe, safeId, cwdOf, logError, replacedFiles, removeState, changeRows, hiddenChangeRows, today } from './vault.mjs';
import { appendShellRows, sameBare, refreshChanges } from './changes.mjs';
import { loadNotesAsync, keyOf } from './rules.mjs';
import { parse, plainSafe, yamlScalar, yamlQuote, yamlList } from './frontmatter.mjs';
import { inTldr, placeTldr, renderTldr, tokens, START, END } from './tldr.mjs';
import { registry } from './sessions.mjs';
import { shortName } from './agents.mjs';
import { checkDeadline } from './deadline.mjs';

// wiki/ isn't in git, and the edit hook sees no shell command, so the note cache keeps each note's entry it replaces or
// drops (see replaced in cache.mjs), and a turn's end records each one no journaled change explains, as a change undo
// takes back.

// Hand-written frontmatter quotes values in ways the cache doesn't keep, so the usual ways are tried in turn.
const SCALARS = [yamlScalar, s => (/\s/.test(s) ? yamlQuote(s) : yamlScalar(s)), yamlQuote,
  s => (plainSafe(s) ? s : JSON.stringify(s)), s => (/\s/.test(s) || !plainSafe(s) ? JSON.stringify(s) : s)];
const LISTS = [
  yamlList,
  (k, xs) => (xs.length ? [`${k}:`, ...xs.map(x => `  - ${yamlScalar(x)}`)] : [`${k}: []`]),
  (k, xs) => [`${k}: [${xs.map(yamlScalar).join(', ')}]`],
  (k, xs) => [`${k}: [${xs.map(yamlQuote).join(', ')}]`],
];
const dump = (data, scalar, list) => Object.entries(data).flatMap(([k, v]) => (Array.isArray(v)
  ? list(k, v.map(String))
  : [`${k}: ${typeof v === 'string' ? scalar(v) : String(v)}`]));

// Whether a plain text, with LF line ends and no byte order mark, is the file the cache hashed as h.
const LAYOUTS = [{ eol: '\n', bom: false }, { eol: '\r\n', bom: false }, { eol: '\n', bom: true }, { eol: '\r\n', bom: true }];
const hashesTo = (text, h) => LAYOUTS.some(l => shortHash(restore(text, l)) === h);

// The TL;DR block the build placed, from the bullets the cache keeps and a Cost line worked out as the build does; the
// build's own render gives the line's section names, run with three stand-in rules so it doesn't stop short of them.
function block(clean, bullets) {
  const names = /Read more: (.*)$/m.exec(renderTldr(clean, ['a', 'b', 'c']) ?? '')?.[1];
  if (!names) return null;
  const lines = [START, '> [!tldr] TL;DR', ...bullets.map(b => `> - ${b}`), '>'];
  lines.push(`> Cost: TL;DR ${tokens(`${lines.join('\n')}${' '.repeat(120)}`)} · whole page ${tokens(clean)}. Read more: ${names}`, END);
  return `${lines.join('\n')}\n`;
}

// The cache keeps a note's frontmatter parsed and its body with the TL;DR's lines blanked, so its text is written again
// in each usual layout until one hashes to what the cache read. With none, it is written in the vault's own layout and
// without the TL;DR, which the build writes back, as long as its frontmatter reads back the same.
export function rebuild(e) {
  const n = e.note;
  if (!n || typeof e.body !== 'string') return null;
  const s = n.tldrSpan;
  const body = s ? e.body.split('\n').filter((_, i) => !inTldr(s, i)).join('\n') : e.body;
  const texts = n.ok ? SCALARS.flatMap(sc => LISTS.map(li => `---\n${dump(n.data, sc, li).join('\n')}\n---\n${body}`)) : [body];
  for (const clean of texts) {
    const b = s && Array.isArray(n.tldr) ? block(clean, n.tldr) : null;
    const text = b ? placeTldr(clean, b) : clean;
    if (hashesTo(text, e.h)) return { text, exact: true };
  }
  return n.ok && !isDeepStrictEqual(parse(texts[0]).data, n.data) ? null : { text: texts[0], exact: false };
}

// An edit's row is written before the edit lands, and its hook may read the note in that time, so a row from this long
// before the cache read the text it replaced may still have made the change, when it starts from that text.
const SLACK_MS = 15000;
// Copies recorded and then removed together, so a turn's end the deadline stops keeps what it finished.
const BATCH = 50;

// Each journaled change to a note, as { at, before, after, until }, until when an undo took it back; an undo is a change
// back. Rows hold plain text, and a path as the agent typed it, which Windows reads in any case.
function changesByNote(rows) {
  const byId = new Map(rows.filter(r => !r.undoes).map(r => [r.id, r]));
  const undone = new Map(rows.filter(r => r.undoes).map(u => [u.undoes, Date.parse(u.at)]));
  const out = new Map();
  const add = (rel, c) => {
    const k = String(rel).toLowerCase();
    out.set(k, [...(out.get(k) ?? []), c]);
  };
  for (const r of byId.values()) for (const f of r.files ?? []) add(f.rel, { at: Date.parse(r.at), before: f.before, after: f.after, until: undone.get(r.id) ?? Infinity });
  for (const u of rows.filter(x => x.undoes)) {
    for (const f of byId.get(u.undoes)?.files ?? []) add(f.rel, { at: Date.parse(u.at), before: f.after, after: f.before, until: Infinity });
  }
  for (const cs of out.values()) cs.sort((x, y) => y.at - x.at);
  return out;
}

const same = (a, b) => a === b || sameBare(a, b);

// The row for one replaced entry, or null when journaled changes made between its read and the next lead from its text to
// the new one. Changes are followed back from the new text only, since an edit's row may be for an edit that never
// landed; what they don't reach is the save. Its text from before is a row's where one wrote it, as rows hold it whole,
// or else rebuilt from the cache's entry.
function rowFor(t, changes) {
  const after = t.text === null ? null : plainText(t.text);
  const isOld = text => (t.wasHash === undefined ? text === null : text !== null && hashesTo(text, t.wasHash));
  const from = t.was?.at ?? -Infinity;
  const open = changes.filter(c => c.at <= t.at && c.until > t.at);
  const since = open.filter(c => c.at >= from || (c.at >= from - SLACK_MS && isOld(c.before)));
  let cur = after;
  const used = new Set();
  while (!isOld(cur)) {
    const c = since.find(x => !used.has(x) && same(x.after, cur));
    if (!c) break;
    used.add(c);
    cur = c.before;
  }
  if (isOld(cur)) return null;
  // The save came before the change that starts from its text.
  const next = since.filter(c => same(c.before, cur)).at(-1);
  const head = { at: new Date(Math.min(t.at, next ? next.at - 1 : t.at)).toISOString(), key: keyOf(t.rel), from: [t.id] };
  if (t.wasHash === undefined) return { ...head, files: [{ rel: t.rel, before: null, after: cur }] };
  const wrote = open.find(c => c.after !== null && hashesTo(c.after, t.wasHash));
  const was = wrote ? { text: wrote.after, exact: true } : t.was && rebuild(t.was);
  if (!was) return { ...head, rel: t.rel, hash: shortHash(cur ?? ''), what: 'no copy of its text from before was kept', files: [] };
  if (same(was.text, cur)) return null;
  return { ...head, files: [{ rel: t.rel, before: was.text, after: cur, ...(was.exact ? {} : { rebuilt: true }) }] };
}

export async function recordShellPages(event) {
  try {
    // The cache keeps what each save it reads now replaced.
    await loadNotesAsync();
    const files = replacedFiles();
    if (!files.length) return;
    const kept = files.flatMap(file => [].concat(readJsonSafe(file) ?? []).map(t => ({ file, t })));
    // A file is removed once its last record is done; a Stop the deadline cuts short leaves the rest, and the rows'
    // from lists say which of its records are done.
    const last = new Map(kept.map(({ file }, i) => [file, i]));
    for (const file of files) if (!last.has(file)) removeState(file);
    const valid = kept.filter(k => typeof k.t?.rel === 'string' && Number.isFinite(k.t.at) && (k.t.text === null || typeof k.t.text === 'string'));
    const first = Math.min(...valid.map(k => k.t.was?.at ?? k.t.at));
    const day = today(new Date((Number.isFinite(first) ? first : Date.now()) - 864e5));
    const rows = [...changeRows(day), ...hiddenChangeRows(day)];
    const done = new Set(rows.flatMap(r => r.from ?? []));
    const changes = changesByNote(rows);
    const entry = readJsonSafe(registry(safeId(event.session)));
    const opts = { name: shortName(String(event.session), entry?.agent), hidden: inVaultFolder(entry?.cwd ?? cwdOf(event)) };
    const seen = new Set();
    let wrote = false;
    for (let i = 0; i < kept.length; i += BATCH) {
      checkDeadline();
      const batch = kept.slice(i, i + BATCH);
      const out = [];
      for (const { t } of batch) {
        if (!valid.some(k => k.t === t) || done.has(t.id)) continue;
        // Two hooks that read one save at once each keep its entry.
        const twin = `${t.rel.toLowerCase()}\n${t.wasHash}\n${t.was?.at}\n${t.text === null ? '' : shortHash(t.text)}`;
        if (seen.has(twin)) continue;
        seen.add(twin);
        const row = rowFor(t, changes.get(t.rel.toLowerCase()) ?? []);
        if (row) out.push({ ...row, session: String(event.session ?? '') });
      }
      if (appendShellRows(out, opts).length) wrote = true;
      for (const { file } of batch) if (last.get(file) < i + BATCH) removeState(file);
    }
    // A holder of changes.lock past that leaves the list to the next refresh.
    if (wrote && !opts.hidden) try { refreshChanges(2000); } catch (e) { if (e?.code !== 'ELOCKED') throw e; }
  } catch (e) {
    if (e?.code === 'EDEADLINE' || e?.code === 'EBUDGET') throw e;
    logError('shell pages', e);
  }
}
