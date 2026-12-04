import {
  parseNote, agentNotesSpan, AGENT_NOTES, TOP_HEADING, wroteByUser, PAGE_WHERE, KEY_RE, noteFolder, notePlace, knownDomain, joinList,
  readNote, noteErrors, topicError, normTopic,
} from './rules.mjs';
import { withoutTldr } from './tldr.mjs';

// The checks the edit hook and a page offer share: where a page may be written, what a change may do to a page the user
// wrote, and to a rule.

const PAGE_PATH = /^wiki\/([^/]+)\/([^/]+)\/([^/]+)\.md$/i;

// An edit that leaves a page less than this share of its length is more likely a slip than a choice.
export const PAGE_KEEPS = 0.7;
// The build writes a page's TL;DR, so a text that leaves it out cuts nothing.
export const pageKept = (before, after) => withoutTldr(after).trim().length / Math.max(1, withoutTldr(before).trim().length);

// A page goes in a folder of its domain, in a domain the session reaches unless it runs in the vault folder, under a key
// no other note holds: two notes with one key are both left undelivered. The page's place, or why it can't go there.
export function pagePlace(rel, { domains, vault, notes }) {
  const m = rel.match(PAGE_PATH);
  // path.join takes a backslash as a separator on Windows, so a folder like ..\.. would leave wiki/.
  if (!m || rel.includes('\\') || rel.split('/').some(s => s === '.' || s === '..')) return { why: PAGE_WHERE };
  const [, domain, folder, slug] = m;
  if (!knownDomain(domain) || (!vault && !domains.includes(domain))) return { why: `the page's domain must be ${joinList(domains, 'or')}.` };
  const key = `${domain}/${slug}`;
  if (!KEY_RE.test(key)) return { why: 'slug must be lowercase-kebab-case.' };
  // Every domain, since a page may link a note in any of them. A moved rule keeps its old key, which a page can't take.
  const taken = readNote(key, notes.filter(n => n.rel.toLowerCase() !== rel.toLowerCase()));
  if (taken) return { why: `${taken.rel} already exists. Pick another slug, or leave that note to the user.` };
  return { domain, folder, key };
}

// A new page goes in its topic's folder, so its topic must make one. An edit that changes a page's topic leaves the page
// where it is, since no tool moves a page and a second file would hold its key; lint warns, and lint --fix moves it. A
// file that was no page yet is placed as a new one.
export function placeProblem(n, { domain, folder }, rel, was) {
  const wanted = noteFolder(n);
  if (!wanted) return null;
  const bad = topicError(n.topic);
  if (bad && normTopic(was?.topic) !== normTopic(n.topic)) return `${bad}`;
  if (folder === wanted || was?.type === 'page') return null;
  return `${notePlace(n, domain)}, not ${rel}.`;
}

// A page a project session writes directly is checked as a page offer is, but for its links, which lint reports, and
// for errors the page had before, which the session didn't make.
export function pageProblem(rel, was, now, opts) {
  const place = pagePlace(rel, opts);
  if (place.why) return place.why;
  const misplaced = placeProblem(now, place, rel, was);
  if (misplaced) return misplaced;
  const had = was ? noteErrors(was) : [];
  const err = noteErrors(now).find(e => !had.includes(e));
  return err ? `${err}.` : null;
}

const headingLine = l => TOP_HEADING.test(l);

// A page the user wrote may gain lines under `## Agent notes`, or that heading with lines at its end, and nothing else.
// Lines added without a heading in the way are the same text wherever the diff puts them, so any placement inside the
// section is enough. Added lines can still move where the section ends, as an unclosed fence does, so the section must
// end after the edit where it ended before.
function bodyNotesAdded(before, after) {
  const [b, a] = [before, after].map(s => s.split('\n'));
  const span = agentNotesSpan(b);
  const now = agentNotesSpan(a);
  if (!span) {
    if (!after.startsWith(before)) return false;
    const rest = after.slice(before.length);
    const gap = rest.match(/^\n*/)[0];
    if (!gap && before && !before.endsWith('\n')) return false;
    const [first, ...added] = rest.slice(gap.length).split('\n');
    const at = a.length - added.length - 1;
    return AGENT_NOTES.test(first) && added.some(l => l.trim()) && !added.some(headingLine) && now?.at === at && now.end === a.length;
  }
  if (a.length < b.length || now?.at !== span.at || a.length - now.end !== b.length - span.end) return false;
  let head = 0;
  while (head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < b.length && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  if (head + tail < b.length) return false;
  const at = Math.max(span.at + 1, b.length - tail);
  return at <= Math.min(span.end, head) && !a.slice(at, at + a.length - b.length).some(headingLine);
}

// A frontmatter line can read as a heading or a fence, so the section is found in the body, and the frontmatter must
// stay as it was.
export const frontmatter = (text, note) => (note.ok ? text.slice(0, text.length - note.body.length).replace(/\n$/, '') : '');
const onlyNotesAdded = (before, after, was, now) => frontmatter(before, was) === frontmatter(after, now) && bodyNotesAdded(was.body, now.body);

export const usersOwn = rel => `${rel} is the user's own writing, so it stays as they wrote it. Add notes as new lines under ## Agent notes, and change nothing else in the file.`;

// was and now are the parsed before and after, for a caller that has them already. A before of null passes as '' with a
// was of null.
export function userNoteGuard(rel, before, after, was = parseNote(before, rel), now = parseNote(after, rel)) {
  if (wroteByUser(now) && !wroteByUser(was)) {
    return `${rel} would be marked author: user. The user sets author: user themselves; the agent doesn't make a page theirs.`;
  }
  if (!wroteByUser(was) || after === before || onlyNotesAdded(before, after, was, now)) return null;
  return usersOwn(rel);
}

// The text of a file before and after an edit, with each parsed: before is null for a new file, and after null when the
// change can't be followed.
export const changeOf = (rel, before, after) => ({
  before,
  after,
  was: before === null ? null : parseNote(before, rel),
  now: after === null ? null : parseNote(after, rel),
});

// What the user agrees to when a rule is kept: its frontmatter and its Do, Not and Because. Lines added elsewhere, as
// Evidence is, change neither. A change that can't be followed counts as a change to a rule.
export function ruleChange({ before, after, was, now }) {
  if (after === null) return was?.type === 'rule' ? 'changed' : null;
  if (was?.type !== 'rule') return now.type === 'rule' ? 'new' : null;
  const same = frontmatter(before, was) === frontmatter(after, now) && ['do', 'not', 'because'].every(k => was[k] === now[k]);
  return same ? null : 'changed';
}
