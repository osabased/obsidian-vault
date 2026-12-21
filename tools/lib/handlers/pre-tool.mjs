import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { markPending, config, domainsFor, vaultRel, vaultOwn, toPosix, cwdOf, shortHash, plainText, readJsonSafe, safeId, inVaultFolder, guarded, recordUse, toolCommand, asksFirst, holdsSubagents, isManual, manualNote, writesAtOnce } from '../vault.mjs';
import { journal, undoneAsLeft } from '../changes.mjs';
import { shortName } from '../agents.mjs';
import { routesOf, routesFor } from '../reach.mjs';
import {
  keyOf, loadNotes, loadNotesAsync, settledNotes, liveRules, livePages, appliedFor, deliverable, deliveryFor, byFit, ruleLine, rulePointer, pageLine, fitContext, cmp, clip, QUOTED, isMap, wroteByUser, isOpen,
} from '../rules.mjs';
import { usersOwn, userNoteGuard, ruleChange, changeOf, frontmatter, pageProblem, PAGE_KEEPS, pageKept } from '../note-guards.mjs';
import { matchTarget, targetNames, specificity, bySpecificity } from '../glob.mjs';
import { matcher, fileScope, fires, dueRules, gatedFile } from '../scope.mjs';
import { extension } from '../ext.mjs';
import { rootOutside } from '../versions.mjs';
import { mark, marked, markMany, markShown, markPages, duePages, agentKey, keyHash, sessionHits, turnStart, registry, proposeDomains } from '../sessions.mjs';

const withoutTopics = json => (isMap(json) && isMap(json.domains)
  ? { ...json, domains: Object.fromEntries(Object.entries(json.domains).map(([d, v]) => [d, isMap(v) ? { ...v, topics: undefined } : v])) }
  : json);
const topicList = (json, d) => (Array.isArray(json.domains[d]?.topics) ? json.domains[d].topics : []);

// A domain's topics name the folders its pages sit in, so a session in the vault folder that grows a domain by a folder
// may add the folder's topic to that domain's list, where the domain writes domains on its own. Every other change to
// the file stays the user's, or the `domain` and `autonomy` tools'.
function addsTopicsOnly(event, file, cwd, inVault) {
  if (!inVault || !event.after || !fs.existsSync(toPosix(file, cwd))) return false;
  let before;
  let after;
  try {
    const text = plainText(fs.readFileSync(toPosix(file, cwd), 'utf8'));
    before = JSON.parse(text);
    after = JSON.parse(event.after(text));
  } catch { return false; }
  if (!isMap(before?.domains) || !isMap(after?.domains)) return false;
  if (!isDeepStrictEqual(JSON.parse(JSON.stringify(withoutTopics(before))), JSON.parse(JSON.stringify(withoutTopics(after))))) return false;
  const changed = Object.keys(after.domains).filter(d => !isDeepStrictEqual(topicList(before, d), topicList(after, d)));
  return changed.length > 0 && changed.every(d => {
    const was = topicList(before, d);
    const now = after.domains[d].topics;
    return Array.isArray(now) && now.every(x => typeof x === 'string' && x.trim()) && new Set(now).size === now.length
      && was.every(x => now.includes(x)) && writesAtOnce(d, 'domains', { subagent: Boolean(event.agent) });
  });
}

// The keys that decide what agents write without asking: rules on or off, and autonomy, or the older proposals, at the top
// level and per domain. Only the `autonomy` tool changes them, so the user agrees to each change. A session in the vault
// folder may change the rest of the file, such as privacy allow ids or a domain's paths, as the user asks. A subagent
// may not, since nobody watches it add an allow id that lets its own scan pass.
const consentOf = json => ({
  top: [json.rules, json.paused, json.autonomy, json.proposals],
  domains: Object.entries(isMap(json.domains) ? json.domains : {}).map(([d, v]) => [d, isMap(v) ? [v.autonomy, v.proposals] : []])
    .filter(([, keys]) => keys.some(k => k !== undefined)).sort(([a], [b]) => a.localeCompare(b)),
});
function keepsConsent(event, file, cwd, inVault) {
  if (!inVault || event.agent || !event.after) return false;
  const at = toPosix(file, cwd);
  let before;
  let after;
  try {
    const text = fs.existsSync(at) ? plainText(fs.readFileSync(at, 'utf8')) : '';
    before = text.trim() ? JSON.parse(text) : {};
    after = JSON.parse(event.after(text));
  } catch { return false; }
  return isMap(before) && isMap(after) && isDeepStrictEqual(JSON.parse(JSON.stringify(consentOf(before))), JSON.parse(JSON.stringify(consentOf(after))));
}

