import fs from 'node:fs';
import { vaultPath, fromRoot } from './lib/vault.mjs';
import { vaultFile, parseNote, clip } from './lib/rules.mjs';
import { checkClaims } from './lib/claims.mjs';

const USAGE = `usage: node tools/claims.mjs <page>...
Checks each claim line on the pages against the passage it cites: the numbers, quoted words and code on the line must
be in the cited lines, page or time of the saved source, or in the whole file when the footnote has no locator. A source
page's uncited lines are checked against its own source. Lists each claim with a value its passage lacks, and counts
the claims with no value to check, which you read against their passage. Exits 1 when a claim has such a value.`;

const COUNTS = [['backed', 'backed'], ['unbacked', 'unbacked'], ['read', 'to read'], ['url', 'cite only a URL'], ['labelled', 'labelled'], ['uncited', 'uncited']];
const MORE = [['linked', 'link a note'], ['cant', 'cite a source with no text to check']];

const valueText = v => (v.kind === 'number' ? v.text : `"${v.text}"`);

function main(args) {
  if (!args.length) {
    console.error(USAGE);
    return 2;
  }
  const pages = args.map(a => ({ ref: a, rel: vaultFile(fromRoot(a)) }));
  const gone = pages.filter(p => !p.rel?.startsWith('wiki/'));
  if (gone.length) {
    console.error(`no page ${gone.map(p => p.ref).join(', ')} under wiki/\n${USAGE}`);
    return 2;
  }
  let failed = false;
  for (const { rel } of pages) {
    const claims = checkClaims(parseNote(fs.readFileSync(vaultPath(...rel.split('/')), 'utf8'), rel));
    const count = s => claims.filter(c => c.status === s).length;
    const parts = [`${claims.length} claim lines`, ...COUNTS.map(([s, w]) => `${count(s)} ${w}`), ...MORE.filter(([s]) => count(s)).map(([s, w]) => `${count(s)} ${w}`)];
    console.log(`${rel}: ${parts.join(' · ')}`);
    for (const c of claims.filter(x => x.status === 'unbacked')) {
      failed = true;
      const lacks = c.missing.map(v => `${valueText(v)}${v.elsewhere ? ` (the file has it at line ${v.elsewhere.line})` : ''}`).join(', ');
      console.log(`  unbacked: "${clip(c.text, 80)}" has ${lacks}, which ${c.cites.join(' and ')} doesn't hold`);
    }
  }
  return failed ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (e) {
  console.error(`claims failed: ${e.message}`);
  process.exitCode = 2;
}
