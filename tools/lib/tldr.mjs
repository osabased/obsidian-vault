// Adapted from LihFolk Vault V2 _tools/build_index.py, used with permission; changed: ported to Node; reads sections
// through the vault's one heading reader; puts the Do lines of the rules a page links first; words a Gotchas line in the
// vault's failure form as "<error>" → <fix>; adds the vault's own headings to NAV_HEAD; strips footnote markers; prefers
// sections whose claims carry a footnote, as it prefers key headings; "whole note" reads "whole page"; a ### section
// takes its own subsections alone, where theirs took its ### siblings too; Read more names each heading at its level;
// the frontmatter ends where the vault's parser ends it.
import fs from 'node:fs';
import path from 'node:path';
import { vaultPath, toolsPath, statePath, readJsonSafe, writeJson, rewriteText, readPlain, restore, shortHash, logError, guarded } from './vault.mjs';
import { currentCopy, TREE } from './current.mjs';
import { headingsOf, unfenced, linksUnder, resolver, isLive, isUserPage, isSourcePage, isOpen, settledByTime } from './rules.mjs';
import { codeStamp } from './cache.mjs';
import { parse } from './frontmatter.mjs';
import { remaining, checkBudget } from './deadline.mjs';

export const START = '<!-- tldr:start -->';
export const END = '<!-- tldr:end -->';

const NAV_HEAD = /^(\d+[.)]\s*)?(see also|connected notes|related\b|sources|links\b|topics|the notes|reading|suggested|contents|tiny example|example|references?|further|where this shows up|mentioned in)/i;
// The vault's own headings that list links or the user's words, matched whole so "Rules at 30 fps" is content.
const OWN_HEAD = /^(you said|rules|docs read|agent notes)$/i;
const isNav = h => NAV_HEAD.test(h) || OWN_HEAD.test(h);
const MISTAKES_HEAD = /mistakes|gotchas|pitfalls|failure modes|anti-patterns/i;
const CHECK_HEAD = /checklist/i;
const KEY_HEAD = /nuance|gotcha|rule|docs do not say|things|why it matters|key|diagnos|principle|lesson|takeaway|when to use|what it does|in short|summary/i;
const META = /(:$|\b(below|this list|this table|the following|taken from|this note|this section)\b)/i;
const MAX_BULLET = 130;
const MAX_RULES = 3;
// reference/notes.md, Pages: a Gotchas line on an entity page.
const FAILURE = /·\s*error:\s*"(.*)"\s*·\s*fixed by:\s*(.+)$/;

// Python counts code points, so lengths here do too.
const len = s => [...s].length;
const slice = (s, a, b) => [...s].slice(a, b).join('');

