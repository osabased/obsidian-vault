import fs from 'node:fs';
import path from 'node:path';
import { config, vaultPath, writeText, today, plural, toPosix, shortHash, removeDir, logError, leaseCopy, toolsPath } from './lib/vault.mjs';
import { isUrl, normUrl, cmp, readDerived, parsedFile } from './lib/rules.mjs';
import { yamlQuote } from './lib/frontmatter.mjs';
import { sourceChains, copyStem, sourceProblems, sha256, webTextOf } from './lib/sources.mjs';
import { extractOne } from './lib/extract.mjs';
import { clone, hasOrigin, fetchOrigin, hasCommit, remoteHead, lastChange, sizeAt, showAt } from './lib/git.mjs';
import { build } from './lib/build.mjs';
import { htmlText, isHtml, markdownText } from './lib/quotes.mjs';
import { commonEnds, lineOps } from './lib/diff.mjs';
import { dueIds, nextEvery, nextFails, isDue } from './lib/refresh-schedule.mjs';
import { recordFound } from './lib/radar.mjs';

const USAGE = 'usage: node tools/refresh.mjs [--all | --radar]: checks the sources due, or with --all every source; --radar, as the radar\'s check runs it, also records the sources it found new or changed in .state/radar.json';
// Set in main, so a config that can't be read fails the run as any other error does.
let timeoutSeconds, maxBytes, timeout;

// A failed check: its reason is recorded, and nothing is written under raw/.
class Failed extends Error {}

// A body that is valid UTF-8 is read as UTF-8 whatever its label says: Latin-1 text is valid UTF-8 only where it
// reads as mojibake such as Ã©, and a server may label UTF-8 as Latin-1. Any other body is read in the charset its
// Content-Type names or, for HTML, a <meta> tag near its top names, which only ASCII spells, so the head is read as
// Latin-1 to find it; the first of the two that names a charset TextDecoder knows wins. Line ends come out as parse() reads a saved file's body, with no \r left before a \n, so the
// sha256 of the text is the one lint checks.
function asText(bytes, type = null) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    const head = Buffer.from(bytes.subarray(0, 4096)).toString('latin1');
    const named = [charsetIn(type), opensWithTag(head) ? metaCharset(head) : null].filter(Boolean);
    const label = named.find(known) ?? named[0] ?? 'utf-8';
    let decoder;
    try { decoder = new TextDecoder(label, { fatal: true }); } catch { throw new Failed(`body's charset ${label} isn't one refresh reads`); }
    try { text = decoder.decode(bytes); } catch { throw new Failed(`body isn't ${decoder.encoding === 'utf-8' ? 'UTF-8' : decoder.encoding} text`); }
  }
  return text.replace(/\r+\n/g, '\n');
}
const known = label => {
  try { return !!new TextDecoder(label); } catch { return false; }
};
const charsetIn = type => /;\s*charset\s*=\s*["']?([^"';\s]+)/i.exec(type ?? '')?.[1];
const opensWithTag = text => /^\s*</.test(text);
// A <meta charset> attribute, or a <meta http-equiv="Content-Type"> tag's content; not the word charset in another
// attribute, such as a description that says charset=utf8mb4.
function metaCharset(head) {
  for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = Object.fromEntries([...tag.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)].map(m => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4]]));
    const label = attrs.charset ?? (/^content-type$/i.test(attrs['http-equiv'] ?? '') ? charsetIn(attrs.content) : null);
    if (label) return label;
  }
  return null;
}

