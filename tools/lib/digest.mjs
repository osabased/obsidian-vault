import path from 'node:path';
import crypto from 'node:crypto';

// What the hooks read of a note's body: its Do, Not and Because lines, the links under its Rules and Examples
// sections, and its mark hash. The note cache keeps this beside each note, so a hook gets it without reading the body, and the cache's stamp
// names this file, so a change here reads every note again.

// An unclosed fence runs to the end of the note. A fence line with words after it opens a fence but never closes one.
export const FENCES = /^ {0,3}(`{3,}|~{3,})[\s\S]*?(?:^ {0,3}\1(?:`*|~*)[ \t]*\r?$|(?![\s\S]))/gm;

export const heading = s => s.split(/\r?\n/)[0].trim();
// The body with its fenced code taken out, cut at each level-two heading: the text before the first, then each section
// starting with its heading's text.
export const splitSections = body => body.replace(FENCES, '').split(/^## /m);

export const leadPattern = name => `^[ \\t]*(?:\\*\\*)?${name}(?::\\*\\*|\\*\\*:|:)`;
const field = (lead, name) => {
  const m = lead.match(new RegExp(`${leadPattern(name)}[ \\t]*(.*)$`, 'm'));
  return m ? m[1].trim() : '';
};

// Inside a table Obsidian escapes the alias pipe as \|. A markdown link that starts with ./ or ../ is read from the
// note's folder and any other from the vault root, so each comes back as its path from the vault root.
// Each link comes with where its path starts and its path as written.
export const linkSpans = (text, rel) => [
  ...[...text.matchAll(/\[\[([^\]]*)\]\]/g)].map(m => {
    const raw = m[1].split(/\\?[|#]/)[0];
    return { at: m.index + 2, raw, rest: m[1].slice(raw.length), target: raw.trim(), wiki: true };
  }),
  ...[...text.matchAll(/\]\(([^()\s]+\.md)(?:#[^()\s]*)?\)/gi)].filter(m => !/^[a-z][\w+.-]*:/i.test(m[1])).map(m => ({
    at: m.index + 2, raw: m[1], target: /^\.\.?\//.test(m[1]) ? path.posix.join(path.posix.dirname(rel), m[1]) : m[1],
  })),
];
export const targets = (text, rel) => linkSpans(text, rel).map(s => s.target);

// The sections whose links the hooks read.
export const DIGESTED = ['Rules', 'Examples'];
export const sectionTargets = (sections, title, rel) => targets(sections.slice(1).find(s => heading(s) === title) ?? '', rel);

// The rule lines are read from the text before the first level-two heading, fences and all, as a note shows them.
export function ruleLines(body) {
  const end = body.search(/^## /m);
  const lead = end < 0 ? body : body.slice(0, end);
  return { do: field(lead, 'Do'), not: field(lead, 'Not'), because: field(lead, 'Because') };
}

// The hash a re-check stores beside its mark on a page: of the body with its TL;DR block taken out, which the build
// rewrites, and its white space run together, so only an edit to the words ends the mark.
export const markHash = body => crypto.createHash('sha256').update(body.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 16);

export function digest(body, rel, sections = splitSections(body)) {
  return { ...ruleLines(body), links: Object.fromEntries(DIGESTED.map(t => [t, sectionTargets(sections, t, rel)])), markHash: markHash(body) };
}
