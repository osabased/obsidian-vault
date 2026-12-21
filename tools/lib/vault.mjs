import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { armDeadline, markPhase, phases } from './deadline.mjs';
import { globToRegExp, validGlob } from './glob.mjs';

function findRoot() {
  const configured = process.env.OBSIDIAN_VAULT_ROOT;
  if (configured !== undefined) {
    if (!path.isAbsolute(configured) || !fs.statSync(path.join(configured, 'vault.config.json'), { throwIfNoEntry: false })?.isFile())
      throw new Error('Invalid OBSIDIAN_VAULT_ROOT');
    return path.resolve(configured);
  }
  const home = path.resolve(import.meta.dirname, '..', '..');
  for (let dir = home; ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'vault.config.json'))) return dir;
    if (path.dirname(dir) === dir) return home;
  }
}
export const ROOT = findRoot();
export const vaultPath = (...xs) => path.join(ROOT, ...xs);
// The tools/ this code runs from, so a script a hook names is from the same commit as the hook.
export const toolsPath = (...xs) => path.join(import.meta.dirname, '..', ...xs);
// A command a message tells an agent to run: the script by its full path, so it runs from the project the agent works in, and any
// argument with a space quoted, so a vault folder with one still runs.
const shellWord = x => (/\s/.test(x) ? `"${x}"` : x);
export const toolCommand = (script, ...args) => ['node', `"${toPosix(toolsPath(script))}"`, ...args.map(shellWord)].join(' ');

export const DEFAULTS = {
  delivery: { maxRulesPerEdit: 3, maxRuleChars: 300, maxKnowledgeRuleChars: 600, maxBlockChars: 1200, maxPromptExcerpts: 3, maxPages: 3, promptExcerpts: 0, lookupExcerpts: 24000, lookupSeed: false, maxContextChars: 8000, activeMaxLines: 60, activeMaxBytes: 4096, settleSeconds: 60, tidyMaxMarkers: 2000 },
  knowledge: { staleAfterDays: 180, movedOn: 'major' },
  refresh: { timeoutSeconds: 20, maxBytes: 5_000_000 },
  docSets: { manifests: ['llms.txt'] },
  lint: { remindAfterDays: 14, remindAfterNotes: 10, upkeep: true },
  picks: { maxSheetBytes: 3_000_000 },
  reach: { markerDepth: 3 },
  namespaces: {},
  editTools: {},
  privacy: { allow: [] },
  compile: { maxBytes: 16_384 },
  queue: { sweepAfterHours: 12 },
  pages: { maxOfferChars: 4000, entityAfterRules: 3, rollupAfterRules: 3, unusedAfterDays: 30 },
  // Empty means ~/.vault-bench (lib/bench.mjs).
  bench: { privateDir: '' },
  catalog: { file: 'catalog/ref.jsonl' },
  // The model whose known_by mark lets upkeep leave a page be.
  recheck: { model: 'claude-opus-5-5' },
};
// domains holds one setting of its own beside the domains it maps.
export const DOMAIN_SETTINGS = { suggestAfterProjects: 2 };
export const domainEntries = ds => Object.entries(ds && typeof ds === 'object' && !Array.isArray(ds) ? ds : {}).filter(([d]) => !Object.hasOwn(DOMAIN_SETTINGS, d));

const strings = xs => (Array.isArray(xs) ? xs.filter(x => typeof x === 'string' && x.trim()) : []);

// vault.config.json ships with the repo, which may be public, and every machine shares it. vault.local.json is untracked:
// the user's own settings (their domains, proposals mode and privacy allow ids) and this machine's (paths, quiet).
export const SHARED_CONFIG = 'vault.config.json';
export const LOCAL_CONFIG = 'vault.local.json';
export const isMap = x => x !== null && typeof x === 'object' && !Array.isArray(x);
// Objects merge key by key; any other value the second gives replaces the first's. Only own keys count, so a domain
// named like an inherited member, such as constructor, isn't replaced by it.
const own = (x, k) => (Object.hasOwn(x, k) ? x[k] : undefined);
const merge = (a, b) => (!isMap(a) || !isMap(b) ? (b === undefined ? a : b)
  : Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, merge(own(a, k), own(b, k))])));

// The config as its files give it, before defaults, with vault.local.json winning. A local file, or a local domains, that
// isn't a JSON object gives nothing, and lint reports it. fileOf names the file that gives the value at keys, for a
// message about it: vault.local.json when it holds them all, else vault.config.json.
export function configView() {
  const shared = readJson(vaultPath(SHARED_CONFIG), {});
  const mine = readJsonSafe(vaultPath(LOCAL_CONFIG));
  const local = isMap(mine) ? { ...mine } : {};
  if (Object.hasOwn(local, 'domains') && !isMap(local.domains)) delete local.domains;
  const fileOf = (...keys) => {
    let x = local;
    for (const k of keys) {
      if (!isMap(x) || !Object.hasOwn(x, k)) return SHARED_CONFIG;
      x = x[k];
    }
    return keys.length ? LOCAL_CONFIG : SHARED_CONFIG;
  };
  const sharedFile = isMap(shared) ? shared : {};
  return { shared: sharedFile, local, merged: merge(sharedFile, local), fileOf };
}

// A local entry with only paths places a domain declared elsewhere on this machine, so a misspelt name there is an error
// lint reports rather than a new domain.
export function declaredDomains({ shared, local, merged }) {
  const holds = (file, d) => isMap(file.domains) && Object.hasOwn(file.domains, d);
  return domainEntries(merged.domains).filter(([d]) => holds(shared, d) || (holds(local, d) && isMap(local.domains[d]) && Object.keys(local.domains[d]).some(k => k !== 'paths')));
}

export const aboveZero = (x, whole = false) => typeof x === 'number' && (whole ? Number.isInteger(x) : Number.isFinite(x)) && x > 0;
export const POSITIVE = [['queue', 'sweepAfterHours', false], ['pages', 'maxOfferChars', true], ['pages', 'entityAfterRules', true], ['pages', 'rollupAfterRules', true], ['pages', 'unusedAfterDays', true]];