async function readCapped(body) {
  const chunks = [];
  let size = 0;
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Failed(`body over ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

// Redirects aren't followed, so a moved source is saved again under its new URL.
async function fetchText(url, { etag, lastModified }) {
  try {
    const res = await fetch(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeout),
      headers: { ...(etag ? { 'If-None-Match': etag } : {}), ...(lastModified ? { 'If-Modified-Since': lastModified } : {}) },
    });
    if (res.status === 304) {
      await res.body?.cancel().catch(() => {});
      return { status: 304 };
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      const location = res.headers.get('location');
      throw new Failed(location
        ? `redirected to ${URL.parse(location, url)?.href ?? location}. If that is the same page, save it again from there as a new file in raw/refs/`
        : 'redirected to (no Location)');
    }
    if (res.status < 200 || res.status >= 300) {
      await res.body?.cancel().catch(() => {});
      throw new Failed(`HTTP ${res.status}`);
    }
    const bytes = res.body ? await readCapped(res.body) : Buffer.alloc(0);
    const type = res.headers.get('content-type');
    return {
      status: res.status, text: asText(bytes, type), typedHtml: /^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(type ?? ''),
      typedMarkdown: /^\s*text\/(?:x-)?markdown\b/i.test(type ?? ''),
      etag: res.headers.get('etag'), lastModified: res.headers.get('last-modified'),
    };
  } catch (e) {
    if (e instanceof Failed) throw e;
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new Failed(`no answer in ${timeoutSeconds} s`);
    const code = e?.cause?.code ?? e?.cause?.errors?.[0]?.code ?? e?.cause?.message ?? e?.message;
    throw new Failed(`fetch failed: ${code}`);
  }
}

// A clone per repo, named so two repos called alike don't share a folder.
const cloneDir = repo => {
  const name = String(repo).replace(/[\\/]+$/, '').split(/[\\/:]/).at(-1).replace(/\.git$/i, '').replace(/[^\w.-]/g, '-') || 'repo';
  return vaultPath('.sources', `${name}-${shortHash(repo).slice(0, 8)}`);
};

// A web page served again with new cache-busting query strings, Cloudflare ray IDs or hashed bundle names reads the
// same, and a copy of it would mark every note citing it unverified for nothing. Only HTML is read this way: stripping
// every tag from Markdown or plain text would hide a real change such as Vec<String> to Vec<u8>. A page is HTML when it
// opens as one, or the server says so and it opens with a tag, since some open with a bare <link> and no doctype. A
// saved copy of a page served as HTML is taken for HTML too: it is what an earlier fetch of the same URL got.
const readAsHtml = (saved, got) => (got.typedHtml && opensWithTag(got.text)) || (isHtml(saved) && isHtml(got.text));
// A docs page restamped with the time it was built reads the same too.
const maskTimes = text => text.replace(/\b\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)?\b/g, '<time>');
// Markdown served again with a table's cells kept on one row with <br>, footnote marks in <sup>, lists indented or
// written as <ul><li>, or a link pointing elsewhere reads the same. Notes quote Markdown as written or as it reads
// (readings() in lib/quotes.mjs), and a link's target is in neither once the copy they cite stays. Only these few tags
// go, so Vec<String> to Vec<u8> still counts, and code is compared as written, where indentation and tags are content.
const isMarkdown = (url, got) => got.typedMarkdown || /\.(?:md|markdown|mdx)$/i.test(URL.parse(url)?.pathname ?? url);
const MARKUP = /((`+)[\s\S]*?\2)|(<\/?(?:sup|sub)\s*>)|<\/?(?:br|ul|ol|li|p)\s*\/?>/gi;
function markdownReading(md) {
  const out = [];
  let fence = null, prose = [];
  const flush = () => {
    const text = markdownText(maskTimes(prose.join('\n')).replace(MARKUP, (_, code, _ticks, inline) => code ?? (inline ? '' : '\n')));
    out.push(text.replace(/^[ \t]*[-+][ \t]+/gm, '').replace(/\s+/g, ' ').trim());
    prose = [];
  };
  for (const line of md.split('\n')) {
    const mark = line.match(/^[ \t]*(`{3,}|~{3,})/)?.[1];
    if (fence) {
      out.push(line);
      if (mark?.[0] === fence[0] && mark.length >= fence.length) fence = null;
    } else if (mark) {
      flush();
      fence = mark;
      out.push(line);
    } else prose.push(line);
  }
  flush();
  return out.join('\n');
}
const noScripts = html => html.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, ' ');
const BLOCK_TAGS = /<\/?(?:p|div|li|ul|ol|dl|dd|dt|h[1-6]|tr|td|th|table|section|article|aside|nav|header|footer|main|br|hr|blockquote|pre|figure|figcaption|form|button|span|a)\b[^>]*>/gi;
const blocksOf = html => maskTimes(htmlText(noScripts(html).replace(BLOCK_TAGS, '\n')))
  .split('\n').map(b => b.replace(/\s+/g, ' ').trim()).filter(Boolean);
const wordCount = (text, html) => (html || isHtml(text) ? htmlText(noScripts(text)) : text).split(/\s+/).filter(Boolean).length;

// A page's asides, navs, headers and footers: a store widget, a news list or a menu, never what a note cites. Sites nest
// a nav in a nav, so the chrome is cut by depth, not up to its first closing tag, and a page whose tags don't close is
// kept whole, since cutting from an unclosed tag would hide the rest of the page.
const withoutChrome = html => {
  let out = '', from = 0, depth = 0;
  for (const m of html.matchAll(/<(\/?)(?:aside|nav|header|footer)\b[^>]*>/gi)) {
    if (!m[1]) { if (!depth++) out += html.slice(from, m.index) + ' '; }
    else if (depth && !--depth) from = m.index + m[0].length;
  }
  return depth ? html : out + html.slice(from);
};
const pageBlocks = html => blocksOf(withoutChrome(noScripts(html)));
// The blocks of a page's <article>, less its chrome: the text a note cites, where a site marks it. Not <main>: gamedeveloper.com's wraps the whole page, news lists in plain divs included.
const articleBlocks = html => {
  const bare = withoutChrome(noScripts(html));
  return new Set([...bare.matchAll(/<article\b[^>]*>([\s\S]*)<\/article\s*>/gi)].flatMap(m => blocksOf(m[1])));
};

// A change in a page's chrome isn't a change. A news list in a plain div that pages of one site share changes on every
// page at once, and isn't what a note cites either, so a page whose every change another page of its site also made this
// run reads the same. A change is a whole run of
// blocks a line diff removes and adds, not a block's text, so values that swap places are a change, and a word another
// page already held, added to this page alone, still counts. Past MAX_EDITS blocks the diff stops, and the change is
// everything between the blocks both versions start and end with. A change wholly inside the page's article is its own
// even when another page made the same one: the page reads as changed, and its other changes still count for the site.
const MAX_EDITS = 400;
function blockChanges(before, after) {
  const [a, b] = [pageBlocks(before), pageBlocks(after)];
  const [inBefore, inAfter] = [articleBlocks(before), articleBlocks(after)];
  const own = run => run['-'].every(x => inBefore.has(x)) && run['+'].every(x => inAfter.has(x));
  const ops = lineOps(a, b, MAX_EDITS);
  if (!ops) {
    const [head, tail] = commonEnds(a, b);
    const run = { '-': a.slice(head, a.length - tail), '+': b.slice(head, b.length - tail) };
    return { changes: new Set([JSON.stringify(run)]), own: own(run) };
  }
  slideUp(ops);
  const changes = new Set();
  let run = null, owned = false;
  const flush = () => { if (run) { owned ||= own(run); changes.add(JSON.stringify(run)); } run = null; };
  for (const [op, block] of ops) {
    if (op === ' ') flush();
    else (run ??= { '-': [], '+': [] })[op].push(block);
  }
  flush();
  return { changes, own: owned };
}

// A run that only removes, or only adds, can sit lower or higher when the block before it repeats its last one, and
// where the diff puts it depends on the blocks around it: a news list that drops [Design, Studio closes] on a page
// whose body starts with Design reads as [Studio closes, Design]. Moving each such run as high as it goes gives every
// page the same run.
function slideUp(ops) {
  for (let start = 0; start < ops.length; start++) {
    if (ops[start][0] === ' ') continue;
    let end = start;
    while (end < ops.length && ops[end][0] === ops[start][0]) end++;
    if (end < ops.length && ops[end][0] !== ' ') { start = end; continue; }
    while (start > 0 && ops[start - 1][0] === ' ' && ops[start - 1][1] === ops[end - 1][1]) {
      const op = ops[start][0];
      ops.splice(start - 1, end - start + 1, ...[ops[start - 1], ...ops.slice(start, end - 1)].map(([, block]) => [op, block]), [' ', ops[end - 1][1]]);
      start--; end--;
    }
    start = end - 1;
  }
}

function onlySiteWideChanges(pages) {
  const site = url => URL.parse(url)?.host ?? '';
  const changesOf = new Map(), madeBy = new Map();
  for (const { url, before, after, html } of pages) {
    if (!html) continue;
    const made = before === after ? { changes: new Set(), own: false } : blockChanges(before, after);
    changesOf.set(url, made);
    const bySite = madeBy.get(site(url)) ?? madeBy.set(site(url), new Map()).get(site(url));
    for (const c of made.changes) (bySite.get(c) ?? bySite.set(c, new Set()).get(c)).add(url);
  }
  return url => {
    const made = changesOf.get(url);
    return !!made && !made.own && [...made.changes].every(c => madeBy.get(site(url)).get(c).size > 1);
  };
}

// Some pages differ from themselves between two fetches seconds apart: a request id in a hidden div, a list of other
// talks drawn at random. Such a page is fetched again, and a block of the change counts as noise only where a later
// fetch disagrees with the first, or between two such places at most GAP blocks apart, since a shuffled list repeats
// blocks such as "by" that line up between fetches by chance. A talk can also land in the same slot of two draws, at
// the list's edge where no gap closes over it, so what the second fetch leaves is checked against a third. Five saved
// copies of a gdcvault.com page against eight live fetches on 2026-12-13 read changed in 16 of 40 cases with two
// fetches and 1 of 40 with three. An edit to a block between two such places goes unseen, as does one on a noisy page
// whose later fetch comes from a cache still holding the saved version; on a page that comes back exactly as saved, it
// counts.
const GAP = 1;

// Where a later fetch's blocks disagree with the first's, on a line where block i sits at 2i+1 and the point before it
// at 2i; null when the later one shares too few blocks with the first to be a reading of the same page.
function disagreements(first, later) {
  const ops = lineOps(first, later, MAX_EDITS);
  if (!ops) return null;
  const marks = [];
  let at = 0, shared = 0;
  for (const [op] of ops) {
    if (op === ' ') {
      shared++;
      at++;
    } else marks.push(op === '-' ? 2 * at++ + 1 : 2 * at);
  }
  return shared * 2 > first.length ? marks : null;
}

// A run that removes more blocks than it adds counts as noise only inside such a span, so a paragraph cut next to a
// request id still counts.
function onlyNoise(before, first, marks) {
  const ops = lineOps(before, first, MAX_EDITS);
  if (!ops) return false;
  const noisy = p => marks.some(a => a <= p && marks.some(b => b >= p && b - a <= 2 * (GAP + 1)));
  let at = 0, run = null;
  const isNoise = () => !run || (run.added.every(i => noisy(2 * i + 1))
    && (run.removed <= run.added.length || (noisy(2 * run.from - 1) && noisy(2 * at))));
  for (const [op] of ops) {
    if (op === ' ') {
      if (!isNoise()) return false;
      run = null;
      at++;
      continue;
    }
    run ??= { from: at, added: [], removed: 0 };
    if (op === '+') run.added.push(at++);
    else run.removed++;
  }
  return isNoise();
}

// A sign-in or challenge page served in place of the page would replace the source with itself.
const walled = (had, has) => had >= 200 && has * 4 < had;

// A page fetched again waits for its host's last one, so a run doesn't send a site a burst of them.
const lastOnHost = new Map();
function inTurn(url, f) {
  const host = URL.parse(url)?.host ?? '';
  const turn = (lastOnHost.get(host) ?? Promise.resolve()).then(f);
  lastOnHost.set(host, turn.catch(() => {}));
  return turn;
}

// A later fetch that fails, answers 304 or isn't a reading of the same page leaves the change standing.
async function readsSameAgain(url, saved, first) {
  const [before, a] = [saved, first].map(pageBlocks);
  const marks = [];
  for (let fetches = 2; fetches <= 3; fetches++) {
    const again = await inTurn(url, () => fetchText(url, {})).catch(e => (e instanceof Failed ? null : Promise.reject(e)));
    if (again?.text === undefined || walled(wordCount(first, true), wordCount(again.text, true))) return false;
    const blocks = pageBlocks(again.text);
    const seen = disagreements(a, blocks);
    if (!seen || blocks.join('\n') === before.join('\n')) return false;
    marks.push(...seen);
    if (!marks.length) return false;
    if (onlyNoise(before, a, marks)) return true;
  }
  return false;
}

const linksIn = (text, base) => new Set([...text.matchAll(/\]\(\s*<?([^)\s>]+)|(?<![(<\w])(https?:\/\/[^\s)>\]]+)/g)].flatMap(m => {
  try { return [normUrl(new URL(m[1] ?? m[2], base).href)]; } catch { return []; }
}));

function frontmatter(fields) {
  const line = ([k, v]) => `${k}: ${typeof v === 'string' && !/^\d{4}-\d\d-\d\d$/.test(v) ? yamlQuote(v) : v}`;
  return `---\n${Object.entries(fields).filter(([, v]) => v !== null && v !== undefined).map(line).join('\n')}\n---\n`;
}

// A copy goes next to the one it replaces, as <stem>.<8 hex><ext>, with -2, -3 when a body comes back to an earlier
// version whose name is taken.
function copyName(prev, hash, ext) {
  const dir = path.posix.dirname(prev);
  const stem = `${dir}/${copyStem(prev)}.${hash.slice(0, 8)}`;
  for (let i = 1; ; i++) {
    const rel = `${stem}${i === 1 ? '' : `-${i}`}${ext}`;
    if (!fs.existsSync(vaultPath(...rel.split('/')))) return rel;
  }
}

async function fetchUrl(chain, was, { data, body }) {
  const latest = chain.at(-1);
  // A stored etag belongs to the copy that was latest when it came, so a copy saved since then sends its own.
  const stored = was?.chain?.at(-1) === latest && (was.etag || was.lastModified);
  const sent = stored ? { etag: was.etag, lastModified: was.lastModified } : { etag: data.etag, lastModified: data.last_modified };
  const got = await fetchText(data.url, { etag: typeof sent.etag === 'string' ? sent.etag : null, lastModified: typeof sent.lastModified === 'string' ? sent.lastModified : null });
  return { got, sent, html: got.text !== undefined && readAsHtml(body, got) };
}

async function checkUrl(id, chain, chains, { got, sent, html }, { data, body }, sameOnSite) {
  const latest = chain.at(-1);
  if (got.status === 304) return { result: 'unchanged', note: ' (304)', etag: sent.etag ?? null, lastModified: sent.lastModified ?? null };
  const hash = sha256(got.text);
  const headers = { etag: got.etag, lastModified: got.lastModified };
  if (data.sha256 && hash === data.sha256) return { result: 'unchanged', ...headers };
  const manifest = chains.files.get(latest).manifest;
  const compared = data.sha256 && !manifest;
  const reading = isMarkdown(data.url, got) ? markdownReading : maskTimes;
  const sameText = () => (html ? sameOnSite(data.url) : !isHtml(body) && !isHtml(got.text) && reading(body) === reading(got.text));
  if (compared && sameText()) return { result: 'unchanged', note: ' (same text)', ...headers };
  const [had, has] = [wordCount(body, html), wordCount(got.text, html)];
  if (!manifest && walled(had, has)) {
    throw new Failed(`the page served has ${plural(has, 'word')} where the saved copy has ${had}; it may be a sign-in or challenge page, so open it in a browser`);
  }
  if (compared && html && await readsSameAgain(data.url, body, got.text)) return { result: 'unchanged', note: ' (same text)', ...headers };
  const result = data.sha256 ? 'changed' : 'baseline';
  const ext = manifest ? path.posix.extname(latest) : '.md';
  const copy = {
    after: latest, hash, ext,
    text: got.text,
    fields: {
      ...fetchedFields(data.url, got, hash), replaces: latest, ...(result === 'baseline' ? { baseline: true } : {}),
    },
  };
  let detail = '';
  if (manifest) {
    const before = linksIn(body, data.url);
    const now = linksIn(got.text, data.url);
    const added = [...now].filter(u => !before.has(u)).length;
    const removed = [...before].filter(u => !now.has(u)).length;
    const pages = new Set([...chains.files.values()].filter(e => e.set === id && !e.manifest && isUrl(e.data.url) && !now.has(normUrl(e.data.url))).map(e => e.id));
    const gone = [...pages].map(p => chains.chains.get(p).at(-1).slice(id.length + 1)).sort(cmp);
    detail = `, ${plural(added, 'link')} added, ${removed} removed${gone.length ? `; cited pages no longer listed: ${gone.join(', ')}` : ''}`;
  }
  return { result, copy, detail, ...headers };
}

// Each clone is cloned or fetched once a run, however many of its repo's paths the sources cite: null once it is ready,
// or the error it failed with.
const synced = new Map();
function syncClone(repo) {
  const dir = cloneDir(repo);
  if (!synced.has(dir)) {
    try {
      if (hasOrigin(dir, { timeout })) fetchOrigin(dir, { timeout });
      else {
        try { removeDir(dir); } catch (e) { throw new Failed(`can't remove ${toPosix(dir)}: ${e.code ?? e.message}`); }
        clone(repo, toPosix(dir), { timeout });
      }
      if (!remoteHead(dir, { timeout })) throw new Failed('remote has no default branch');
      synced.set(dir, null);
    } catch (e) {
      synced.set(dir, e);
    }
  }
  if (synced.get(dir)) throw synced.get(dir);
  return dir;
}