// A refusal's command runs from any folder: a subagent's cwd is its project, and the copy the hook runs from is the one that has the script.
const queueCommand = (...args) => `\`${toolCommand('queue.mjs', ...args)}\``;

function vaultGuard(event, rel, file, cwd, inVault) {
  if (!vaultOwn(rel)) return null;
  const low = rel.toLowerCase();
  if (low === 'active.md' || low === 'index.md') {
    return `${rel} is generated from the notes. ${inVault ? `Edit the notes instead, then run \`${toolCommand('build.mjs')}\`.` : "Outside the vault folder, rules and pages change only through the vault's `propose` tool."}`;
  }
  if (low === 'vault.local.json' && (addsTopicsOnly(event, file, cwd, inVault) || keepsConsent(event, file, cwd, inVault))) return null;
  if (low === 'vault.local.json') {
    return inVault && !event.agent
      ? `${rel}: this edit changes rules, autonomy or proposals, which decide what agents write without asking. Change them through the vault's \`autonomy\` tool, so the user agrees; the rest of the file you may edit.`
      : `${rel} holds the user's own settings, such as their domains, autonomy setting and privacy allow ids, and this machine's project folders. ${event.agent ? 'A subagent leaves it to the main session.' : 'From outside the vault folder, the vault\'s `domain` and `autonomy` tools write it once the user agrees; otherwise leave it to the user.'}`;
  }
  if (low === 'decisions.md') return `${rel} is generated from the picks in raw/picks/. Record picks with the vault's \`pick\` tool instead.`;
  if (low === 'queue.md') return `${rel} is generated from the entries in raw/queue/. Read the queue with ${queueCommand('list')}.`;
  if (low === 'changes.md') return `${rel} is generated from the rows in raw/changes/. Undo a change or mark them seen with the vault's \`undo\` tool instead.`;
  if (low === 'derived' || low.startsWith('derived/')) return 'derived/ is written by extraction, not edited by hand. A better extraction replaces the file.';
  if (low === '.state' || low.startsWith('.state/')) return ".state/ is the hooks' own bookkeeping. Leave it to them.";
  if (low === '.live' || low.startsWith('.live/')) return '`.live/` is a copy of `tools/` as of the last commit. Change `tools/` and commit instead.';
  if (low === '.sources' || low.startsWith('.sources/')) return '`.sources/` holds the clones `tools/refresh.mjs` checks git sources in. Leave it to refresh.';
  if (low.startsWith('raw/')) {
    if (fs.existsSync(toPosix(file, cwd))) return `raw/ is append-only: ${rel} already exists and can't be changed. Put new material in a new file under raw/refs/.`;
    if (!/^raw\/refs\/./.test(low)) return "raw/ is append-only. New files go under raw/refs/; the vault's `propose`, `keep` and `pick` tools write the rest.";
  }
  return null;
}

// The folder the session registered decides, since a session moving into the vault folder later gains no more reach
// than it started with.
const vaultSession = (event, cwd) => inVaultFolder(readJsonSafe(registry(safeId(event.session)))?.cwd ?? cwd);

// The file's text before and after the edit, each parsed (see changeOf). Null when the file can't be read now.
function change(event, file, cwd, rel) {
  let before = null;
  if (fs.existsSync(toPosix(file, cwd))) {
    try { before = plainText(fs.readFileSync(toPosix(file, cwd), 'utf8')); } catch { return null; }
  }
  return changeOf(rel, before, event.after ? event.after(before ?? '') : null);
}

const wikiNote = rel => rel !== null && /^wiki\/.+\.md$/i.test(rel);

// Only the user opens and closes a page, so an edit from any session that adds, changes or removes an `open` line, in any
// case or spelling, is refused. Lines are compared rather than values, since the parsed frontmatter keeps only the last
// of two `open` keys.
const OPEN_LINE = /^open[ \t]*:(?:[ \t].*)?$/gim;
const openLines = (text, note) => (text === null || !note ? '' : (frontmatter(text, note).match(OPEN_LINE) ?? []).map(l => l.trim()).sort().join('\n'));

