import { inVaultFolder } from './vault.mjs';
import { mentions, byFit, cmp } from './rules.mjs';
import { words } from './search.mjs';
import { checkDeadline } from './deadline.mjs';

// A prompt term backs a page only when at most this many reachable pages carry it in their slug or keywords,
// so a common word ("design", "roblox") can't.
const RARE = 2;

// The entries a prompt mentions a keyword of, most keywords first.
export const mentioned = (entries, said) => entries
  .map(([key, note]) => ({ key, note, score: new Set(note.keywords.filter(kw => mentions(kw, said)).map(kw => kw.toLowerCase())).size }))
  .filter(h => h.score > 0)
  .sort((a, b) => b.score - a.score || byFit(a.note, b.note) || cmp(a.key, b.key));

const slugPhrase = key => key.split('/').pop().replace(/-/g, ' ');

// The pages a prompt's keyword matches (`ranked`, best first) that it is worth pointing to. A prompt the user didn't
// type gets none: a task notification's markup matched pages as if it were the user's words. In the vault folder a
// session works on the vault itself, so one single-word keyword is mostly a word in passing ("block", "scale"); there a
// page needs a keyword phrase, two keywords, a keyword that names the page, or another of the prompt's words that is rare
// across the pages and in the page's slug or keywords. A project session's prompts are about its work, so one keyword stands.
export function pointedPages(event, entries, ranked, said) {
  if (event.typed === false) return [];
  if (!ranked.length || !inVaultFolder(event.cwd)) return ranked;
  const heads = new Map();
  const df = new Map();
  for (const [key, note] of entries) {
    checkDeadline();
    const head = new Set(words([slugPhrase(key), ...note.keywords].join(' ')));
    heads.set(key, head);
    for (const w of head) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const terms = [...new Set(words(said))];
  return ranked.filter(({ key, note }) => {
    const kws = [...new Set(note.keywords.filter(kw => mentions(kw, said)).map(kw => kw.toLowerCase()))];
    if (kws.length >= 2 || kws.includes(slugPhrase(key)) || kws.some(kw => words(kw).length > 1)) return true;
    const used = new Set(words(kws.join(' ')));
    return terms.some(t => !used.has(t) && heads.get(key)?.has(t) && df.get(t) <= RARE);
  });
}