function stripMd(s) {
  return s
    .replace(/(`[^`]*`)|\[\^[^\]\s]+\]/g, (m, code) => code ?? '')
    .replace(/!\[\[[^\]]*\]\]/g, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replaceAll('**', '')
    .replaceAll('<br>', ' ')
    .split(/\s+/).filter(Boolean).join(' ');
}

const firstSentence = s => {
  const m = /(?<=[.!?])\s+(?=[A-Z`"([])/.exec(s);
  return m ? s.slice(0, m.index) : s;
};

function cap(s, n) {
  if (len(s) <= n) return s;
  let cut = slice(s, 0, n - 3);
  if (slice(cut, Math.floor(n / 2)).includes(' ')) cut = cut.slice(0, cut.lastIndexOf(' '));
  return `${cut.replace(/[ ,;:-]+$/, '')}...`;
}

function short(s, n = MAX_BULLET) {
  s = stripMd(s);
  let one = firstSentence(s);
  // A bold lead like "Test at real size." needs its follow-up.
  if (len(one) < 40 && one.length < s.length) one = `${one} ${firstSentence(s.slice(one.length).trim())}`;
  return cap(one, n);
}

const splitRow = line => line.trim().replaceAll('\\|', '\0').replace(/^\|+|\|+$/g, '').split('|').map(c => c.trim().replaceAll('\0', '|'));

// [{ level, heading, text }] for the ## and ### headings, from the one heading reader, so code and comments hold none.
function sections(body) {
  const lines = body.split('\n');
  const heads = headingsOf(body).filter(h => h.level === 2 || h.level === 3);
  return heads.map((h, i) => ({ level: h.level, heading: h.text, text: lines.slice(h.line + 1, heads[i + 1]?.line ?? lines.length).join('\n') }));
}

const head = s => `${'#'.repeat(s.level)} ${s.heading}`;

function withChildren(secs, i) {
  const parts = [secs[i].text];
  for (const s of secs.slice(i + 1)) {
    if (s.level <= secs[i].level) break;
    parts.push(`${head(s)}\n${s.text}`);
  }
  return parts.join('\n');
}

function listItems(text, limit) {
  const items = [];
  let fence = false;
  for (const line of text.split('\n')) {
    if (line.trimStart().startsWith('```')) {
      fence = !fence;
      continue;
    }
    if (fence) continue;
    const m = /^(?:[-*]|\d+[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(line);
    if (m && m[1].trim()) {
      items.push(m[1]);
      if (items.length >= limit) break;
    }
  }
  return items;
}

function tableRows(text) {
  const lines = text.split('\n').filter(l => l.trim().startsWith('|'));
  if (lines.length < 3 || !/^\|?\s*:?-{2,}/.test(lines[1].trim())) return [null, []];
  return [splitRow(lines[0]).map(c => c.toLowerCase()), lines.slice(2).map(splitRow)];
}

function mistakeBullets(text, limit, areMistakes = true) {
  const [head, rows] = tableRows(text);
  const firstTable = text.indexOf('|');
  const firstList = /^(?:[-*]|\d+[.)])\s/m.exec(text);
  const useTable = head && (!firstList || firstTable < firstList.index);
  let out = [];
  if (useTable) {
    const col = pat => {
      const i = head.findIndex(h => pat.test(h));
      return i < 0 ? null : i;
    };
    const fix = col(/fix|better|instead|response|check|test|do this/);
    const cause = col(/cause/);
    const symptomFirst = /symptom|on screen|looks like/.test(head[0]);
    const conseq = col(/consequence|result|effect|happens|symptom|what you see|on screen|looks|shows|spot/);
    const set = i => i !== null && i !== 0;
    for (const r of rows.slice(0, limit)) {
      if (!r.length || !r[0]) continue;
      const c = i => (i !== null && i < r.length && r[i] ? cap(firstSentence(stripMd(r[i])), 70) : '');
      let s;
      if (symptomFirst) s = c(0) + (set(cause) && c(cause) ? `: ${c(cause)}` : '');
      else {
        s = `Avoid: ${c(0)}`;
        if (!set(fix) && set(conseq) && c(conseq)) s += ` (${c(conseq)})`;
      }
      if (set(fix) && c(fix)) s += ` -> ${c(fix)}`;
      out.push(cap(s, 170));
    }
  } else {
    for (const it of listItems(text, limit)) {
      const failure = FAILURE.exec(it);
      if (failure) {
        out.push(cap(`"${stripMd(failure[1])}" → ${stripMd(failure[2])}`, MAX_BULLET));
        continue;
      }
      const s = short(it);
      const keep = !areMistakes || /^(avoid|don't|do not|never|not )/i.test(s);
      out.push(keep ? s : `Avoid: ${s}`);
    }
  }
  // Else the ### subsections.
  if (!out.length) out = [...text.matchAll(/^### +(.+)$/gm)].slice(0, limit).map(m => (areMistakes ? 'Avoid: ' : '') + short(m[1]));
  return out;
}

function checklistBullets(text, limit) {
  const [, rows] = tableRows(text);
  let items = listItems(text, limit);
  if (!items.length && rows.length) items = rows.slice(0, limit).map(r => r[0]);
  return items.map(i => short(i));
}

function fallbackBullets(secs, limit = 4) {
  const cands = secs
    .map((s, i) => ({ ...s, i, prio: KEY_HEAD.test(s.heading) || /\[\^[^\]\s]+\]/.test(s.text) ? 0 : 1 }))
    .filter(s => s.level === 2 && !isNav(s.heading))
    .sort((a, b) => a.prio - b.prio || a.i - b.i);
  const out = [];
  for (const { prio, text } of cands) {
    for (const block of text.trim().split(/\n\s*\n/)) {
      const b = block.trim();
      if (!b || /^(\||```|!|<|>|#|\[\^)/.test(b)) continue;
      const items = listItems(b, prio === 0 ? 3 : 1);
      const got = (items.length ? items.map(x => short(x)) : [short(b)]).filter(g => len(g) >= 20 && !META.test(g));
      if (got.length) {
        out.push(...got.filter(g => !out.includes(g)));
        break;
      }
    }
    if (out.length >= limit) break;
  }
  return out.slice(0, limit);
}

// Python's round, which takes a half to the even side.
const roundEven = x => (x - Math.floor(x) === 0.5 ? Math.floor(x) + (Math.floor(x) % 2) : Math.round(x));
// Tokens as bytes / 4, which English Markdown averages, in tens below a thousand.
export const tokens = text => {
  const t = Buffer.byteLength(text) / 4;
  return roundEven(t / 10) >= 100 ? `~${(t / 1000).toFixed(1)}k tok` : `~${roundEven(t / 10) * 10 || 10} tok`;
};

// The block for a page's text with no block in it, or null when fewer than 3 bullets come out. dos are the Do lines of
// the live rules the page links under ## Rules, in link order.
export function renderTldr(text, dos = []) {
  const secs = sections(text.slice(bodyStart(text)));
  const at = test => secs.flatMap((s, i) => (test(s) ? [i] : []));
  let m = at(s => s.level === 2 && /mistakes/i.test(s.heading));
  if (!m.length) m = at(s => s.level === 2 && MISTAKES_HEAD.test(s.heading));
  if (!m.length) m = at(s => s.level === 3 && MISTAKES_HEAD.test(s.heading));
  const c = at(s => CHECK_HEAD.test(s.heading));
  let bullets = dos.slice(0, MAX_RULES).map(d => cap(`Do: ${stripMd(d)}`, MAX_BULLET));
  if (m.length) bullets.push(...mistakeBullets(withChildren(secs, m[0]), 3, /mistake/i.test(secs[m[0]].heading)));
  if (c.length) bullets.push(...checklistBullets(withChildren(secs, c[0]), m.length ? 3 : 6 - bullets.length));
  if (bullets.length < 3) {
    const extra = fallbackBullets(secs, 4).filter(b => !bullets.includes(b));
    bullets.push(...extra.slice(0, Math.max(0, 4 - bullets.length)));
  }
  bullets = [...new Set(bullets.filter(Boolean))].slice(0, 6);
  if (bullets.length < 3) return null;
  const special = new Set([...m.slice(0, 1), ...c.slice(0, 1)].map(i => secs[i].heading));
  const content = secs.flatMap((s, i) => (s.level === 2 && !special.has(s.heading) && !isNav(s.heading) && !MISTAKES_HEAD.test(s.heading) && !CHECK_HEAD.test(s.heading)
    ? [{ size: len(withChildren(secs, i)), i, heading: s.heading }] : []));
  const top = content.sort((a, b) => b.size - a.size || b.i - a.i).slice(0, 2).sort((a, b) => a.i - b.i);
  const names = [...top.map(t => head(secs[t.i])), ...[...m.slice(0, 1), ...c.slice(0, 1)].sort((a, b) => a - b).map(i => head(secs[i]))];
  const lines = [START, '> [!tldr] TL;DR', ...bullets.map(b => `> - ${b}`), '>'];
  // Theirs counts the cost line as 120 bytes before it is written.
  const own = `${lines.join('\n')}${' '.repeat(120)}`;
  lines.push(`> Cost: TL;DR ${tokens(own)} · whole page ${tokens(text)}. Read more: ${names.join(' · ')}`, END);
  return `${lines.join('\n')}\n`;
}

// Where the block sits among lines: a START line outside code, the lines after it that each begin with >, and an END
// line, through one blank line after. A START line those don't follow is the page's own text and stays.
function span(lines) {
  if (!lines.includes(START)) return null;
  const code = unfenced(lines.join('\n')).split('\n');
  for (let at = code.indexOf(START); at >= 0; at = code.indexOf(START, at + 1)) {
    let end = at + 1;
    while (code[end]?.startsWith('>')) end++;
    if (code[end] === END) return { at, end: end + 1 + (lines[end + 1] === '' ? 1 : 0) };
  }
  return null;
}

// The text's block as the build placed it, or '' with none.
export function tldrBlock(text) {
  const lines = text.split('\n');
  const s = span(lines);
  return s ? `${lines.slice(s.at, s.end).join('\n').replace(/\n+$/, '')}\n` : '';
}

// Whether line i is in a block's span s, as stripTldr gives it.
export const inTldr = (s, i) => !!s && i >= s.at && i < s.end;

// The body with the block's lines turned to spaces of the same length, so line numbers and offsets into the text hold,
// and the block's bullets, or null with no block.
export function stripTldr(body) {
  const lines = body.split('\n');
  const s = span(lines);
  if (!s) return { body, tldr: null, span: null };
  const tldr = lines.slice(s.at, s.end).flatMap(l => (/^> - (.+)$/.exec(l) ?? []).slice(1));
  return { body: lines.map((l, i) => (inTldr(s, i) ? ' '.repeat(l.length) : l)).join('\n'), tldr, span: s };
}

// A note's body as a reader shows or measures it, the block's lines empty.
export const shownBody = n => (n.tldrSpan ? n.body.split('\n').map((l, i) => (inTldr(n.tldrSpan, i) ? '' : l)).join('\n') : n.body);

// A text with its blocks taken out, so a block pasted in twice goes too.
export function withoutTldr(text) {
  let lines = text.split('\n');
  for (let s = span(lines); s; s = span(lines)) lines = [...lines.slice(0, s.at), ...lines.slice(s.end)];
  return lines.join('\n');
}

// Where the body starts: past the frontmatter as parse reads it, which allows white space after a fence.
function bodyStart(text) {
  const { ok, bodyLine } = parse(text);
  let at = 0;
  for (let i = 1; ok && i < bodyLine; i++) {
    const nl = text.indexOf('\n', at);
    if (nl < 0) return text.length;
    at = nl + 1;
  }
  return at;
}

// Their placement: after the frontmatter and an H1 that follows it, with one blank line after the block.
export function placeTldr(clean, block) {
  if (!block) return clean;
  let pos = bodyStart(clean);
  const h1 = /^# .*\n/m.exec(clean.slice(pos));
  if (h1 && clean.slice(pos, pos + h1.index).trim() === '') pos += h1.index + h1[0].length;
  else while (clean.startsWith('\n', pos)) pos++;
  if (clean.startsWith('\n', pos)) pos++;
  return `${clean.slice(0, pos)}${block}\n${clean.slice(pos)}`;
}

// Source pages carry their own summary; the user's pages and closed ones aren't the build's to change.
export const getsTldr = n => isOpen(n) && !isSourcePage(n) && !isUserPage(n);

const STATE = () => statePath('tldr.json');

// An index watcher started before a commit keeps running the copy of tools/ in .live/ it started from. Were its blocks
// to differ from the current copy's, each copy's builds would rewrite what the other's wrote, so a copy that current no
// longer names, and whose code for blocks differs from the current copy's, leaves a block that would change to the
// current copy. That code is all in the index's stamp (stampOf in index.mjs), so such a copy's watcher has an index file
// of its own and the current copy's watcher isn't left on standby behind it.
const BLOCK_CODE = ['tldr.mjs', 'rules.mjs', 'frontmatter.mjs'];
function staleCopy() {
  const tree = path.basename(toolsPath());
  const current = currentCopy(vaultPath());
  if (!TREE.test(tree) || current === null || path.basename(current) === tree) return false;
  const read = file => { try { return fs.readFileSync(file); } catch { return null; } };
  return BLOCK_CODE.some(f => {
    const theirs = read(path.join(current, 'lib', f));
    return !theirs || !theirs.equals(read(toolsPath('lib', f)) ?? Buffer.alloc(0));
  });
}

function dosOf(n, byKey, resolve) {
  return linksUnder(n, 'Rules').map(k => byKey.get(resolve(k))).filter(r => r && isLive(r) && r.do).map(r => r.do);
}

// The page's whole text, its block and frontmatter included, so a block edited by hand or a cost line that no longer
// fits is rendered again, with the Do lines and the build's code (`codeStamp`), which decide its block.
const fingerprint = (contentHash, dos) => shortHash([codeStamp(), contentHash, ...dos].join('\0'));

// Writes each page's block afresh where the page or the rules it links changed since the last build. Returns pages, the
// pages written, or with check, which writes nothing, the pages whose block is out of date; and waiting, the pages a later
// build takes and a check leaves out: those still being written, by the hooks' time tests (`settledByTime`), those not
// reached in a hook's time, and those that couldn't be read or written, which are logged. Before each write the text
// outside the block, the frontmatter first, must be unchanged; a page that fails that is left as it was and logged.
export function refreshTldrs(notes, { check = false } = {}) {
  const byKey = new Map(notes.map(n => [n.key, n]));
  const resolve = resolver(notes);
  const held = settledByTime();
  // The blocks take at most half a hook's time left, so the session start they run in still finishes in time.
  const until = performance.now() + remaining() / 2;
  const old = check ? {} : readJsonSafe(STATE()) ?? {};
  const next = {};
  const pages = [];
  const waiting = [];
  // A build stopped at its budget keeps the blocks it checked, so the next one starts past them.
  let whole = false;
  const stale = !check && staleCopy();
  try {
    for (const n of notes.filter(getsTldr)) {
      checkBudget();
      const dos = dosOf(n, byKey, resolve);
      const hash = fingerprint(n.contentHash, dos);
      if (!check && old[n.rel] === hash) {
        next[n.rel] = hash;
        continue;
      }
      if (!held(n) || performance.now() > until) {
        waiting.push(n.rel);
        continue;
      }
      const done = guarded('tldr', () => {
        const file = vaultPath(...n.rel.split('/'));
        // A page deleted since the notes were read has no block to write.
        if (!fs.existsSync(file)) return true;
        const layout = readPlain(file);
        const clean = withoutTldr(layout.text);
        const after = placeTldr(clean, renderTldr(clean, dos));
        if (after === layout.text) next[n.rel] = hash;
        else if (check) pages.push(n.rel);
        else if (stale) return false;
        else if (withoutTldr(after) !== clean || !after.startsWith(clean.slice(0, bodyStart(clean)))) logError('tldr', `refused to write ${n.rel}: the new text changes the page outside its TL;DR block`);
        else {
          const text = restore(after, layout);
          rewriteText(file, text);
          pages.push(n.rel);
          next[n.rel] = fingerprint(shortHash(text), dos);
        }
        return true;
      }, false);
      if (!done) waiting.push(n.rel);
    }
    whole = true;
  } finally {
    const kept = whole ? next : { ...old, ...next };
    if (!check && JSON.stringify(kept) !== JSON.stringify(old)) writeJson(STATE(), kept);
  }
  return { pages, waiting };
}