function checkGit(chain, { data, body }) {
  const latest = chain.at(-1);
  const problems = sourceProblems(data, { body });
  if (problems.length) throw new Failed(`${latest}: ${problems.join('; ')}`);
  const repo = String(data.repo);
  const dir = syncClone(repo);
  if (!hasCommit(dir, data.commit, { timeout })) throw new Failed(`commit ${data.commit} isn't in ${repo}`);
  const change = lastChange(dir, data.commit, data.path, { timeout });
  if (!change) return { result: 'unchanged' };
  const newest = change.commit;
  const size = sizeAt(dir, newest, data.path, { timeout });
  if (size === null) throw new Failed(`${data.path} is gone at ${newest.slice(0, 8)}`);
  if (size > maxBytes) throw new Failed(`body over ${maxBytes} bytes`);
  const text = asText(showAt(dir, newest, data.path, { timeout }));
  // A change reverted upstream leaves the text the latest copy holds, and a copy of it would mark its notes for nothing.
  if (text === body) return { result: 'unchanged', note: ` (same text at ${newest.slice(0, 8)})` };
  return {
    result: 'changed',
    copy: { after: latest, hash: newest, ext: '.md', text, fields: { repo, path: data.path, commit: newest, fetched: today(), replaces: latest } },
  };
}