// Paths differ per machine, so only vault.local.json's count.
let loaded;
export function config() {
  if (!loaded) {
    const view = configView();
    const { merged: c, local: mine } = view;
    const domains = Object.fromEntries(declaredDomains(view).map(([d, x]) => [d, { ...x, paths: strings(mine.domains?.[d]?.paths) }]));
    const extractors = Array.isArray(c.extractors) ? c.extractors : [];
    // The agents whose tool names lint checks, in the order a script looks for its own session, each a folder in tools/adapters/.
    const agents = Array.isArray(c.agents) ? c.agents : ['claude-code'];
    const autonomy = resolveAutonomy(view, Object.keys(domains));
    for (const d of Object.keys(domains)) domains[d].autonomy = autonomy.domains[d];
    loaded = { domains, extractors, agents, rules: c.rules === true, paused: c.paused === true, autonomy: autonomy.top, quiet: strings(mine.quiet).filter(g => validGlob(g)), ...Object.fromEntries(Object.entries(DEFAULTS).map(([k, d]) => [k, { ...d, ...c[k] }])) };
    // Lint reports these; until the user fixes one, its default keeps the sweep off live sessions and the page cap on.
    for (const [k, f, whole] of POSITIVE) if (!aboveZero(loaded[k][f], whole)) loaded[k][f] = DEFAULTS[k][f];
    if (loaded.knowledge.movedOn !== 'major') loaded.knowledge.movedOn = DEFAULTS.knowledge.movedOn;
    const suggest = c.domains?.suggestAfterProjects;
    loaded.suggestAfterProjects = aboveZero(suggest, true) ? suggest : DOMAIN_SETTINGS.suggestAfterProjects;
  }
  return loaded;
}

// For a script that writes the config and then builds from it in the same process.
export const reloadConfig = () => { loaded = undefined; };

