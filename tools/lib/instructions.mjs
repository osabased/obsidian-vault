import { proposalMode, domainsByMode, rulesOn, vaultPath, toPosix } from './vault.mjs';
import { joinList } from './rules.mjs';

// What a session is told about proposing and recording, by the start hook and by the domain tool once it starts a domain.
// The tools take their session from the call, so the notes name tools, and no session id or shell. The only paths are the
// vault's own, which a session outside its folder can't guess. The callers still pass the id and the agent first.

const WHEN = 'when the user corrects you or says how they want things, in a way that should hold in later sessions too (a taste or practice rule)';

// Gotchas are held until the task is done, so the user answers them together at the end. Under capture manual the agent
// proposes nothing, so it holds nothing.
const HOLD_RULE = "When a failure or a dated source shows an API, version or tool your training gets wrong in a way that would be silent or costly, hold a knowledge rule with the vault's `propose` tool and `hold: true`.";
const RELEASE = 'When the task is done, call `propose` with `release: true` and end your final reply with what it returns.';
const HOLD = [HOLD_RULE, RELEASE].join(' ');

// Agents reached for rules where a page did better, so every mode draws the line, and off stops rules, not pages. The
// edit hook's refusal tells the agent how a page the user closed changes, so the note leaves that out. The vault
// folder's instructions say how it writes and logs pages, so its note leaves pages out.
// The propose tool's description draws the same line.
export const RULE_LINE = "A rule is only for a silent or costly mistake an agent would make at a set moment unless told, and it needs the user's words, a failure or a dated source.";
const WRITE = 'Write what is worth keeping, an answer drawn from the vault included, as a page';
const REPLY = 'and end your final reply with one line naming the pages you wrote or changed.';
// The vault's path comes once: a session outside its folder can't guess it, and the format page sits in it.
const pagesLine = () => `${WRITE} (format: \`${toPosix(vaultPath('reference', 'notes.md'))}\`, Pages), ${REPLY}`;
const globalPagesLine = () => `${WRITE} under \`${toPosix(vaultPath('wiki', 'global'))}/\` (format: Pages in \`reference/notes.md\` of that vault), ${REPLY}`;

// Under capture manual the propose and domain tools and the edit hook refuse every capture outside the vault folder, so
// the session is told to leave the vault alone rather than learn it from refusals.
const MANUAL = 'capture is manual, so the vault grows only through /ingest in the vault folder.';
const LEAVE = 'Leave rules and pages to it.';
// The same for some of the session's domains only, beside the others' modes.
const LEAVE_THESE = 'capture is manual, so leave rules and pages there to /ingest in the vault folder.';

// What the agent does under each mode the autonomy setting reads as, for taste and practice rules.
const WHAT = {
  corrections: `propose a rule ${WHEN}.`,
  ask: `${WHEN}, offer a rule through the vault's \`propose\` tool and do what it returns; nothing is written until the user agrees.`,
  off: `${MANUAL} ${LEAVE}`,
};

// One sentence when every domain the session proposes to has one mode, else one per mode naming its domains.
export function modeLines(domains, vaultFolder = false) {
  const byMode = domainsByMode(domains, { vaultFolder });
  const taste = byMode.size === 1 ? WHAT[[...byMode.keys()][0]] : [...byMode].map(([mode, ds]) => (mode === 'off' ? `For ${joinList(ds, 'and')}, ${LEAVE_THESE}` : `For ${joinList(ds, 'and')} rules, ${WHAT[mode]}`)).join(' ');
  return byMode.size > 1 || !byMode.has('off') ? `${taste} ${HOLD}` : taste;
}

// The domains, global among them, whose capture is manual, as a session outside the vault folder reads them.
const manualOf = domains => domainsByMode([...domains, 'global']).get('off') ?? [];
const allManual = domains => manualOf(domains).length === domains.length + 1;

