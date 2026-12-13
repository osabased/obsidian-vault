// blind and report are adapted from LihFolk Vault V2 benchmark/v2_aggregate.py, used with permission; changed: graders
// write grading.md's line per task and label, which report reads, recomputing each task score from its items with the
// exact items graded by their regex; report counts the -1 items; blind strips identifying words by regex and lists what
// it removed apart from what graders see; and the shuffle and bootstrap use a seeded generator of their own.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { vaultPath, readJson, writeJson, writeText, config } from './lib/vault.mjs';
import { ranker } from './lib/search.mjs';
import { UsageError } from './lib/input.mjs';
import { escapeRegExp, SLUG } from './lib/rules.mjs';
import { rng, shuffle, mean, SPLITS, splitFile, splitTasks, setVersion, pairedBound } from './lib/bench.mjs';

const USAGE = `usage: node tools/bench.mjs blind <set> [--runs <dir>]
       node tools/bench.mjs report <set> [--runs <dir>]
       node tools/bench.mjs split <set> [--seed <n>] [--holdout <share>] [--confirm <share>]
       node tools/bench.mjs score <set> [--split search|holdout|confirm] --level find [--limit <n>] [--shuffle-keys] [--verbose]
       node tools/bench.mjs score <set> --level answer --runs <dir>
A set is a path to its JSON, or a name in bench/sets/; its runs are in bench/runs/<name>/ unless --runs names a folder.
split deals a set's tasks into search, holdout and confirm in the bench folder outside the vault; with --split, <set>
is the name it split.`;

const median = xs => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const spread = xs => Math.sqrt(mean(xs.map(x => (x - mean(xs)) ** 2)));
const round2 = x => Math.round(x * 100) / 100;

// Resamples the tasks and takes each sample's points-weighted share, the measure Accuracy gives, so the interval is
// around it.
function bootCi(tasks, n = 4000, seed = 7) {
  if (!tasks.length) return [0, 0];
  const rand = rng(seed);
  const shares = Array.from({ length: n }, () => {
    let score = 0;
    let points = 0;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[Math.floor(rand() * tasks.length)];
      score += t.score;
      points += t.points;
    }
    return points ? score / points : 0;
  }).sort((a, b) => a - b);
  return [shares[Math.floor(0.025 * n)], shares[Math.floor(0.975 * n)]];
}

// An answer-key item is its text, or { text, exact } where exact is a regex that grades it alone.
const itemText = it => (typeof it === 'string' ? it : it.text);
const exactOf = it => (typeof it?.exact === 'string' && it.exact ? new RegExp(it.exact, 'i') : null);
function exactProblem(it) {
  if (typeof it === 'string' || it.exact === undefined) return null;
  if (typeof it.exact !== 'string' || !it.exact) return 'exact is a regex in a string, or left out';
  // JSON reads \b in a string as a backspace, so an exact written that way would never match.
  if (it.exact.includes('\b')) return 'exact holds a backspace, as JSON makes of \\b; write \\\\b for a word boundary';
  try { exactOf(it); } catch (e) { return `exact isn't a regex: ${e.message}`; }
  return null;
}
const keyProblem = set => set.tasks.flatMap(t => t.answer_key.map(exactProblem).filter(Boolean).map(p => `${t.id}: ${p}`))[0] ?? null;

// A split's file is named for its split, so it carries its set's name in meta, which blind's shuffle is seeded with.
function loadSet(arg, split) {
  const named = /[\\/]|\.json$/.test(arg);
  if (split && named) throw new UsageError('with --split, the set is the name split was given, not a path');
  const file = split ? splitFile(arg, split) : named ? path.resolve(arg) : vaultPath('bench', 'sets', `${arg}.json`);
  if (!fs.existsSync(file)) throw new UsageError(`no set at ${file}${split ? `; run node tools/bench.mjs split first` : ''}`);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const tasks = Array.isArray(raw) ? raw : raw.tasks;
  if (!Array.isArray(tasks)) throw new Error(`${file} holds no tasks`);
  return { name: raw.meta?.name ?? path.basename(file, '.json'), tasks, meta: raw.meta ?? {} };
}

// Writes the three splits and never replaces one: a split redrawn after a climb read its search tasks would mix them
// into the holdout. It prints counts only, so the held-out tasks stay out of the session that ran it.
function split(set, { seed, holdout, confirm }) {
  const files = SPLITS.map(s => [s, splitFile(set.name, s)]);
  const there = files.filter(([, f]) => fs.existsSync(f));
  if (there.length) throw new UsageError(`${there.map(([, f]) => f).join(', ')} already there; a set is split once. Give a new set a new name.`);
  const parts = splitTasks(set.tasks, { seed, holdout, confirm });
  const meta = { ...set.meta, name: set.name, version: setVersion(set.tasks), seed };
  for (const [s, f] of files) {
    writeJson(f, { meta: { ...meta, split: s }, tasks: parts[s] });
  }
  const small = SPLITS.filter(s => s !== 'search' && parts[s].length < 50);
  return `${set.name}: ${SPLITS.map(s => `${s} ${parts[s].length}`).join(', ')} tasks, in ${path.dirname(files[0][1])}${small.length ? `. ${small.join(' and ')} under 50 tasks; see Size under Bench in docs/decisions.md` : ''}`;
}

const runsDir = (set, values) => (values.runs ? path.resolve(values.runs) : vaultPath('bench', 'runs', set.name));

// Each run's answers, by run name: <arm>_r<n>.json holds { "<task id>": "<answer>" }.
function answers(dir) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^[\w-]+_r\d+\.json$/.test(f)).sort() : [];
  return Object.fromEntries(files.map(f => [f.slice(0, -5), readJson(path.join(dir, f))]));
}

// Words and forms that tell a grader which arm wrote an answer. Each is removed, and what it removed is recorded. The
// answers come from a bench copy of the vault, whose domains and slugs the runs folder's names.json names.
// The bare form wants § before each number, so "§3 and 500 requests" keeps its 500.
const NUMS = before => String.raw`\d+(?:[ \t]*(?:,|and)[ \t]*${before}\d+)*`;