async function guarded(f) {
  try {
    return await f();
  } catch (e) {
    if (e instanceof Failed || /^(?:git |no answer in )/.test(e.message)) return { result: 'failed', why: e.message };
    throw e;
  }
}

// Fetches run a few at a time, so a vault offline doesn't wait out each timeout in turn.
async function inPool(items, n, f) {
  const out = Array.from({ length: items.length });
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await f(items[i]);
    }
  }));
  return out;
}

// A numbered series in refresh.series, such as release notes at https://…/release-notes-{n}, brings in its pages the day
// they're published: each run asks for the numbers after the highest one saved, up to the first that doesn't answer, so
// a series that skips a number stops there. Each page that answers is saved as a new source beside that highest one,
// named for it with the number changed. A template no saved page matches has nothing to count from, and a site that
// answers a number far ahead answers every number, so its series is skipped.
const AHEAD = 5;
const fetchedFields = (url, got, hash) => ({ url, fetched: today(), etag: got.etag, last_modified: got.lastModified, sha256: hash });
async function probeSeries(chains, copies) {
  const found = [];
  const failed = [];
  for (const template of [].concat(config().refresh.series ?? [])) {
    const parts = String(template).split('{n}');
    if (parts.length !== 2 || !isUrl(template)) {
      failed.push(`failed series ${template}: refresh.series takes URLs with one {n} where the number goes`);
      continue;
    }
    const [head, tail] = parts;
    const numbered = [...copies.entries()].flatMap(([id, c]) => {
      const url = String(c?.data.url ?? '');
      const n = url.startsWith(head) && url.endsWith(tail) ? url.slice(head.length, url.length - tail.length) : '';
      return /^\d+$/.test(n) ? [{ id, n: Number(n), digits: n }] : [];
    }).sort((a, b) => b.n - a.n);
    if (!numbered.length) {
      failed.push(`failed series ${template}: no saved source is a page of it; save one in raw/refs/ to count from`);
      continue;
    }
    const top = numbered[0];
    const first = chains.chains.get(top.id)[0];
    const stem = copyStem(first);
    const at = stem.lastIndexOf(top.digits);
    const nameOf = n => (at < 0 ? `${stem}-${n}` : `${stem.slice(0, at)}${n}${stem.slice(at + top.digits.length)}`);
    const never = `${head}${top.n + 1e6}${tail}`;
    const sentinel = await guarded(() => fetchText(never, {}));
    if (sentinel.result !== 'failed' && sentinel.text !== undefined) {
      failed.push(`failed series ${template}: ${never}, a page that can't exist yet, answers too, so a missing page can't be told from a new one`);
      continue;
    }
    for (let n = top.n + 1; n <= top.n + AHEAD; n++) {
      const url = `${head}${n}${tail}`;
      const got = await guarded(() => fetchText(url, {}));
      if (got.result === 'failed' || got.text === undefined) break;
      found.push({ url, rel: `${path.posix.dirname(first)}/${nameOf(n)}.md`, text: got.text, fields: fetchedFields(url, got, sha256(got.text)) });
    }
  }
  return { found, failed };
}

