import fs from 'node:fs';
import path from 'node:path';
import { vaultPath, writeText, plural, today, localDay } from './vault.mjs';
import { clip, validDay } from './rules.mjs';
import { plainSafe, yamlQuote, parse } from './frontmatter.mjs';
import { hashFile, derivedText, clockTime, isAnchor, startsLikeAnchor } from './sources.mjs';
import { sourceTexts, pageHtml, htmlBody } from './quotes.mjs';
import { unallowedSecrets, secretLine, unallowedInstructions, instructionLine } from './secrets.mjs';
import { rowProblem, stampedRows, rowsText, rowsOf } from './catalog.mjs';

// Built in, since every reader but an agent takes a saved web page as text already: quotes and search read its markup.
// An agent reads the page as search does, and a line that starts like an anchor is escaped, as anchors mean nothing here.
export const HTML_EXTRACTOR = {
  name: 'html',
  mod: {
    kinds: ['web'], extensions: [], version: '1',
    extract: file => {
      const html = pageHtml(file, parse(fs.readFileSync(file, 'utf8')).body) ?? '';
      const body = htmlBody(html);
      const data = (body.match(/\S+/g) ?? []).length < SHELL_WORDS ? pageData(html) : '';
      return { kind: 'web', parts: [{ text: `${body}${data ? `\n\n## Page data\n\n${data}` : ''}`.replace(/^(?=\[(?:p\.|t=))/gm, '\\') }] };
    },
  },
};

// A page Next.js renders in the browser carries its content as JSON in a __NEXT_DATA__ script, and its HTML may hold
// little more than the site's menus: a release-notes page on create.roblox.com read as 64 words. A page that reads as
// fewer than SHELL_WORDS words is such a shell, while one that reads fully would come out twice. The page's own data, under
// pageProps.data where the site keeps it there, reads as a line for each prose string, the last of an object's followed by
// its short labels.
const SHELL_WORDS = 200;
const PROSE = v => typeof v === 'string' && v.length >= 20 && /\s/.test(v);
const LABEL_KEY = /(?:id|key|url|href|path|src)$/i;
function pageData(html) {
  const json = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  let props;
  try { props = json && JSON.parse(json)?.props?.pageProps; } catch { return ''; }
  if (!props || typeof props !== 'object') return '';
  const lines = [];
  const walk = (o, depth) => {
    if (depth > 40) return;
    const values = Object.entries(o);
    const prose = values.filter(([, v]) => PROSE(v)).map(([, v]) => v.replace(/\s+/g, ' ').trim());
    if (prose.length && !Array.isArray(o)) {
      const labels = values.filter(([k, v]) => typeof v === 'string' && v.trim() && !PROSE(v) && v.length <= 40 && !LABEL_KEY.test(k)).map(([, v]) => v.trim());
      if (labels.length) prose.push(`${prose.pop()} (${labels.join(', ')})`);
    }
    lines.push(...prose);
    for (const [, v] of values) if (v && typeof v === 'object') walk(v, depth + 1);
  };
  walk(props.data && typeof props.data === 'object' ? props.data : props, 0);
  return [...new Set(lines)].join('\n\n');
}

// A bad result from an extractor: its line is failed, and nothing is written for that file.
class Failed extends Error {}

// A failure writing the vault's own files isn't the file's fault, so the run stops rather than print a failed line.
export class Unfinished extends Error {}

const field = s => (plainSafe(s) ? s : yamlQuote(s));

// The parts of one shape, with pages or times that rise, so the anchors the core writes are ones lint can read back.
function checked(name, mod, result, rel, added) {
  if (!result || typeof result !== 'object') throw new Failed(`${name} returned no result`);
  const { kind, parts, rows } = result;
  if (!mod.kinds.includes(kind)) throw new Failed(`${name} returned kind ${JSON.stringify(kind)}, which isn't in its kinds`);
  if (kind === 'catalog') return checkedRows(name, result, rel, added);
  if (rows !== undefined) throw new Failed(`${name} returned rows with kind ${kind}: rows come with kind catalog`);
  if (!Array.isArray(parts) || !parts.length) throw new Failed(`${name} returned no parts`);
  let shape;
  let last = -1;
  const kept = [];
  for (const p of parts) {
    if (!p || typeof p !== 'object' || typeof p.text !== 'string') throw new Failed(`${name} returned a part with no text`);
    if ('page' in p && 't' in p) throw new Failed(`${name} returned a part with both page and t`);
    const s = 'page' in p ? 'page' : 't' in p ? 't' : 'text';
    if (shape && s !== shape) throw new Failed(`${name} returned parts of more than one shape`);
    shape = s;
    if (s === 'page' && !(Number.isSafeInteger(p.page) && p.page >= 1)) throw new Failed(`${name} returned page ${p.page}`);
    if (s === 't' && !(Number.isSafeInteger(p.t) && p.t >= 0)) throw new Failed(`${name} returned t=${p.t}, not whole seconds`);
    const at = p[s];
    if (s !== 'text' && at <= last) throw new Failed(`${name} returned ${s === 'page' ? `page ${at} after page ${last}` : `t=${at} after t=${last}`}`);
    last = at;
    // Line ends are made \n first, since lint splits on \n alone and a lone \r would otherwise start a line there.
    const text = p.text.replace(/\r\n?/g, '\n');
    const anchor = text.split('\n').find(startsLikeAnchor);
    if (anchor !== undefined) throw new Failed(`${name} returned text with a line that ${isAnchor(anchor) ? 'reads as' : 'starts like'} an anchor: ${clip(anchor.trim(), 40)}`);
    kept.push({ ...p, text });
  }
  return { kind, parts: kept, shape };
}

// A file may hold no part the catalog keeps, such as a place of scenery alone, so no rows is a result too. made, where the
// format stamps one, is when the file was last saved or made, as a time Date.parse reads.
function checkedRows(name, { parts, rows, made }, rel, added) {
  if (parts !== undefined) throw new Failed(`${name} returned parts with kind catalog, whose text is its rows`);
  if (!Array.isArray(rows)) throw new Failed(`${name} returned kind catalog with no rows`);
  if (made !== undefined && !localDay(made)) throw new Failed(`${name} returned made ${JSON.stringify(made)}, which isn't a time`);
  rows.forEach((r, i) => {
    const problem = rowProblem(r);
    if (problem) throw new Failed(`${name} returned row ${i + 1}, and ${problem}`);
  });
  // A file can't have been made after it came in; a later stamp is a clock set wrong.
  const day = made === undefined ? undefined : [localDay(made), added].sort()[0];
  const dates = { added, made: day };
  return { kind: 'catalog', rows: stampedRows(rel, rows, dates), dates };
}

// The day a file came into the vault. A copy keeps a file's write time and resets its creation time, and a save does the
// reverse, so the earlier of the two is the nearer.
function arrived(rel) {
  const st = fs.statSync(vaultPath(...rel.split('/')));
  const stamps = [st.mtimeMs, st.birthtimeMs].filter(ms => ms > 0);
  return today(stamps.length ? new Date(Math.min(...stamps)) : new Date());
}

// A catalog source's rows as derived/ keeps them, stamped again with this path and its dates, since two files of the same
// bytes share their derived text.
const restamped = (rel, body, dates) => stampedRows(rel, rowsOf(body).map(({ id, source_file, file_type, added, made, ...r }) => r), dates);

function rendered(name, version, rel, { kind, parts, rows, dates }) {
  const days = rows ? [`added: ${dates.added}`, ...(dates.made ? [`made: ${dates.made}`] : [])] : [];
  const head = ['---', `kind: ${field(kind)}`, `extractor: ${field(name)}`, `extractor_version: ${yamlQuote(version)}`, `source: ${field(rel)}`, ...days, '---', ''];
  if (rows) return head.join('\n') + (rows.length ? `${rowsText(rows)}\n` : '');
  const body = parts.map(p => {
    const anchor = 'page' in p ? `[p. ${p.page}]\n` : 't' in p ? `[t=${clockTime(p.t)}]\n` : '';
    return `${anchor}${p.text}\n`;
  });
  return head.join('\n') + body.join('');
}

export async function extractOne(rel, extractors, force, catalog) {
  try {
    return await extractFile(rel, extractors, force, catalog);
  } catch (e) {
    if (e instanceof Unfinished) throw e;
    return `failed ${rel}: ${e?.message ?? e}`;
  }
}

// A catalog source's rows go into catalog, keyed by its path, for main to write once the run ends.
async function extractFile(rel, extractors, force, catalog) {
  const ext = path.posix.extname(rel).toLowerCase();
  const listed = extractors.find(x => x.mod.extensions.includes(ext));
  // Some formats a catalog extractor reads are text, such as base64, and their rows are what the catalog needs from them.
  const catalogs = listed?.mod.kinds.includes('catalog');
  const texts = catalogs ? null : sourceTexts(rel);
  const chosen = texts && isWebPage(rel) ? HTML_EXTRACTOR : listed;
  if (texts && chosen !== HTML_EXTRACTOR) return `skipped ${rel}: it is text, so quotes are checked against it as it is`;
  if (!chosen) return `failed ${rel}: no extractor in extractors reads ${ext || 'a file with no extension'}`;
  const { name, mod } = chosen;
  const hash = hashFile(rel);
  const out = `derived/${hash}.md`;
  const old = derivedText(hash);
  const same = old && old.data.extractor === name && String(old.data.extractor_version) === mod.version;
  // Kept from the first extraction, so a file copied again later doesn't come in again.
  const added = validDay(old?.data.added) ? old.data.added : arrived(rel);
  if (same && !force) {
    // The catalog may have lost the rows, or a run may have stopped before writing them, so they go back from derived/.
    if (old.data.kind === 'catalog') catalog.set(rel, restamped(rel, old.body, { added, made: validDay(old.data.made) ? old.data.made : undefined }));
    return `unchanged ${rel}: ${out}`;
  }
  let result;
  try {
    result = await mod.extract(vaultPath(...rel.split('/')));
  } catch (e) {
    return `failed ${rel}: ${name} threw: ${e?.message ?? e}`;
  }
  let ok;
  let text;
  let count;
  try {
    ok = checked(name, mod, result, rel, added);
    text = rendered(name, mod.version, rel, ok);
    count = ok.rows ? plural(ok.rows.length, 'row') : plural(ok.parts.length, ok.shape === 'page' ? 'page' : 'part');
  } catch (e) {
    if (e instanceof Failed) return `failed ${rel}: ${e.message}`;
    throw e;
  }
  const secrets = unallowedSecrets(text, { derived: true });
  // Nothing is written, so scan.mjs would skip the file. The findings are listed here as scan.mjs lists them, with lines
  // counted in the text extract would have written, so the user can remove or allow each one.
  if (secrets.length) {
    const found = secrets.map(x => secretLine(rel, x));
    const it = secrets.length === 1 ? 'it' : 'them';
    return [`failed ${rel}: its text holds ${plural(secrets.length, 'key- or token-shaped value')}. Remove ${it}, or add an allow id to privacy.allow in vault.local.json if it isn't a secret, then extract again:`, ...found].join('\n');
  }
  // A catalog search shows rows as soon as they are written, before scan.mjs has read them, so they are scanned here too.
  const orders = ok.rows ? unallowedInstructions(text, { derived: true }) : [];
  if (orders.length) {
    const it = orders.length === 1 ? 'it' : 'them';
    return [`failed ${rel}: its rows hold ${plural(orders.length, 'line')} shaped as instructions to an agent. Remove ${it}, or add an allow id to privacy.allow in vault.local.json if harmless, then extract again:`, ...orders.map(x => instructionLine(rel, x))].join('\n');
  }
  try {
    writeText(vaultPath('derived', `${hash}.md`), text);
  } catch (e) {
    throw new Unfinished(`${rel}: derived/${hash}.md couldn't be written (${e.code ?? e.message})`);
  }
  if (ok.rows) catalog.set(rel, ok.rows);
  if (!old || same) return `wrote ${rel}: ${out} (${name} ${mod.version}, ${count})`;
  return `replaced ${rel}: ${out} (${name} ${mod.version} over ${old.data.extractor} ${old.data.extractor_version})`;
}

const isWebPage = rel => {
  const text = fs.readFileSync(vaultPath(...rel.split('/')), 'utf8');
  return pageHtml(rel, /\.html?$/i.test(rel) ? text : parse(text).body) !== null;
};
