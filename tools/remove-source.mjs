import fs from 'node:fs';
import { vaultPath, vaultRel, inside, filesIn, today, appendLog, moveAside, removeAside, writeJson, plural } from './lib/vault.mjs';
import { loadNotes, isSourcePage, escapeRegExp } from './lib/rules.mjs';
import { sourceChains, sourceIds, noteCitations, alsoSaved, refSources, hashFile, copyStem } from './lib/sources.mjs';
import { build } from './lib/build.mjs';

const USAGE = `usage: node tools/remove-source.mjs <file under raw/refs/>
       node tools/remove-source.mjs --undo <folder under raw/removed/>
Sets a saved source aside: every copy of it in raw/refs/ and the text extract.mjs pulled from each go to a new folder
under raw/removed/ with refresh's schedule for it, which --undo puts back. It refuses a source a note cites, and a file
in a bundle folder.`;

const fail = (msg, code = 1) => { console.error(msg); process.exit(code); };
const abs = rel => vaultPath(...rel.split('/'));
const REMOVED = abs('raw/removed');
const SCHEDULE = 'schedule.json';
const exists = rel => fs.existsSync(abs(rel));
// A path on the command line is taken from the vault, wherever the shell is.
const relOf = arg => vaultRel(arg, vaultPath());
// A move takes away the folders it left empty, down to raw/refs/ or derived/.
const topOf = rel => abs(rel.split('/').slice(0, rel.startsWith('raw/') ? 2 : 1).join('/'));
// Under build.lock, as refresh saves copies, so a build can't read raw/refs/ halfway through. A move that fails partway
// puts back the files already moved, so a source is never left half gone.
// edit changes derived.json once the files are moved.
function moveAll(pairs, stop, edit = d => d) {
  const apply = derived => {
    const done = [];
    try {
      for (const [from, to] of pairs) { moveAside(abs(from), abs(to), stop(from)); done.push([from, to]); }
    } catch (e) {
      for (const [from, to] of done.reverse()) moveAside(abs(to), abs(from), stop(to));
      throw new Error(`nothing was moved: ${e.message}`);
    }
    return edit(derived);
  };
  try { build({ apply }); } catch (e) { fail(e.message); }
}
// Copies with the same bytes share one derived text, so a text another file of raw/refs/ still has stays. Only files of
// a copy's size are hashed, which keeps this from reading all of raw/refs/.
function textsOf(copies) {
  const sizeOf = rel => fs.statSync(abs(rel)).size;
  const sizes = new Set(copies.map(sizeOf));
  const kept = new Set(filesIn(abs('raw/refs'), '', 'raw/refs').filter(f => !copies.includes(f) && sizes.has(sizeOf(f))).map(hashFile));
  return copies.map(hashFile).filter(h => !kept.has(h)).map(h => `derived/${h}.md`).filter(exists);
}

function remove(arg) {
  const rel = relOf(arg);
  if (!rel?.startsWith('raw/refs/') || !exists(rel)) fail(`${arg} is not a file under raw/refs/`, 2);
  if (!refSources().loose.includes(rel)) fail(`${rel} is in a bundle folder, which is one source with its folder; remove-source sets aside loose files only`, 2);
  const chains = sourceChains();
  const ids = sourceIds(chains);
  const id = ids.of(rel);
  const copies = (chains.chains.get(id) ?? [rel]).filter(exists);
  const notes = loadNotes();
  const cites = noteCitations(notes, chains);
  const citesId = n => cites(n).ids.has(id);
  const pageOf = n => isSourcePage(n) && [ids.ofPage(n), ...alsoSaved(n).map(ids.of)].includes(id);
  // A copy no chain tracks, such as a PDF or a file saved with no URL, is cited only by its path, which the text names,
  // or by an Obsidian link, which may give the file's name alone and leave out a .md. A name alone that a note also has
  // links that note, which Obsidian picks first.
  const slugs = new Set(notes.map(n => n.key.split('/').at(-1).toLowerCase()));
  const names = copies.flatMap(c => [c, c.split('/').at(-1)].flatMap(x => [x, x.replace(/\.md$/i, '')])).filter(x => x.includes('/') || !slugs.has(x.toLowerCase()));
  const link = new RegExp(`\\[\\[(?:${[...new Set(names)].map(escapeRegExp).join('|')})(?:[\\]|#^]|$)`, 'im');
  const named = n => { const text = fs.readFileSync(abs(n.rel), 'utf8'); return copies.some(c => text.includes(c)) || link.test(text); };
  const citing = notes.filter(n => citesId(n) || pageOf(n) || named(n));
  if (citing.length) fail(`${id} is cited by ${plural(citing.length, 'note')}, such as ${citing.slice(0, 3).map(n => n.key).join(', ')}; remove the citations first`);
  const texts = textsOf(copies);
  // A page a browser saved whole keeps what it shows in <name>_files/ beside it.
  const shown = copies.filter(c => /\.html?$/i.test(c)).flatMap(c => {
    const dir = c.replace(/\.html?$/i, '_files');
    return filesIn(abs(dir)).map(x => `${dir}/${x}`);
  });
  const files = [...new Set([...copies, ...shown, ...texts])];
  const base = `raw/removed/${today()}/${copyStem(copies[0])}`;
  let dest = base;
  for (let i = 2; exists(dest); i++) dest = `${base}-${i}`;
  moveAll(files.map(f => [f, `${dest}/${f}`]), topOf, derived => {
    writeJson(abs(`${dest}/${SCHEDULE}`), { id, schedule: derived.sources?.[id] ?? null });
    return derived;
  });
  appendLog([`removed source ${id}: ${plural(files.length, 'file')} set aside in ${dest}`]);
  console.log([...files.map(f => `moved ${f}`), `${plural(files.length, 'file')} set aside in ${dest}; undo with node tools/remove-source.mjs --undo ${dest}`].join('\n'));
}

function undo(arg) {
  const dir = relOf(arg);
  if (!dir || !inside(REMOVED, abs(dir)) || !exists(dir)) fail(`${arg} is not a folder under raw/removed/`, 2);
  const all = filesIn(abs(dir));
  const files = all.filter(f => f !== SCHEDULE);
  if (!files.length) fail(`${dir} holds no files`, 1);
  if (!files.every(f => /^(?:raw\/refs|derived)\//.test(f))) fail(`${dir} isn't the folder of one removal, which holds raw/refs/ and derived/; name a folder remove-source printed`, 2);
  const taken = files.filter(exists);
  if (taken.length) fail(`${plural(taken.length, 'file')} already exist, such as ${taken[0]}; nothing was put back`);
  let saved = null;
  try { saved = all.includes(SCHEDULE) ? JSON.parse(fs.readFileSync(abs(`${dir}/${SCHEDULE}`), 'utf8')) : null; } catch {}
  moveAll(files.map(f => [`${dir}/${f}`, f]), () => REMOVED, derived => (saved?.id && saved.schedule ? { ...derived, sources: { ...derived.sources, [saved.id]: saved.schedule } } : derived));
  if (all.includes(SCHEDULE)) removeAside(abs(`${dir}/${SCHEDULE}`), REMOVED);
  appendLog([`put back ${plural(files.length, 'file')} from ${dir}`]);
  console.log([...files.map(f => `restored ${f}`), `${plural(files.length, 'file')} put back from ${dir}`].join('\n'));
}

const args = process.argv.slice(2);
if (args.length === 1 && !args[0].startsWith('-')) remove(args[0]);
else if (args.length === 2 && args[0] === '--undo') undo(args[1]);
else fail(USAGE, 2);
