// Adapted from LihFolk Vault V2 _tools/consistency.py, used with permission; changed: the facts live in each home
// page's frontmatter instead of a list in the script, a fact scans its home page's domain only (every domain from
// global), stamps go stale after the domain's staleAfterDays instead of 12 months, and findings are lint warnings.
import { isRetired, isSourcePage } from './rules.mjs';
import { daysBetween } from './vault.mjs';
import { knowledgeDays } from './sources.mjs';
import { shownBody } from './tldr.mjs';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const STAMP = new RegExp(`\\b(?:as of|checked|verified)(?: in)?(?: \\d{1,2})? (${MONTHS.join('|')}) (20\\d\\d)`, 'gi');
// The text after a match an unless pattern also reads, so it can be in the next sentence.
const UNLESS_REACH = 250;

const isText = x => typeof x === 'string' && x.length > 0;

function compile(source, flags, field) {
  try {
    return { rx: new RegExp(source, flags) };
  } catch (e) {
    return { problem: `${field} isn't a regex JavaScript reads: ${e.message}` };
  }
}

// An empty alternative matches anything, so the match's length counts the pattern's groups.
const groupCount = rx => new RegExp(`${rx.source}|`, 'u').exec('').length - 1;

// The facts one page tracks, checked field by field. A fact with a problem is left out.
function factsOf(n) {
  const raw = n.data.facts;
  if (raw === undefined) return { facts: [], problems: [] };
  if (n.type !== 'page' || isSourcePage(n)) return { facts: [], problems: ["facts go on a page that isn't a source page, so these are skipped"] };
  if (!Array.isArray(raw)) return { facts: [], problems: ["facts isn't a list of facts, each with name, match and values"] };
  const facts = [];
  const problems = [];
  raw.forEach((f, i) => {
    const label = isText(f?.name) ? `fact "${f.name}"` : `fact ${i + 1}`;
    const bad = msg => problems.push(`${label}: ${msg}`);
    if (!f || typeof f !== 'object' || Array.isArray(f)) return bad("isn't a map with name, match and values");
    if (!isText(f.name)) return bad('has no name');
    if (!isText(f.match)) return bad('has no match');
    if (!Array.isArray(f.values) || !f.values.length || !f.values.every(isText)) return bad("values isn't a list of the agreed values, each a string");
    if (f.unless !== undefined && !isText(f.unless)) return bad("unless isn't a regex");
    // YAML reads \b in double quotes as a backspace, so the pattern would silently never match.
    if ([f.match, f.unless].some(x => x?.includes('\b'))) return bad("has a backspace where \\b was meant; put the regex in single quotes");
    const match = compile(f.match, 'giu', 'match');
    if (match.problem) return bad(match.problem);
    if (!groupCount(match.rx)) return bad('match has no capture group, so it captures no value');
    const unless = f.unless === undefined ? {} : compile(f.unless, 'iu', 'unless');
    if (unless.problem) return bad(unless.problem);
    facts.push({ name: f.name, match: match.rx, values: f.values, unless: unless.rx ?? null, home: n });
  });
  return { facts, problems };
}

// Every fact the pages track, and each problem as { file, msg }. A name used twice in one domain can't say which values
// hold, so each fact by that name is skipped and warns.
export function trackedFacts(notes) {
  const problems = [];
  const byName = new Map();
  for (const n of notes) {
    const own = factsOf(n);
    for (const msg of own.problems) problems.push({ file: n.rel, msg });
    for (const f of own.facts) {
      const id = `${n.domain}\n${f.name.toLowerCase()}`;
      byName.set(id, [...(byName.get(id) ?? []), f]);
    }
  }
  const facts = [];
  for (const same of byName.values()) {
    if (same.length === 1) facts.push(same[0]);
    else {
      const homes = [...new Set(same.map(f => f.home.key))].sort().join(', ');
      for (const f of same) problems.push({ file: f.home.rel, msg: `fact "${f.name}": ${f.home.domain} has more than one fact by that name, on ${homes}, so none is checked` });
    }
  }
  return { facts, problems };
}

// The sentence around pos: back to the last ". ", line end or table bar, and on to the next.
export function sentenceAt(text, pos) {
  const from = Math.max(text.lastIndexOf('. ', pos - 2), text.lastIndexOf('\n', pos - 1), text.lastIndexOf('|', pos - 1)) + 1;
  const ends = [text.indexOf('. ', pos), text.indexOf('\n', pos), text.indexOf('|', pos)].filter(i => i !== -1);
  return text.slice(from, ends.length ? Math.min(...ends) : text.length).trim();
}

const lineOf = (n, body, pos) => n.bodyLine + (body.slice(0, pos).match(/\n/g)?.length ?? 0);

// Each mention of a tracked fact whose value isn't an agreed one, outside the fact's home page and the source pages,
// which hold what their sources say. The shown body empties a TL;DR block's lines, so a block between a mention and its
// unless words doesn't take up the reach.
export function contradictions(notes, facts = trackedFacts(notes).facts) {
  const out = [];
  const scanned = notes.filter(n => !(n.type === 'rule' && isRetired(n)) && !isSourcePage(n)).map(n => ({ n, body: shownBody(n) }));
  for (const f of facts) {
    for (const { n, body } of scanned) {
      if (n === f.home || (f.home.domain !== 'global' && n.domain !== f.home.domain)) continue;
      for (const m of body.matchAll(f.match)) {
        const value = m.slice(1).find(g => g !== undefined)?.replaceAll(',', '');
        if (value === undefined || f.values.includes(value)) continue;
        const sentence = sentenceAt(body, m.index);
        const end = m.index + m[0].length;
        if (f.unless?.test(sentence + body.slice(end, end + UNLESS_REACH))) continue;
        out.push({ fact: f.name, home: f.home.key, file: n.rel, line: lineOf(n, body, m.index), value, values: f.values, sentence });
      }
    }
  }
  return out;
}

// A stamp names a month, so it counts as checked on that month's last day and is never flagged early.
const monthEnd = (year, month) => new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10);

// Each "as of <month> <year>" style stamp on a page older than its domain's staleAfterDays.
export function staleStamps(notes) {
  const out = [];
  for (const n of notes) {
    if (n.type !== 'page' || isSourcePage(n)) continue;
    const limit = knowledgeDays(n.domain).staleAfterDays;
    for (const m of n.body.matchAll(STAMP)) {
      const days = daysBetween(monthEnd(Number(m[2]), MONTHS.indexOf(m[1].toLowerCase())));
      if (days > limit) out.push({ file: n.rel, line: lineOf(n, n.body, m.index), stamp: m[0], days });
    }
  }
  return out;
}
