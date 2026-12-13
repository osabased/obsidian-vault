import fs from 'node:fs';
import { parseArgs } from 'node:util';
import { config } from './lib/vault.mjs';
import { loadNotes, deliveryFor } from './lib/rules.mjs';
import { routesOf, viewOf } from './lib/reach.mjs';
import { mentioned, pointedPages } from './lib/pointers.mjs';
import { ranker, words } from './lib/search.mjs';
import { warmIndex } from './lib/index.mjs';

const TOP = 3;
const USAGE = `usage: node tools/findable.mjs <page key> "<question>"...
       node tools/findable.mjs --probes <probes.json>
Checks, with no model call and nothing written but the caches a search writes, whether a later session reaches a page
for the questions it would ask: whether the prompt hook points to the page when a project session in its domain is asked
the question, and where search ranks it. A question passes when the hook points to the page or search ranks it in its top
${TOP}. A failing question prints the words of it that the page's keywords, name and summary lack. Exits 1 when a question
fails, so the same command measures a whole wiki's pass rate from a probes.json, a page key to a list of questions or of
{ "q": question } items, as bench/recheck.mjs writes it.`;

const die = msg => { console.error(msg); process.exit(2); };

function questionsOf(args, file) {
  if (file === undefined) {
    if (args.length < 2) die(USAGE);
    return { [args[0]]: args.slice(1) };
  }
  if (args.length) die(USAGE);
  let probes;
  try { probes = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { die(`can't read ${file}: ${e.message}`); }
  if (!probes || typeof probes !== 'object' || Array.isArray(probes)) die(`${file} isn't an object of page key to questions.`);
  return Object.fromEntries(Object.entries(probes).map(([key, items]) => [key, (Array.isArray(items) ? items : []).map(x => (typeof x === 'string' ? x : x?.q)).filter(q => typeof q === 'string' && q.trim())]));
}

// What the prompt hook can point a project session in the page's domain to: the live pages that session's keyword route
// reaches, as the hook reads them.
const views = new Map();
function pagesFor(notes, domain) {
  if (!views.has(domain)) {
    const reach = routesOf([domain], false);
    views.set(domain, { reach, entries: Object.entries(viewOf(reach, notes, deliveryFor([], null)).pages).filter(([, p]) => reach.keywordPage(p)) });
  }
  return views.get(domain);
}

const heads = n => new Set(words([n.slug.replace(/-/g, ' '), n.summary, ...(n.keywords ?? [])].join(' ')));

function check(page, question, rank, notes) {
  const { entries } = pagesFor(notes, page.domain);
  const ranked = mentioned(entries, question);
  const point = pointedPages({ typed: true }, entries, ranked, question).findIndex(h => h.key === page.key);
  const { hits, total } = rank(question);
  const found = hits.findIndex(h => h.key === page.key);
  const pointed = point >= 0 && point < config().delivery.maxPages;
  const top = found >= 0 && found < TOP;
  const have = heads(page);
  const missing = [...new Set(question.split(/[^\p{L}\p{N}]+/u).filter(t => t && words(t).length && !words(t).some(w => have.has(w))))];
  return { question, pointed, top, point, pointsOf: ranked.length, found, total, missing };
}

const hookSays = r => (r.point < 0 ? (r.pointsOf ? `no (${r.pointsOf} other pages match)` : 'no keyword in it') : `${r.pointed ? 'yes' : 'no'}, #${r.point + 1} of ${r.pointsOf}`);
const searchSays = r => (r.found < 0 ? 'not matched' : `#${r.found + 1} of ${r.total}`);

async function main() {
  let args;
  try { args = parseArgs({ allowPositionals: true, options: { probes: { type: 'string' }, help: { type: 'boolean' } } }); } catch { die(USAGE); }
  if (args.values.help) return console.log(USAGE);
  const asked = questionsOf(args.positionals, args.values.probes);
  const notes = loadNotes();
  const byKey = new Map(notes.filter(n => n.type === 'page').map(n => [n.key, n]));
  const unknown = Object.keys(asked).filter(k => !byKey.has(k));
  if (unknown.length) die(`no page ${unknown.join(', ')} in this vault.`);
  await warmIndex();
  const rank = ranker();
  const rows = [];
  for (const [key, questions] of Object.entries(asked)) {
    if (!questions.length) continue;
    console.log(key);
    for (const q of questions) {
      const r = check(byKey.get(key), q, rank, notes);
      rows.push(r);
      const ok = r.pointed || r.top;
      console.log(`  ${ok ? 'pass' : 'FAIL'}  ${JSON.stringify(q)}  hook: ${hookSays(r)} · search: ${searchSays(r)}`);
      if (!ok) console.log(`        words the page lacks: ${r.missing.length ? r.missing.join(', ') : '(none; other pages outrank it)'}`);
    }
  }
  if (!rows.length) die('no questions to check.');
  const n = rows.length;
  const share = x => `${rows.filter(x).length}/${n}`;
  console.log(`questions ${n} · pass ${share(r => r.pointed || r.top)} · hook points ${share(r => r.pointed)} · search top ${TOP} ${share(r => r.top)}`);
  process.exitCode = rows.every(r => r.pointed || r.top) ? 0 : 1;
}

await main();