// Git Bash hands out /c/Users/... paths; Node on Windows needs c:/Users/... The \\?\ and \\.\ prefixes only lift the
// length limit, so they come off before paths are compared.
const native = p => (process.platform === 'win32'
  ? String(p).replace(/\\/g, '/').replace(/^\/\/[?.]\/UNC\//i, '//').replace(/^\/\/[?.]\/(?=[a-z]:)/i, '').replace(/^\/([a-z])(?=\/|$)/i, '$1:')
  : String(p));

export function toPosix(p, base = process.cwd()) {
  const s = path.resolve(native(base), native(p)).replace(/\\/g, '/');
  return /^[a-z]:\/$/i.test(s) ? s : s.replace(/\/+$/, '');
}

// Hooks get one folder spelled in more than one case, so paths are compared folded.
export const pathKey = (p, base) => toPosix(p, base).toLowerCase();

export function inside(root, p, base) {
  const target = toPosix(p, base);
  const r = pathKey(root);
  const lower = target.toLowerCase();
  if (lower === r) return '';
  const prefix = r.endsWith('/') ? r : `${r}/`;
  return lower.startsWith(prefix) ? target.slice(prefix.length) : null;
}

export const stripWorktree = rel => rel.replace(/^\.claude\/worktrees\/[^/]+(?:\/|$)/i, '');
// The hooks run from the main vault's .live/, so a file in a worktree of the vault is taken as the same file in it.
export const vaultRel = (p, base) => {
  const rel = inside(ROOT, p, base);
  return rel === null ? null : stripWorktree(rel);
};
// A session outside the vault passes full paths.
export const fromRoot = ref => (path.isAbsolute(ref) && vaultRel(ref)) || ref;

// The vault's notes and sources are the user's taste, and the rest are written by the tools or kept for this machine,
// so no rule covers them, and the edit guard decides what may change.
const VAULT_OWN = /^(?:wiki|raw|derived|\.state|\.live|\.sources)(?:\/|$)|^(?:active\.md|index\.md|decisions\.md|queue\.md|changes\.md|log\.md|vault\.local\.json)$/i;
export const vaultOwn = rel => typeof rel === 'string' && VAULT_OWN.test(rel);

const caseFolds = process.platform === 'win32' || process.platform === 'darwin';
const fold = name => (caseFolds ? name.toLowerCase() : name);
export const foldCase = fold;

// A marker is a file name, so one with a folder in it, or . or .., which name folders, never matches.
export const isMarkerName = m => typeof m === 'string' && Boolean(m.trim()) && !/[\\/]/.test(m) && !/^\.+$/.test(m.trim());
const markersOf = d => strings(config().domains[d]?.markers).filter(isMarkerName);

// Each marker file name with the domains it puts a folder in.
export function markerDomains() {
  const by = new Map();
  for (const d of Object.keys(config().domains)) {
    for (const m of markersOf(d)) by.set(fold(m), [...(by.get(fold(m)) ?? []), d]);
  }
  return by;
}

// A marker is a file, or a link to one.
export const isFileAt = p => { try { return fs.statSync(p, { throwIfNoEntry: false })?.isFile() ?? false; } catch { return false; } };

// A worktree checks out the same project, so its project root is the main checkout.
export const mainCheckout = dir => dir.replace(/[\\/]\.claude[\\/]worktrees[\\/][^\\/]+(?=[\\/]|$)/i, '');

// The nearest folder at or above p that holds a marker, with every domain whose marker it holds. p may be a file the
// edit is about to create, and a file path never holds a marker, so the walk can start at p itself.
function markedAbove(p, by) {
  if (!by.size) return [];
  for (let dir = p; ; dir = path.dirname(dir)) {
    const doms = [...by].filter(([m]) => isFileAt(path.join(dir, m))).flatMap(([, ds]) => ds);
    if (doms.length) return [...new Set(doms)].map(domain => ({ domain, root: mainCheckout(dir) }));
    if (path.dirname(dir) === dir) return [];
  }
}

// A folder's domains, each with its project root: the nearest marker folder at or above it, and every domain with a
// path that holds it. Global applies everywhere, so callers add it.
export function domainsFor(p, base) {
  if (!p) return [];
  const target = toPosix(p, base);
  const hits = markedAbove(target, markerDomains());
  for (const [domain, d] of Object.entries(config().domains)) {
    for (const project of d.paths) if (inside(project, target) !== null) hits.push({ domain, root: toPosix(project) });
  }
  const withRel = hits.map(h => ({ ...h, rel: stripWorktree(inside(h.root, target)) }));
  withRel.sort((a, b) => b.root.length - a.root.length);
  return withRel.filter((h, i) => withRel.findIndex(x => x.domain === h.domain) === i);
}

// Plain folder entries only: a dependency folder a project ignores is listed as one, and a pattern needs a matcher.
function ignoredFolders(dir) {
  let text = '';
  try { text = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'); } catch {}
  const names = new Set();
  const paths = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^[#!]/.test(line) || /[*?[\\]/.test(line)) continue;
    const entry = line.replace(/\/+$/, '');
    if (!entry) continue;
    if (entry.replace(/^\//, '').includes('/') || entry.startsWith('/')) paths.add(fold(entry.replace(/^\//, '')));
    else names.add(fold(entry));
  }
  return { names, paths };
}

const SCAN_FOLDERS = 2000;

// Markers in the folders below cwd, down to reach.markerDepth, so a session at a monorepo root hears each package's
// domains. Dot-folders and the folders cwd's .gitignore lists are skipped, and the scan stops after SCAN_FOLDERS
// folders, so a huge tree can't slow session start.
function markedBelow(cwd) {
  const by = markerDomains();
  const depth = Number(config().reach.markerDepth) || 0;
  if (!cwd || !by.size || depth < 1) return [];
  const root = toPosix(cwd);
  const ignored = ignoredFolders(root);
  const hits = [];
  let queue = [{ dir: root, rel: '', level: 0 }];
  let seen = 0;
  while (queue.length && seen < SCAN_FOLDERS) {
    const next = [];
    for (const { dir, rel, level } of queue) {
      if (seen++ >= SCAN_FOLDERS) break;
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch {}
      if (level > 0) {
        const doms = entries.filter(e => e.isFile() || (e.isSymbolicLink() && isFileAt(`${dir}/${e.name}`))).flatMap(e => by.get(fold(e.name)) ?? []);
        for (const domain of new Set(doms)) hits.push({ domain, root: mainCheckout(dir) });
      }
      if (level >= depth) continue;
      for (const e of entries) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (!e.isDirectory() || e.name.startsWith('.') || ignored.names.has(fold(e.name)) || ignored.paths.has(fold(r))) continue;
        // The vault holds copies of other projects, whose markers put a session above it in no domain.
        if (inVaultFolder(`${dir}/${e.name}`)) continue;
        next.push({ dir: `${dir}/${e.name}`, rel: r, level: level + 1 });
      }
    }
    queue = next;
  }
  return hits;
}

// A session's domains with every project root each has: its folder's, and those of the markers below it. The vault
// folder holds copies of other projects under raw/refs/, whose markers put the session in no domain.
export function sessionReach(cwd) {
  const hits = [...domainsFor(cwd), ...(inVaultFolder(cwd) ? [] : markedBelow(cwd))];
  const keys = hits.map(h => `${h.domain}|${fold(toPosix(h.root))}`);
  return hits.filter((h, i) => keys.indexOf(keys[i]) === i);
}

export const inVaultFolder = cwd => Boolean(cwd) && vaultRel(cwd) !== null;

// Folders the user keeps quiet, such as an app's scratch folders, are globs over absolute paths in vault.local.json. A
// glob lint finds broken is left out. A POSIX path's leading slash comes off both sides, as normGlob takes it off the glob.
export function isQuiet(cwd) {
  if (!cwd) return false;
  const p = toPosix(cwd).replace(/^\//, '');
  return config().quiet.some(g => globToRegExp(g).test(p));
}

// A vault-only domain holds pages only, which sessions read from the vault folder. It is set on the domain rather than
// read from missing paths, so it doesn't change with the folders a machine has.
export const isVaultOnly = d => d !== 'global' && config().domains[d]?.vaultOnly === true;
export const everywhereDomains = () => Object.keys(config().domains).filter(d => config().domains[d].everywhere === true && !isVaultOnly(d));

// Rules are opt-in per vault: until "rules": true, no rule is delivered or proposed and the vault holds pages only.
export const rulesOn = () => config().rules;
export const isPaused = () => config().paused;
export const RULES_OFF = 'Rules are off in this vault, so write what is worth keeping on a page instead. The user turns rules on with /vault rules on.';

export const PROPOSAL_MODES = ['corrections', 'ask', 'off'];
export const CAPTURES = ['auto', 'manual'];
export const CAPABILITIES = ['rules', 'rule-changes', 'pages', 'domains', 'upkeep'];
// The proposals values from before autonomy. ask kept the user's click on rules, their changes and domains, and pages
// were written freely, so it asks first for just those.
export const ALIASES = {
  corrections: { capture: 'auto', askFirst: [] },
  ask: { capture: 'auto', askFirst: ['rules', 'rule-changes', 'domains'] },
  off: { capture: 'manual', askFirst: [] },
};
const ASK_ALL = { askFirst: CAPABILITIES };
const DEFAULT_AUTONOMY = ALIASES.corrections;

// The problem with an autonomy value, or null. lint reports it.
export function autonomyProblem(x) {
  if (!isMap(x)) return 'it must be an object with capture and askFirst';
  const unknown = Object.keys(x).find(k => !['capture', 'askFirst'].includes(k));
  if (unknown) return `${unknown} isn't one of its keys, capture and askFirst`;
  if (x.capture !== undefined && !CAPTURES.includes(x.capture)) return `capture is ${JSON.stringify(x.capture)}; it must be auto or manual`;
  if (x.askFirst !== undefined && !(Array.isArray(x.askFirst) && x.askFirst.every(c => CAPABILITIES.includes(c)))) {
    return `askFirst is ${JSON.stringify(x.askFirst)}; it must be a list of ${CAPABILITIES.join(', ')}`;
  }
  return null;
}

// What one file sets at one level, the top or a domain's entry: its autonomy, else its proposals read as autonomy. A
// value lint reports asks first for everything and keeps the capture it would have replaced, so a typo keeps the user's
// say over each change.
function levelAutonomy(level) {
  if (!isMap(level)) return {};
  if (Object.hasOwn(level, 'autonomy')) return autonomyProblem(level.autonomy) ? ASK_ALL : level.autonomy;
  if (Object.hasOwn(level, 'proposals')) return Object.hasOwn(ALIASES, level.proposals) ? ALIASES[level.proposals] : ASK_ALL;
  return {};
}

// vault.local.json wins over vault.config.json key by key, and a domain's entry over the top level, so each file is read
// on its own: a proposals value the user set locally still wins over an autonomy the vault ships.
function resolveAutonomy({ shared, local }, names) {
  const at = (file, d) => (d === null ? file : isMap(file.domains) ? file.domains[d] : undefined);
  const top = { ...DEFAULT_AUTONOMY, ...levelAutonomy(shared), ...levelAutonomy(local) };
  return {
    top,
    domains: Object.fromEntries(names.map(d => [d, { ...top, ...levelAutonomy(at(shared, d)), ...levelAutonomy(at(local, d)) }])),
  };
}

// global has no entry under domains, so it takes the top-level setting.
export const autonomyOf = d => (d === 'global' ? config().autonomy : config().domains[d]?.autonomy ?? config().autonomy);
export const asksFirst = (d, capability) => autonomyOf(d).askFirst.includes(capability);
// askFirst naming upkeep holds every subagent's change for the user, the upkeep run's among them, since the two can't
// be told apart.
export const holdsSubagents = d => asksFirst(d, 'upkeep');
// A change writes without the user's click when capture is auto and askFirst doesn't name its capability, nor, for a
// subagent's, upkeep.
export const writesAtOnce = (d, capability, { subagent = false } = {}) =>
  capability !== null && autonomyOf(d).capture === 'auto' && !asksFirst(d, capability) && !(subagent && holdsSubagents(d));
// Under capture manual the vault grows only where the user goes through each change, /ingest and /lint in the vault
// folder, or by their own hand in Obsidian.
export const isManual = d => autonomyOf(d).capture === 'manual';
export const capturesFrom = (d, folder) => inVaultFolder(folder) || !isManual(d);
export const manualNote = d => `capture is manual ${d ? `for ${d}` : 'in this vault'}: the vault grows only through /ingest in the vault folder and the user's own edits in Obsidian, so this session leaves it as it is.`;

// How agents propose rules for the domain, as the proposals modes named it: off when capture is manual, ask when rules
// ask first, else corrections.
export function proposalMode(d) {
  const a = autonomyOf(d);
  return a.capture === 'manual' ? 'off' : a.askFirst.includes('rules') ? 'ask' : 'corrections';
}

// A session in the vault folder proposes to every domain, and capture manual offers each change there, since /ingest and
// /lint go through each item with the user, so off reads as ask.
export function domainsByMode(domains, { vaultFolder = false } = {}) {
  const byMode = new Map();
  for (const d of vaultFolder ? ['global', ...Object.keys(config().domains)] : domains) {
    const own = proposalMode(d);
    const mode = vaultFolder && own === 'off' ? 'ask' : own;
    byMode.set(mode, [...(byMode.get(mode) ?? []), d]);
  }
  return byMode;
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    if (e.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw e;
  }
}

export function readJsonSafe(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

export async function readJsonSafeAsync(file) {
  try { return JSON.parse((await fs.promises.readFile(file, 'utf8')).replace(/^\uFEFF/, '')); } catch { return null; }
}

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Windows refuses a rename while another process (Obsidian, antivirus) briefly holds the file.
function retry(fn) {
  for (let i = 0; ; i++) {
    try { return fn(); } catch (e) {
      if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      sleep(50);
    }
  }
}

// The text each file had before fn first wrote, moved or removed it, null for one that wasn't there, so a change can be
// journaled and undone. A call inside another records nothing of its own: the outer one holds every file.
let recording = null;
const noteBefore = file => {
  const at = path.resolve(file);
  if (!recording || recording.has(at)) return;
  let text = null;
  try { text = fs.readFileSync(at, 'utf8'); } catch {}
  recording.set(at, text);
};
export function recordWrites(fn) {
  if (recording) return { out: fn(), before: new Map() };
  recording = new Map();
  try {
    const out = fn();
    return { out, before: recording };
  } catch (e) {
    // What was written before the throw stays written, so the caller can still journal it.
    if (e && typeof e === 'object') e.before ??= recording;
    throw e;
  } finally {
    recording = null;
  }
}

// The notes the search index should look at again, as "<ms>\t<rel>" lines, for when no index watcher is running. A
// mark is a hint, so a write that fails is ignored.
export const PENDING_FILE = () => path.join(ROOT, '.state', 'index', 'pending');
const WIKI_NOTE = /^wiki\/.+\.md$/i;
const relOf = file => path.relative(ROOT, file).split(path.sep).join('/');
export function markPending(rel) {
  if (process.env.VAULT_INDEX === '0' || !WIKI_NOTE.test(rel)) return;
  try {
    fs.mkdirSync(path.dirname(PENDING_FILE()), { recursive: true });
    fs.appendFileSync(PENDING_FILE(), `${Date.now()}\t${rel}\n`);
  } catch {}
}

// What a vault tool last left each note at, its mtime and size, or, when it moved or deleted the note, null for both
// and when, so the note cache tells a note a tool wrote from one a shell command or an editor saved. A file per note,
// rewritten by each write, so no two writers lose each other's mark.
const wroteMark = rel => path.join(ROOT, '.state', 'wrote', shortHash(rel.toLowerCase()));
function markWrote(file) {
  const rel = relOf(file);
  if (!WIKI_NOTE.test(rel)) return;
  try {
    const st = fs.statSync(file, { throwIfNoEntry: false });
    fs.mkdirSync(path.dirname(wroteMark(rel)), { recursive: true });
    fs.writeFileSync(wroteMark(rel), JSON.stringify(st ? { m: st.mtimeMs, s: st.size } : { m: null, s: null, at: Date.now() }));
  } catch {}
}
export const toolWrite = rel => readJsonSafe(wroteMark(rel));

// A note's entry the note cache replaced or dropped, kept until a turn's end records the save that changed it; named
// so they sort by when.
const REPLACED = () => path.join(ROOT, '.state', 'replaced');
export function keepReplaced(records) {
  if (!records.length) return;
  try { writeState(path.join(REPLACED(), `${records[0].id}.json`), JSON.stringify(records)); } catch (e) { logError('keep replaced', e); }
}
export function replacedFiles() {
  try { return fs.readdirSync(REPLACED()).filter(f => f.endsWith('.json')).sort().map(f => path.join(REPLACED(), f)); } catch { return []; }
}

// The replay's worker threads share a pid, so a temp file's name is random too.
const tmpOf = file => `${file}.${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`;

export function writeText(file, text, { mark = true } = {}) {
  noteBefore(file);
  markPending(relOf(file));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpOf(file);
  fs.writeFileSync(tmp, text);
  try {
    retry(() => fs.renameSync(tmp, file));
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  if (mark) markWrote(file);
}

// The top of the work tree dir is in, found without running git. A worktree or submodule has a .git file in place of
// the folder.
export function topOf(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    if (path.dirname(d) === d) return null;
  }
}

// Only for a note a tool moves. A rename keeps the file's times, and leaves one copy whether it lands or not. Windows
// would replace a file already at to, so that is refused instead.
export function moveFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (fs.existsSync(to)) throw Object.assign(new Error(`${to} already exists`), { code: 'EEXIST' });
  noteBefore(from);
  noteBefore(to);
  retry(() => fs.renameSync(from, to));
  markWrote(from);
  markWrote(to);
}

// For a file that isn't a note, such as a saved source remove-source.mjs sets aside, so no change row journals it. Refuses a
// file already at to, and takes away the folders the move left empty, up to and not including stop.
export function moveAside(from, to, stop) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (fs.existsSync(to)) throw Object.assign(new Error(`${to} already exists`), { code: 'EEXIST' });
  retry(() => fs.renameSync(from, to));
  pruneEmpty(path.dirname(from), stop);
}

// moveAside's companion for a file of its own that the move back leaves, such as remove-source.mjs's schedule.json.
export function removeAside(file, stop) {
  retry(() => fs.rmSync(file, { force: true }));
  pruneEmpty(path.dirname(file), stop);
}

function pruneEmpty(dir, stop) {
  for (let d = dir; inside(stop, d); d = path.dirname(d)) {
    try { fs.rmdirSync(d); } catch { break; }
  }
}

// Only for a note undo takes back, one a tool wrote.
export function removeFile(file) {
  noteBefore(file);
  retry(() => fs.rmSync(file, { force: true }));
  markWrote(file);
}

// Bookkeeping files in .state/ that a change row must never hold, such as the search index's: a tool run that records
// its writes would otherwise read a whole database into its journal.
export function writeState(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpOf(file);
  fs.writeFileSync(tmp, text);
  try { retry(() => fs.renameSync(tmp, file)); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
}
export const removeState = file => retry(() => fs.rmSync(file, { force: true }));

// Only for a folder the tools keep for themselves, such as a clone in .sources/.
export const removeDir = dir => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });

export const lf = s => String(s ?? '').replace(/\r\n/g, '\n');
// A BOM is the editor's, not the text's, so the guards and triggers read text without it.
export const plainText = s => lf(s).replace(/^\uFEFF/, '');
// The tools edit a file's plain text, and restore puts back its line endings and byte order mark once on write.
export const plainLayout = s => ({ text: plainText(s), eol: s.includes('\r\n') ? '\r\n' : '\n', bom: s.startsWith('\uFEFF') });
export const readPlain = file => plainLayout(fs.readFileSync(file, 'utf8'));
export const restore = (text, { eol, bom }) => `${bom ? '\uFEFF' : ''}${eol === '\n' ? text : text.replace(/\n/g, eol)}`;
export const writeJson = (file, data) => writeText(file, `${JSON.stringify(data, null, 2)}\n`);

// The hooks wait out delivery.settleSeconds after a save because Obsidian saves half-typed notes;
// a note written whole is dated back so it applies at once.
export function writeSettled(file, text) {
  writeText(file, text, { mark: false });
  const t = new Date(Date.now() - config().delivery.settleSeconds * 1000);
  fs.utimesSync(file, t, t);
  markWrote(file);
}

// For a change that leaves what a note says as it was. The file keeps the day it was saved, so the pages that watch the
// note don't go stale, but moves on a second, since editors such as VS Code tell a file changed by its time and size.
// A move writes the note at its new path, from, and keeps that file's day.
export function rewriteText(file, text, from = file) {
  const { atime, mtime } = fs.statSync(from);
  writeText(file, text, { mark: false });
  fs.utimesSync(file, atime, new Date(mtime.getTime() + 1000));
  markWrote(file);
}

// One append per batch, so a reader never sees half of a run's rows. The batch starts on a line of its own, so a row an
// earlier write left cut short loses only itself.
export function appendJsonl(file, rows) {
  if (!rows.length) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${endsOpen(file) ? '\n' : ''}${rows.map(r => `${JSON.stringify(r)}\n`).join('')}`);
}

// Whether the file's last byte is other than a newline, read alone since rows files grow large; a missing or empty file
// isn't open.
function endsOpen(file) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return false; }
  try {
    const { size } = fs.fstatSync(fd);
    if (!size) return false;
    const last = Buffer.alloc(1);
    fs.readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } finally { fs.closeSync(fd); }
}

// Never over a file already there, so a sheet copied the same day under the same name gets the next number.
export function copyNew(src, dir, stem, ext) {
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const file = path.join(dir, `${stem}${n === 1 ? '' : `-${n}`}${ext}`);
    try {
      fs.copyFileSync(src, file, fs.constants.COPYFILE_EXCL);
      return file;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

// A file that can't be read gives missing, so a caller can tell it from an empty one. Each row is an object, so a line
// that doesn't parse, or parses to anything else, is no row.
export function readJsonl(file, missing = []) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return missing; }
  return text.split('\n').flatMap(line => {
    let row;
    try { row = line.trim() ? JSON.parse(line) : null; } catch { return []; }
    return row !== null && typeof row === 'object' && !Array.isArray(row) ? [row] : [];
  });
}

// Which notes a session was served or opened, a row a hook or tool call, so /lint can tell the pages that earn their place
// from dead weight; the session markers can't, since tidy prunes them with their session. A note goes by its key, a saved
// source by its path. A vault-folder session's row says so, since upkeep and review open pages there. The rows are a
// hint, as markPending's lines are, so a write that fails is dropped rather than cost the hook.
const usageDir = () => path.join(ROOT, '.state', 'usage');
export function recordUse(via, keys, { vault = false } = {}) {
  const list = [...new Set(keys)].filter(k => typeof k === 'string' && k);
  if (!list.length) return;
  try {
    const at = today();
    appendJsonl(path.join(usageDir(), `${at.slice(0, 7)}.jsonl`), [{ at, via, keys: list, ...(vault && { vault: true }) }]);
  } catch {}
}
// The rows of the months from since's on, and the day the first row outside the vault folder was recorded, '' when none
// was: rows from this folder start before a commit brings the hooks to project sessions, and would start the clock early.
export function usageRows(since = '') {
  let files = [];
  try { files = fs.readdirSync(usageDir()).filter(f => /^\d{4}-\d\d\.jsonl$/.test(f)).sort(); } catch {}
  let first = '';
  for (const f of files) {
    first = readJsonl(path.join(usageDir(), f)).filter(r => !r.vault && typeof r.at === 'string').map(r => r.at).sort()[0] ?? '';
    if (first) break;
  }
  const rows = files.filter(f => f.slice(0, 7) >= since.slice(0, 7)).flatMap(f => readJsonl(path.join(usageDir(), f)))
    .filter(r => typeof r.at === 'string' && r.at >= since && Array.isArray(r.keys));
  return { first, rows };
}
// Drops the usage months that end a month before the unusedAfterDays window opens. The earliest row outside the vault
// folder stays, alone in its month's file, since usageRows starts the window's clock from it.
export function pruneUsage() {
  const cut = today(new Date(Date.now() - (config().pages.unusedAfterDays + 31) * 864e5)).slice(0, 7);
  let files = [];
  try { files = fs.readdirSync(usageDir()).filter(f => /^\d{4}-\d\d\.jsonl$/.test(f) && f.slice(0, 7) < cut).sort(); } catch {}
  if (!files.length) return;
  const clock = files.flatMap(f => readJsonl(path.join(usageDir(), f))).filter(r => !r.vault && typeof r.at === 'string')
    .sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))[0];
  const keep = clock && files.includes(`${clock.at.slice(0, 7)}.jsonl`) ? `${clock.at.slice(0, 7)}.jsonl` : null;
  if (keep) writeText(path.join(usageDir(), keep), `${JSON.stringify(clock)}\n`);
  for (const f of files) if (f !== keep) fs.rmSync(path.join(usageDir(), f), { force: true });
}

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const memo = f => {
  const seen = new Map();
  return k => {
    if (!seen.has(k)) seen.set(k, f(k));
    return seen.get(k);
  };
};

const pad = n => String(n).padStart(2, '0');
export const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// Rows stamp `at` in UTC and files are named for the local day, so a row's day is read as a local day too.
// Whole days from one YYYY-MM-DD day to another, today by default.
// A time that doesn't parse counts as old, so a broken stamp never keeps something forever.
export const olderThan = (at, ms) => !(Date.now() - (typeof at === 'number' ? at : Date.parse(at)) < ms);

export const daysBetween = (from, to = today()) => Math.round((Date.parse(to) - Date.parse(from)) / 864e5);
export const localDay = at => (Number.isNaN(Date.parse(at)) ? '' : today(new Date(at)));
export const clock = (d = new Date()) => `${today(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

// A session writes its own file, so two clones working on one day never append to the same one in git. Rows from before
// that sit in <date>.jsonl. A sheet beside them is <date>-<subject>.<image extension>, which this never matches.
const ROW_FILE = /^\d{4}-\d\d-\d\d(?:-[\w-]{1,8})?\.jsonl$/;
const sessionFile = (folder, name, day) => vaultPath('raw', folder, `${day}-${safeId(name).slice(0, 8)}.jsonl`);

export const inboxFile = (name, day = today()) => sessionFile('inbox', name, day);
export const picksFile = (name, day = today()) => sessionFile('picks', name, day);
export const queueFile = (name, day = today()) => sessionFile('queue', name, day);
export const changesFile = (name, day = today()) => sessionFile('changes', name, day);
// The rows of edits made from the vault folder, which changes.md doesn't list, kept apart so that no reader on the edit
// hook's path parses them.
export const hiddenChangesFile = (name, day = today()) => sessionFile('changes/hidden', name, day);

// since, a YYYY-MM-DD local day, leaves out the files of the days before it unread.
export function datedFiles(folder, since = '') {
  const dir = vaultPath('raw', folder);
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => ROW_FILE.test(f) && f.slice(0, 10) >= since).sort(); } catch {}
  return files.map(f => ({ file: `raw/${folder}/${f}`, rows: readJsonl(path.join(dir, f)) }));
}

// Windows, Office and browsers leave these beside the files a person saves.
const LEFTOVER = /^(?:desktop\.ini|thumbs\.db|~\$.*|.*\.(?:tmp|crdownload|part))$/i;

export function filesIn(dir, ext = '', rel = '') {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    if (e.name.startsWith('.') || e.name === 'node_modules' || LEFTOVER.test(e.name)) return [];
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return filesIn(path.join(dir, e.name), ext, r);
    return e.name.endsWith(ext) ? [r] : [];
  });
}

// filesIn with every folder's listing asked for at once, which a hook starts before parsing notes and awaits after.
export async function filesInAsync(dir, ext = '', rel = '') {
  let entries;
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const subs = await Promise.all(entries.map(e => {
    if (e.name.startsWith('.') || e.name === 'node_modules' || LEFTOVER.test(e.name)) return [];
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return filesInAsync(path.join(dir, e.name), ext, r);
    return e.name.endsWith(ext) ? [r] : [];
  }));
  return subs.flat();
}

// By `at`, not by file, so rows read the same whichever clone's file holds them.
const atOf = r => String(r?.at ?? '');
const byAt = (a, b) => (atOf(a) < atOf(b) ? -1 : atOf(a) > atOf(b) ? 1 : 0);
const datedRows = (folder, since) => datedFiles(folder, since).flatMap(f => f.rows).sort(byAt);

export const proposalRows = () => datedRows('inbox').filter(r => r.source === 'agent');
export const pickRows = () => datedRows('picks');
export const queueRows = () => datedRows('queue');
export const changeRows = since => datedRows('changes', since);
export const hiddenChangeRows = since => datedRows('changes/hidden', since);

export function appendLog(lines) {
  const file = vaultPath('log.md');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch {}
  const lead = text && !text.endsWith('\n') ? '\n' : '';
  fs.appendFileSync(file, `${lead}${lines.map(l => `- ${clock()} · ${l}`).join('\n')}\n`);
}

export function statePath(...xs) {
  const file = vaultPath('.state', ...xs);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return file;
}

export function stateDir(...xs) {
  const dir = vaultPath('.state', ...xs);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function mtime(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

export function logError(name, e) {
  try {
    const file = statePath('errors.log');
    const big = () => fs.statSync(file).size > 1 << 20;
    // A hook that saw the full log may wait while another rotates it, so it checks the size again under
    // the lock rather than rotate the fresh log over the full one. No log yet, a busy lock or a failed
    // rename: this error still gets logged.
    try { if (big()) withLock(`${file}.lock`, () => { if (big()) fs.renameSync(file, `${file}.1`); }, { waitMs: 3000 }); } catch {}
    fs.appendFileSync(file, `${new Date().toISOString()} ${name}: ${e?.stack ?? e}\n`);
  } catch {}
}

// A hook section that fails, like a line built from a malformed config, costs its own result, not the rest of the hook.
// Running out of time is the hook's failure, not the section's, so that error goes on up, as does running out of a budget.
export function guarded(name, fn, fallback = '') {
  try { return fn(); } catch (e) {
    if (e?.code === 'EDEADLINE' || e?.code === 'EBUDGET') throw e;
    logError(name, e);
    return fallback;
  }
}

const ENTRY = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) (.*)$/;

export const errorsLog = (suffix = '') => vaultPath('.state', `errors.log${suffix}`);

export function hookErrors(file = errorsLog(), from = 0) {
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    return [];
  }
  return buf.subarray(from).toString('utf8').split(/\r?\n/).flatMap(l => {
    const m = l.match(ENTRY);
    return m ? [{ at: m[1], message: m[2] }] : [];
  });
}

export const cwdOf = input => input.cwd || process.cwd();

// A failed hook exits 1 with one line, so the user sees a hook error and the call goes ahead; exit 2 would block it. The
// adapter turns the agent's input into events, one per thing the call changes, and the handler's results into the
// agent's output.
export async function runHook(name, agent, handler) {
  if (agent.disabled(process.env)) return;
  armDeadline();
  let input = null;
  let out = null;
  try {
    if (name !== 'vault-call' && isPaused()) return;
    input = JSON.parse(fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, ''));
    markPhase('input');
    const results = [];
    for (const event of agent.events(name, input)) results.push(await handler(event, agent));
    out = agent.output(name, results);
    if (out) process.stdout.write(JSON.stringify(out));
  } catch (e) {
    logError(name, e);
    const why = String(e?.message ?? e).replace(/\s+/g, ' ').trim();
    process.stderr.write(`vault ${name} failed: ${why}; see .state/errors.log\n`);
    process.exitCode = 1;
  } finally {
    if (input && agent.trace) recordSent(name, agent, input, out);
  }
  // VAULT_TRACE=1 prints when each step of the hook finished, to find where its time goes.
  if (process.env.VAULT_TRACE === '1') {
    markPhase('done');
    process.stderr.write(`vault ${name} trace: ${phases()}\n`);
  }
}

