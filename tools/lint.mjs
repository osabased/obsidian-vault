import { appendLog, guarded, recordWrites } from './lib/vault.mjs';
import { journal } from './lib/changes.mjs';
import { keyOf } from './lib/rules.mjs';
import { lint, tally, fix } from './lib/lint.mjs';
import { sourceChains } from './lib/sources.mjs';
import { refStats } from './lib/cache.mjs';
import { currentSession, shortName } from './lib/agents.mjs';

const args = process.argv.slice(2);
const LEVELS = ['error', 'warn'];
const fixAt = args.indexOf('--fix');
const unattended = fixAt >= 0 && args.includes('--unattended');
const rest = args.filter((a, i) => i !== fixAt && !(unattended && a === '--unattended'));

if (rest.length && !(rest.length === 2 && rest[0] === '--fail-on' && LEVELS.includes(rest[1]))) {
  console.error(`usage: node tools/lint.mjs [--fix [--unattended]] [--fail-on error|warn]
--fix moves each note outside its topic's folder there, unless a file is there already or the user undid that move, rewrites the link, footnote, source and Evidence paths lint gives the spelling of, writes the skill copies in .agents/skills/ that are missing or differ, and rebuilds the generated files.
--unattended marks the fixes unattended in changes.md, for an upkeep run.`);
  process.exit(2);
}
const failOn = rest[1] ?? 'error';

try {
  // --fix rewrites notes only, so the second lint and the rebuild read raw/refs/ as the first did. The stat comes first: a copy
  // saved between the two reads then changes it, and the next session start derives again, where a stat taken after the
  // chains would record the copy as seen.
  const refs = refStats();
  const chains = sourceChains();
  let found = lint(undefined, chains);
  if (fixAt >= 0) {
    const own = currentSession();
    // An unattended upkeep run fixes paths too, and wiki/ isn't in git, so the rewrites go in raw/changes/ for undo, those
    // made before a fix failed included.
    const record = before => guarded('journal', () => journal({
      kind: 'fix', key: 'paths', name: own ? shortName(own.id, own.agent) : 'cli', sid: own?.id, before, unattended,
    }));
    let done;
    try {
      done = recordWrites(() => fix(found, chains, refs));
    } catch (e) {
      if (e?.before?.size) record(e.before);
      throw e;
    }
    const { fixed, written, rebuilt } = done.out;
    for (const f of fixed) console.log(`fixed ${f.file}: ${f.msg}`);
    for (const name of rebuilt) console.log(`rebuilt ${name}`);
    if (written.length) {
      appendLog([`fixed paths · notes ${written.map(keyOf).sort().join(', ')}${own ? ` · session ${shortName(own.id, own.agent)}` : ''}`]);
      record(done.before);
    }
    found = lint(undefined, chains);
  }
  for (const f of found) console.log(`${f.level} ${f.file}: ${f.msg}`);
  console.log(tally(found));
  const errors = found.some(f => f.level === 'error');
  if (errors || (failOn === 'warn' && found.length)) process.exitCode = 1;
} catch (e) {
  console.error(`lint failed: ${e.message}`);
  process.exitCode = 1;
}
