import { domainTopics, maxChars } from './lib/rules.mjs';
import { proposeRule } from './lib/propose-rule.mjs';
import { RULE_LINE } from './lib/instructions.mjs';
import { UsageError, readInput, failure, renderHelp, schemaOf, schemaArg } from './lib/input.mjs';
import { currentSession } from './lib/agents.mjs';
import { subagentQueue } from './lib/calls.mjs';
import { mainWorktree } from './lib/git.mjs';

const RUN = 'usage: node tools/propose.mjs [session-id] [call-id] < rule.json';
const USAGE = `${RUN}\n       node tools/propose.mjs --help lists the fields of rule.json`;

const topicLines = () => [...domainTopics()].flatMap(([d, topics]) => (topics.length ? [`  ${d}: ${topics.join(', ')}`] : []));

const S = 'string';
const row = (label, help, indent) => ({ label, help, ...(indent && { indent }) });

// The schema keeps only named fields, so the rows below reach --help alone. Nine fields say "see basis", so basis carries their
// content in short.
const BASES = [
  row('stated', ["the user's words state the rule. quote: their words, as they typed them in this session.", "page: instead of a session, the vault path of a page of the user's own, one with author: user, like wiki/<domain>/<topic>/<slug>.md; quote is their words on that page, and propose.mjs refuses one it doesn't hold. The page's frontmatter and its ## Agent notes aren't the user's words."], 2),
  row('inferred', ['rewords only, taste and practice: you generalized a correction. quote: the words you generalized, as the user typed them.', 'A quote may leave words out with …; propose.mjs refuses one the user never typed in this session.'], 2),
  row('pick', ['taste and practice only, when the user asks: their recorded answer backs a rule in any domain.', 'pick: the id of a row in raw/picks/ (q-), and asked.', "The row's own words are cited; a row backs one rule. A provisional, replaced or confirmed pick backs none."], 2),
  row('reading', ['rewords only, taste and practice: your own reading of what you saw, labelled as yours. reading: what you saw, in one line.'], 2),
  row('failure', ['knowledge only: something worked only after a failure.', 'error: one line of the error as it was printed.', 'fix: what fixed it, in one line.', 'file: the file you fixed, from the project root.'], 2),
  row('source', ['knowledge only: a dated source shows it.', 'source: its URL, or a file under raw/refs/.', 'source_date: when the source was published or last updated, as YYYY-MM-DD.', "quote: the source's words; propose.mjs refuses one a text file under raw/refs/ doesn't hold."], 2),
];

const BASIS = "what backs the rule, written into the note as given. stated: the user's words; give quote, or, instead of a session, page (the vault path of the user's own page, author: user) and quote from it. inferred (rewords only): quote the words you generalized. pick (taste and practice, when the user asks): pick, the id of a raw/picks/ row (q-), and asked. reading (rewords only): reading, what you saw in one line. failure (knowledge only): error as printed, fix, file you fixed. source (knowledge only): source (URL or raw/refs/ file), source_date (YYYY-MM-DD) and quote, the source's words.";

