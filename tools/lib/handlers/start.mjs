import fs from 'node:fs';
import { sessionReach, isQuiet, vaultPath, toPosix, guarded, config, configView, plural, clock, daysBetween, skipIfLocked, rulesOn, statePath, writeText, isManual, isMap, writesAtOnce } from '../vault.mjs';
import { statusLine } from '../status.mjs';
import { alwaysContext, alwaysIn, fitContext, indexNote, scopeTopics, loadNotesAsync, settledNotes, deliveryFor, readDerived, clip, undelivered, knownDomain, joinList, isRetired } from '../rules.mjs';
import { build } from '../build.mjs';
import { remaining } from '../deadline.mjs';
import { changedSinceBuild, noteTimes, refStats } from '../cache.mjs';
import { knowledgeDays } from '../sources.mjs';
import { touchSession, clearMarkers, markAlways, markShown, tidy, errorsSinceLint, sinceLint, claimUpkeep, upkeepClaimed } from '../sessions.mjs';
import { proposeNote, pickNote, uncoveredNote, pagesNote } from '../instructions.mjs';
import { routesFor, viewOf } from '../reach.mjs';
import { heldOffers } from '../offers.mjs';
import { sweep } from '../queue.mjs';

function errorsNote() {
  const errors = errorsSinceLint();
  if (!errors.length) return '';
  const { at, message } = errors.at(-1);
  const logged = `${plural(errors.length, 'error')} ${errors.length === 1 ? 'was' : 'were'} logged`;
  return `Vault: ${logged} in \`.state/errors.log\` since /lint last ran, the newest at ${clock(new Date(at))}: \`${clip(message, 200)}\`. Tell the user; /lint in \`${toPosix(vaultPath())}\` shows the count and the newest.`;
}

// Notes go live without a commit, so a note an error keeps from delivery would otherwise go unnoticed until /lint.
// A session in this folder also hears of notes outside any domain the config declares.
function undeliveredNote(scope, vaultFolder, notes) {
  const broken = notes.filter(n => !isRetired(n) && (scope.includes(n.domain) || (vaultFolder && !knownDomain(n.domain))))
    .flatMap(n => {
      const why = undelivered(n);
      return why ? [`${n.key} (${clip(why, 120)})`] : [];
    });
  if (!broken.length) return '';
  const more = broken.length > 3 ? `, and ${broken.length - 3} more` : '';
  return `Vault: ${plural(broken.length, 'note')} ${broken.length === 1 ? "has an error and isn't" : "have an error and aren't"} delivered: ${broken.slice(0, 3).join(', ')}${more}. Tell the user; /lint in \`${toPosix(vaultPath())}\` lists the fixes.`;
}

// A vault nobody changes has nothing new to lint, however long it sits.
// The notes walked were stat'ed already, so only the other folders are.
// The first overdue session of the day outside the vault folder starts upkeep, which runs /lint's fixes and drafts in a
// background subagent for the session's domains; a session in the vault folder can run /lint with the user instead.
// It gives the reminder, and the upkeep line where this session may start upkeep, which the caller claims only once the
// line fits its output.
function lintNote(notes, walked, { doms, vaultFolder, registered }) {
  const { days, changed, lintDays, upkeepDays } = sinceLint([...notes.map(n => n.saved), ...(walked ? noteTimes(walked) : [])]);
  const { remindAfterDays, remindAfterNotes, upkeep } = config().lint;
  if (!changed || (days !== null && days < remindAfterDays && changed < remindAfterNotes)) return null;
  const ago = d => (d ? `${plural(d, 'day')} ago` : 'today');
  const notesSince = `${plural(changed, 'note')} changed since`;
  const lint = lintDays === null ? "hasn't run yet" : `last ran ${ago(lintDays)}`;
  const ran = days === null ? `hasn't run yet, and the vault has ${plural(changed, 'note')}`
    : `${lint}${upkeepDays === null ? '' : `, upkeep ${ago(upkeepDays)}`}, and ${notesSince}`;
  const vault = toPosix(vaultPath());
  const to = `the user to run /lint in \`${vault}\`.`;
  const remind = `Vault: /lint ${ran}. Remind ${to}`;
  if (vaultFolder || !registered || upkeep === false || upkeepClaimed()) return { remind, upkeep: '' };
  const scope = [...new Set([...doms, 'global'])];
  const drafts = scope.filter(d => !writesAtOnce(d, 'upkeep'));
  const how = drafts.length ? `, drafting every change for ${joinList(drafts, 'and')} into the review queue` : '';
  return { remind, upkeep: [
    `Vault: /lint ${ran}. Start upkeep now in a background subagent, on a model you pick, and tell the user in a line that it runs:`,
    `brief it to follow Upkeep in \`${vault}/.claude/skills/lint/SKILL.md\` for ${joinList(scope, 'and')}${how}, and to report what it changed, queued and found.`,
    `If you can't start a background subagent, remind ${to}`,
  ].join(' ') };
}

