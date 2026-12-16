import fs from 'node:fs';
import path from 'node:path';
import {
  config, vaultPath, plural, toPosix, pathKey, guarded, errorsLog, localDay, today, usageRows, appendLog, proposalRows, isVaultOnly, sessionReach, cwdOf, queueRows, isMarkerName, domainsFor, isFileAt, toolCommand,
} from './lib/vault.mjs';
import {
  clip, normTopic, topicNotes, loadNotes, liveRules, evidenceSessions, validDay, byKey, cmp, sharedFiles, resolver, linkedKeys, evidenceSources, isSourcePage, joinList,
  rankPair, sourceItem, fitIn, readDerived, isDocSet, folderNames, unverifiedNow, packageId, comparedKeys, isTopicPage, linksUnder, byTopic, noteKeys,
  namesPackage, checkedWithOnly, hasRequires, pastVersions, filled, knownNow, markBy,
} from './lib/rules.mjs';
import { lint, tally } from './lib/lint.mjs';
import { lintRan, lintDone, lintSince, upkeepDone, errorsSinceLint, tidy, trackedSessions, sessionDomains, sessionName, sessionHits, callerEntry } from './lib/sessions.mjs';
import { recordFound } from './lib/changes.mjs';
import { backupBefore, backupTexts } from './lib/git.mjs';
import { currentSession, shortName } from './lib/agents.mjs';
import { anyReaders, liveRoots, projectVersions, rootOutside } from './lib/versions.mjs';
import { retirementsAsked } from './lib/queue.mjs';
import { catalogAges, age } from './lib/catalog.mjs';
import { refuses, REFUSED_AFTER } from './lib/refresh-schedule.mjs';
import { subjectRows, liveRows, newestFirst, projectName } from './lib/picks.mjs';
import { UsageError, readInput, refuse, line, lines } from './lib/input.mjs';
import { sourceIds, sourceChains, noteCitations, newerCopies, webTextOf, namelessSources } from './lib/sources.mjs';

// Each section reads these once a run; a read that fails is tried again by the next section, which reports it too.
const once = f => {
  let got;
  return () => (got ??= f());
};

const notes = once(loadNotes);

const linted = once(() => {
  try {
    const found = lint(notes(), chains());
    return { counts: tally(found), found };
  } catch (e) {
    return { failed: e.message };
  }
});

const lintLine = () => `Lint: ${linted().counts ?? `failed: ${linted().failed}`}`;

// Only the errors since the last /lint, as session start counts them: the log rotates only once it is large, so the
// whole log would repeat errors the user has already seen, and fixed, on every run.
function hookHealth() {
  const errors = errorsSinceLint();
  if (!errors.length) return ['No hook errors since /lint last ran.'];
  const { at, message } = errors.at(-1);
  return [`${plural(errors.length, 'hook error')} in ${toPosix(errorsLog())} since /lint last ran`, `  newest: ${clip(`${at} ${message}`, 300)}`];
}

function section(title, lines) {
  try {
    const got = lines();
    return ['', title, ...(got.length ? got : ['None.'])];
  } catch (e) {
    return ['', title, `failed: ${e.message}`];
  }
}

function emptyTopics() {
  const used = topicNotes(notes());
  return Object.entries(config().domains).flatMap(([d, c]) => {
    if (isVaultOnly(d)) return [];
    const empty = (c.topics ?? []).filter(t => !used.get(d)?.has(normTopic(t)));
    return empty.length ? [`${d}: ${empty.join(', ')}`] : [];
  });
}

const liveNotes = once(() => {
  const byNote = new Map(notes().map(n => [n.key, n]));
  return Object.entries(liveRules(notes())).sort(byKey).map(([k, r]) => [k, r, byNote.get(k)]);
});
const tracked = once(trackedSessions);
// A session shown a rule before its move recorded the key it had then.
const shownTo = (t, n) => noteKeys(n).some(k => t.keys.has(k));
const rewords = once(() => new Set(proposalRows().filter(r => r.change === 'reword').map(r => r.id)));
// When each rule was first proposed, by the key it had then.
const firstRows = once(() => {
  const at = new Map();
  for (const r of proposalRows()) if (typeof r.note === 'string' && typeof r.at === 'string' && !at.has(r.note)) at.set(r.note, r.at);
  return at;
});