export const shortHash = s => crypto.createHash('sha256').update(String(s)).digest('hex').slice(0, 16);

// What a hook sent, as the Stop-time check in lib/arrivals.mjs compares it with what the transcript shows arrived: the
// text's length and hash, and the hash of its start, which a copy cut short still begins with. The host's cut keeps
// 2,000 chars of a context and 10,000 of a refusal; a start shorter than either would match another context that only
// begins the same, as a compaction's start context does a startup's.
export const SENT_HEAD = 1000;
export const sentHash = text => shortHash(lf(text));
export function sentPart(kind, text) {
  const s = lf(text);
  return { kind, len: s.length, hash: shortHash(s), head: shortHash(s.slice(0, SENT_HEAD)) };
}

// What the vault's hooks sent in a session, a row a run, which lib/arrivals.mjs judges at Stop. Every run is recorded, one
// that sent nothing or failed too, so the check can tell a hook that stopped firing from one that had nothing to say. The
// record is a hint: a failure to write it is logged and costs the hook nothing. It is written here, not through
// sessions.mjs, since loading that module cost the read hook about 9 ms a run (2026-12-13).
export const sentFile = (sid, name) => vaultPath('.state', 'sent', safeId(sid), name);
function recordSent(hook, agent, input, out) {
  try {
    const t = agent.trace(hook, input);
    if (!t?.session) return;
    const file = t.file ?? t.transcript ?? null;
    const size = typeof file === 'string' && file ? fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0 : 0;
    const sent = out && t.checkable !== false ? agent.sentParts(out).map(p => sentPart(p.kind, p.text)) : [];
    appendJsonl(sentFile(t.session, 'runs.jsonl'), [{
      at: Date.now(), hook, agent: t.agent ?? null, call: t.call ?? null, transcript: t.transcript ?? null, file, size, sent,
      ...(t.prompt && { prompt: { hash: sentHash(t.prompt.text), typed: t.prompt.typed } }),
    }]);
  } catch (e) {
    logError(`${hook} sent record`, e);
  }
}
// A hash of files of tools/lib/, so a cache names the code that wrote it. Each file is read once a process. Line endings
// don't count: with core.autocrlf, git checks the .live copy out with CRLF while an editor may save tools/ with LF, and
// the two would rebuild each other's caches on every switch.
const libHash = memo(name => shortHash(fs.readFileSync(path.join(import.meta.dirname, name), 'utf8').replaceAll('\r\n', '\n')));
export const libStamp = (...names) => shortHash(names.map(libHash).join('\0'));
export const safeId = s => (/^[A-Za-z0-9_-]{1,100}$/.test(String(s)) ? String(s) : shortHash(s));