// A failed check doesn't move checked, so a source that only fails stays counted until a check goes through.
function sourcesNote(scope, derived) {
  const { sources = {}, domains = {} } = derived;
  const stale = new Set();
  const named = [];
  const limits = [];
  for (const d of scope) {
    const { checkAfterDays } = knowledgeDays(d);
    const old = (domains[d] ?? []).filter(id => {
      const checked = sources[id]?.checked;
      return !checked || daysBetween(checked) > checkAfterDays;
    });
    if (!old.length) continue;
    old.forEach(id => stale.add(id));
    named.push(d);
    limits.push(checkAfterDays);
  }
  if (!stale.size) return '';
  const verb = stale.size === 1 ? "hasn't" : "haven't";
  return `Vault: ${plural(stale.size, 'source')} the ${joinList(named, 'and')} notes cite ${verb} been checked in ${plural(Math.min(...limits), 'day')}. Remind the user to run /lint in \`${toPosix(vaultPath())}\`, which refreshes them.`;
}

// A vault that never set when agents capture moved from offers to writes without a click, so the first session after says
// so, once per vault. A vault with no log.md has never had a write to change, so it is marked told without a word.
const TOLD_DEFAULT = () => statePath('told', 'autonomy-default');
const TOLD_OFF = () => statePath('told', 'proposals-off');
const markTold = (file = TOLD_DEFAULT()) => writeText(file, `${new Date().toISOString()}\n`);
function defaultNote() {
  const { shared, local } = configView();
  const set = file => Object.hasOwn(file, 'autonomy') || Object.hasOwn(file, 'proposals');
  if (set(shared) || set(local) || fs.existsSync(TOLD_DEFAULT())) return '';
  if (!fs.existsSync(vaultPath('log.md'))) {
    markTold();
    return '';
  }
  return `Vault: agents now write ${rulesOn() ? 'rules, rule changes and new domains' : 'new domains'} at once, where they used to offer them first. Each write is listed in \`changes.md\`, and the vault's \`undo\` tool takes one back. Tell the user once, and that /vault ask brings the offers back.`;
}

// proposals: off used to let sessions write pages and keep a rule the user asked for; it now reads as capture manual,
// which stops both outside the vault folder, so the first session after says so, once per vault. In one file autonomy
// wins over proposals, at the top level and in each domain, and an off the other file overrides isn't heard of.
function offNote() {
  const { shared, local } = configView();
  const off = level => level?.proposals === 'off' && !Object.hasOwn(level, 'autonomy');
  const domains = file => (isMap(file.domains) ? Object.entries(file.domains) : []);
  const offIn = file => (off(file) && isManual('global')) || domains(file).some(([d, level]) => off(level) && isManual(d));
  if (!(offIn(shared) || offIn(local)) || fs.existsSync(TOLD_OFF())) return '';
  return "Vault: proposals is off in this vault, which now reads as capture manual: outside the vault folder, sessions no longer write pages or keep a rule the user asks for, and the vault grows only through /ingest in the vault folder. Tell the user once, and that /vault corrections brings captures back.";
}

