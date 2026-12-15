import fs from 'node:fs';
import { sessionReach, isQuiet, vaultPath, toPosix, guarded, config, configView, plural, clock, today, skipIfLocked, rulesOn, statePath, writeText, isManual, isMap, writesAtOnce, logError } from '../vault.mjs';
import { statusLine } from '../status.mjs';
import { alwaysContext, alwaysIn, fitContext, indexNote, scopeTopics, loadNotesAsync, settledNotes, deliveryFor, readDerived, clip, undelivered, knownDomain, joinList, isRetired } from '../rules.mjs';
import { build } from '../build.mjs';
import { markPhase, remaining, withBudget } from '../deadline.mjs';
import { changedSinceBuild, changedSinceStopped, markStopped, noteTimesAsync, refStatsAsync } from '../cache.mjs';
import { overdue } from '../refresh-schedule.mjs';
import { touchSession, clearMarkers, markAlways, markShown, tidy, errorsSinceLint, sinceLint, claimUpkeep, upkeepClaimed } from '../sessions.mjs';
import { proposeNote, pickNote, uncoveredNote, pagesNote } from '../instructions.mjs';
import { routesFor, viewOf } from '../reach.mjs';
import { heldOffers, allOffersAsync } from '../offers.mjs';
import { sweep } from '../queue.mjs';
import { failures, failureLine, shown as canaryShown } from '../canary.mjs';
import { arrivalsDue, arrivalLine, arrivalsShown } from '../arrivals.mjs';
import { startCheck, foundWaiting, handOff } from '../radar.mjs';
import { outcomeProblems, records, unshown, markShown as outcomesShown } from '../outcomes.mjs';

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
// The notes walked were stat'ed already, so others holds the times of the notes in the other folders.
// The first overdue session of the day outside the vault folder starts upkeep, which runs /lint's fixes and drafts in a
// background subagent for the session's domains; a session in the vault folder can run /lint with the user instead.
// It gives the reminder, and the upkeep line where this session may start upkeep, which the caller claims only once the
// line fits its output.
function lintNote(notes, others, { doms, vaultFolder, registered }) {
  const { days, changed, lintDays, upkeepDays } = sinceLint([...notes.map(n => n.saved), ...others]);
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

// What the radar's check found, for an agent to take in. A few lines name the find; the agent reads the rest from refresh.
const RADAR_LINES = 10;
function radarNote(found) {
  if (!found.length) return '';
  const more = found.length > RADAR_LINES ? `\n…and ${found.length - RADAR_LINES} more` : '';
  return [
    `Vault: Start the vault's radar now in a background subagent, on a model you pick, and tell the user in a line that it runs:`,
    `brief it to follow Radar in \`${toPosix(vaultPath())}/.claude/skills/lint/SKILL.md\` for these sources its check found, and to report what it changed:`,
  ].join(' ') + `\n${found.slice(0, RADAR_LINES).join('\n')}${more}`;
}

function sourcesNote(scope, derived) {
  const { sources = {}, domains = {} } = derived;
  const day = today();
  const stale = new Set();
  const named = [];
  for (const d of scope) {
    const old = (domains[d] ?? []).filter(id => overdue(sources[id], day));
    if (!old.length) continue;
    old.forEach(id => stale.add(id));
    named.push(d);
  }
  if (!stale.size) return '';
  const verb = stale.size === 1 ? 'is' : 'are';
  return `Vault: ${plural(stale.size, 'source')} the ${joinList(named, 'and')} notes cite ${verb} overdue for a check. Remind the user to run /lint in \`${toPosix(vaultPath())}\`, which refreshes them.`;
}

// A vault that sets no autonomy has agents write without a click, which the first session tells the user once per vault.
// A vault with no log.md has never had a write, so it is marked told without a word.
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

// proposals: off reads as capture manual, which stops page writes and kept rules outside the vault folder, and the first
// session tells the user once per vault. In one file autonomy wins over proposals, at the top level and in each domain,
// and an off the other file overrides isn't heard of.
function offNote() {
  const { shared, local } = configView();
  const off = level => level?.proposals === 'off' && !Object.hasOwn(level, 'autonomy');
  const domains = file => (isMap(file.domains) ? Object.entries(file.domains) : []);
  const offIn = file => (off(file) && isManual('global')) || domains(file).some(([d, level]) => off(level) && isManual(d));
  if (!(offIn(shared) || offIn(local)) || fs.existsSync(TOLD_OFF())) return '';
  return "Vault: proposals is off in this vault, which now reads as capture manual: outside the vault folder, sessions no longer write pages or keep a rule the user asks for, and the vault grows only through /ingest in the vault folder. Tell the user once, and that /vault corrections brings captures back.";
}

// The rest of the start and the steps a budget check can't split, such as saving a cache file, take up to about 3 s at
// tens of thousands of notes. VAULT_BUILD_BUDGET_MS sets the build's share of the hook's time, for tests. Null when less
// than MIN_BUILD_MS is left: a start that spent its time reading notes, as the first one after a change to the cache's
// code does at thousands of notes, leaves the build to the next start, which reads them from the cache.
const MIN_BUILD_MS = 500;
const buildBudget = () => {
  const given = Number(process.env.VAULT_BUILD_BUDGET_MS);
  if (Number.isFinite(given) && given >= 0) return given;
  const ms = remaining() - Math.max(3000, remaining() * 0.4);
  return ms < MIN_BUILD_MS ? null : ms;
};

export async function start(event, agent) {
  guarded('tidy', tidy);
  const hits = sessionReach(event.cwd);
  const reach = routesFor(hits, event.cwd, agent);
  const { doms, vaultFolder, readable } = reach;
  // Compaction can drop the rules the gate and excerpts already showed, so they show them again.
  if (event.session && (event.reason === 'compact' || event.reason === 'clear')) clearMarkers(event.session);
  // A session in this folder hears of notes outside any domain too.
  const walked = vaultFolder ? null : readable;
  // Compaction and /clear start the context again within one session, which already heard these lines.
  const again = ['compact', 'clear'].includes(event.reason);
  // The raw/refs walk, the other notes' stats and the offers are read while the notes parse; each error is thrown again
  // in the guarded section that used to read it.
  const settle = p => p.then(v => ({ v }), e => ({ e }));
  const take = r => {
    if (r.e) throw r.e;
    return r.v;
  };
  const refsSoon = settle(refStatsAsync());
  const timesSoon = walked && !again ? settle(noteTimesAsync(walked)) : null;
  const offersSoon = event.session ? settle(allOffersAsync()) : null;
  const notes = await loadNotesAsync(walked);
  const [refsRead, times, offers] = await Promise.all([refsSoon, timesSoon, offersSoon]);
  markPhase('notes');
  // Notes edited in Obsidian go live without a build, and the always rules that don't fit point to active.md.
  // A build another tool is running already writes what changed, and one that waits longer would spend the hook's time.
  // A derived.json that is missing or corrupt counts as changed, so it is rebuilt once instead of failing every start. When
  // nothing needs building, the delivery below takes the copy read here rather than parse the file again.
  let derived;
  let built = false;
  guarded('build', () => {
    const refs = take(refsRead);
    derived = readDerived();
    if (derived && !changedSinceBuild(notes, walked, refs)) return;
    if (!changedSinceStopped(notes, walked, refs)) return;
    const budget = buildBudget();
    if (budget === null) return;
    derived = undefined;
    built = true;
    // At thousands of notes a build after a big change outlasts the hook, and one stopped at the deadline fails the start,
    // as every later one would. One stopped at its budget fails nothing, and the caches keep what it read.
    try {
      withBudget(budget, () => skipIfLocked(() => build({ waitMs: Math.min(2000, remaining()), refs })));
    } catch (e) {
      if (e?.code !== 'EBUDGET') throw e;
      markStopped(notes, refs);
    }
  });
  markPhase(built ? 'build' : 'build check');
  const view = viewOf(reach, settledNotes(notes), deliveryFor(hits, derived && { derived }, event.cwd));
  const { notes: ready, ctx, rules } = view;
  markPhase('view');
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
    guarded('sweep', () => skipIfLocked(() => sweep(event.session, { waitMs: Math.min(2000, remaining()), offers: offers.e ? undefined : offers.v })));
    if (doms.length) {
      propose = rulesOn() ? proposeNote(doms, vaultFolder) : vaultFolder ? '' : pagesNote(doms);
      pick = pickNote();
    } else if (!vaultFolder) {
      const quiet = isQuiet(event.cwd);
      uncovered = uncoveredNote({ quiet });
      if (!quiet) pick = pickNote();
    }
  }
  const errors = again ? [] : [guarded('hook errors', errorsNote), guarded('undelivered notes', () => undeliveredNote(readable, vaultFolder, ready))];
  // The agent's memory of what it held goes with the compaction, but the offers don't.
  const held = registered && again ? guarded('held offers', () => heldOffers(event.session).length, 0) : 0;
  const reminder = held ? `You hold ${plural(held, 'vault offer')} from before the compaction. Call \`propose\` with \`release: true\` before your final reply.` : '';
  const told = registered && !again ? guarded('default note', defaultNote) : '';
  const toldOff = registered && !again ? guarded('off note', offNote) : '';
  const lead = [...errors, reminder, uncovered];
  const toldAt = lead.push(told) - 1;
  const toldOffAt = lead.push(toldOff) - 1;
  // A headless session (a script's, the canary's own) doesn't hear the canary's failures, nor claims upkeep, which only a
  // session someone reads can act on.
  const unattended = event.unattended === true;
  const broken = again || unattended ? [] : guarded('canary', failures, []);
  const canaryAt = lead.push(broken.map(failureLine).join('\n')) - 1;
  const lost = again || unattended ? [] : guarded('arrivals', arrivalsDue, []);
  const lostAt = lead.push(lost.map(arrivalLine).join('\n')) - 1;
  const found = again || unattended || !registered ? [] : guarded('radar', foundWaiting, []);
  const radarAt = lead.push(radarNote(found)) - 1;
  const failing = again || unattended ? [] : guarded('outcomes', () => unshown(outcomeProblems(records(), { cheapOnly: true })), []);
  const failingAt = lead.push(failing.map(p => `Vault: ${p.msg}. Tell the user in your first reply.`).join('\n')) - 1;
  // Errors rank first, then the line for a folder no domain reaches, the always rules, the instructions for proposing
  // and recording, and the topics.
  // A build rewrites pages' TL;DRs, so the other notes' times read before it are read again, all at once, since one stat
  // at a time costs seconds at tens of thousands of notes.
  const timesNow = times && built ? await settle(noteTimesAsync(walked)) : times;
  const lint = again || unattended ? null : guarded('lint reminder', () => lintNote(notes, !timesNow ? [] : take(timesNow), { doms, vaultFolder, registered }), null);
  const sources = again ? '' : guarded('source checks', () => sourcesNote(readable, ctx.derived));
  const sections = lintLine => [
    ...lead,
    { noun: 'block of always rules', items: always.text ? [always.text] : [] },
    propose,
    pick,
    { noun: 'topic', items: topics, render: t => indexNote(t, agent.capabilities.lookupAgent) },
    lintLine,
    sources,
  ];
  const lintAt = lead.length + 4;
  let lintShown = lint?.upkeep || lint?.remind || '';
  let { text: context, kept } = fitContext(sections(lintShown));
  // Upkeep is claimed only once its line fits, so a session that never shows it leaves it to the next one; a session that
  // lost the claim to another shows the reminder instead.
  if (lint?.upkeep && kept[lintAt] && !guarded('upkeep claim', claimUpkeep, false)) ({ text: context, kept } = fitContext(sections(lintShown = lint.remind)));
  // A find another session handed on first is left out here.
  if (found.length && kept[radarAt] && !guarded('radar hand-off', handOff, false)) {
    lead[radarAt] = '';
    ({ text: context, kept } = fitContext(sections(lintShown)));
  }
  if (!again && !unattended && registered) await startCheck(agent).catch(e => logError('radar check', e));
  // Only the rules in the block count as shown, but those the block cut for size are marked too, since it points to
  // active.md for them. A block the output budget left out marks nothing, so the next prompt brings its rules.
  if (told && kept[toldAt]) guarded('default note', markTold);
  if (toldOff && kept[toldOffAt]) guarded('off note', () => markTold(TOLD_OFF()));
  if (broken.length && kept[canaryAt]) guarded('canary shown', () => canaryShown(event.session, broken.map(r => r.key)));
  if (failing.length && kept[failingAt]) guarded('outcomes shown', () => outcomesShown(failing));
  if (lost.length && kept[lostAt]) guarded('arrivals shown', () => arrivalsShown(event.session, lost.map(f => f.key)));
  if (registered && kept[lead.length]) {
    markShown(event.session, always.keys);
    markAlways(event.session, alwaysIn(rules, reach.always));
  }
  const notice = again ? '' : guarded('status line', () => statusLine(view, entry));
  return context || notice ? { context, notice } : null;
}