// Sessions are known only by the prefix an Evidence line gives; one whose markers were pruned, or that ran before
// the hooks recorded deliveries, is unknown. A reword's Evidence line is the remedy rather than a correction, so its
// session isn't one, and nor is a session that only backed the rule with a source or the agent's reading of one. The
// session the rule came from is taken before those are left out, so a rule born from a source still counts the first
// correction after it.
const BACKING = new Set(['source', "agent's reading"]);
function correctedAgain() {
  const seen = (s, n) => {
    const t = tracked().find(x => x.id.startsWith(s));
    return !t ? 'unknown' : shownTo(t, n) ? 'shown' : 'not shown';
  };
  return liveNotes().flatMap(([k, , n]) => {
    const [first] = evidenceSessions(n, rewords());
    const later = evidenceSessions(n, rewords(), BACKING).filter(s => s !== first);
    return later.length ? [`- ${k}: ${later.map(s => `session ${s} ${seen(s, n)}`).join(', ')}`] : [];
  });
}

// Counts the registered sessions in the rule's domain, active since it was written, that aren't in its Evidence. A
// rule with an inbox row was written at that row's time; one written by hand is dated only by its created day.
function neverShown() {
  const registered = tracked().filter(t => t.cwd !== null);
  const domains = new Map(registered.map(t => [t.id, sessionDomains(t.id, t.cwd)]));
  return liveNotes().flatMap(([k, r, n]) => {
    if (tracked().some(t => shownTo(t, n))) return [];
    const created = validDay(n.data.created) ? n.data.created : '';
    const behind = new Set(evidenceSessions(n));
    const written = noteKeys(n).flatMap(key => firstRows().get(key) ?? []).sort()[0];
    const missed = registered.filter(t => (r.domain === 'global' || domains.get(t.id).includes(r.domain))
      && (written && t.last ? t.last >= written : localDay(t.last) >= created) && !behind.has(t.name)).length;
    return missed ? [{ k, missed, line: `- ${k}: ${plural(missed, 'session')}${created ? ` since ${created}` : ''}` }] : [];
  }).sort((a, b) => b.missed - a.missed || cmp(a.k, b.k)).map(x => x.line);
}

function globPairs() {
  const rules = liveNotes().filter(([, r]) => r.applies_to?.length);
  // Knowledge rules rank first by how their versions fit the projects this folder reaches.
  const fit = fitIn(sessionReach(cwdOf({})), cwdOf({}));
  const order = (na, nb) => {
    const rank = rankPair(na, nb, { fit });
    return !rank ? '' : ` · ${rank.first ? `${rank.first.key} ranks first` : 'neither ranks first'}: ${rank.why}`;
  };
  return rules.flatMap(([a, ra, na], i) => rules.slice(i + 1).flatMap(([b, rb, nb]) => {
    const pair = sharedFiles(ra, rb);
    return pair ? [`- ${a} and ${b}, on ${ra.topic}: '${pair[0]}' and '${pair[1]}'${order(na, nb)}`] : [];
  }));
}

const sourcePages = once(() => notes().filter(isSourcePage));
const resolve = once(() => resolver(notes()));

const chains = once(sourceChains);
const listed = once(folderNames);

// A file in a bundle is cited as part of the bundle, the one source a source page names. A page of a doc set is a source
// of its own, with its own copies.
const sourceKey = x => {
  const { file, bundle } = sourceItem(x);
  return (bundle && !isDocSet(bundle, listed()) ? bundle : file) ?? x;
};
const citations = once(() => noteCitations(notes(), chains()));
const derived = once(() => readDerived() ?? {});

// The copies of each source a note cites that are later in its chain than the latest one it cites, as [id, copies].
const laterCopies = n => [...citations()(n).latest].flatMap(([id, i]) => {
  const newer = newerCopies(chains(), id, i);
  return newer.length ? [[id, newer]] : [];
});