export async function start(event, agent) {
  guarded('tidy', tidy);
  const hits = sessionReach(event.cwd);
  const reach = routesFor(hits, event.cwd, agent);
  const { doms, vaultFolder, readable } = reach;
  // Compaction can drop the rules the gate and excerpts already showed, so they show them again.
  if (event.session && (event.reason === 'compact' || event.reason === 'clear')) clearMarkers(event.session);
  // A session in this folder hears of notes outside any domain too.
  const walked = vaultFolder ? null : readable;
  const notes = await loadNotesAsync(walked);
  // Notes edited in Obsidian go live without a build, and the always rules that don't fit point to active.md.
  // A build another tool is running already writes what changed, and one that waits longer would spend the hook's time.
  // A derived.json that is missing or corrupt counts as changed, so it is rebuilt once instead of failing every start. When
  // nothing needs building, the delivery below takes the copy read here rather than parse the file again.
  let derived;
  guarded('build', () => {
    const refs = refStats();
    derived = readDerived();
    if (derived && !changedSinceBuild(notes, walked, refs)) return;
    derived = undefined;
    skipIfLocked(() => build({ waitMs: Math.min(2000, remaining()), refs }));
  });
  const view = viewOf(reach, settledNotes(notes), deliveryFor(hits, derived && { derived }, event.cwd));
  const { notes: ready, ctx, rules } = view;
  const always = alwaysContext(reach.always, rules);
  const topics = guarded('index note', () => scopeTopics(readable, ready), []);
  let propose = '';
  let pick = '';
  let uncovered = '';
  // Every session registers, so one in a folder no domain reaches can propose to global. Vault sessions get no note,
  // since /ingest tells them how.
  const registered = Boolean(event.session);
  let entry = null;
  if (registered) {
    entry = touchSession(event, hits, agent.name);
    // Another session sweeping or keeping holds the locks only briefly, and the next session start sweeps what this one leaves.
    guarded('sweep', () => skipIfLocked(() => sweep(event.session, { waitMs: Math.min(2000, remaining()) })));
    if (doms.length) {
      propose = rulesOn() ? proposeNote(doms, vaultFolder) : vaultFolder ? '' : pagesNote(doms);
      pick = pickNote();
    } else if (!vaultFolder) {
      const quiet = isQuiet(event.cwd);
      uncovered = uncoveredNote({ quiet });
      if (!quiet) pick = pickNote();
    }
  }
  // Compaction and /clear start the context again within one session, which already heard these lines.
  const again = ['compact', 'clear'].includes(event.reason);
  const errors = again ? [] : [guarded('hook errors', errorsNote), guarded('undelivered notes', () => undeliveredNote(readable, vaultFolder, ready))];
  // The agent's memory of what it held goes with the compaction, but the offers don't.
  const held = registered && again ? guarded('held offers', () => heldOffers(event.session).length, 0) : 0;
  const reminder = held ? `You hold ${plural(held, 'vault offer')} from before the compaction. Call \`propose\` with \`release: true\` before your final reply.` : '';
  const told = registered && !again ? guarded('default note', defaultNote) : '';
  const toldOff = registered && !again ? guarded('off note', offNote) : '';
  const lead = [...errors, reminder, uncovered];
  const toldAt = lead.push(told) - 1;
  const toldOffAt = lead.push(toldOff) - 1;
  // Errors rank first, then the line for a folder no domain reaches, the always rules, the instructions for proposing
  // and recording, and the topics.
  const lint = again ? null : guarded('lint reminder', () => lintNote(notes, walked, { doms, vaultFolder, registered }), null);
  const sources = again ? '' : guarded('source checks', () => sourcesNote(readable, ctx.derived));
  const sections = lintLine => [
    ...lead,
    { noun: 'block of always rules', items: always.text ? [always.text] : [] },
    propose,
    pick,
    { noun: 'topic', items: topics, render: indexNote },
    lintLine,
    sources,
  ];
  const lintAt = lead.length + 4;
  let { text: context, kept } = fitContext(sections(lint?.upkeep || lint?.remind || ''));
  // Upkeep is claimed only once its line fits, so a session that never shows it leaves it to the next one; a session that
  // lost the claim to another shows the reminder instead.
  if (lint?.upkeep && kept[lintAt] && !guarded('upkeep claim', claimUpkeep, false)) ({ text: context, kept } = fitContext(sections(lint.remind)));
  // Only the rules in the block count as shown, but those the block cut for size are marked too, since it points to
  // active.md for them. A block the output budget left out marks nothing, so the next prompt brings its rules.
  if (told && kept[toldAt]) guarded('default note', markTold);
  if (toldOff && kept[toldOffAt]) guarded('off note', () => markTold(TOLD_OFF()));
  if (registered && kept[lead.length]) {
    markShown(event.session, always.keys);
    markAlways(event.session, alwaysIn(rules, reach.always));
  }
  const notice = again ? '' : guarded('status line', () => statusLine(view, entry));
  return context || notice ? { context, notice } : null;
}