// A lock file holds its owner's token, "<pid>:<random>". Release and stealing both go by the token, so a process
// never removes a lock someone else now holds.
const alive = pid => {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
};

const LOCK_UNOWNED_MS = 10_000;
// A holder never refreshes its lock, so the lock's age can't tell a slow holder from a gone one, and a waiter that took a
// live holder's lock would write beside it. So a dead owner's lock is stale at once, and a live owner's is kept: the
// waiter gives up instead. Windows hands a dead owner's pid to new processes, so a lock this old is taken as held by such
// a recycled pid; it is far past the longest real hold. A file with no token yet is being written, or was cut short.
const LOCK_RECYCLED_MS = 10 * 60e3;
function stale(token, ageMs) {
  const pid = Number(/^(\d+)/.exec(token)?.[1]);
  if (!pid) return ageMs > LOCK_UNOWNED_MS;
  return alive(pid) ? ageMs > LOCK_RECYCLED_MS : true;
}

const readToken = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
// Whether process pid holds the lock at file, which withLock writes.
export const heldBy = (file, pid) => readToken(file)?.startsWith(`${pid}:`) ?? false;

// Marks the copy of tools/ at dir as in use by this process until it exits, as hooks/live.mjs's lease() does, so a hook
// doesn't prune it.
export function leaseCopy(dir) {
  const file = path.join(dir, `.lease.${process.pid}`);
  try { fs.writeFileSync(file, ''); } catch { return; }
  process.on('exit', () => { try { fs.rmSync(file, { force: true }); } catch {} });
}

