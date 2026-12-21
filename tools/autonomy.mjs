import { setMode } from './lib/set-mode.mjs';
import { UsageError, readInput, failure, renderHelp, schemaOf, schemaArg } from './lib/input.mjs';
import { currentSession } from './lib/agents.mjs';
import { CAPABILITIES } from './lib/vault.mjs';

const RUN = 'usage: node tools/autonomy.mjs [session-id] [call-id] < autonomy.json';
const USAGE = `${RUN}\n       node tools/autonomy.mjs --help lists the fields of autonomy.json`;

const FIELDS = [
  { name: 'capture', type: 'string', enum: ['auto', 'manual'], help: ['auto: agents write what they capture at once, but for what askFirst lists', 'manual: sessions outside the vault folder capture nothing, so the vault grows only through /ingest'], describe: 'auto: agents write what they capture at once; manual: the vault grows only through /ingest' },
  { name: 'askFirst', type: 'string[]', items: { type: 'string', enum: CAPABILITIES }, help: ['the capabilities an agent offers, and keep writes once the user agrees: any of', CAPABILITIES.join(', ')], describe: 'what waits for the user to agree' },
  { name: 'mode', type: 'string', enum: ['corrections', 'ask', 'off'], help: ['instead of capture and askFirst: corrections is capture auto; ask also asks first for rules, rule-changes', 'and domains; off is capture manual'], describe: 'instead of capture and askFirst: corrections, ask (askFirst rules, rule-changes, domains) or off' },
  { name: 'domain', type: 'string', help: ['optional, a domain to give a setting of its own; without it, or with global, the setting for global', 'and every domain without one of its own'], describe: 'optional, a domain to give a setting of its own' },
  { name: 'rules', type: 'string', enum: ['on', 'off'], help: ['alone: on or off for the whole vault; off (default) keeps pages only'] },
  { name: 'paused', type: 'string', enum: ['on', 'off'], help: ['alone: on pauses all automatic vault hooks (pulls and pushes) until turned back off'] },
];

const help = () => renderHelp([RUN, '', 'Sets what agents capture on their own and what asks the user first, in vault.local.json. autonomy.json is an', 'object with these fields:'], FIELDS, [
  '',
  'askFirst given alone keeps the capture the level had, and capture alone its askFirst. A session in the vault folder',
  'follows the setting, but under capture manual it offers each change rather than refuse it, since /ingest and /lint',
  'go through each change with the user there.',
], 11);

const SUMMARY = {
  prompt: 'Sets what agents capture to the vault on their own and what asks the user first, or turns rules on or off. Call it only when the user asks; they allow or deny the change at the prompt.',
  code: "Sets what agents capture to the vault on their own and what asks the user first, or turns rules on or off. Call it only when the user asks. It returns an offer to end your reply with, which `keep` writes once the user's next message has its code.",
};

const args = process.argv.slice(2);
try {
  const variant = schemaArg(args);
  if (variant) console.log(JSON.stringify(schemaOf(SUMMARY[variant], FIELDS)));
  else if (args[0] === '--help' && args.length === 1) console.log(help());
  else if (args.length > 2) throw new UsageError();
  else console.log(setMode(args[0] ?? currentSession()?.id, readInput, { call: args[1] ?? null }));
} catch (e) {
  const f = failure(e, 'autonomy', USAGE, 'Not set');
  console.error(f.message);
  process.exitCode = f.code;
}
