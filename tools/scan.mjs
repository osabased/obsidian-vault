import fs from 'node:fs';
import path from 'node:path';
import { vaultPath, plural, fromRoot, config, toolCommand } from './lib/vault.mjs';
import { vaultFile, bundleOf, diskRel } from './lib/rules.mjs';
import { hashPath, fileText } from './lib/sources.mjs';
import { loadExtractor } from './lib/extractors.mjs';
import { unallowedSecrets, secretLine, unallowedInstructions, instructionLine, secretsOff } from './lib/secrets.mjs';

const USAGE = `usage: node tools/scan.mjs <file, bundle or doc set folder>...
Lists the key- and token-shaped values in each file in the vault, or in every file of a bundle or doc set, reading a
binary through its derived text, and the lines shaped as instructions to an agent that reads them. Exits 1 when it
finds one that privacy.allow in vault.local.json doesn't allow. privacy.secrets false turns off the key and token check.`;

// The extensions a catalog extractor reads. Such a file may be text, as base64 is, whose run of letters reads as a
// token, so it is scanned through the rows extract.mjs pulls out of it.
function catalogExtensions() {
  return new Set(config().extractors.flatMap(name => {
    const { mod } = loadExtractor(name);
    return mod?.kinds.includes('catalog') ? mod.extensions : [];
  }));
}

// The text a file's quotes come from: its own, or a binary's or catalog source's derived text, whose lines the line
// numbers count.
function textOf(rel, catalogs) {
  const file = vaultPath(...rel.split('/'));
  const catalog = catalogs.has(path.posix.extname(rel).toLowerCase());
  const own = catalog ? null : fileText(file);
  if (own !== null) return { text: own, derived: false };
  try { return { text: fs.readFileSync(vaultPath('derived', `${hashPath(file)}.md`), 'utf8'), derived: true }; } catch { return { text: null, catalog }; }
}

// Every file under a folder, dotfiles included, since a key in kit/.env sits in raw/ and gets committed like any other.
// Only what git never tracks is left out.
function filesUnder(dir, rel) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    if (e.name === '.git') return [];
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) return filesUnder(path.join(dir, e.name), r);
    return e.isFile() ? [r] : [];
  });
}

// The files on disk under a source folder, a bundle or a doc set, from the vault root as the disk spells them, or null
// when ref isn't the folder of one.
function sourceFiles(ref) {
  const at = diskRel(ref);
  if (!at?.stat.isDirectory() || bundleOf(at.rel) !== at.rel) return null;
  return filesUnder(vaultPath(...at.rel.split('/')), at.rel).sort();
}

function main(args) {
  if (args.includes('--help')) return console.log(USAGE);
  const flag = args.find(a => a.startsWith('--'));
  if (flag || !args.length) {
    console.error(flag ? `${flag} isn't a flag scan.mjs takes.\n${USAGE}` : USAGE);
    return 2;
  }
  const texts = [];
  const catalogs = catalogExtensions();
  for (const ref of args) {
    const rel = vaultFile(fromRoot(ref));
    const rels = rel ? [rel] : sourceFiles(fromRoot(ref));
    if (!rels) {
      console.error(`${ref} is not a file, bundle or doc set in the vault.\n${USAGE}`);
      return 2;
    }
    for (const r of rels) {
      try {
        texts.push([r, textOf(r, catalogs)]);
      } catch (e) {
        console.error(`${r} can't be read (${e.code ?? e.message}). Close whatever holds it open or fix its permissions, then scan again.`);
        return 2;
      }
    }
  }
  const lines = [];
  const hit = new Set();
  const told = new Set();
  let count = 0;
  let orders = 0;
  for (const [rel, { text, derived, catalog }] of texts) {
    if (text === null) {
      lines.push(`skipped ${rel}: ${catalog ? 'its extractor reads it, and it' : "it isn't UTF-8 and"} has no derived text. Run ${toolCommand('extract.mjs', rel)}, then scan again.`);
      continue;
    }
    for (const s of unallowedSecrets(text, { derived })) {
      lines.push(secretLine(rel, s));
      hit.add(rel);
      count++;
    }
    for (const s of unallowedInstructions(text, { derived })) {
      lines.push(instructionLine(rel, s));
      told.add(rel);
      orders++;
    }
  }
  lines.push(secretsOff()
    ? 'The key and token check is off: privacy.secrets is false in the config.'
    : count
    ? `${plural(count, 'key- or token-shaped value')} in ${plural(hit.size, 'file')}. Remove them, or add an allow id to privacy.allow in vault.local.json if it isn't a secret.`
    : `No key- or token-shaped values in ${plural(texts.filter(([, { text }]) => text !== null).length, 'file')}.`);
  if (orders) lines.push(`${plural(orders, 'line')} in ${plural(told.size, 'file')} read as instructions to an agent. Remove them, or add an allow id to privacy.allow in vault.local.json if the text only talks about such instructions.`);
  console.log(lines.join('\n'));
  return count || orders ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2)) ?? 0;
} catch (e) {
  console.error(`scan failed: ${e.message}`);
  process.exitCode = 2;
}
