import fs from 'node:fs';
import { vaultRel, vaultOwn, cwdOf, plainText, pathKey, guarded, logError } from '../vault.mjs';
import { observe } from '../canary.mjs';
import { checkArrivals } from '../arrivals.mjs';
import { refreshChanges } from '../changes.mjs';
import { loadNotesAsync, settledNotes, liveRules, deliverable, deliveryFor, ruleLine, fitContext } from '../rules.mjs';
import { changedFiles } from '../git.mjs';
import { checkDeadline } from '../deadline.mjs';
import { fileScope, dueRules, gatedFile } from '../scope.mjs';
import { turnStart, marked, markMany, markShown } from '../sessions.mjs';
import { rootOutside } from '../versions.mjs';
import { recordShellPages } from '../shell-pages.mjs';

// Triggers are tested against the whole file as it is now, since a shell command leaves no new text to test. A file too
// big to read in a hook fires no trigger.
const MAX_TEXT = 1 << 20;
function textOf(file, size) {
  if (size > MAX_TEXT) return '';
  try { return plainText(fs.readFileSync(file, 'utf8')); } catch { return ''; }
}

// The files changed in the project and saved since the turn began that no file edit call reached through the gate:
// what a shell command wrote, or the user saved in an editor meanwhile.
function shellWritten(event, cwd, since) {
  const files = [];
  for (const file of changedFiles(cwd) ?? []) {
    checkDeadline();
    if (vaultOwn(vaultRel(file)) || marked('gate', event.session, gatedFile(since, file))) continue;
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (st?.isFile() && st.mtimeMs >= since) files.push({ file, size: st.size });
  }
  return files;
}

// Each file's rules are listed under it; a rule already listed under an earlier file is named again without its text.
// Every rule due is marked gated on its file, so the next stop, and a later edit of that file, pass, and the markers
// alone keep it to one continuation per file.
export async function stop(event, agent) {
  try { await observe(event, agent); } catch (e) {
    if (e?.code === 'EDEADLINE' || e?.code === 'EBUDGET') throw e;
    // Another session is planning a run; a later turn asks again.
    if (e?.code !== 'ELOCKED') logError('canary', e);
  }
  guarded('arrivals', () => checkArrivals(event, agent));
  const sid = event.session;
  const since = sid ? turnStart(sid) : null;
  if (since === null) return null;
  // The edit hook journals a page edit before it lands, when changes.md can't list it yet, and a background subagent's may
  // land after its turn ended, so each turn's end lists what has landed since.
  guarded('changes', () => refreshChanges(2000));
  await recordShellPages(event);
  const cwd = cwdOf(event);
  const files = shellWritten(event, cwd, since);
  if (!files.length) return null;
  const scoped = files.map(f => ({ ...f, ...fileScope(f.file, cwd) }));
  const rules = liveRules(settledNotes(await loadNotesAsync([...new Set(scoped.flatMap(s => s.domains))])));
  const listed = new Set();
  const sections = [];
  const shared = deliveryFor([]);
  // Files of one project share its context, so its lockfiles are read once.
  const contexts = new Map();
  const contextFor = (reach, file) => {
    const fallback = rootOutside(reach, cwd, file);
    const fold = root => (typeof root === 'string' ? pathKey(root) : '');
    const key = JSON.stringify([...reach.map(h => [h.domain, fold(h.root)]), fold(fallback)]);
    if (!contexts.has(key)) contexts.set(key, deliveryFor(reach, shared, cwd, fallback));
    return contexts.get(key);
  };
  for (const { file, size, matching, hits: reach } of scoped) {
    checkDeadline();
    const hits = dueRules(event, deliverable(matching(rules), contextFor(reach, file)), () => textOf(file, size));
    if (!hits.length) continue;
    sections.push({
      noun: 'rule', head: `${hits[0].rel}:`, hits,
      items: hits.map(h => (listed.has(h.key) ? `- ${h.key}` : (listed.add(h.key), ruleLine(h.key, h.note)))),
    });
  }
  if (!sections.length) return null;
  const lead = sections.length === 1
    ? 'Rules apply to a file this turn wrote. Re-read the change against them before you stop.'
    : 'Rules apply to files this turn wrote. Re-read the changes against them before you stop.';
  const { text, kept } = fitContext([lead, ...sections], { gap: '\n' });
  markMany('gate', sid, sections.flatMap(s => s.hits.map(h => h.id)));
  markShown(sid, [...new Set(sections.flatMap((s, i) => s.hits.slice(0, kept[i + 1]).map(h => h.key)))]);
  return { context: text };
}
