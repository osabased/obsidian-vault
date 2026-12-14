import { config, guarded, inVaultFolder, recordUse } from '../vault.mjs';
import { alwaysIn, ruleLine, pageLine, fitContext, hasScopeTopics, lookupNudge, appliedFor } from '../rules.mjs';
import { touchSession, turnStarted, markAlways, markShown, markExcerpts, markPages, dueAlways, dueExcerpts, duePages, marked, markMany } from '../sessions.mjs';
import { promptExcerpts, sectionMark } from '../excerpts.mjs';
import { words } from '../search.mjs';
import { sessionView } from '../reach.mjs';
import { warmIndex } from '../index.mjs';
import { markDenied } from '../offers.mjs';
import { pointedPages, mentioned } from '../pointers.mjs';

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

function excerpts(sid, reach, rules, said) {
  const ranked = mentioned(Object.entries(rules).filter(([, r]) => reach.keyword(r)), said);
  const hits = dueExcerpts(sid, ranked, config().delivery.maxPromptExcerpts);
  return {
    noun: 'rule', head: 'Rules that may apply to this request:', items: hits.map(h => ruleLine(h.key, h.note)), keys: hits.map(h => h.key),
    mark: n => markExcerpts(sid, hits.slice(0, n)),
  };
}

function pointers(event, reach, pageNotes, said) {
  const entries = Object.entries(pageNotes).filter(([, p]) => reach.keywordPage(p));
  const pages = duePages(event, pointedPages(event, entries, mentioned(entries, said), said));
  return {
    noun: 'page', head: 'Vault pages on this request. Read the ones that bear on it:', items: pages.map(h => pageLine(h.key, h.note)), reaches: pages.map(h => h.key),
    mark: n => {
      markPages(event, pages.slice(0, n), Infinity);
      recordUse('pointer', pages.slice(0, n).map(h => h.key), { vault: inVaultFolder(event.cwd) });
    },
  };
}

// /ingest and /lint write the vault, and their skills say what to read, so a lookup there only spends a subagent.
const UPKEEP = /^\s*\/(?:[\w-]+:)?(?:ingest|lint)\b/;
// A prompt the user typed that the vault may answer. One of fewer than three words past the stopwords ("merge it",
// "continue") matches pages on chance and rarely starts a lookup, unless it asks a question: the stopwords take how and
// what, so "what is a Trail?" has one.
const asks = (event, said) => event.typed !== false && !UPKEEP.test(said) && (said.includes('?') || words(said).length >= 3);

// The passages of the vault that best match a typed prompt, so the agent answers from them rather than spend a lookup
// subagent and a second call of its own. The vault folder's sessions work on the vault itself. Each section comes once a
// session; compaction clears the marks with the context they were in.
async function passages(event, agent, notes, said, hidden) {
  const sid = event.session;
  const budget = config().delivery.promptExcerpts;
  if (!budget || !asks(event, said) || inVaultFolder(event.cwd)) return null;
  await warmIndex();
  const found = guarded('prompt excerpts', () => promptExcerpts(notes, said, { budget, seen: m => marked('excerpts', sid, m), hidden }), []);
  if (!found.length) return null;
  const lookup = agent.capabilities?.lookupAgent;
  const instead = lookup ? ` They stand in for asking the \`${lookup}\` agent: answer from them where they cover the request, and ask it only for what they leave out.` : '';
  return {
    noun: 'excerpt', head: `Vault excerpts for this request, the passages of the user's knowledge base that best match it.${instead} Where they differ from what you remember, they hold.`,
    items: found.map(s => `### ${[s.title, s.path].filter(Boolean).join(' › ')} (${s.key}, ${s.label})\n${s.text}`), reaches: found.map(s => s.key),
    mark: n => {
      markMany('excerpts', sid, found.slice(0, n).map(sectionMark));
      recordUse('excerpt', found.slice(0, n).map(s => (s.label === 'raw file' ? s.rel : s.key)));
    },
  };
}

// A prompt with no text, an image alone, may still ask, so it keeps the nudge.
function nudge(event, agent, reach, notes, said) {
  const lookup = agent.capabilities?.lookupAgent;
  if (!lookup || event.typed === false || (said.trim() && !asks(event, said))) return '';
  return guarded('lookup nudge', () => hasScopeTopics(reach.readable, notes), false) ? lookupNudge(lookup) : '';
}

// What a typed prompt brings a session with the view it has, and how much of it the output budget kept. It reads the
// session's markers and writes none, so a tool can ask what the hook would show; prompt() marks what was kept.
// reaches are the pages the output points to, or shows excerpts of, best first.
export async function promptContext(event, agent, { reach, notes, rules, pages }, hidden = appliedFor(event.model)) {
  const said = String(event.text ?? '');
  const found = await passages(event, agent, notes, said, hidden);
  // Excerpts come from the best pages, so pointers to read them would only send the agent to what it holds.
  const sections = [late(event.session, reach, rules), excerpts(event.session, reach, rules, said), found ?? pointers(event, reach, pages, said)];
  // Excerpts that fit stand in for the lookup, so they take the nudge's place. Otherwise it goes as the tail, which always
  // fits, after anything the budget left out. Page pointers don't take its place, since a page keyword can match on chance.
  const tail = nudge(event, agent, reach, notes, said);
  let { text: context, kept } = fitContext(sections);
  if (tail && !(found && kept[2])) ({ text: context, kept } = fitContext(sections, { tail }));
  return { context, sections, kept, excerpted: Boolean(found), reaches: sections[2].reaches.slice(0, kept[2]) };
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
  // A page the session's model applies at work unprompted comes up only when the session looks for it.
  const hidden = appliedFor(event.model);
  const { context, sections, kept } = await promptContext(event, agent, await sessionView(sid, event.cwd, agent, hidden), hidden);
  // What the budget cut is neither marked delivered nor counted as shown, so a later prompt brings it.
  sections.forEach((s, i) => s?.mark(kept[i]));
  markShown(sid, sections.flatMap((s, i) => s?.keys?.slice(0, kept[i]) ?? []));
  return context ? { context } : null;
}