// Rules with a third element rewrite rather than remove; strip applies them outside code spans, and in a fence to a
// comment's text alone, links apart.
function strippers(names = {}) {
  const strings = x => (Array.isArray(x) ? x.filter(s => typeof s === 'string') : []);
  const slugs = strings(names.slugs);
  const domains = [...new Set(['global', ...Object.keys(config().domains ?? {}), ...strings(names.domains)])].map(escapeRegExp);
  const alt = xs => xs.map(escapeRegExp).join('|') || '(?!)';
  const hyphened = slugs.filter(x => x.includes('-'));
  const note = new RegExp(`^(?:(?:wiki|raw|derived)/|(?:${domains.join('|')})/|(?:${alt(slugs)})$)`);
  return [
    ['section', new RegExp(String.raw`[ \t]*\((?:section|item|§)[ \t]?${NUMS('')}\)|§[ \t]?${NUMS('§[ \\t]?')}`, 'gi')],
    ['tool call', /\bmcp__[\w-]+/g],
    // A link to a note or a vault file goes, unless it shows words of its own; any other shows its page's name.
    ['link', /!?\[\[([^\]|\0]+)(?:\|([^\]\0]+))?\]\]/g, (_, target, shown) => shown ?? (note.test(target.split('#')[0]) ? GAP : target.split('/').at(-1))],
    ['path', /(?<![A-Za-z0-9/\\])(?:wiki|raw|derived)[/\\][^\s)\]`'"*~<>\0]*[^\s)\]`'"*~<>\0.,;:!?_]/g],
    // With or without the topic folder that holds the note, or a topic folder and a known slug of two words or more. A
    // slug of one word counts only when the vault has it, so a pair such as global/local or inventory/cache stays. A
    // file's extension, a host or a folder before it makes it a path.
    ['note key', new RegExp(`(?<![\\p{L}\\p{N}\\p{M}/.:\\\\])(?:(?:${domains.join('|')})/(?:${SLUG.source}/)?(?:${alt(slugs)}|${SLUG.source.replace(/\*$/, '+')})(?:\\.md)?|${SLUG.source}/(?:${alt(hyphened)}))(?![\\p{L}\\p{N}\\p{M}/-]|\\.[\\p{L}\\p{N}])`, 'gu')],
    // A slug with no domain, in backticks or three words long: a two-word one such as session-lock is a word of its own.
    ['slug', new RegExp(`\`(?:${alt(hyphened)})\`|(?<![\\w/-])(?:${alt(hyphened.filter(x => x.split('-').length >= 3))})(?![\\w-])`, 'g')],
    // Names that are also common words in code count only as a tool.
    ['tool name', /`(?:propose|autonomy)`(?: tools?\b)?|`(?:keep|domain|pick|log|undo|search|status)` tools?\b/g],
    ['notes phrase', /\b(?:according to|per|from|in) (?:my|the|your) (?:notes|vault|knowledge base)(?:['’]s(?: notes?)?)?\b,?/gi],
    ['plugin name', /\bobsidian[- ]vault\b/gi],
    ['lookup agent', /\bvault-lookup\b/gi],
    // A noun stands in for these, so a sentence that leans on one still reads; a name a colon joins to a word is a call.
    ['vault', /\b([Vv])ault(s?)\b(?!:\w)/g, (_, v, s) => `${v === 'V' ? 'S' : 's'}ource${s}`],
    ['plugin', /\b([Pp])lugin(s?)\b(?!:\w)/g, (_, p, s) => `${p === 'P' ? 'T' : 't'}ool${s}`],
  ];
}

// What a removal leaves: the spaces around it close up to one, and to none before punctuation, at a line's end or at
// its start, where the line keeps its indentation. Text away from a removal, code included, is left as it was.
const GAP = '\0';
const closeGaps = s => s.replace(/([ \t]*)\0(?:[ \t]*\0)*([ \t]*)/g, (m, before, after, at, all) => {
  if (at === 0 || all[at - 1] === '\n') return before;
  const next = all[at + m.length] ?? '';
  return next === '' || /[.,;:!?)\]\n]/.test(next) ? '' : before || after ? ' ' : '';
});
// A code span, emphasis, strike or quote a removal emptied, outside code; strip applies it twice, for one inside
// another. Backticks beside a word close or open a span of their own.
const EMPTIED = /(?<![`\w])`+\0[\0 \t]*`+(?![`\w])|\*\*\0[\0 \t]*\*\*|__\0[\0 \t]*__|~~\0[\0 \t]*~~|\*\0[\0 \t]*\*|_\0[\0 \t]*_|"\0[\0 \t]*"|“\0[\0 \t]*”|‘\0[\0 \t]*’|'\0[\0 \t]*'/g;

// A code span: a run of backticks, then text up to a run of the same length.
const CODE = String.raw`(?<!\x60)(\x60+)(?!\x60)[^\n]*?(?<!\x60)\1(?!\x60)`;
const HAS_CODE = new RegExp(CODE);
function outsideCode(s, f) {
  let out = '';
  let at = 0;
  for (const m of s.matchAll(new RegExp(CODE, 'g'))) {
    out += f(s.slice(at, m.index)) + m[0];
    at = m.index + m[0].length;
  }
  return out + f(s.slice(at));
}

