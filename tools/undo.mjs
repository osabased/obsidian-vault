import { readJsonSafe, safeId, guarded } from './lib/vault.mjs';
import { build } from './lib/build.mjs';
import { undoChange, markSeen, changesTo } from './lib/changes.mjs';
import { UsageError, readInput, schemaOf, schemaArg, failure, refuse } from './lib/input.mjs';
import { currentSession, shortName } from './lib/agents.mjs';
import { registry, callerEntry } from './lib/sessions.mjs';
import { readCall, useCall } from './lib/calls.mjs';
import { consentOf } from './lib/offers.mjs';

const USAGE = `usage: node tools/undo.mjs <id>
       node tools/undo.mjs --seen
       node tools/undo.mjs --page <path or key>
An id is a change's c- id, as changes.md or --page lists it. --page lists a note's changes, by its path or key, those
changes.md leaves out too.`;

const FIELDS = [
  { name: 'id', type: 'string', help: ['a c- id from changes.md'] },
  { name: 'seen', type: 'boolean', help: ['true marks all seen'] },
];
const SUMMARY = 'When the user asks: undoes a change agents made unasked, by its id in changes.md, or marks all seen.';

// What to do, from the JSON fields or the command line's arguments: { seen: true } or { id }.
function actionOf(p) {
  const extra = Object.keys(p).find(k => !FIELDS.some(f => f.name === k));
  if (extra) throw new UsageError(`${extra} isn't a field.`);
  if (p.seen !== undefined && p.id !== undefined) throw new UsageError('give id or seen, not both.');
  if (p.seen !== undefined) {
    if (p.seen !== true) throw new UsageError('seen must be true.');
    return { seen: true };
  }
  if (typeof p.id !== 'string' || !p.id) throw new UsageError('give id, the change to undo.');
  return { id: p.id };
}

function actionOfArgs([arg, ...rest]) {
  if (arg === '--page') {
    if (rest.length !== 1) throw new UsageError();
    return { page: rest[0] };
  }
  if (!arg || rest.length) throw new UsageError();
  return arg === '--seen' ? { seen: true } : { id: arg };
}

const PAGE_ROWS = 10;
const listed = r => [`- \`${r.id}\` ${r.at} ${r.kind}`, r.hidden && 'unlisted', r.undone && 'undone',
  !r.files?.length && 'no copy to put back', r.files?.some(f => f.rebuilt) && 'rebuilt copy'].filter(Boolean).join(', ');

function run({ id, seen, page }, own) {
  if (page) {
    const rows = changesTo(page);
    if (!rows.length) return `No change to ${page} is recorded.`;
    return [`Changes to ${page}, newest first:`, ...rows.slice(0, PAGE_ROWS).map(listed), ...(rows.length > PAGE_ROWS ? [`and ${rows.length - PAGE_ROWS} older.`] : [])].join('\n');
  }
  if (seen) {
    markSeen();
    return 'Marked every change seen; changes.md lists nothing until the next one.';
  }
  if (!/^c-[0-9a-f]{8}$/.test(id)) throw new UsageError(`${id} isn't a change id.`);
  const name = own ? shortName(own.id, own.agent) : 'cli';
  const { row, files } = undoChange(id, { sid: own?.id, name });
  guarded('build', build);
  const rebuilt = row.files.some(f => f.rebuilt) ? " The text put back was rebuilt from the vault's note cache, so its frontmatter may be laid out differently." : '';
  return `Undid \`${id}\` (${row.kind} ${row.key}): ${files.join(', ')} ${files.length === 1 ? 'is' : 'are'} back as before it.${rebuilt}`;
}

const args = process.argv.slice(2);
try {
  if (schemaArg(args)) {
    console.log(JSON.stringify(schemaOf(SUMMARY, FIELDS)));
    process.exit(0);
  }
  const json = args[0] === '--json';
  if (json && args.length > 3) throw new UsageError();
  const sid = json ? args[1] : undefined;
  // A subagent's caller isn't the user, who alone takes back a change or marks changes seen.
  if (json && args[2] && readCall(args[2])?.subagent) refuse("a subagent can't undo changes or mark them seen. Tell your caller which change to undo, for the user to ask.");
  const own = sid ? { id: sid, agent: readJsonSafe(registry(safeId(sid)))?.agent } : currentSession();
  const p = json ? readInput() : null;
  // Taking a change back is the user's to do, so where the client asks before a tool runs, their allow is the consent.
  if (json && consentOf(callerEntry(sid, { noId: "there's no session id to undo for.", optional: true })) === 'prompt'
    && !useCall(args[2], { session: String(sid), tool: 'undo', input: p })) {
    refuse("undo takes back a change or marks changes seen only from the vault's `undo` tool, once the user allows it at the prompt.");
  }
  console.log(run(json ? actionOf(p) : actionOfArgs(args), own));
} catch (e) {
  const f = failure(e, 'undo', USAGE, 'Not undone');
  console.error(f.message);
  process.exitCode = f.code;
}
