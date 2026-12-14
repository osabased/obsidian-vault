import { daysBetween } from './vault.mjs';

// Each source is checked on its own schedule. Its interval doubles after a check finds it unchanged and halves after one
// finds a change, within MIN_DAYS and MAX_DAYS, so a release-notes page settles near daily and a paper near MAX_DAYS. A
// failed check leaves the interval as it was, since an outage or a site refusing the fetch says nothing about how often
// the source changes, and it is tried again MIN_DAYS later, so one night offline doesn't put a source off for MAX_DAYS.
export const [MIN_DAYS, START_DAYS, MAX_DAYS] = [1, 7, 60];
// refresh tells a site's chrome from a page's change by finding the change on another page of the site checked in the
// same run (onlySiteWideChanges), so a site with a page due has this many of its pages checked, the soonest due first.
const PER_SITE = 3;

const every = w => w?.every ?? START_DAYS;
// Days until the source is due, 0 or less when it is; a source never checked or tried is due now.
const dueIn = (w, day) =>
  w?.tried && !(w.checked >= w.tried) ? MIN_DAYS - daysBetween(w.tried, day)
    : w?.checked ? every(w) - daysBetween(w.checked, day)
      : -Infinity;
export const isDue = (w, day) => dueIn(w, day) <= 0;

// The interval after a check with result. A source checked before it was due, as a site's companion, found unchanged
// says only that it held for part of its interval, so that keeps the interval.
export const nextEvery = (w, result, wasDue = true) =>
  result === 'changed' ? Math.max(MIN_DAYS, Math.floor(every(w) / 2))
    : result === 'unchanged' && wasDue ? Math.min(MAX_DAYS, every(w) * 2)
      : every(w);

// A source its notes cite is overdue once it is this many days past its due date. The nightly refresh checks a due source
// within a day, so an overdue one means that refresh isn't running. Only checked counts, so a source that only fails
// stays overdue until a check goes through.
export const GRACE_DAYS = 2;
export const overdue = (w, day) => !w?.checked || daysBetween(w.checked, day) > every(w) + GRACE_DAYS;

// The ids to check on day: those due, with the sites' companions. site(id) is a URL source's host, or null for a repo.
export function dueIds(ids, sources, day, site) {
  const due = new Set(ids.filter(id => isDue(sources[id], day)));
  const bySite = new Map();
  for (const id of ids) {
    const s = site(id);
    if (s) bySite.set(s, [...(bySite.get(s) ?? []), id]);
  }
  for (const pages of bySite.values()) {
    const have = pages.filter(id => due.has(id)).length;
    if (!have || have >= PER_SITE) continue;
    const rest = pages.filter(id => !due.has(id)).sort((a, b) => dueIn(sources[a], day) - dueIn(sources[b], day));
    for (const id of rest.slice(0, PER_SITE - have)) due.add(id);
  }
  return ids.filter(id => due.has(id));
}