// Talk of how an answer was made: the agent that looked it up, an answer from memory, a trust label and its value,
// narration of the lookup and of the wait for one running in the background. The words around such a tell still say
// which arm wrote it, so the clause holding one goes whole, unless what is left once the tells are gone holds code, or,
// for a clause that doesn't narrate, a number; then it stays with the tells alone removed. "The notes say" isn't here: it introduces a fact as often as it describes the
// lookup, and the vault rule renames it. These run on a line whose code is masked (see mask), so none matches in code,
// and a masked span shaped like an agent's name opens the first form.
const NARRATION = /\b(?:let me|let['’]s|I['’]ll|I will|I['’]m (?:going|about) to|I (?:need|want) to|I should)[ \t]+(?:(?:first|quickly|just|now|also|briefly)[ \t]+)*(?:(?:start|begin) by[ \t]+)?(?:double[- ])?(?:check|search|look|consult|query|read|verify)(?:ing)?\b(?:[ \t]+that\b)?|\blet(?: me|['’]s)[ \t]+(?:(?:first|quickly|just|now|also)[ \t]+)*(?:see|find|pull up|open|grep|fetch|get)\b|\bI['’]m[ \t]+(?:(?:first|quickly|just|now|also)[ \t]+)*(?:double[- ])?(?:checking|searching|looking|consulting|querying|reading|verifying)\b|(?<!\b(?:not|never)\b[^.;:]{0,20})\bI(?:['’]ve|[ \t]+have)?[ \t]+(?:(?:first|also|just|then)[ \t]+)?(?:double[- ])?(?:checked|searched|looked[ \t]+(?:up|at|through|in|(?:it|this|that)[ \t]+up)|consulted|queried|asked[ \t]+(?:the|my|your)[ \t]+(?:vault|notes|knowledge[ \t]+base))\b|\bI[ \t]+found[ \t]+(?:[\w-]+[ \t]+){0,2}notes?\b|\b(?:checking|searching|consulting|querying|asking)[ \t]+(?:the|my|your)[ \t]+(?:vault|notes|knowledge base)\b|\bI(?:['’]ll|[ \t]+will)[ \t]+\w+\b[^.;:]{0,40}?\b(?:once|when|after|until)[ \t]+(?:it|that|the[ \t]+(?:lookup|agent|search)|its[ \t]+(?:result|answer|reply))[ \t]+(?:comes?[ \t]+back|finishes|completes|reports|arrives|replies|is[ \t]+done|returns(?=[ \t]*(?:[.;!]|$)))\b|(?<![A-Za-z,;][ \t]*)\b(?:it['’]s|the[ \t]+(?:lookup|agent|search)[ \t]+is)[ \t]+still[ \t]+running\b|(?<![A-Za-z,;][ \t]*)\bits[ \t]+(?:result|answer|reply)[ \t]+(?:hasn['’]t|has[ \t]+not)[ \t]+(?:arrived|come[ \t]+back|returned|finished)[ \t]+yet\b|\bI(?:['’]ll|[ \t]+will)[ \t]+wait[ \t]+(?:for|on)[ \t]+(?:it|its|the[ \t]+(?:lookup|agent|search|result))\b|\b(?:I['’]m|am)[ \t]+(?:still[ \t]+)?waiting[ \t]+(?:for|on)[ \t]+(?:it|its|the[ \t]+(?:lookup|agent|search|result))\b|\bI[ \t]+(?:(?:don['’]t|do[ \t]+not)[ \t]+have|have[ \t]+no)[ \t]+(?:(?:an?|the|your|its|any)[ \t]+)?(?:answer|results?|reply)[ \t]+(?:from[ \t]+it[ \t]+)?yet\b|\bI[ \t]+(?:can['’]t|cannot)[ \t]+give[ \t]+you[ \t]+(?:an?|the|its|my)[ \t]+answer[ \t]+yet\b/i;
// The agent form's word between a span and "agent" names the agent, so a word that relates the two, as in "of agent 3",
// isn't one.
const PROCESS = new RegExp(`[\\uF000-\\uF8FF](?:-style)?(?: (?!(?:of|per|for|to|in|on|by|with|from|each|every|and|or|the|a|an)\\b)\\w+)? agents?\\b|(?<![A-Za-z0-9])(?:sub-?agents?|(?:\\w+-)*(?:lookup|research|vault) agents?|(?:vault|source) lookup|(?<!\\b(?:read|released|freed|loaded|unloaded|removed|evicted|cleared|purged|fetched|dropped|deleted|collected|streamed|erased|flushed) )from memory|my training|trust labels?(?:[ \\t]*:[ \\t]*[A-Za-z][\\w-]*(?:[ \\t]*(?:,|and|or)[ \\t]*[A-Za-z][\\w-]*)*)?)(?![A-Za-z0-9])|${NARRATION.source}`, 'gi');
// A model's name is a word too, so it tells only in a sentence that also says agent, lookup, effort or model, and takes
// with it a version, the agent it names and the effort it ran at. A masked span holding one counts as one.
const MODEL = /(?<![\w-])(?:haiku|sonnet|opus|[\uF800-\uF8FF])(?:[ \t]+\d(?:\.\d)?(?![\d.]))?(?:[ \t]+(?:[\w-]+[ \t]+)?agents?\b)?(?:[ \t]+at[ \t]+\w+[ \t]+effort\b)?(?![\w-])/gi;
const MODEL_NEAR = /\b(?:agents?|lookups?|effort|model)\b/i;
// An API name in plain prose doesn't count: answers are full of them, process talk included.
const FACT = new RegExp(`${CODE}|\\d`);
// What opens a clause that leans on the one before it, so it reads as a fragment once that one goes.
const LEANS = /^(?:since|because|as|so|which|who|using|via|while|to|for|and|but|then)\b/i;
// A clause of its own after a semicolon, after a comma when a conjunction opens it, before a conjunction that opens
// narration, or before one that follows a lookup told in the past tense, which goes on to what it found.
const CLAUSE = new RegExp(String.raw`(?<=;)[ \t]+|(?<=,)[ \t]+(?=(?:and|but|so|because)\b)|[ \t]+(?=(?:and|but|so|then)[ \t]+(?:${NARRATION.source}))|(?<=\bI(?:['’]ve|[ \t]+have)?[ \t]+(?:\w+[ \t]+)?(?:double[- ])?(?:checked|searched|looked|consulted|queried|asked)\b[^.;,]*)[ \t]+(?=(?:and|but|so)[ \t])`, 'gi');
// A clause's lead-in: a few words before a comma, unless they narrate, when what follows is what they look up, or any
// length before a colon or a dash.
const LEAD_COMMA = /^((?:[^\s()]+[ \t]+){0,5}?[^\s()]+,)[ \t]+/;
const LEAD_COLON = /^((?:[^:—–()]|:(?![ \t]))*?(?::|[ \t][—–-]))[ \t]+/;
const leadIn = c => {
  const m = LEAD_COMMA.exec(c);
  return m && !NARRATION.test(m[1]) ? m : LEAD_COLON.exec(c);
};
const OPENER = /^(?:(?:and|but|so|because)[ \t]+)?(?:(?:found|saw|confirmed|learned)[ \t]+(?:that[ \t]+)?)?/;
const TRAIL = /(?:[ \t]*[;,:]|[ \t]+[—–-])$/;
// The first word of what's kept, capitalized when a clause before it went: only a common word, so a name keeps its case.
const OPENING = /^(?:a|an|the|it|its|this|that|these|those|there|they|you|your|each|every|all|both|no|some|any|most|in|on|at|for|to|by|with|from|if|when|while|use|call|set|avoid|keep|add|make|wrap|put|run|do|don['’]t|never|always|prefer|pass|store|create|check|is|are|only|also|my|our|we|so|then|see|note|try|ask|tell|treat|let|here|what|how|why|which|where|one|none|nothing|everything|can|could|will|would|should|may|might|must|not|but|and|or|however|after|before|since|because|as|once|unless|instead|without|first|next|start|open|read|test|install|enable|give|get|send|remove|replace|return|change|confirm|verify|expect|remember)(?=[ \t])/;
// A stop, then any closing emphasis, quote or bracket.
const SENTENCE_END = /((?<=[.!?][*_"'”’)\]]*)(?<!\b(?:e\.g|i\.e|vs)\.[*_"'”’)\]]*)[ \t]+)/;
const LEAD = String.raw`^[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d+[.)]|#{1,6})(?=[ \t]|$))?[ \t]*`;
const BULLET = new RegExp(LEAD);
// A bold label opening a line stays with the line's bullet while its sentences are judged.
const LABEL = /^\*\*[^*()\n]+(?::\*\*|\*\*:)[ \t]*/;
// What a line holds after its bullet once its words are gone: a label, punctuation, a table's pipes, an empty code span.
// A bold label without a colon counts only when it holds no number or code, so **42** stays.
const LEFTOVER = /^[ \t]*(?:\*\*[^*\n]*:\*\*|\*\*[^*\n]*\*\*:|\*\*[^*\n\d`]*\*\*|[*_]?\p{L}[\p{L} \t]{0,30}:[*_]?)?(?:[\s\p{P}|]|``)*$/u;
// A removal that opened a line and the separator after it, as a key that labelled a bullet leaves.
const KEY_SEPARATOR = new RegExp(String.raw`(${LEAD})\0[\0 \t]*[:—–-](?=[ \t]|$)[ \t]*`);
// Brackets a removal emptied, with a word that pointed into them, and separators a removal left at a bracket's start.
const EMPTY_BRACKET = /[ \t]*[([](?:(?:see(?:[ \t]+also)?|per|cf\.?|from|in|via|by|at|according[ \t]+to)[ \t]+)?[ \t,;]*\0[\0 \t,;]*[)\]]/gi;
const OPEN_BRACKET = /([([])\0[\0 \t,;]*/g;
// A backtick fence's info string holds no backtick, so a line such as ```x``` is inline code; only a bare fence closes.
const FENCE = /^[ \t]*(`{3,}(?!.*`)|~{3,})[ \t]*([\w+#.-]*)/;
const CLOSE = /^[ \t]*(`{3,}|~{3,})[ \t]*$/;

// Each code span of a line, and each private-use character already there, becomes one private-use character while the
// line is split and judged, so no split falls in code and no tell matches there. A span shaped like an agent's name,
// hyphenated words, and one holding a model's name get ranges of their own. A line with more spans than a range holds
// is left as it is.
const RANGES = [[0xE000, 0xF000], [0xF000, 0xF800], [0xF800, 0xF900]];
const AGENT_SPAN = /^`\w+-[\w-]+`$/;
const MODEL_SPAN = /^`(?:haiku|sonnet|opus)(?:[ -]?\d(?:\.\d)?)?`$/i;
function mask(line) {
  const spans = new Map();
  const next = RANGES.map(([from]) => from);
  let full = false;
  const masked = line.replace(new RegExp(`${CODE}|[\\uE000-\\uF8FF]`, 'g'), m => {
    const range = MODEL_SPAN.test(m) ? 2 : AGENT_SPAN.test(m) ? 1 : 0;
    if (next[range] === RANGES[range][1]) {
      full = true;
      return m;
    }
    const c = String.fromCharCode(next[range]++);
    spans.set(c, m);
    return c;
  });
  return full ? null : [masked, s => s.replace(/[\uE000-\uF8FF]/g, c => spans.get(c) ?? c)];
}

function dropProcess(line, rules, removed) {
  const masking = mask(line);
  if (!masking) return line;
  const [masked, unmask] = masking;
  const note = (kind, s) => removed.push(`${kind}: ${unmask(s).replace(/\0/g, '').trim()}`);
  const tells = near => (near ? [PROCESS, MODEL] : [PROCESS]);
  const told = (s, near) => tells(near).some(rx => s.search(rx) >= 0);
  const untell = (s, near, log = true) => tells(near).reduce((out, rx) => out.replace(rx, m => {
    if (log) note('process', m);
    return GAP;
  }), s);
  // What a clause says once every tell is gone, the strippers' included.
  const left = (s, near) => rules.reduce((out, [, rx, to]) => (to ? out : out.replace(rx, GAP)), unmask(untell(s, near, false))).replace(/(`+)\0[\0 \t]*\1/g, '').replace(/\0/g, '');
  const fact = (s, near) => FACT.test(left(s, near));
  const cut = (s, kind, near = MODEL_NEAR.test(s)) => {
    if (!told(s, near)) return s;
    const [, body, end] = /^([\s\S]*?)([.!?]*)$/.exec(s);
    // No split falls inside a tell.
    const runs = tells(near).flatMap(rx => [...body.matchAll(rx)].map(m => [m.index, m.index + m[0].length]));
    const free = at => !runs.some(([a, b]) => a < at && at < b);
    // A clause's lead-ins are judged apart, so a fact that shares a sentence with process talk stays; an aside's only
    // when what follows holds a fact, since its commas more often list than lead in.
    let parts = [];
    const add = (text, at) => {
      for (let m; (m = leadIn(text)) && free(at + m[1].length) && (kind === 'sentence' || fact(text.slice(m[0].length), near));) {
        parts.push({ text: m[1], lead: true });
        text = text.slice(m[0].length);
        at += m[0].length;
      }
      parts.push({ text });
    };
    let from = 0;
    for (const m of body.matchAll(CLAUSE)) {
      if (!free(m.index) || !free(m.index + m[0].length)) continue;
      add(body.slice(from, m.index), from);
      from = m.index + m[0].length;
    }
    add(body.slice(from), from);
    if (!parts.some(p => told(p.text, near))) parts = [{ text: body }];
    const drop = parts.map(p => told(p.text, near) && (NARRATION.test(p.text) ? !HAS_CODE.test(left(p.text, near)) : !fact(p.text, near)));
    // A lead-in is kept alone only when it holds a fact, and what follows one that went only when it stands on its own or
    // holds one; otherwise either is a fragment of the process talk.
    // A lead-in that went between two kept parts, as in "The cap, from memory, is 5.", joins them.
    parts.forEach((p, i) => {
      if (p.lead && /[ \t]/.test(p.text) && !drop[i] && drop[i + 1] && parts[i + 1].lead && parts[i + 1].text.endsWith(',') && parts[i + 2] && !drop[i + 2]) p.text = p.text.replace(/,$/, '');
      else if (p.lead && drop[i] !== drop[i + 1] && (drop[i] ? LEANS.test(parts[i + 1].text) && !fact(parts[i + 1].text, near) : !fact(p.text, near))) drop[i] = drop[i + 1] = true;
    });
    if (drop.every(Boolean)) {
      note(`process ${kind}`, s);
      return GAP;
    }
    parts.forEach((p, i) => drop[i] && note(`process ${kind}`, p.text));
    // A clause that followed a dropped one loses the conjunction that tied it there, and when the last clause went, the
    // kept ones end on no separator.
    const out = parts.flatMap((p, i) => (drop[i] ? [] : [untell(drop[i - 1] ? p.text.replace(OPENER, '') : p.text, near)])).join(' ');
    const ended = drop.at(-1) ? out.replace(TRAIL, '') : out;
    return (drop[0] && kind === 'sentence' ? ended.replace(OPENING, w => w[0].toUpperCase() + w.slice(1)) : ended) + end;
  };
  // An aside is judged by the sentence around it, since it has none of its own.
  const prose = (text, near) => text
    .replace(/\([^()\n]*\)/g, (p, at, all) => {
      const inner = cut(p.slice(1, -1), 'aside', near ?? MODEL_NEAR.test(all.slice(0, at).split(SENTENCE_END).at(-1) + all.slice(at).split(SENTENCE_END)[0]));
      return inner === GAP ? GAP : `(${inner})`;
    })
    .split(SENTENCE_END)
    .map((s, i) => (i % 2 ? s : cut(s, 'sentence', near)))
    .join('');
  const [bullet] = BULLET.exec(masked);
  // A label that tells loses its tells, and goes when nothing else is left of it.
  let label = LABEL.exec(masked.slice(bullet.length))?.[0] ?? '';
  const rest = masked.slice(bullet.length + label.length);
  const relabel = told(label, MODEL_NEAR.test(label));
  if (relabel) {
    note('process label', label);
    label = untell(label, MODEL_NEAR.test(label), false);
    if (!/\p{L}/u.test(label)) label = '';
  }
  // A table row's cells are judged one by one, a model's name by the whole row; a row whose first cell went goes.
  const cells = rest.startsWith('|') && rest.split('|').map(c => c.replace(/^([ \t]*)(.*?)([ \t]*)$/, (_, a, t, z) => a + prose(t, MODEL_NEAR.test(rest)) + z));
  if (cells && cells[1]?.trim() === GAP) {
    note('process row', rest);
    return GAP;
  }
  const kept = cells ? cells.join('|') : prose(rest);
  if (kept === rest && !relabel) return line;
  return unmask(bullet + label + (relabel && !label ? kept.replace(OPENING, w => w[0].toUpperCase() + w.slice(1)) : kept));
}

// Where a comment opens in a fence's line, by the fence's language: a text or markdown fence is prose throughout, and in
// a fence of no known language a comment is a marker and a space after it, as a flag such as --vault or an #include
// has none.
const COMMENTS = [
  ['--', /^(?:lua|luau|sql|haskell|hs|elm|ada)$/],
  ['//', /^(?:js|jsx|mjs|cjs|ts|tsx|javascript|typescript|c|h|cpp|c\+\+|cc|cs|csharp|java|go|rust|rs|swift|kotlin|kt|scala|dart|php|jsonc|zig)$/],
  ['#', /^(?:sh|bash|zsh|fish|shell|console|python|py|ruby|rb|perl|pl|r|yaml|yml|toml|ini|conf|make|makefile|dockerfile|powershell|ps1|pwsh|elixir|ex|julia|jl)$/],
];
const PROSE = /^(?:text|txt|plain|plaintext|markdown|md)$/;
function commentAt(line, lang) {
  if (PROSE.test(lang)) return 0;
  const known = COMMENTS.filter(([, rx]) => rx.test(lang)).map(([mark]) => mark);
  const marks = known.length ? known : COMMENTS.map(([mark]) => `${mark} `);
  const start = /^[ \t]*/.exec(line)[0].length;
  if (marks.some(mark => line.startsWith(mark, start))) return 0;
  let quote = null;
  for (let i = start; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = null;
    } else if (`"'\``.includes(c)) quote = c;
    else if (/[ \t]/.test(line[i - 1]) && marks.some(mark => line.startsWith(mark, i))) return i;
  }
  return -1;
}

// Line by line: code in a fence keeps its sentences, and a rule that rewrites touches only its comments, where a vault
// is a word, and never its links, whose brackets code uses for its own ends. A prose line left with nothing to read
// goes, as does a label whose list went, and the blank lines around them close up.
function strip(text, rules = strippers()) {
  const removed = [];
  const sub = (s, [name, rx, to = GAP]) => s.replace(rx, (...m) => {
    removed.push(`${name}: ${m[0].replace(/\0/g, '')}`);
    return typeof to === 'function' ? to(...m) : to;
  });
  const apply = (s, lang) => {
    const out = rules.reduce((t, rule) => {
      if (!rule[2]) return sub(t, rule);
      if (lang === undefined) return outsideCode(t, u => sub(u, rule));
      const at = rule[0] === 'link' ? -1 : commentAt(t, lang);
      return at < 0 ? t : t.slice(0, at) + outsideCode(t.slice(at), u => sub(u, rule));
    }, s);
    return lang === undefined ? out.replace(EMPTIED, GAP).replace(EMPTIED, GAP) : out;
  };
  const alone = l => /\p{L}/u.test(l) && LEFTOVER.test(l.slice(BULLET.exec(l)[0].length));
  // A label, a heading or a line of bold text, which a list or a section below it can belong to.
  const label = l => /^[ \t]*#{1,6}[ \t]/.test(l) || (alone(l) && /(?::(?:\*\*|[*_])?|\*\*:|^[ \t]*\*\*[^*\n]+\*\*)[ \t]*$/.test(l));
  let fence = null;
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').map(line => {
    if (fence) {
      const { mark, lang } = fence;
      const f = CLOSE.exec(line);
      if (f && f[1][0] === mark[0] && f[1].length >= mark.length) fence = null;
      return closeGaps(apply(line, lang));
    }
    const f = FENCE.exec(line);
    if (f) {
      fence = { mark: f[1], lang: f[2].toLowerCase() };
      return line;
    }
    const out = closeGaps(outsideCode(apply(dropProcess(line, rules, removed)), t => t.replace(EMPTY_BRACKET, GAP).replace(EMPTY_BRACKET, GAP).replace(EMPTIED, GAP).replace(OPEN_BRACKET, '$1')).replace(KEY_SEPARATOR, '$1'));
    if (out === line) return out;
    // A label or bold text that was the whole line, asides and section marks apart, stays: a label whatever its aside
    // held, bold text only when what went was section marks.
    const bullet = BULLET.exec(line)[0].trimEnd();
    const residue = out.startsWith(bullet) ? out.slice(bullet.length) : out;
    const marks = (line.match(/\([^()\n]*\)/g) ?? []).every(a => /^\((?:section|item|§)/i.test(a));
    const kept = /\p{L}/u.test(residue) && alone(line.replace(/[ \t]*\([^()\n]*\)|§[ \t]?\d+/g, '')) && (marks || /(?::(?:\*\*|[*_])?|\*\*:)[ \t]*$/.test(residue));
    return LEFTOVER.test(residue) && !kept ? null : out;
  });
  lines.forEach((l, i) => {
    if (l === null || !label(l)) return;
    let j = i + 1;
    while (lines[j]?.trim() === '') j++;
    if (lines[j] !== null) return;
    while (lines[j] === null) j++;
    // A list or a code block that goes on after a blank line still has its label.
    let k = j;
    while (lines[k]?.trim() === '') k++;
    if (!lines[j]?.trim() && !/^[ \t]*(?:>[ \t]*)*(?:(?:[-*+]|\d+[.)])[ \t]|`{3}|~{3})/.test(lines[k] ?? '')) {
      removed.push(`label: ${l.trim()}`);
      lines[i] = null;
    }
  });
  const kept = [];
  let gone = false;
  for (const l of lines) {
    if (l === null) gone = true;
    else if (!(gone && !l.trim() && !kept.at(-1)?.trim())) {
      if (l.trim()) gone = false;
      kept.push(l);
    }
  }
  while (gone && kept.length && !kept.at(-1).trim()) kept.pop();
  return { text: kept.join('\n'), removed };
}

const gradeFiles = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^grade_[\w-]+\.jsonl$/.test(f)).sort() : []);

function blind(set, dir) {
  const problem = keyProblem(set);
  if (problem) throw new UsageError(problem);
  const ans = answers(dir);
  const runs = Object.keys(ans);
  if (!runs.length) throw new UsageError(`no answers in ${dir}`);
  const rand = rng(`vault-${set.name}`);
  const names = path.join(dir, 'names.json');
  const rules = strippers(readJson(names, {}) ?? {});
  const items = [];
  const key = {};
  const flags = {};
  for (const t of set.tasks) {
    const labels = Object.fromEntries(shuffle(runs, rand).map((r, i) => [`R${i + 1}`, r]));
    key[t.id] = labels;
    const responses = {};
    for (const [label, run] of Object.entries(labels)) {
      const { text, removed } = strip(ans[run][t.id] ?? '', rules);
      responses[label] = text;
      if (removed.length) (flags[t.id] ??= {})[label] = removed;
    }
    items.push({ id: t.id, category: t.category, points: t.points, prompt: t.prompt, answer_key: t.answer_key.map(itemText), ...(t.grader_notes ? { grader_notes: t.grader_notes } : {}), responses });
  }
  const graded = gradeFiles(dir);
  const same = (file, data) => JSON.stringify(readJson(path.join(dir, file), null)) === JSON.stringify(data);
  if (graded.length && !(same('_key.json', key) && same('blind.json', items))) {
    throw new UsageError(`${graded.join(', ')} grade the labels and responses the last blind gave, and blinding these runs changes them. Move the grade files away, or blind into a new --runs folder.`);
  }
  writeJson(path.join(dir, 'blind.json'), items);
  writeJson(path.join(dir, '_key.json'), key);
  writeJson(path.join(dir, '_flags.json'), flags);
  const flagged = Object.values(flags).reduce((s, f) => s + Object.keys(f).length, 0);
  return `${items.length} tasks, ${runs.length} runs blinded to ${dir}${flagged ? `; ${flagged} responses had words stripped, listed in _flags.json for a person to look over before grading` : ''}${fs.existsSync(names) ? '' : '; no names.json, so note keys of domains this vault lacks, one-word note keys and bare slugs were left in'}`;
}

// A task's score from one grader's items: the exact items graded by their regex, points x mean, less the outside
// penalty capped at 2, floored at -points.
function taskScore(task, items, outside, response) {
  const scored = task.answer_key.map((it, i) => {
    const rx = exactOf(it);
    return rx ? (rx.test(response) ? 1 : 0) : Number(items[i] ?? 0);
  });
  return { items: scored, score: round2(Math.max(-task.points, (task.points * mean(scored)) - Math.min(2, Math.max(0, Number(outside) || 0)))) };
}

function gradeRows(dir) {
  return gradeFiles(dir).map(f => fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter(l => l.trim()).map(l => JSON.parse(l)));
}

// Each run and task's grades, and the median task score of its graders.
function graded(set, { key, blind: blinded, graders }) {
  const tasks = new Map(set.tasks.map(t => [t.id, t]));
  const responses = new Map(blinded.map(b => [b.id, b.responses]));
  const per = new Map();
  for (const rows of graders) {
    for (const row of rows) {
      const task = tasks.get(row.task);
      const run = key[row.task]?.[row.label];
      if (!task || !run) continue;
      const k = `${run}\n${row.task}`;
      const entry = per.get(k) ?? { run, task: row.task, scores: [], items: [] };
      const s = taskScore(task, row.items ?? [], row.outside_penalty, responses.get(row.task)?.[row.label] ?? '');
      entry.scores.push(s.score);
      entry.items.push(s.items);
      per.set(k, entry);
    }
  }
  // A run and task no grader scored would count as 0 and pull its arm down unseen.
  const missing = set.tasks.flatMap(t => (key[t.id] ? Object.values(key[t.id]).filter(run => !per.has(`${run}\n${t.id}`)).map(run => `${run} ${t.id}`) : [`${t.id} (not blinded)`]));
  if (missing.length) throw new UsageError(`no grade for ${missing.sort().join(', ')}; grade them before the report.`);
  return { per, med: new Map([...per].map(([k, e]) => [k, median(e.scores)])) };
}

function summarize(set, { key, blind: blinded, graders, usage = {} }) {
  const tasks = new Map(set.tasks.map(t => [t.id, t]));
  const { per, med } = graded(set, { key, blind: blinded, graders });
  const runs = [...new Set([...per.values()].map(e => e.run))].sort();
  const arms = [...new Set(runs.map(r => r.replace(/_r\d+$/, '')))].sort();
  const total = set.tasks.reduce((s, t) => s + t.points, 0);
  const score = (run, id) => med.get(`${run}\n${id}`) ?? 0;
  const out = { total, graders: graders.length, arms: {} };
  for (const a of arms) {
    const ar = runs.filter(r => r.replace(/_r\d+$/, '') === a);
    const totals = ar.map(r => set.tasks.reduce((s, t) => s + score(r, t.id), 0));
    // An item counts as confidently wrong when the median of its graders' scores is -1.
    const wrong = ar.map(r => set.tasks.reduce((s, t) => {
      const e = per.get(`${r}\n${t.id}`);
      return e ? s + t.answer_key.filter((_, i) => median(e.items.map(x => x[i])) === -1).length : s;
    }, 0));
    const byTask = set.tasks.map(t => ({ category: t.category ?? 'none', score: mean(ar.map(r => score(r, t.id))), points: t.points }));
    const categories = Object.create(null);
    for (const t of byTask) {
      const c = (categories[t.category] ??= { score: 0, points: 0 });
      c.score += t.score;
      c.points += t.points;
    }
    const u = ar.map(r => usage[r] ?? {});
    out.arms[a] = {
      runs: ar.length,
      mean: mean(totals),
      spread: ar.length > 1 ? spread(totals) : 0,
      ci: bootCi(byTask),
      accuracy: total ? mean(totals) / total : 0,
      wrongItems: mean(wrong),
      categories,
      seconds: mean(u.map(x => x.seconds ?? 0)),
      tokens: mean(u.map(x => x.tokens ?? 0)),
    };
  }
  const diffs = [];
  for (const e of per.values()) {
    const pts = tasks.get(e.task).points;
    for (let i = 0; i < e.scores.length; i++) for (let j = i + 1; j < e.scores.length; j++) diffs.push(Math.abs(e.scores[i] - e.scores[j]) / pts);
  }
  out.agreement = diffs.length ? mean(diffs) : null;
  return out;
}

const pct = x => `${(x * 100).toFixed(1)}%`;

function reportText(set, s) {
  const arms = Object.keys(s.arms);
  const lines = [
    `# Benchmark ${set.name}`, '',
    `${set.tasks.length} tasks, ${s.total} points, ${s.graders} graders. Each run and task scores the median of its graders, recomputed from their items.`, '',
    '| Arm | Mean score | 95% CI (tasks bootstrap) | Accuracy | -1 items / run | Runs | Time / run | Tokens / run |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    ...arms.map(a => {
      const r = s.arms[a];
      return `| ${a} | ${r.mean.toFixed(1)} / ${s.total} (±${r.spread.toFixed(1)}) | ${(r.ci[0] * 100).toFixed(0)}-${(r.ci[1] * 100).toFixed(0)}% | ${pct(r.accuracy)} | ${r.wrongItems.toFixed(1)} | ${r.runs} | ${r.seconds.toFixed(0)} s | ${(r.tokens / 1000).toFixed(0)}k |`;
    }),
    '',
    `| Category | ${arms.join(' | ')} |`,
    `|---|${'---:|'.repeat(arms.length)}`,
  ];
  const cats = [...new Set(arms.flatMap(a => Object.keys(s.arms[a].categories)))].sort();
  for (const c of cats) lines.push(`| ${c} | ${arms.map(a => {
    const x = s.arms[a].categories[c];
    return x ? `${x.score.toFixed(1)}/${x.points}` : '-';
  }).join(' | ')} |`);
  if (s.agreement !== null) lines.push('', `Grader agreement: graders differ by ${pct(s.agreement)} of task points on average (lower is better).`);
  return lines.join('\n');
}

function report(set, dir) {
  const key = readJson(path.join(dir, '_key.json'), null);
  const blinded = readJson(path.join(dir, 'blind.json'), null);
  if (!key || !blinded) throw new UsageError(`run blind first: no _key.json or blind.json in ${dir}`);
  const problem = keyProblem(set);
  if (problem) throw new UsageError(problem);
  const graders = gradeRows(dir);
  if (!graders.length) throw new UsageError(`no grade_<grader>.jsonl in ${dir}`);
  const text = reportText(set, summarize(set, { key, blind: blinded, graders, usage: readJson(path.join(dir, 'usage.json'), {}) }));
  writeText(path.join(dir, 'report.md'), `${text}\n`);
  return text;
}

// The held-out score of one climb try, from a graded runs folder that bench/run.mjs score fills: the try's answers as
// arm on, the baseline's cached answers as base and the plugin-off arm's as off, graded together so a grader's drift
// hits all three alike. The score is the lower bound of the paired interval on each task's share, on less base; the
// baseline scored against itself is 0. Lift, on less off, is a metric.
function scoreAnswer(set, dir) {
  const key = readJson(path.join(dir, '_key.json'), null);
  const blinded = readJson(path.join(dir, 'blind.json'), null);
  if (!key || !blinded) return { valid: false, reason: `no _key.json or blind.json in ${dir}` };
  const problem = keyProblem(set);
  if (problem) return { valid: false, reason: problem };
  const graders = gradeRows(dir);
  if (!graders.length) return { valid: false, reason: `no grade_<grader>.jsonl in ${dir}` };
  let g;
  try { g = graded(set, { key, blind: blinded, graders }); } catch (e) {
    if (e instanceof UsageError) return { valid: false, reason: e.message };
    throw e;
  }
  const runs = Object.values(key[set.tasks[0].id] ?? {});
  const armRuns = arm => runs.filter(r => r.replace(/_r\d+$/, '') === arm);
  const absent = ['on', 'base', 'off'].filter(a => !armRuns(a).length);
  if (absent.length) return { valid: false, reason: `no ${absent.join(' or ')} runs in ${dir}` };
  const share = (arm, t) => mean(armRuns(arm).map(r => g.med.get(`${r}\n${t.id}`) ?? 0)) / t.points;
  const pairs = (a, b) => set.tasks.map(t => ({ points: t.points, d: share(a, t) - share(b, t), category: t.category ?? 'none' }));
  const gain = pairedBound(pairs('on', 'base'));
  const lift = pairs('on', 'off');
  const weighted = xs => xs.reduce((s, r) => s + r.points * r.d, 0) / (xs.reduce((s, r) => s + r.points, 0) || 1);
  const categories = [...new Set(lift.map(r => r.category))].sort();
  const wrong = armRuns('on').map(r => set.tasks.reduce((s, t) => {
    const e = g.per.get(`${r}\n${t.id}`);
    return e ? s + t.answer_key.filter((_, i) => median(e.items.map(x => x[i])) === -1).length : s;
  }, 0));
  const usage = readJson(path.join(dir, 'usage.json'), {}) ?? {};
  const used = f => mean(armRuns('on').map(r => usage[r]?.[f] ?? 0));
  const round3 = x => Math.round(x * 1000) / 1000;
  return {
    valid: true,
    score: round3(gain.lo),
    metrics: {
      tasks: set.tasks.length,
      runs: armRuns('on').length,
      gain: round3(gain.mean),
      gain_hi: round3(gain.hi),
      lift: round3(weighted(lift)),
      base_lift: round3(weighted(pairs('base', 'off'))),
      ...Object.fromEntries(categories.map(c => [`lift_${c}`, round3(weighted(lift.filter(r => r.category === c)))])),
      wrong_items: round2(mean(wrong)),
      seconds: Math.round(used('seconds')),
      tokens: Math.round(used('tokens')),
      cost: round2(used('cost')),
    },
  };
}

// The share of tasks whose top results hold text matching every exact item of their key: what search alone finds,
// with no model. --shuffle-keys scores each task's keys against the results of the task half the set away, to measure
// chance matches: a set lists tasks on one subject together, so the next task's results often hold the same terms.
function scoreFind(set, { limit = 3, shuffleKeys = false } = {}) {
  const problem = keyProblem(set);
  if (problem) return { valid: false, reason: problem };
  const tasks = set.tasks.filter(t => t.answer_key.some(exactOf));
  if (!tasks.length) return { valid: false, reason: 'no task has an exact item' };
  const rank = ranker();
  const found = tasks.map(t => rank(t.prompt).hits.slice(0, limit));
  const rows = tasks.map((t, i) => {
    const hits = found[shuffleKeys ? (i + Math.max(1, Math.floor(tasks.length / 2))) % tasks.length : i];
    const text = hits.map(h => h.body).join('\n');
    const hit = t.answer_key.map(exactOf).filter(Boolean).every(rx => rx.test(text));
    return { id: t.id, category: t.category ?? 'none', hit, notes: hits.map(h => h.key), tokens: hits.reduce((s, h) => s + Buffer.byteLength(h.body) / 4, 0) };
  });
  const categories = Object.create(null);
  for (const r of rows) {
    const c = (categories[r.category] ??= { tasks: 0, hits: 0 });
    c.tasks++;
    c.hits += r.hit ? 1 : 0;
  }
  return {
    valid: true,
    score: round2(rows.filter(r => r.hit).length / rows.length),
    metrics: {
      tasks: rows.length,
      tokens: Math.round(mean(rows.map(r => r.tokens))),
      ...Object.fromEntries(Object.entries(categories).map(([c, x]) => [`find_${c}`, round2(x.hits / x.tasks)])),
    },
    rows,
  };
}

const OPTIONS = {
  runs: { type: 'string' }, level: { type: 'string' }, limit: { type: 'string' }, split: { type: 'string' }, seed: { type: 'string' }, holdout: { type: 'string' },
  confirm: { type: 'string' }, 'shuffle-keys': { type: 'boolean' }, verbose: { type: 'boolean' }, help: { type: 'boolean' },
};
const share = (name, given, fallback) => {
  const x = given === undefined ? fallback : Number(given);
  if (!(x >= 0 && x < 1)) throw new UsageError(`--${name} is a share of the tasks, from 0 up to 1.`);
  return x;
};

function main(argv) {
  let args;
  try { args = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true }); } catch { throw new UsageError(USAGE); }
  const { values, positionals: [cmd, setArg, ...rest] } = args;
  if (values.help) return USAGE;
  if (!setArg || rest.length) throw new UsageError(USAGE);
  if (values.split !== undefined && !(cmd === 'score' && SPLITS.includes(values.split))) throw new UsageError(`--split is for score, and one of ${SPLITS.join(', ')}.`);
  const set = loadSet(setArg, values.split);
  if (cmd === 'blind') return blind(set, runsDir(set, values));
  if (cmd === 'report') return report(set, runsDir(set, values));
  if (cmd === 'split') {
    const seed = values.seed === undefined ? 7 : Number(values.seed);
    if (!Number.isInteger(seed)) throw new UsageError('--seed is a whole number.');
    const holdout = share('holdout', values.holdout, 1 / 3);
    const confirm = share('confirm', values.confirm, 1 / 3);
    if (holdout + confirm >= 1) throw new UsageError('--holdout and --confirm leave no tasks to search.');
    return split(set, { seed, holdout, confirm });
  }
  if (cmd === 'score' && values.level === 'answer') {
    if (!values.runs) throw new UsageError('--level answer scores a graded runs folder, which --runs names; bench/run.mjs score fills one.');
    return JSON.stringify(scoreAnswer(set, path.resolve(values.runs)));
  }
  if (cmd === 'score') {
    if (values.level !== 'find') throw new UsageError(`${USAGE}\n--level is find or answer.`);
    const limit = values.limit === undefined ? 3 : Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1) throw new UsageError('--limit is a whole number above 0.');
    const { rows, ...result } = scoreFind(set, { limit, shuffleKeys: values['shuffle-keys'] });
    // Run from the wrong checkout, the find level searches a wiki without the set's notes and scores a quiet 0.
    if (rows?.length && rows.every(r => !r.notes.length)) console.error(`search found no note for any task in ${vaultPath('wiki')}; the find level searches the wiki beside the tools/ it runs from, which bench/run.mjs --vault sets.`);
    const detail = values.verbose && rows ? rows.map(r => `${r.hit ? 'hit ' : 'miss'} ${r.id} ${r.notes.join(', ')}`) : [];
    return [...detail, JSON.stringify(result)].join('\n');
  }
  throw new UsageError(USAGE);
}

try {
  console.log(main(process.argv.slice(2)));
} catch (e) {
  console.error(e instanceof UsageError ? e.message : e.stack);
  process.exitCode = e instanceof UsageError ? 2 : 1;
}