// Moving the file aside is atomic, so of several waiters that judge one lock stale only one gets it. If the lock moved was
// a fresh one taken meanwhile, it goes back.
function steal(file, seen, token) {
  const aside = `${file}.${token.replace(':', '-')}.stale`;
  try { fs.renameSync(file, aside); } catch { return; }
  if (readToken(aside) !== seen) {
    try { fs.linkSync(aside, file); } catch {}
  }
  fs.rmSync(aside, { force: true });
}

function tryLock(file, token) {
  try {
    fs.writeFileSync(file, token, { flag: 'wx' });
    return true;
  } catch (e) {
    // Windows refuses to create a file while another process is still deleting it, as a lock being released is.
    if (e.code !== 'EEXIST' && !(process.platform === 'win32' && e.code === 'EPERM')) throw e;
  }
  const seen = readToken(file);
  if (seen !== null && stale(seen, Date.now() - mtime(file))) steal(file, seen, token);
  return false;
}

export const newId = prefix => `${prefix}-${crypto.randomBytes(4).toString('hex')}`;

// For work a later run redoes, such as a build or a sweep: another process holding its lock is not an error.
export function skipIfLocked(fn) {
  try { return fn(); } catch (e) { if (e?.code !== 'ELOCKED') throw e; }
}

// A propose holds the lock for about 6 s at 3,000 notes, and three at once run one after another, so a waiter gives up
// only after a minute.
export function withLock(file, fn, { waitMs = 60_000 } = {}) {
  const token = `${process.pid}:${crypto.randomBytes(6).toString('hex')}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const giveUp = Date.now() + waitMs;
  while (!tryLock(file, token)) {
    if (Date.now() >= giveUp) throw Object.assign(new Error(`${path.basename(file)} is held by another process`), { code: 'ELOCKED' });
    sleep(50);
  }
  try { return fn(); } finally { if (readToken(file) === token) fs.rmSync(file, { force: true }); }
}

// withLock for work that awaits, which would otherwise free the lock when fn returns its promise.
export async function withLockAsync(file, fn, { waitMs = 60_000 } = {}) {
  const token = `${process.pid}:${crypto.randomBytes(6).toString('hex')}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const giveUp = Date.now() + waitMs;
  while (!tryLock(file, token)) {
    if (Date.now() >= giveUp) throw Object.assign(new Error(`${path.basename(file)} is held by another process`), { code: 'ELOCKED' });
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  try { return await fn(); } finally { if (readToken(file) === token) fs.rmSync(file, { force: true }); }
}