// A knowledge rule states a fact as of a day, so a source page on its topic dated after it, that the rule neither
// cites in its Evidence nor links, may say the fact has changed. So may a source page in any domain, on any topic, whose
// source is a later copy of one the rule cites.
function newerSources() {
  const dated = sourcePages().filter(s => s.topic && validDay(s.data.source_date)).sort((a, b) => cmp(a.key, b.key));
  return liveNotes().flatMap(([k, r, n]) => {
    if (!validDay(n.as_of)) return [];
    const after = dated.filter(s => s.domain === r.domain && s.topic === r.topic && s.data.source_date > n.as_of);
    const copies = new Set(laterCopies(n).flatMap(([, rels]) => rels));
    const later = copies.size ? sourcePages().filter(s => copies.has(sourceItem(s.data.source).file)) : [];
    const linked = new Set(linkedKeys(n, resolve()));
    const cited = new Set(evidenceSources(n).map(sourceKey));
    const newer = [...new Set([...after, ...later])].filter(s => !linked.has(s.key) && !cited.has(sourceKey(s.data.source))).sort((a, b) => cmp(a.key, b.key));
    const shown = s => (validDay(s.data.source_date) ? `${s.key} (dated ${s.data.source_date})` : `${s.key} (a later copy)`);
    return newer.length ? [`- ${k}, as of ${n.as_of}: ${joinList(newer.map(shown), 'and')}`] : [];
  });
}

// A note stays listed until its text changes, as the hooks label it, under each source build found changed. A line a
// source, since one refresh can leave a hundred notes on a few sources; its source page comes first, since re-pointing
// it clears the notes that cite the source only through a link to it.
function unverifiedNotes() {
  const ofPage = sourceIds(chains()).ofPage;
  const group = () => ({ since: null, pages: [], notes: [] });
  const bySource = new Map(), gone = group();
  for (const n of [...notes()].sort((a, b) => cmp(a.key, b.key))) {
    const unverified = unverifiedNow(derived(), n);
    if (!unverified) continue;
    const { since, sources } = unverified;
    const ids = Array.isArray(sources) ? sources.filter(id => chains().chains.has(id)) : [];
    for (const id of ids.length ? ids : [null]) {
      const g = id === null ? gone : bySource.get(id) ?? bySource.set(id, group()).get(id);
      if (validDay(since) && (!g.since || since < g.since)) g.since = since;
      if (id !== null && isSourcePage(n) && ofPage(n) === id) g.pages.push(n.key);
      else g.notes.push(n.key);
    }
  }
  const tail = g => `since ${g.since ?? '(no date)'}${g.pages.length ? ` · source page${g.pages.length > 1 ? 's' : ''} ${g.pages.join(', ')}` : ''}`
    + `${g.notes.length ? ` · ${plural(g.notes.length, 'note')}: ${g.notes.join(', ')}` : ''}`;
  return [
    ...[...bySource].sort(byKey).map(([id, g]) => {
      const copy = chains().chains.get(id).at(-1);
      const text = webTextOf(copy);
      return `- ${id}: newer copy ${copy}${text ? `, as text ${text}` : ''} ${tail(g)}`;
    }),
    ...(gone.notes.length ? [`- (sources no longer in raw/refs/) ${tail(gone)}`] : []),
  ];
}

function failedChecks() {
  const sources = derived().sources ?? {};
  const failed = Object.keys(sources).sort(cmp).filter(id => sources[id]?.result === 'failed');
  const refused = failed.filter(id => refuses(sources[id]));
  return [
    ...failed.filter(id => !refuses(sources[id])).map(id => `- ${id}: last checked ${sources[id].checked ?? 'never'} · ${sources[id].why}`),
    ...(refused.length ? [`- ${plural(refused.length, 'source')} that failed ${REFUSED_AFTER} or more checks in a row ${refused.length === 1 ? 'is' : 'are'} left out: refresh tries them less often, and .state/derived.json holds why.`] : []),
  ];
}

