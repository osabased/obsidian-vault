import path from 'node:path';
import { config, vaultPath, writeText, plural, fromRoot, toPosix } from './lib/vault.mjs';
import { rawFile, clip } from './lib/rules.mjs';
import { plainSafe, yamlQuote } from './lib/frontmatter.mjs';
import { hashFile, derivedText, clockTime, isAnchor, startsLikeAnchor } from './lib/sources.mjs';
import { sourceTexts } from './lib/quotes.mjs';
import { loadExtractor } from './lib/extractors.mjs';
import { unallowedSecrets, secretLine, unallowedInstructions, instructionLine } from './lib/secrets.mjs';
import { rowProblem, stampedRows, rowsText, rowsOf, putRows, catalogFile } from './lib/catalog.mjs';

const USAGE = `usage: node tools/extract.mjs <file>... [--force]
Writes derived/<sha256>.md, the text of each binary file under raw/, with the first extractor in vault.config.json's
extractors that reads its extension. The parts an extractor of kind catalog returns, it also puts in the parts catalog
(vault.config.json's catalog.file); such an extractor reads a text file too. --force extracts again when the text is already the extractor's.`;

// A bad result from an extractor: its line is failed, and nothing is written for that file.
class Failed extends Error {}

// A failure writing the vault's own files isn't the file's fault, so the run stops rather than print a failed line.
class Unfinished extends Error {}

const field = s => (plainSafe(s) ? s : yamlQuote(s));

// The parts of one shape, with pages or times that rise, so the anchors the core writes are ones lint can read back.
function checked(name, mod, result, rel) {
  if (!result || typeof result !== 'object') throw new Failed(`${name} returned no result`);
  const { kind, parts, rows } = result;
  if (!mod.kinds.includes(kind)) throw new Failed(`${name} returned kind ${JSON.stringify(kind)}, which isn't in its kinds`);
  if (kind === 'catalog') return checkedRows(name, result, rel);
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

// A file may hold no part the catalog keeps, such as a place of scenery alone, so no rows is a result too.
function checkedRows(name, { parts, rows }, rel) {
  if (parts !== undefined) throw new Failed(`${name} returned parts with kind catalog, whose text is its rows`);
  if (!Array.isArray(rows)) throw new Failed(`${name} returned kind catalog with no rows`);
  rows.forEach((r, i) => {
    const problem = rowProblem(r);
    if (problem) throw new Failed(`${name} returned row ${i + 1}, and ${problem}`);
  });
  return { kind: 'catalog', rows: stampedRows(rel, rows) };
}

// A catalog source's rows as derived/ keeps them, stamped again with this path, since two files of the same bytes
// share their derived text.
const restamped = (rel, body) => stampedRows(rel, rowsOf(body).map(({ id, source_file, file_type, ...r }) => r));

function rendered(name, version, rel, { kind, parts, rows }) {
  const head = ['---', `kind: ${field(kind)}`, `extractor: ${field(name)}`, `extractor_version: ${yamlQuote(version)}`, `source: ${field(rel)}`, '---', ''];
  if (rows) return head.join('\n') + (rows.length ? `${rowsText(rows)}\n` : '');
  const body = parts.map(p => {
    const anchor = 'page' in p ? `[p. ${p.page}]\n` : 't' in p ? `[t=${clockTime(p.t)}]\n` : '';
    return `${anchor}${p.text}\n`;
  });
  return head.join('\n') + body.join('');
}

async function extractOne(rel, extractors, force, catalog) {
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
  const chosen = extractors.find(x => x.mod.extensions.includes(ext));
  // Some formats a catalog extractor reads are text, such as base64, and their rows are what the catalog needs from them.
  const catalogs = chosen?.mod.kinds.includes('catalog');
  if (!catalogs && sourceTexts(rel)) return `skipped ${rel}: it is text, so quotes are checked against it as it is`;
  if (!chosen) return `failed ${rel}: no extractor in extractors reads ${ext || 'a file with no extension'}`;
  const { name, mod } = chosen;
  const hash = hashFile(rel);
  const out = `derived/${hash}.md`;
  const old = derivedText(hash);
  const same = old && old.data.extractor === name && String(old.data.extractor_version) === mod.version;
  if (same && !force) {
    // The catalog may have lost the rows, or a run may have stopped before writing them, so they go back from derived/.
    if (old.data.kind === 'catalog') catalog.set(rel, restamped(rel, old.body));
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
    ok = checked(name, mod, result, rel);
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

async function main(args) {
  if (args.includes('--help')) return console.log(USAGE);
  const flags = args.filter(a => a.startsWith('--'));
  const unknown = flags.find(f => f !== '--force');
  const refs = args.filter(a => !a.startsWith('--'));
  if (unknown || !refs.length) {
    console.error(unknown ? `${unknown} isn't a flag extract.mjs takes.\n${USAGE}` : USAGE);
    process.exitCode = 2;
    return;
  }
  const rels = [];
  for (const ref of refs) {
    const rel = rawFile(fromRoot(ref));
    if (!rel) {
      console.error(`${ref} is not a file under raw/.\n${USAGE}`);
      process.exitCode = 2;
      return;
    }
    rels.push(rel);
  }
  const loaded = config().extractors.map(name => ({ name, ...loadExtractor(name) }));
  const problems = loaded.flatMap(x => x.problems ?? []);
  if (problems.length) {
    console.error(`${problems.join('\n')}\nFix vault.config.json's extractors, which node tools/lint.mjs checks, then extract again.`);
    process.exitCode = 1;
    return;
  }
  // Each line prints as its file finishes, so a file written before a later one fails keeps its line.
  const catalog = new Map();
  for (const rel of rels) {
    const result = await extractOne(rel, loaded, flags.includes('--force'), catalog);
    console.log(result);
    if (result.startsWith('failed ')) process.exitCode = 1;
  }
  if (!catalog.size) return;
  try {
    putRows(catalog);
  } catch (e) {
    throw new Error(`the rows of ${plural(catalog.size, 'file')} couldn't be written to ${toPosix(path.relative(vaultPath(), catalogFile()))} (${e.code ?? e.message}); extract them again`);
  }
}

try {
  await main(process.argv.slice(2));
} catch (e) {
  console.error(`extract failed: ${e.message}`);
  process.exitCode = 2;
}
