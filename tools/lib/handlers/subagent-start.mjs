import { guarded } from '../vault.mjs';
import { alwaysContext, fitContext, indexNote, scopeTopics } from '../rules.mjs';
import { markShown } from '../sessions.mjs';
import { sessionView } from '../reach.mjs';
import { subagentPagesNote } from '../instructions.mjs';

// A subagent starts with none of its parent's context, so it hears what a session start gives: the always rules and the
// topics of the session's domains. They count as shown in the session, but not as delivered to it: the parent's next
// prompt still gets an always rule that changed.
// The lookup agent reads the vault through search, so it starts with nothing: always rules and the advice to read
// index.md would only fill its window. Its type may come with or without the plugin's prefix.
export async function subagentStart(event, agent) {
  const lookup = agent?.capabilities?.lookupAgent;
  if (lookup && event.agentType && [lookup, lookup.split(':').at(-1)].includes(event.agentType)) return null;
  const { reach, notes, rules } = await sessionView(event.session, event.cwd);
  const always = alwaysContext(reach.always, rules);
  const topics = guarded('index note', () => scopeTopics(reach.readable, notes), []);
  if (event.session) markShown(event.session, always.keys);
  const { text: context } = fitContext([
    { noun: 'block of always rules', items: always.text ? [always.text] : [] },
    { noun: 'topic', items: topics, render: indexNote },
    topics.length ? subagentPagesNote(reach.doms) : '',
  ]);
  return context ? { context } : null;
}