function openSet(rel, c) {
  if (!c || c.after === null || openLines(c.after, c.now) === openLines(c.before, c.was)) return null;
  return `${rel} would change open in its frontmatter. The user opens and closes pages themselves; the agent proposes it through the vault's \`propose\` tool with \`page\` and \`text\`.`;
}

// A page a project session writes must stay a page, in a domain the session reaches, checked as a page offer is. A delete
// or a move leaves no page where one was, and the wiki isn't in git, so both are left to the user.
function pageGuard(rel, c, event, cwd) {
  if (!c || c.after === null) return `\`${rel}\` is a vault page, but this edit can't be followed to check it. Write the page's whole new text instead.`;
  if (c.now.type !== 'page') {
    return c.was
      ? `\`${rel}\` would no longer be a vault page. Outside the vault folder, a page stays a page where it is: change its text, and leave deleting or moving it to the user.`
      : `\`${rel}\` would not be a vault page. A note under wiki/ needs a page's frontmatter: type: page, its domain, kind, topic and summary.`;
  }
  const domains = [...proposeDomains(readJsonSafe(registry(safeId(event.session))) ?? { cwd }), 'global'];
  const why = pageProblem(rel, c.was, c.now, { domains, vault: false, notes: loadNotes() });
  return why && `\`${rel}\` can't be written from this session: ${why}`;
}

// A project session writes pages directly, but for one the user closed with `open: false`, one in a domain whose pages
// ask first, and none in a domain whose capture is manual, and changes rules only through the `propose` tool. Any note whose frontmatter says `type: rule` is live, so the result is judged, not
// the folder. In the vault folder too, a rule changes only through the `propose` tool, so a retry gets the same
// answer. The user's own edits in Obsidian reach no hook.
function wikiGuard(rel, c, inVault, event, cwd) {
  // A note that exists but can't be read may be a rule, so the vault folder refuses it as one rather than let it through.
  const kind = c ? ruleChange(c) : inVault ? 'changed' : null;
  if (inVault) {
    if (kind === 'new') return `\`${rel}\` would be a new rule. Rules are kept only through the vault's \`propose\` tool. Propose it there.`;
    if (kind) return `\`${rel}\` is a rule. Its Do, Not, Because and frontmatter change only through the vault's \`propose\` tool with \`key\`. Add Evidence lines as before.`;
    return openSet(rel, c);
  }
  const domain = rel.split('/')[1];
  const known = Object.hasOwn(config().domains, domain) || domain === 'global';
  if (isManual(domain)) return `\`${rel}\` is in the vault, and ${manualNote(domain)}`;
  if (kind === 'new') return `\`${rel}\` would be a new rule. Outside the vault folder, rules are kept only through the vault's \`propose\` tool. Propose it there.`;
  if (kind || c?.was?.type === 'rule') {
    return `\`${rel}\` is a rule. Outside the vault folder, rules change only through the vault's \`propose\` tool: \`repeats\` adds evidence, and \`change\` with \`key\` rewords it.`;
  }
  const opening = openSet(rel, c);
  if (opening) return opening;
  if (c?.was && !isOpen(c.was)) {
    return c.was.type === 'page'
      ? `\`${rel}\` is a vault page the user closed with \`open: false\`. Outside the vault folder, it changes only through the vault's \`propose\` tool with \`page\` and \`text\`, so the user agrees to each change.`
      : `\`${rel}\` is neither a vault page nor a rule, so outside the vault folder it is left to the user.`;
  }
  if (known && asksFirst(domain, 'pages')) {
    return `\`${rel}\` is a vault page, and pages in ${domain} ask the user first. Outside the vault folder, propose the change through the vault's \`propose\` tool with \`page\` and \`text\`.`;
  }
  if (known && event.agent && holdsSubagents(domain)) {
    return `\`${rel}\` is a vault page, and a subagent's changes in ${domain} wait for the user. Draft it into the review queue with ${queueCommand('draft')} and \`{"page": "${rel}", "text": "<its whole new text>"}\` on stdin.`;
  }
  return pageGuard(rel, c, event, cwd);
}

