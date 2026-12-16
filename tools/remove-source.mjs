import fs from 'node:fs';
import { vaultPath, inside, filesIn, today, appendLog, moveAside, plural } from './lib/vault.mjs';
import { loadNotes, isSourcePage } from './lib/rules.mjs';
import { sourceChains, sourceIds, noteCitations, alsoSaved, refSources, hashFile, copyStem } from './lib/sources.mjs';
import { build } from './lib/build.mjs';

const USAGE = `usage: node tools/remove-source.mjs <file under raw/refs/>
       node tools/remove-source.mjs --undo <folder under raw/removed/>
Sets a saved source aside: every copy of it in raw/refs/ and the text extract.mjs pulled from each go to a new folder
under raw/removed/, which --undo puts back. It refuses a source a note cites, and a file in a bundle folder.`;

const fail = (msg, code = 1) => { console.error(msg); process.exit(code); };
const REMOVED = vaultPath('raw', 'removed');
const exists = rel => fs.existsSync(vaultPath(...rel.split('/')));
// The vault-relative path of a file or folder named on the command line, absolute or from the vault, or null when it is
// outside the vault.
const relOf = arg => inside(vaultPath(), arg, vaultPath());
// A move takes away the folders it left empty, down to raw/refs/ or derived/.
const topOf = rel => vaultPath(...rel.split('/').slice(0, rel.startsWith('raw/') ? 2 : 1));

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
  const citing = notes.filter(n => cites(n).ids.has(id) || (isSourcePage(n) && [ids.ofPage(n), ...alsoSaved(n).map(ids.of)].includes(id)));
  if (citing.length) fail(`${id} is cited by ${plural(citing.length, 'note')}, such as ${citing.slice(0, 3).map(n => n.key).join(', ')}; remove the citations first`);
  const texts = copies.map(c => `derived/${hashFile(c)}.md`).filter(exists);
  const files = [...new Set([...copies, ...texts])];
  let dest = `raw/removed/${today()}/${copyStem(copies[0])}`;
  for (let i = 2; exists(dest); i++) dest = `raw/removed/${today()}/${copyStem(copies[0])}-${i}`;
  // Under build.lock, as refresh saves copies, so a build can't read raw/refs/ halfway through.
  build({ apply: derived => { for (const f of files) moveAside(vaultPath(...f.split('/')), vaultPath(...`${dest}/${f}`.split('/')), topOf(f)); return derived; } });
  appendLog([`removed source ${id}: ${plural(files.length, 'file')} set aside in ${dest}`]);
  console.log([...files.map(f => `moved ${f}`), `${plural(files.length, 'file')} set aside in ${dest}; undo with node tools/remove-source.mjs --undo ${dest}`].join('\n'));
}

function undo(arg) {
  const dir = relOf(arg);
  if (!dir || !inside(REMOVED, vaultPath(...dir.split('/'))) || !exists(dir)) fail(`${arg} is not a folder under raw/removed/`, 2);
  const files = filesIn(vaultPath(...dir.split('/')));
  if (!files.length) fail(`${dir} holds no files`, 1);
  if (!files.every(f => /^(?:raw\/refs|derived)\//.test(f))) fail(`${dir} isn't the folder of one removal, which holds raw/refs/ and derived/; name a folder remove-source printed`, 2);
  const taken = files.filter(exists);
  if (taken.length) fail(`${plural(taken.length, 'file')} already exist, such as ${taken[0]}; nothing was put back`);
  build({ apply: derived => { for (const f of files) moveAside(vaultPath(...`${dir}/${f}`.split('/')), vaultPath(...f.split('/')), REMOVED); return derived; } });
  appendLog([`put back ${plural(files.length, 'file')} from ${dir}`]);
  console.log([...files.map(f => `restored ${f}`), `${plural(files.length, 'file')} put back from ${dir}`].join('\n'));
}

const args = process.argv.slice(2);
if (args.length === 1 && !args[0].startsWith('-')) remove(args[0]);
else if (args.length === 2 && args[0] === '--undo') undo(args[1]);
else fail(USAGE, 2);
