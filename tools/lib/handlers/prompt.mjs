import { config, guarded, inVaultFolder, recordUse, shortHash } from '../vault.mjs';
import { alwaysIn, ruleLine, pageLine, fitContext, cmp, mentions, byFit, hasScopeTopics, lookupNudge } from '../rules.mjs';
import { touchSession, turnStarted, markAlways, markShown, markExcerpts, markPages, dueAlways, dueExcerpts, duePages, marked, markMany } from '../sessions.mjs';
import { promptExcerpts, sectionMark } from '../excerpts.mjs';
import { words } from '../search.mjs';
import { sessionView } from '../reach.mjs';
import { warmIndex } from '../index.mjs';
import { markDenied } from '../offers.mjs';
import { pointedPages } from '../pointers.mjs';
import { partsFor, partsBlock, partsQuery } from '../catalog.mjs';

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
  const entries = Object.entries(pageNotes).filter(([, p]) => reach.keywordPage(p));
  const pages = duePages(event, pointedPages(event, entries, mentioned(entries, said), said));
  return {
    noun: 'page', head: 'Vault pages on this request. Read the ones that bear on it:', items: pages.map(h => pageLine(h.key, h.note)),
    mark: n => {
      markPages(event, pages.slice(0, n), Infinity);
      recordUse('pointer', pages.slice(0, n).map(h => h.key), { vault: inVaultFolder(event.cwd) });
    },
  };
}

// The passages of the vault that best match a typed prompt, so the agent answers from them rather than spend a lookup
// subagent and a second call of its own. The vault folder's sessions work on the vault itself, and a prompt of a word or
// two matches on chance. Each section comes once a session; compaction clears the marks with the context they were in.
async function passages(event, agent, notes, said) {
  const sid = event.session;
  const budget = config().delivery.promptExcerpts;
  if (!budget || event.typed === false || UPKEEP.test(said) || inVaultFolder(event.cwd) || words(said).length < 3) return null;
  await warmIndex();
  const found = guarded('prompt excerpts', () => promptExcerpts(notes, said, { budget, seen: m => marked('excerpts', sid, m) }), []);
  if (!found.length) return null;
  const lookup = agent.capabilities?.lookupAgent;
  const instead = lookup ? ` They stand in for asking the \`${lookup}\` agent: answer from them where they cover the request, and ask it only for what they leave out.` : '';
  return {
    noun: 'excerpt', head: `Vault excerpts for this request, the passages of the user's knowledge base that best match it.${instead} Where they differ from what you remember, they hold.`,
    items: found.map(s => `### ${[s.title, s.path].filter(Boolean).join(' › ')} (${s.key}, ${s.label})\n${s.text}`),
    mark: n => {
      markMany('excerpts', sid, found.slice(0, n).map(sectionMark));
      recordUse('excerpt', found.slice(0, n).map(s => (s.label === 'raw file' ? s.rel : s.key)));
    },
  };
}

// The catalog's parts a typed prompt names, for the turn the agent builds an effect or animation in: nothing else tells it
// the catalog holds them. They come once a session, under the same skips as the passages, and stay in context after.
// A request served before skips the catalog, whose opening costs 300 ms or more.
function parts(event, said) {
  const sid = event.session;
  const budget = config().delivery.catalogParts;
  if (!budget || event.typed === false || UPKEEP.test(said) || inVaultFolder(event.cwd) || words(said).length < 3) return null;
  const query = partsQuery(said);
  const asked = `parts|${shortHash(query)}`;
  if (!query || marked('excerpts', sid, asked)) return null;
  const found = guarded('prompt parts', () => partsFor(said, { budget, seen: id => marked('excerpts', sid, `part|${id}`) }), []);
  if (!found.length) {
    markMany('excerpts', sid, [asked]);
    return null;
  }
  return { text: partsBlock(found), mark: () => markMany('excerpts', sid, [asked, ...found.map(p => `part|${p.id}`)]) };
}

// /ingest and /lint write the vault, and their skills say what to read, so a lookup there only spends a subagent.
const UPKEEP = /^\s*\/(?:[\w-]+:)?(?:ingest|lint)\b/;

// Page pointers, where they fit, already say what to read, and two instructions would compete.
function nudge(event, agent, reach, notes) {
  const lookup = agent.capabilities?.lookupAgent;
  if (!lookup || event.typed === false || UPKEEP.test(String(event.text ?? ''))) return '';
  return guarded('lookup nudge', () => hasScopeTopics(reach.readable, notes), false) ? lookupNudge(lookup) : '';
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
  const found = await passages(event, agent, notes, said);
  // Excerpts come from the best pages, so pointers to read them would only send the agent to what it holds.
  const sections = [late(sid, reach, rules), excerpts(sid, reach, rules, said), found ?? pointers(event, reach, pages, said)];
  // Page pointers or excerpts that fit take the nudge's place. Without them it goes as the tail, which always fits, after
  // anything the budget left out.
  const tail = nudge(event, agent, reach, notes);
  let { text: context, kept } = fitContext(sections);
  if (tail && !kept[2]) ({ text: context, kept } = fitContext(sections, { tail }));
  // What the budget cut is neither marked delivered nor counted as shown, so a later prompt brings it.
  sections.forEach((s, i) => s?.mark(kept[i]));
  markShown(sid, sections.flatMap((s, i) => s?.keys?.slice(0, kept[i]) ?? []));
  // Parts come last, and only whole where they fit: the line for what fitContext leaves out points to index.md, which
  // doesn't list them. Those that don't fit come with a later prompt.
  const more = parts(event, said);
  if (more && (context ? context.length + 2 : 0) + more.text.length <= config().delivery.maxContextChars) {
    context = context ? `${context}\n\n${more.text}` : more.text;
    more.mark();
  }
  return context ? { context } : null;
}