// Fences are kept: a quote the user wrote inside one is still theirs.
const quotedLines = n => n.body.split(/^## /m).slice(1).filter(s => QUOTED.includes(s.split('\n')[0].trim().toLowerCase()))
  .flatMap(s => s.split('\n').slice(1).map(l => l.trim()).filter(Boolean));

// Notes are rewritten in place, so an edit that drops the user's words or most of a page is more likely a slip than a
// choice. The same edit sent again goes through, for when the user asked for it.
function noteGuard(event, rel, c, inVault) {
  if (!c) return null;
  const { before, after, was, now } = c;
  // The agent refuses an edit it can't apply before the hook runs, so one the guard can't follow still applies. A tool
  // config maps to the file namespace comes with no after, so the guard can't follow it either.
  if (after === null) return wroteByUser(was) ? usersOwn(rel) : null;
  // A user's page gets no second try: a retry of an edit that changes their words would be the slip the guard is for.
  const owned = userNoteGuard(rel, before ?? '', after, was, now);
  if (owned) return owned;
  if (before === null) return null;
  const kept = new Set(quotedLines(now));
  const lost = quotedLines(was).filter(l => !kept.has(l));
  const why = [];
  if (lost.length) {
    const lines = [`This edit removes the user's words or a rule's evidence from ${rel}:`, ...lost.slice(0, 3).map(l => `  ${clip(l, 160)}`)];
    // A project session gets no retry: the user agrees to losing their words through a page offer, which shows the diff.
    if (!inVault) return [...lines, "Lines under ## You said and ## Evidence stay as written. Outside the vault folder, a change that drops them goes through the vault's `propose` tool with `page` and `text`, so the user agrees to it."].join('\n');
    why.push(...lines, 'Lines under ## You said and ## Evidence stay as written. Add a line instead.');
  }
  if (was.type === 'page') {
    const ratio = pageKept(before, after);
    if (ratio < PAGE_KEEPS) why.push(`This edit cuts ${rel} to ${Math.round(ratio * 100)}% of its length. Add to the page or fix it in place instead.`);
  }
  if (!why.length || !mark('notes', event.session, agentKey(event, `${rel.toLowerCase()}|${shortHash(after)}`))) return null;
  return [...why, 'If the user asked for this, retry the same edit. The retry is allowed.'].join('\n');
}

// A project session reaches noteGuard only with a write to a page it may write, so noteGuard judges those as it judges
// edits made from the vault folder.
function wikiNoteGuards(event, rel, file, cwd) {
  const c = change(event, file, cwd, rel);
  const inVault = vaultSession(event, cwd);
  const why = wikiGuard(rel, c, inVault, event, cwd) ?? noteGuard(event, rel, c, inVault) ?? (inVault ? null : undoneGuard(event, rel, c));
  if (!why) journalPage(event, rel, c, inVault);
  return why;
}

// A subagent works with no one to ask, so a page change the user undid would come back on its next run. The session
// itself may, since the user is there to ask it.
function undoneGuard(event, rel, c) {
  if (!event.agent || c?.now?.type !== 'page') return null;
  const key = c.now.key ?? keyOf(rel);
  const id = undoneAsLeft('page', key);
  return id ? `The user undid \`${id}\`, which changed ${rel}, and the page is as the undo left it. Leave it to the main session, which can ask the user.` : null;
}

// A page a project session writes on its own is journaled as the edit is allowed, so the user can undo it. An edit the
// agent then fails to apply leaves a row whose undo finds the page changed since. wiki/ isn't in git, so any note an edit
// from the vault folder writes is journaled too, as a hidden row changes.md doesn't list, since the user watched it.
function journalPage(event, rel, c, inVault) {
  if (!c || c.after === null || (!inVault && c.now?.type !== 'page')) return;
  const entry = readJsonSafe(registry(safeId(event.session)));
  guarded('journal', () => journal({
    kind: 'page', key: c.now?.key ?? keyOf(rel), name: shortName(String(event.session), entry?.agent), sid: event.session,
    files: [{ rel, before: c.before, after: c.after }], unattended: event.agent ? 'subagent' : null, hidden: inVault,
  }));
}

// A tool that edits something other than files is gated once config maps it to a namespace, naming the fields of its
// input that hold the target's path and the new text. A call the adapter gave a target edits a file, which config can't
// map.
function mapped(event) {
  if (event.target) return null;
  const tool = event.tool;
  const tools = config().editTools;
  return isMap(tools) && Object.hasOwn(tools, tool) && isMap(tools[tool]) ? tools[tool] : null;
}

const inputAt = (ti, field) => String(field).replace(/^tool_input\./, '').split('.')
  .reduce((x, k) => (x !== null && typeof x === 'object' && Object.hasOwn(x, k) ? x[k] : undefined), ti);
const asText = x => (x === undefined || x === null ? '' : typeof x === 'string' ? x : JSON.stringify(x));

// What the edit changes: a file, or a name in the namespace config maps the tool to. A mapped call without the path
// would pass ungated, so it fails loudly instead.
function target(event) {
  if (event.target) return event.target;
  const m = mapped(event);
  if (!m) return null;
  const path = inputAt(event.args ?? {}, m.path);
  if (typeof path !== 'string' || !path) throw new Error(`editTools.${event.tool}.path is ${m.path}, which this call's input doesn't hold as text`);
  return { namespace: m.namespace, path };
}

function newText(event) {
  const m = mapped(event);
  if (m) return m.after ? asText(inputAt(event.args ?? {}, m.after)) : '';
  return event.added ?? '';
}

// The file each project root's alias for the namespace maps the name to. An alias, tools/ext/aliases/<name>.mjs,
// exports toFile(names, root): given the name's parts, escapes read, and a project root, it returns the file's path,
// absolute or from the root, or null where the project lacks what it reads.
function aliasedFiles(t, hits, namespaces) {
  const names = targetNames(t, namespaces);
  if (!names) return [];
  const files = hits.flatMap(({ domain, root }) => {
    const aliases = config().domains[domain]?.aliases;
    const name = isMap(aliases) && Object.hasOwn(aliases, t.namespace) ? aliases[t.namespace] : null;
    if (name === null) return [];
    const file = extension('aliases', name, ['toFile']).toFile(names, root);
    return typeof file === 'string' && file ? [toPosix(file, root)] : [];
  });
  return [...new Set(files)];
}

// A name has no folder to take domains from, so it takes the session's. Through an alias it also matches the globs of
// the file it maps to, and a rule both match refuses once.
function nameScope(t, cwd, hits) {
  const { namespaces } = config();
  const reach = routesOf(hits.map(h => h.domain), false);
  const files = aliasedFiles(t, hits, namespaces);
  const place = `${t.namespace}:${t.path}`;
  const own = (notes, pages) => Object.entries(notes).flatMap(([key, note]) => {
    if (!(pages ? reach.filePage : reach.fileRule)(note)) return [];
    const glob = matchTarget(note.applies_to, t, namespaces);
    return glob ? [{ key, note, rel: place, place, spec: specificity(glob, namespaces) }] : [];
  });
  const viaFiles = files.map(f => matcher(f, cwd));
  return {
    domains: [...new Set([...reach.heard, ...files.flatMap(f => domainsFor(f, cwd).map(d => d.domain))])],
    hits: [...hits, ...files.flatMap(f => domainsFor(f, cwd))],
    matching: (notes, pages = false) => [...own(notes, pages), ...viaFiles.flatMap(m => m(notes, pages))]
      .filter((m, i, all) => all.findIndex(x => x.key === m.key) === i),
  };
}

// A call to a tool with rules on its name, in the domains a prompt's keywords reach. Each rule tests its triggers
// against the call's whole input, and is no more specific than `**`.
function toolScope(event, tool, cwd, hits) {
  const reach = routesFor(hits, cwd);
  const domains = reach.heard;
  const text = plainText(asText(event.args));
  const place = `tool:${tool}`;
  return {
    domains, hits,
    matching: notes => Object.entries(notes).flatMap(([key, note]) => (note.tools?.includes(tool) && reach.tool(note)
      ? [{ key, note, rel: tool, place, spec: [0, 0], text }] : [])),
  };
}

// A mapped call is reached by its target's rules and its name's. A rule both reach comes once, as its target's, and its
// triggers test the call's whole input too, as they would had only its name reached it.
function scopeOf(event, t, cwd) {
  if (event.target) return fileScope(t.path, cwd);
  const hits = sessionHits(event.session, cwd);
  const tool = toolScope(event, event.tool, cwd, hits);
  const own = !t ? null : t.namespace === 'file' ? fileScope(t.path, cwd) : nameScope(t, cwd, hits);
  if (!own) return tool;
  return {
    domains: [...new Set([...own.domains, ...tool.domains])],
    hits: own.hits,
    matching: (notes, pages = false) => {
      const mine = own.matching(notes, pages);
      if (pages) return mine;
      const named = new Map(tool.matching(notes).map(m => [m.key, m]));
      return [...mine.map(m => (named.has(m.key) ? { ...m, alt: named.get(m.key).text } : m)), ...[...named.values()].filter(m => !mine.some(x => x.key === m.key))];
    },
  };
}

// One refusal carries everything due on the file, so the retry goes through. The top rules come in full, up to
// maxRulesPerEdit and maxBlockChars; the other rules and the pages past maxPages come as one line each, and whatever
// the output budget has no room for is named in its overflow line. Every rule and page due is gated on the file, so the
// retry passes, but only what the refusal shows counts as shown, so a page left out still comes up on another file.
function refusal(event, hits, pages, written) {
  const { maxRulesPerEdit, maxBlockChars, maxPages } = config().delivery;
  const sid = event.session;
  const first = hits[0] ?? pages[0];
  const noun = first.place.startsWith('tool:') ? 'call' : 'edit';
  const head = `Rules apply to ${first.rel}:`;
  const foot = `Revise this ${noun} to follow ${!pages.length ? 'them' : hits.length ? 'them and the pages' : 'the pages'}, then retry. The retry is allowed.`;
  const full = [];
  for (const hit of hits.slice(0, maxRulesPerEdit)) {
    const line = ruleLine(hit.key, hit.note);
    if (full.length && [head, ...full.map(s => s.line), line, foot].join('\n').length > maxBlockChars) break;
    full.push({ ...hit, line });
  }
  const { text, kept } = fitContext([
    { noun: 'rule', head, items: full.map(s => s.line) },
    { noun: 'rule pointer', head: `Also due, in brief. Open the ones that bear on this ${noun}:`, items: hits.slice(full.length).map(h => rulePointer(h.key, h.note)) },
    { noun: 'page', head: `Vault pages on ${pages[0]?.rel}. Read the ones that bear on this work:`, items: pages.map((h, i) => pageLine(h.key, h.note, i >= maxPages)) },
  ], { tail: foot, gap: '\n' });
  markMany('gate', sid, [...hits.map(h => h.id), ...pages.map(p => p.id), ...written]);
  markShown(sid, hits.slice(0, kept[0] + kept[1]).map(h => h.key));
  markPages(event, pages.slice(0, kept[2]), Infinity);
  recordUse('pointer', pages.slice(0, kept[2]).map(h => h.key), { vault: inVaultFolder(event.cwd) });
  return text;
}

export async function preTool(event) {
  const t = target(event);
  const cwd = cwdOf(event);
  if (t?.namespace === 'file') {
    const rel = vaultRel(t.path, cwd);
    const why = vaultGuard(event, rel, t.path, cwd, vaultSession(event, cwd)) ?? (wikiNote(rel) ? wikiNoteGuards(event, rel, t.path, cwd) : null);
    if (why) return { deny: why };
    if (wikiNote(rel)) markPending(rel);
    if (vaultOwn(rel)) return null;
  }
  const { domains, hits: reach, matching } = scopeOf(event, t, cwd);
  const notes = settledNotes(await loadNotesAsync(domains));
  const text = plainText(newText(event));
  const ctx = deliveryFor(reach, null, cwd, rootOutside(reach, cwd, t?.namespace === 'file' ? t.path : undefined));
  const matched = deliverable(matching(liveRules(notes)), ctx);
  const hits = dueRules(event, matched, text);
  // A page is told of once per session wherever it comes up, and is gated on each file as a rule is, so a page the
  // budget left out of a refusal doesn't refuse the retry. A page the session's model applies at work unprompted isn't.
  const pages = duePages(event, deliverable(matching(livePages(notes, appliedFor(event.model)), true), ctx).filter(m => fires(m.note, text))
    .sort((a, b) => bySpecificity(a.spec, b.spec) || byFit(a.note, b.note) || cmp(a.key, b.key)), Infinity)
    .map(m => ({ ...m, id: agentKey(event, `page|${keyHash(m.key, m.note.hash)}|${m.place}`) }))
    .filter(m => !marked('gate', event.session, m.id));
  // Only a file some rule covers can matter to the Stop hook, which checks a turn only once the prompt hook has stamped
  // it, so the others cost no write.
  const turn = t?.namespace === 'file' && matched.length ? turnStart(event.session) : null;
  const written = turn === null ? [] : [gatedFile(turn, t.path, cwd)];
  if (hits.length || pages.length) return { deny: refusal(event, hits, pages, written) };
  markMany('gate', event.session, written);
  return null;
}