// A Discourse category in refresh.feeds, given as { url, prefix } with url its JSON listing such as
// https://devforum.roblox.com/c/updates/announcements/36.json, brings in its topics the day they're posted, which a
// series can't: a forum numbers its topics across every category. Each run lists the category and saves the first post
// of each listed topic newer than the newest first post saved from that forum, as its raw text at <origin>/raw/<id>/1,
// in raw/refs/ as <prefix><slug>.md. The raw text carries no title or date, so the listing's go in the frontmatter. A
// forum no saved first post comes from has nothing to count from, so a whole category's history isn't pulled in at once.
async function probeFeeds(copies) {
  const found = [];
  const failed = [];
  for (const feed of [].concat(config().refresh.feeds ?? [])) {
    const listing = feed?.url;
    const origin = isUrl(listing) ? URL.parse(listing)?.origin : null;
    const prefix = feed?.prefix;
    if (!origin || typeof prefix !== 'string' || !/^[\w-]+$/.test(prefix)) {
      failed.push(`failed feed ${listing ?? JSON.stringify(feed)}: each refresh.feeds entry is { "url": a Discourse category listing such as https://forum.example/c/news/12.json, "prefix": the start of the saved files' names such as "forum-news-" }`);
      continue;
    }
    const firstPost = new RegExp(`^${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/raw/(\\d+)/1$`);
    const newest = Math.max(...[...copies.values()].map(c => Number(firstPost.exec(String(c?.data.url ?? ''))?.[1] ?? -1)));
    if (newest < 0) {
      failed.push(`failed feed ${listing}: no saved source is a first post from ${origin}; save one as ${origin}/raw/<topic>/1 in raw/refs/ to count from`);
      continue;
    }
    const got = await guarded(() => fetchText(listing, {}));
    let topics;
    try { topics = JSON.parse(got.text).topic_list.topics; } catch { topics = null; }
    if (got.result === 'failed' || !Array.isArray(topics)) {
      failed.push(`failed feed ${listing}: ${got.why ?? 'not a Discourse category listing'}`);
      continue;
    }
    for (const t of topics.filter(t => Number.isInteger(t?.id) && t.id > newest && !t.pinned).sort((a, b) => a.id - b.id)) {
      const url = `${origin}/raw/${t.id}/1`;
      const post = await guarded(() => fetchText(url, {}));
      if (post.result === 'failed' || post.text === undefined) {
        failed.push(`failed feed ${listing}: ${url}: ${post.why}`);
        continue;
      }
      const slug = String(t.slug ?? '').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || String(t.id);
      const name = fs.existsSync(vaultPath('raw', 'refs', `${prefix}${slug}.md`)) ? `${prefix}${slug}-${t.id}` : `${prefix}${slug}`;
      const posted = /^\d{4}-\d{2}-\d{2}/.exec(String(t.created_at ?? ''))?.[0];
      found.push({
        url, rel: `raw/refs/${name}.md`, text: post.text,
        fields: { ...fetchedFields(url, post, sha256(post.text)), title: String(t.title ?? ''), ...(posted ? { published: posted } : {}) },
      });
    }
  }
  return { found, failed };
}

