import path from 'node:path';
import { config, vaultPath, plural, fromRoot, toPosix } from './lib/vault.mjs';
import { rawFile } from './lib/rules.mjs';
import { loadExtractor } from './lib/extractors.mjs';
import { putRows, catalogFile } from './lib/catalog.mjs';
import { extractOne } from './lib/extract.mjs';

const USAGE = `usage: node tools/extract.mjs <file>... [--force]
Writes derived/<sha256>.md, the text of each binary file under raw/, with the first extractor in vault.config.json's
extractors that reads its extension, and of each web page saved as HTML, as it reads. The parts an extractor of kind catalog returns, it also puts in the parts catalog
(vault.config.json's catalog.file); such an extractor reads a text file too. --force extracts again when the text is already the extractor's.`;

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