const unnamedSources = () => namelessSources(sourcePages(), chains());

function uncheckedQuotes() {
  if (linted().failed) throw new Error(linted().failed);
  return (linted().found.find(f => f.unchecked)?.unchecked ?? []).map(u => `- ${u.note} · ${u.cites} · "${clip(u.quote, 80)}"`);
}

function provisional() {
  return newestFirst(liveRows(subjectRows()).filter(r => r.status === 'provisional'))
    .map(r => `- ${localDay(r.at)} · ${projectName(r.project)}/${r.subject} · ${r.question}: "${r.pick}" (${r.id})`);
}

// A drop writes no note and needs no consent, so any session's shell can make one: the user sees each here.
function queueDrops() {
  const rows = queueRows();
  const keyOf = new Map(rows.filter(r => !r.decides).map(r => [r.id, r.key]));
  return newestFirst(rows.filter(r => r.decides && r.decision === 'dropped'))
    .map(r => `- ${r.decides} · ${keyOf.get(r.decides) ?? 'no entry'} · dropped ${localDay(r.at)} in session ${sessionName(String(r.session), r.agent)}`);
}

const knowledgeWithPackage = () => liveNotes().filter(([, r]) => namesPackage(r));

// /lint drafts a reword that fills each version in, once a reader can say what it is. A requires the user wrote wins over
// checked_with, so a rule with one needs none.
function uncheckedVersions() {
  if (!anyReaders()) return ['No version readers set.'];
  return knowledgeWithPackage().filter(([, r]) => !r.checked_with && !hasRequires(r)).map(([k, r]) => `- ${k}: ${packageId(r.package)}`);
}

// The versions read at one project root: those of the domains whose project it is, and global's. A domain whose project
// is a folder above it is read at that folder, its own root, so each version is named for the folder it was read in.
function rootVersions(root) {
  const own = domainsFor(root).filter(h => pathKey(h.root) === pathKey(root));
  return projectVersions(own, root, root);
}

// Every project a reader has read, not only this folder's, since /lint drafts a retirement for each rule listed. A rule
// whose retirement is open, or the user dropped, is left out.
function pastVersion() {
  const asked = retirementsAsked();
  const rules = liveNotes().filter(([k, r]) => checkedWithOnly(r) && !asked.has(k));
  if (!rules.length) return [];
  const projects = liveRoots().map(root => ({ root, versions: rootVersions(root) }));
  return rules.flatMap(([k, r]) => {
    const found = projects.flatMap(({ root, versions }) => pastVersions(r, versions).map(v => `${v} in ${root}`));
    return found.length ? [`- ${k}: checked with ${r.checked_with} · ${packageId(r.package)} ${joinList(found, 'and')}`] : [];
  });
}

// A session's projects: the roots of its domains, or the work tree its cwd is in.
const projectsOf = t => {
  const hits = sessionHits(t.id, t.cwd);
  return hits.length ? hits.map(h => h.root) : [rootOutside(hits, t.cwd)].filter(Boolean);
};
// A marker is a file or a link to one, as reach reads it. A worktree's or submodule's .git file marks no kind of project.
const rootFiles = root => {
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(e => (e.isFile() || (e.isSymbolicLink() && isFileAt(path.join(root, e.name)))) && isMarkerName(e.name) && e.name.toLowerCase() !== '.git')
      .map(e => e.name);
  } catch { return []; }
};