const fields = () => [
  { name: 'domain', type: S, help: ["this session's domain (in the vault folder, any domain that isn't vaultOnly), or global for every project;", 'a session in a folder no domain reaches proposes to global only'] },
  { name: 'slug', type: S, help: ['lowercase-kebab-case'] },
  { name: 'kind', type: S, enum: ['taste', 'practice', 'knowledge'], help: ['"taste": how something should look or feel to a person: visual design, copy, game feel;', '"practice": how the agent should work: planning, building, testing, reviewing, answering;', '"knowledge": a fact about an API, version or tool that your training gets wrong or doesn\'t know'] },
  { name: 'do', type: S, label: 'do, not', help: [`one line each. Do, Not and Because, with their labels, come to at most ${maxChars('practice')} characters;`, `a knowledge rule's, with its as_of date, at most ${maxChars('knowledge')}`] },
  { name: 'not', type: S },
  { name: 'because', type: S, help: ["the user's reason, or for knowledge the cause; empty rather than invented"] },
  { name: 'topic', type: S, help: ["a short topic; reuse one the domain's rules or pages have, or one of its listed topics:", ...topicLines()], describe: "a short topic; reuse one the domain's rules or pages have, or one the start note lists" },
  { name: 'basis', type: S, enum: ['stated', 'inferred', 'pick', 'reading', 'failure', 'source'], help: ['and what to cite for it, written into the note as given:'], describe: BASIS },
  ...BASES,
  ...['quote', 'page', 'pick', 'reading', 'error', 'fix', 'file', 'source', 'source_date'].map(name => ({ name, type: S, describe: 'see basis' })),
  { name: 'keywords', type: 'string[]', help: ['words a request about it would use'] },
  { name: 'applies_to', type: 'string[]', help: ['globs from the project root; give them to a rule about code or files'] },
  { name: 'triggers', type: 'string[]', help: ['regexes tested against the new text of an edit; when given, the rule applies only if one matches', 'A rule needs keywords or applies_to.', "always: true is the user's to set in Obsidian, so propose.mjs refuses it."] },
  { name: 'always', type: 'boolean', describe: 'see triggers' },
  { name: 'repeats', type: S, help: ['optional, the key of the rule in the vault this one repeats, like example-ui/flat-buttons:', "propose.mjs adds this rule's Evidence line to that note and writes no new one"] },
  { name: 'asked', type: S, help: ["the user's words asking for this, as they typed them in their latest message. Needed for basis pick,", 'and to propose again a change they took back with undo.'] },
  { name: 'hold', type: 'boolean', help: ['true holds the offer until you release it'] },
  { name: 'release', type: 'boolean', help: ['true, alone: returns every offer this session holds'] },
  { name: 'queued', type: S, help: ['the id of a review queue entry (u-) to offer again; besides it, only asked, and repeats or slug for a rule entry'] },
  { name: 'text', type: S, help: ["with page: a page change, the page's whole new text. Always an offer. A text that drops open: false", 'asks the user to let agents write that page directly'] },
  { name: 'package', type: S, help: ['knowledge only: the library the rule is about, as ecosystem/name like npm/react'] },
  { name: 'change', type: S, label: 'change, key', enum: ['reword', 'retire', 'move'], help: ["with the rule's key. reword replaces the do, not, because, applies_to, keywords, kind, topic or checked_with you", 'give and needs a basis like a new rule, unless it gives checked_with alone; a knowledge rule keeps its kind; retire takes because and', 'superseded_by; move takes domain'] },
  ...['key', 'superseded_by', 'checked_with'].map(name => ({ name, type: S, describe: 'see change' })),
];

const help = () => renderHelp([RUN, '', 'rule.json is an object with these fields:'], fields(), [
  '',
  'If the rule may repeat ones in the vault, propose.mjs lists them and refuses once. If it repeats one, propose',
  'it again with repeats set to that rule; if not, propose it again as it is.',
  '',
  "A knowledge rule's as_of is set for you: the source_date for a source, the day it was first proposed otherwise. With repeats, it moves up when that day is later.",
], 13);

// The line between a rule and a page leads, so a session that never read its start note still meets it.
const HEAD = `Proposes a vault rule, or evidence for one. ${RULE_LINE} Written at once where the setting says, unless held (a subagent's never is); else it returns`;
const SUMMARY = {
  prompt: `${HEAD} an offer to pass to \`keep\`, written once the user allows it, or a queue entry for a subagent.`,
  code: `${HEAD} an offer to end your reply with, kept once the user's reply has its code, or for a subagent a queue entry.`,
};

const args = process.argv.slice(2);
try {
  const variant = schemaArg(args);
  if (variant) console.log(JSON.stringify(schemaOf(SUMMARY[variant], fields())));
  else if (args[0] === '--help' && args.length === 1) console.log(help());
  else if (args.length > 2) throw new UsageError();
  else {
    // A subagent's change is written at once, held or not, since a subagent has no end of task to release at.
    const queueAs = subagentQueue(args[1]);
    console.log(proposeRule(args[0] ?? currentSession()?.id, readInput, { queueAs, mainWorktree }));
  }
} catch (e) {
  const f = failure(e, 'propose', USAGE, 'Not proposed');
  console.error(f.message);
  process.exitCode = f.code;
}
