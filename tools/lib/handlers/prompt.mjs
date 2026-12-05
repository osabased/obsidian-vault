import { config, guarded } from '../vault.mjs';
import { alwaysIn, ruleLine, pageLine, fitContext, cmp, mentions, byFit, scopeTopics, lookupNudge } from '../rules.mjs';
import { touchSession, turnStarted, markAlways, markShown, markExcerpts, markPages, dueAlways, dueExcerpts, duePages } from '../sessions.mjs';
import { sessionView } from '../reach.mjs';
import { markDenied } from '../offers.mjs';

// Session start marks the always rules it loads, so these are the ones written, reworded or settled since,
// or the ones of a domain the session moved into, less any an earlier prompt's keywords brought. A section's keys are the rules its items show, and its mark marks
// the first n of them, once the output budget has said how many it keeps.
function late(sid, reach, rules) {
  const due = dueAlways(sid, alwaysIn(rules, reach.always));
  return {
    noun: 'rule', head: 'Rules that apply for the rest of this session:', items: due.map(([k, r]) => ruleLine(k, r)), keys: due.map(([k]) => k),
    mark: n => markAlways(sid, due.slice(0, n)),
  };
}

const mentioned = (entries, said) => entries
  .map(([key, note]) => ({ key, note, score: new Set(note.keywords.filter(kw => mentions(kw, said)).map(kw => kw.toLowerCase())).size }))
  .filter(h => h.score > 0)
  .sort((a, b) => b.score - a.score || byFit(a.note, b.note) || cmp(a.key, b.key));

function excerpts(sid, reach, rules, said) {
  const ranked = mentioned(Object.entries(rules).filter(([, r]) => reach.keyword(r)), said);
  const hits = dueExcerpts(sid, ranked, config().delivery.maxPromptExcerpts);
  return {
    noun: 'rule', head: 'Rules that may apply to this request:', items: hits.map(h => ruleLine(h.key, h.note)), keys: hits.map(h => h.key),
    mark: n => markExcerpts(sid, hits.slice(0, n)),
  };
}

function pointers(event, reach, pageNotes, said) {
  const pages = duePages(event, mentioned(Object.entries(pageNotes).filter(([, p]) => reach.keywordPage(p)), said));
  return {
    noun: 'page', head: 'Vault pages on this request. Read the ones that bear on it:', items: pages.map(h => pageLine(h.key, h.note)),
    mark: n => markPages(event, pages.slice(0, n), Infinity),
  };
}

// /ingest and /lint write the vault, and their skills say what to read, so a lookup there only spends a subagent.
const UPKEEP = /^\s*\/(?:[\w-]+:)?(?:ingest|lint)\b/;

// Page pointers, where they fit, already say what to read, and two instructions would compete.
function nudge(event, agent, reach, notes) {
  const lookup = agent.capabilities?.lookupAgent;
  if (!lookup || event.typed === false || UPKEEP.test(String(event.text ?? ''))) return '';
  return guarded('lookup nudge', () => scopeTopics(reach.readable, notes).length > 0, false) ? lookupNudge(lookup) : '';
}

export async function prompt(event, agent) {
  const sid = event.session;
  if (!sid) return null;
  turnStarted(sid);
  // An adapter that can tell a prompt the user didn't type sets typed false, so only the user's own message counts as
  // writing past an offer.
  touchSession(event, undefined, agent.name, { prompted: event.typed !== false });
  // A Deny at the prompt leaves the keep's record unallowed, which only a prompt agent's records mean.
  if (agent.consent === 'prompt') guarded('denied offers', () => markDenied(sid));
  const said = String(event.text ?? '');
  const { reach, notes, rules, pages } = await sessionView(sid, event.cwd, agent);
  const sections = [late(sid, reach, rules), excerpts(sid, reach, rules, said), pointers(event, reach, pages, said)];
  // Page pointers that fit take the nudge's place. Without them it goes as the tail, which always fits, after anything
  // the budget left out.
  const tail = nudge(event, agent, reach, notes);
  let { text: context, kept } = fitContext(sections);
  if (tail && !kept[2]) ({ text: context, kept } = fitContext(sections, { tail }));
  // What the budget cut is neither marked delivered nor counted as shown, so a later prompt brings it.
  sections.forEach((s, i) => s?.mark(kept[i]));
  markShown(sid, sections.flatMap((s, i) => s?.keys?.slice(0, kept[i]) ?? []));
  return context ? { context } : null;
}