// A file every project shown a global rule has at its root, and some other project lacks, marks the kind of project the
// rule is about. No name is built in. A name every project has is in every other project too, so it marks none.
function domainCandidates() {
  const registered = tracked().filter(t => t.cwd !== null).map(t => ({ t, roots: projectsOf(t) }));
  const files = new Map();
  for (const { roots } of registered) for (const root of roots) if (!files.has(pathKey(root))) files.set(pathKey(root), new Set(rootFiles(root)));
  const [any, ...more] = files.values();
  const everywhere = new Set([...(any ?? [])].filter(name => more.every(f => f.has(name))));
  const byName = new Map();
  for (const [k, r, n] of liveNotes()) {
    if (r.domain !== 'global' || !r.applies_to?.length) continue;
    const shown = new Set(registered.filter(x => shownTo(x.t, n)).flatMap(x => x.roots.map(root => pathKey(root))));
    if (shown.size < config().suggestAfterProjects) continue;
    const [first, ...rest] = [...shown].map(root => files.get(root));
    for (const name of first) {
      if (everywhere.has(name) || !rest.every(f => f.has(name))) continue;
      const got = byName.get(name) ?? byName.set(name, { roots: new Set(), rules: [] }).get(name);
      for (const root of shown) got.roots.add(root);
      got.rules.push(k);
    }
  }
  return [...byName].sort(([a], [b]) => cmp(a, b)).map(([name, { roots, rules }]) => `- ${name}: ${plural(roots.size, 'project')} · ${rules.join(', ')}`);
}

const pagesOf = kind => notes().filter(n => n.type === 'page' && n.kind === kind);

function entityCandidates() {
  const paged = new Set(pagesOf('entity').map(n => packageId(n.data.package)).filter(Boolean));
  const byPackage = new Map();
  for (const [k, r] of knowledgeWithPackage()) {
    const id = packageId(r.package);
    if (!paged.has(id)) byPackage.set(id, [...(byPackage.get(id) ?? []), k]);
  }
  return [...byPackage].filter(([, keys]) => keys.length >= config().pages.entityAfterRules).sort(byKey)
    .map(([id, keys]) => `- ${id}: ${plural(keys.length, 'rule')} · ${keys.join(', ')}`);
}

// Two entity pages in one domain that do the same job, with no synthesis page comparing them.
function comparisonCandidates() {
  const compared = pagesOf('synthesis').map(n => new Set(comparedKeys(n, resolve())));
  const byJob = new Map();
  for (const n of pagesOf('entity')) {
    if (!filled(n.data.job)) continue;
    const job = `${n.domain}|${n.data.job.trim().toLowerCase()}`;
    byJob.set(job, [...(byJob.get(job) ?? []), n]);
  }
  return [...byJob.values()].flatMap(pages => pages.flatMap((a, i) => pages.slice(i + 1).flatMap(b => (
    compared.some(keys => keys.has(a.key) && keys.has(b.key)) ? [] : [`- ${a.key} and ${b.key}: ${a.data.job.trim()}`]))));
}

// A topic page links its rules under ## Rules, so a session that reads it finds them all.
function rollupCandidates() {
  const pages = byTopic(notes().filter(isTopicPage));
  return [...topicNotes(notes())].flatMap(([d, topics]) => [...topics].flatMap(([t, rules]) => {
    if (rules.length < config().pages.rollupAfterRules) return [];
    const page = pages.get(d)?.get(t)?.[0];
    if (!page) return [`- ${d}, ${t}: ${plural(rules.length, 'rule')}, no topic page`];
    const linked = new Set(linksUnder(page, 'Rules').map(x => resolve()(x)));
    const missing = rules.map(r => r.key).filter(k => !linked.has(k));
    return missing.length ? [`- ${d}, ${t}: ${page.rel} doesn't link ${joinList(missing, 'or')} under ## Rules`] : [];
  })).sort();
}

const addDays = (d, n) => {
  const [y, m, day] = d.split('-').map(Number);
  return today(new Date(y, m - 1, day + n));
};

// The latest deletion drafted for each page, open or dropped, by its path: upkeep runs daily, so it skips a page whose
// deletion waits for the user or that the user turned down.
const deletions = once(() => {
  const rows = queueRows();
  const decided = new Map(rows.filter(r => r.decides && ['kept', 'dropped'].includes(r.decision)).map(r => [r.decides, r.decision]));
  const out = new Map();
  for (const r of rows) {
    if (r.decides || r.kind !== 'page' || r.fields?.delete !== true || typeof r.fields.page !== 'string' || decided.get(r.id) === 'kept') continue;
    out.set(r.fields.page, { id: r.id, decision: decided.get(r.id) ?? 'open' });
  }
  return out;
});