// Checks the sources due, or with all every source, and returns the lines refresh prints, the tally last.
async function refresh(all) {
  ({ timeoutSeconds, maxBytes } = config().refresh);
  timeout = timeoutSeconds * 1000;
  const chains = sourceChains();
  const before = readDerived() ?? {};
  const every = [...chains.chains.keys()].sort(cmp);
  const day = today();
  // The chains hold each copy's frontmatter from a cache that doesn't open the file while its size and mtime hold, so the
  // latest copy of each source is read here, once, for the frontmatter and the text its check goes by.
  const latestOf = id => chains.chains.get(id).at(-1);
  const copies = new Map(every.map(id => [id, parsedFile(latestOf(id))]));
  const unreadable = [...chains.unreadable, ...every.filter(id => !copies.get(id)).map(latestOf)];
  if (unreadable.length) throw new Error(`can't read ${unreadable.join(', ')}`);
  const site = id => (isUrl(copies.get(id).data.url) ? URL.parse(copies.get(id).data.url)?.host ?? null : null);
  const ids = all ? every : dueIds(every, before.sources ?? {}, day, site);
  const isGit = id => !isUrl(copies.get(id).data.url);
  const results = new Map();
  for (const id of ids.filter(isGit)) results.set(id, await guarded(() => checkGit(chains.chains.get(id), copies.get(id))));
  const urls = ids.filter(id => !isGit(id));
  // Started now to run beside the checks, so it must not reject unawaited.
  const probing = Promise.all([
    probeSeries(chains, copies).catch(e => ({ found: [], failed: [`failed series: ${e.message}`] })),
    probeFeeds(copies).catch(e => ({ found: [], failed: [`failed feed: ${e.message}`] })),
  ]).then(all => ({ found: all.flatMap(p => p.found), failed: all.flatMap(p => p.failed) }));
  const fetched = await inPool(urls, 8, id => guarded(() => fetchUrl(chains.chains.get(id), before.sources?.[id], copies.get(id))));
  const sameOnSite = onlySiteWideChanges(urls.flatMap((id, i) => fetched[i].got?.text
    ? [{ url: copies.get(id).data.url, before: copies.get(id).body, after: fetched[i].got.text, html: fetched[i].html }]
    : []));
  // A check may fetch its page a second time, so they run a few at a time too.
  const checked = await inPool([...urls.keys()], 8, i => (fetched[i].result === 'failed' ? fetched[i]
    : guarded(() => checkUrl(urls[i], chains.chains.get(urls[i]), chains, fetched[i], copies.get(urls[i]), sameOnSite))));
  for (const [i, id] of urls.entries()) results.set(id, checked[i]);
  const series = await probing;

  // The copies are written under build.lock, where their names are taken, and before build reads raw/refs/ for the chains.
  // A copy another refresh or an /ingest saved since the check read the chain would fork it, so the chain is read again
  // there, and a check whose copy no longer follows the latest one isn't saved.
  build({
    apply: derived => {
      const sources = { ...derived.sources };
      const now = [...results.values()].some(r => r.copy) || series.found.length ? sourceChains() : chains;
      for (let [id, r] of results) {
        const w = sources[id] ?? {};
        const latest = now.chains.get(id)?.at(-1);
        if (r.copy && latest !== r.copy.after) {
          const same = latest && [now.files.get(latest).data.sha256, now.files.get(latest).data.commit].includes(r.copy.hash);
          r = same
            ? { result: 'unchanged', ...('etag' in r ? { etag: r.etag, lastModified: r.lastModified } : {}) }
            // The site answered, so this failure doesn't count toward the ones that set a source aside.
            : { result: 'failed', raced: true, why: `${latest ?? r.copy.after} changed while this check ran` };
          results.set(id, r);
        }
        if (r.copy) {
          r.copy.rel = copyName(r.copy.after, r.copy.hash, r.copy.ext);
          writeText(vaultPath(...r.copy.rel.split('/')), `${frontmatter(r.copy.fields)}${r.copy.text}`);
        }
        sources[id] = r.result === 'failed'
          ? { ...w, tried: day, fails: nextFails(w, r.raced), result: 'failed', why: r.why }
          : { ...w, checked: day, every: nextEvery(w, r.result, isDue(w, day)), fails: null, result: r.result, why: null, ...('etag' in r ? { etag: r.etag ?? null, lastModified: r.lastModified ?? null } : {}) };
      }
      // A page of a series another run saved since is that run's to report.
      for (const f of series.found) {
        if (now.chains.has(normUrl(f.url)) || fs.existsSync(vaultPath(...f.rel.split('/')))) continue;
        writeText(vaultPath(...f.rel.split('/')), `${frontmatter(f.fields)}${f.text}`);
        f.saved = true;
      }
      return { ...derived, sources };
    },
  });
  const after = readDerived() ?? {};
  const added = series.found.filter(f => f.saved);
  // An agent reads a changed page through its text version: a page saved as HTML is mostly markup.
  const texts = new Map();
  for (const { copy } of [...results.values(), ...added.map(f => ({ copy: f }))]) {
    if (!copy?.rel) continue;
    let line;
    try { line = await extractOne(copy.rel, [], false, new Map()); } catch (e) { line = `failed ${copy.rel}: ${e.message}`; }
    if (line.startsWith('failed ')) texts.set(copy.rel, `, no text version: ${line.split('\n')[0].slice(`failed ${copy.rel}: `.length)}`);
    else if (!line.startsWith('skipped ')) texts.set(copy.rel, `, as text ${webTextOf(copy.rel)}`);
  }
  const tally = { unchanged: 0, changed: 0, baseline: 0, failed: 0 };
  const lines = ids.map(id => {
    const r = results.get(id);
    tally[r.result]++;
    if (r.result === 'failed') return `failed ${id}: ${r.why}`;
    if (!r.copy) return `unchanged ${id}${r.note ?? ''}`;
    const shown = chains.files.get(r.copy.after).manifest ? r.copy.rel.slice(id.length + 1) : r.copy.rel;
    return `${r.result} ${id}: ${shown}${r.detail ?? ''}${texts.get(r.copy.rel) ?? ''}`;
  });
  const unverified = Object.keys(after.unverified ?? {}).length;
  return [
    ...lines,
    ...series.failed,
    ...added.map(f => `new ${f.url}: ${f.rel}${texts.get(f.rel) ?? ''}`),
    `${plural(ids.length, 'source')}: ${Object.entries(tally).map(([k, n]) => `${n} ${k}`).join(', ')}${every.length > ids.length ? `; ${every.length - ids.length} not due` : ''}${added.length ? `; ${added.length} new` : ''}. ${plural(unverified, 'note')} unverified.`,
  ];
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length && !['--all', '--radar'].includes(args[0]))) {
  console.error(USAGE);
  process.exitCode = 2;
} else {
  try {
    // The check runs from a session's copy of tools/, which the lease keeps from being cleared while it runs.
    if (args[0] === '--radar') leaseCopy(toolsPath());
    const lines = await refresh(args[0] === '--all');
    if (args[0] === '--radar') {
      recordFound(lines.filter(l => /^(?:new|changed) /.test(l)));
      // A series or feed that stopped answering would otherwise go quiet, as no one reads this output; the error log reaches /lint.
      for (const l of lines.filter(l => /^failed (?:series|feed)/.test(l))) logError('radar check', l);
    }
    console.log(lines.join('\n'));
  } catch (e) {
    // The radar's check runs with no one reading its output.
    if (args[0] === '--radar') logError('radar check', e);
    console.error(`refresh failed: ${e.message}`);
    process.exitCode = 1;
  }
}