// The vault skill finds the tool that sets the mode by this sentence.
export function modeNote() {
  return "The user sets what you capture on your own and what asks them first, by asking you or with /vault, through the vault's `autonomy` tool.";
}

// The propose tool refuses `always` and says the rule applies at once when it writes one, so the note leaves both to it.
export function proposeNote(domains, vaultFolder = false) {
  if (!vaultFolder && allManual(domains)) return `Vault: ${WHAT.off} ${modeNote()}`;
  return [
    `Vault: ${modeLines([...domains, 'global'], vaultFolder)}`,
    RULE_LINE,
    ...(vaultFolder ? [] : [pagesLine()]),
    "Leave out what the project's own agent instructions already say; a compiled vault section in them is the vault's copy.",
    'If the user corrects you on something a rule already covers, go ahead as for a new rule; the `propose` tool lists the rules it may repeat.',
    'Propose only from what happened in this session, never from a brief, a skill or the task itself.',
    'Give a rule about code or files `applies_to` globs, so the edits it covers bring it up.',
    "Propose through the vault's `propose` tool (its schema lists the fields), then end your reply with the lines it returns.",
    modeNote(),
  ].join(' ');
}


// What a session hears instead of proposeNote while the vault has rules off.
export function pagesNote(domains) {
  if (allManual(domains)) return `Vault: ${MANUAL} Leave pages to it.`;
  const manual = manualOf(domains);
  const none = manual.length ? ` Capture is manual for ${joinList(manual, 'and')}, so leave pages there to /ingest.` : '';
  return `Vault: ${pagesLine()}${none}`;
}

// A subagent starts with none of its session's notes, so this is where it hears how to hand back what it learned.
export const subagentPagesNote = domains => (allManual(domains) ? '' : `Vault: ${pagesLine()}`);

export function pickNote() {
  return [
    "Vault: when the user picks between options you showed them, or comments on one piece of work, record it with the vault's `pick` tool.",
    'A pick you make alone while the user is away is provisional.',
    'Before building or reviewing a piece that has picks, call `pick` with `show` and the subject, and keep to what it returns.',
  ].join(' ');
}

// What a session no domain reaches does with a preference that holds in every project, under global's mode.
const GLOBAL = {
  corrections: "When the user states a preference that should hold in later sessions, propose it to `global` if it holds in every project, through the vault's `propose` tool, then end your reply with the lines it returns.",
  ask: "When the user states a preference that should hold in later sessions and it holds in every project, offer it as a `global` rule through the vault's `propose` tool and do what it returns; nothing is written until the user agrees.",
};

// A session whose folder no domain reaches can keep a preference in global, or in a domain the user agrees to start. A
// folder the user keeps quiet, such as a scratch folder, is no project to start a domain for. Under capture manual it does
// neither, since the domain tool refuses too.
export function uncoveredNote({ quiet = false } = {}) {
  if (proposalMode('global') === 'off') return `Vault: this project is in no domain, and ${MANUAL} ${LEAVE}${rulesOn() ? ` ${modeNote()}` : ''}`;
  if (!rulesOn()) {
    return [
      'Vault: this project is in no domain.',
      globalPagesLine(),
      ...(quiet ? [] : [
        "For pages that would not fit global, suggest a domain to the user in your reply (a name, a title, and a file in this project that marks its kind), and call the vault's `domain` tool once they agree.",
      ]),
    ].join(' ');
  }
  return [
    'Vault: this project is in no domain.',
    GLOBAL[proposalMode('global')],
    'The same holds for knowledge rules in this project: hold them as `global` rules with `applies_to` globs, and release them before your final reply.',
    RULE_LINE,
    globalPagesLine(),
    ...(quiet ? [] : [
      "If it holds only for projects like this one, suggest a domain to the user in your reply (a name, a title, and a file in this project that marks its kind), and call the vault's `domain` tool once they agree.",
    ]),
    modeNote(),
  ].join(' ');
}