// Pages no session outside the vault folder was served or opened in the last unusedAfterDays, with what to do with each.
// Nothing is listed until usage has been recorded that long, or every page would look unused on the day it starts.
// A source page counts as used when its source was, and stays while another page links it, since it backs that page.
const unused = once(() => {
  const days = config().pages.unusedAfterDays;
  const since = today(new Date(Date.now() - days * 864e5));
  const { first, rows } = usageRows(since);
  if (!first) return { wait: `No usage recorded yet: pages are listed once it covers ${days} days.` };
  if (first > since) return { wait: `Usage recorded since ${first}: pages are listed from ${addDays(first, days)}, once it covers ${days} days.` };
  const hit = new Set(rows.filter(r => !r.vault).flatMap(r => r.keys));
  const ids = sourceIds(chains());
  const usedSources = new Set([...hit].filter(k => k.startsWith('raw/')).map(ids.of));
  const linked = new Set(notes().flatMap(n => linkedKeys(n, resolve()).filter(k => k && k !== n.key)));
  const topicPages = byTopic(notes().filter(isTopicPage));
  const createdOf = n => (validDay(n.data.created) ? n.data.created : Number.isFinite(n.saved) ? today(new Date(n.saved)) : '');
  return {
    // Upkeep leaves a page the model knows be, and one it applies at work unprompted is sent to no session on that model.
    pages: notes().filter(n => n.type === 'page' && !knownNow(n) && !markBy(n, 'applied')).flatMap(n => {
      const created = createdOf(n);
      if (!created || created > since || noteKeys(n).some(k => hit.has(k))) return [];
      let action;
      if (isSourcePage(n)) {
        if (usedSources.has(ids.ofPage(n)) || noteKeys(n).some(k => linked.has(k))) return [];
        action = "delete with the user's yes; raw/ keeps the source";
      } else if (isTopicPage(n)) action = "rework its keywords and summary, or merge the topic with the user's yes";
      else {
        const top = topicPages.get(n.domain)?.get(n.topic)?.[0];
        action = top ? `merge into ${top.key}` : "delete with the user's yes";
      }
      const mine = n.author === 'user' ? "; it is the user's page" : '';
      const asked = deletions().get(n.rel);
      const mark = !asked ? '' : asked.decision === 'dropped' ? `; the user dropped its deletion, \`${asked.id}\`` : `; its deletion is queued as \`${asked.id}\``;
      return [{ n, line: `- ${n.key} (${n.kind ?? 'page'}, created ${created}): ${action}${mine}${mark}` }];
    }).sort((a, b) => cmp(a.n.key, b.n.key)),
  };
});

function unusedPages(max = 20) {
  const { wait, pages } = unused();
  if (wait) return [wait];
  if (!pages.length) return [];
  const kinds = new Map();
  for (const { n } of pages) kinds.set(n.kind ?? 'page', (kinds.get(n.kind ?? 'page') ?? 0) + 1);
  const counts = [...kinds].sort((a, b) => b[1] - a[1] || cmp(a[0], b[0])).map(([k, c]) => `${c} ${k}`).join(', ');
  const more = pages.length - max;
  return [`${plural(pages.length, 'page')}: ${counts}.`, ...pages.slice(0, max).map(p => p.line),
    ...(more > 0 ? [`${more} more: ${toolCommand('review.mjs', 'unused')} lists them all.`] : [])];
}

// The blocks the build and the age tool write into a page, and the updated day, which don't change what the page says.
const GENERATED = /<!-- (tldr|age):start -->[\s\S]*?<!-- \1:end -->\n?|^updated:.*\n/gm;
const MAX_LINES = 4;

// The lines of after that before lacks, and the lines of before that after lacks, ignoring the generated blocks, as
// "+ line" and "- line"; empty when the page differs only in them.
function changedLines(before, after) {
  const lines = t => t.replace(GENERATED, '').split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean);
  const count = ls => ls.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map());
  const had = count(lines(before));
  const has = count(lines(after));
  const left = (ls, other) => ls.filter(l => { const c = other.get(l) ?? 0; if (c) other.set(l, c - 1); return !c; });
  return [...left(lines(after), had).map(l => `+ ${clip(l, 100)}`), ...left(lines(before), has).map(l => `- ${clip(l, 100)}`)];
}

// What changed in each of the notes since the snapshot /lint took first: a Map from rel to its changed lines, or to
// null for a note the snapshot lacks. A note whose only change is in the generated blocks is left out. With no
// snapshot from before the last run, every note is kept with nothing said of it.
function sinceSnapshot(list, since) {
  const dir = vaultPath('.claude', 'backups', 'wiki.git');
  const wiki = vaultPath('wiki');
  const out = new Map(list.map(n => [n.rel, undefined]));
  try {
    if (!fs.existsSync(path.join(dir, 'HEAD'))) return out;
    const rev = backupBefore(dir, wiki, since);
    if (!rev) return out;
    const then = backupTexts(dir, wiki, rev, list.map(n => n.rel.replace(/^wiki\//, '')));
    for (const n of list) {
      const before = then.get(n.rel.replace(/^wiki\//, ''));
      if (before === null) { out.set(n.rel, null); continue; }
      const lines = changedLines(before, fs.readFileSync(vaultPath(...n.rel.split('/')), 'utf8'));
      if (lines.length) out.set(n.rel, lines); else out.delete(n.rel);
    }
  } catch { /* an unreadable backup leaves the list as mtimes give it */ }
  return out;
}

// /lint's reading step takes these topics whole, since a contradiction or repeat new since the last run has a changed
// note in it. Read before runStatus stamps this run.
function changedTopics() {
  const since = lintSince();
  if (!since) return ['- No /lint has run yet: read the whole wiki.'];
  const changed = notes().filter(n => n.saved > since);
  const diffs = sinceSnapshot(changed, since);
  const by = new Map();
  for (const n of changed.filter(n => diffs.has(n.rel))) {
    const t = `${n.domain}/${n.topic ?? 'general'}`;
    by.set(t, [...(by.get(t) ?? []), n]);
  }
  const show = n => {
    const d = diffs.get(n.rel);
    if (d === undefined) return [];
    if (d === null) return [`    ${n.slug}: new`];
    return [`    ${n.slug}:`, ...d.slice(0, MAX_LINES).map(l => `      ${l}`), ...(d.length > MAX_LINES ? [`      ... ${d.length - MAX_LINES} more changed lines`] : [])];
  };
  return [...by].sort(([a], [b]) => a.localeCompare(b)).flatMap(([t, ns]) => [
    `- ${t}: ${plural(ns.length, 'changed note')}: ${clip(ns.map(n => n.slug).sort().join(', '), 200)}`,
    ...ns.sort((a, b) => cmp(a.slug, b.slug)).flatMap(show),
  ]);
}

// A catalog search labels both, and ranks a replaced part below the newer dated ones its search finds.
const ages = once(catalogAges);
const replacedFiles = () => ages().replaced.map(x => `- ${x.file} (${age(x)}): ${plural(x.parts, 'part')}, by ${x.by.file}, a newer ${x.by.kind} reference (${age(x.by)})`);
const outdatedParts = () => ages().outdated.map(x => `- ${x.file}: ${plural(x.parts, 'part')}: ${clip(x.uses.join('; '), 300)}`);

const status = () => [
  lintLine(), '', 'Hook health', ...hookHealth(),
  ...section('Listed topics no rule has yet', emptyTopics),
  ...section('Rules corrected again in later sessions', correctedAgain),
  ...section('Rules no session was shown', neverShown),
  ...section('Topics with notes changed since the last /lint', changedTopics),
  ...section('Rules on one topic whose globs overlap', globPairs),
  ...section('Knowledge rules a newer source on their topic may override', newerSources),
  ...section('Notes a changed source has left unverified', unverifiedNotes),
  ...section('Source checks that failed', failedChecks),
  ...section("Quotes lint can't check", uncheckedQuotes),
  ...section('Provisional picks not yet confirmed', provisional),
  ...section('Review queue entries dropped', queueDrops),
  ...section('Knowledge rules with a package and no checked_with', uncheckedVersions),
  ...section('Rules past their version in a project', pastVersion),
  ...section('Global rules that keep matching one kind of project', domainCandidates),
  ...section('Libraries with enough rules for an entity page', entityCandidates),
  ...section('Entity pages that do the same job, with no comparison', comparisonCandidates),
  ...section('Topics whose rules need a topic page to roll them up', rollupCandidates),
  ...section('Pages no session was served or opened', unusedPages),
  ...section('Sources in raw/refs/ no source page names', () => unnamedSources().map(f => `- ${f}`)),
  ...section('Catalog parts a newer reference of the same kind replaced, by file', replacedFiles),
  ...section("Catalog parts that use what the engine's API reference deprecates or doesn't list", outdatedParts),
].join('\n');

function runStatus() {
  console.log(status());
  const { counts } = linted();
  if (counts) guarded('lint log', () => appendLog([`lint · ${counts}`]));
  // /lint runs status first, so this is what quiets the session-start error line and reminder. A failed stamp is
  // logged, and session start reports it.
  guarded('lint stamp', lintRan);
  // Session start clears old sessions a few at a time; /lint clears the rest.
  guarded('tidy', () => tidy({ full: true }));
}

// Upkeep runs /lint's steps with no one to read them, so it leaves the stamp that quiets the hook-error line, and the
// tidy of old sessions, to the user's /lint, and marks only that it ran. What it finds contradicting is recorded for the
// user, never fixed.
function found(sid) {
  const entry = callerEntry(sid, { noId: "there's no session id. Pass it as an argument, or run this from the agent's own shell, which sets its session variable.", pass: '' });
  const p = readInput();
  const extra = Object.keys(p).find(k => !['keys', 'what'].includes(k));
  if (extra) refuse(`${extra} isn't a field; give keys and what.`);
  const keys = lines(p, 'keys');
  const what = line(p, 'what');
  if (new Set(keys).size < 2) refuse('keys must list two or more notes, as <domain>/<slug>.');
  const noteAt = new Map(notes().map(n => [n.key, n]));
  const missing = keys.filter(k => !noteAt.has(k));
  if (missing.length) refuse(`the vault has no note ${joinList(missing, 'or')}.`);
  const r = recordFound({ keys, what, name: shortName(sid, entry.agent), sid, savedOf: k => noteAt.get(k).saved });
  console.log(r.again ? `Not recorded: it is already recorded as \`${r.id}\`, and none of its notes changed since.` : `Recorded \`${r.id}\` in changes.md for the user; no note is changed.`);
}

const COMMANDS = {
  status: runStatus,
  done: lintDone,
  upkeep: () => console.log(status()),
  'upkeep-done': upkeepDone,
  unused: () => console.log(unusedPages(Infinity).join('\n') || 'Every page was served or opened.'),
  sources: () => console.log(unnamedSources().join('\n') || 'Every file in raw/refs/ has a source page.'),
};
const USAGE = `usage: ${[...Object.keys(COMMANDS), 'found [session-id] < {"keys": [...], "what": "..."}'].map(c => `node tools/review.mjs ${c}`).join('\n       ')}`;

const [cmd, ...rest] = process.argv.slice(2);
try {
  if (cmd === 'found' && rest.length <= 1) found(rest[0] ?? currentSession()?.id);
  else if (!Object.hasOwn(COMMANDS, cmd) || rest.length) throw new UsageError();
  else COMMANDS[cmd]();
} catch (e) {
  if (e instanceof UsageError) {
    console.error(e.message ? `${e.message}\n${USAGE}` : USAGE);
    process.exitCode = 2;
  } else {
    console.error(`review failed: ${e.message}`);
    process.exitCode = 1;
  }
}
