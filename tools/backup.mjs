import fs from 'node:fs';
import path from 'node:path';
import { vaultPath, vaultRel, withLock, isFileAt, writeText, writeJson } from './lib/vault.mjs';
import { backupInit, backupSnapshot, backupLog, backupFiles, backupRestore, backupCommit } from './lib/git.mjs';

const USAGE = `usage: node tools/backup.mjs [snapshot]
       node tools/backup.mjs log [<page or folder under wiki/>]
       node tools/backup.mjs restore <page or folder under wiki/> [--at <snapshot>] [--to <existing folder>] [--force]
snapshot commits what changed in wiki/ since the last one to .claude/backups/wiki.git, a repository with no remote.
log lists snapshots, or those that touched a page, deletions included. restore writes the page from a snapshot (the
latest unless --at) into wiki/, or into --to, and refuses to overwrite a file that exists unless --force.`;

const README = "Git history of the vault's wiki/ folder, kept by node tools/backup.mjs. Its work tree is wiki/, it has no remote, and it is not in the vault's own git. Restore with node tools/backup.mjs restore.\n";
const WIKI = vaultPath('wiki');
const GIT_DIR = vaultPath('.claude', 'backups', 'wiki.git');
const fail = (msg, code = 1) => { console.error(msg); process.exit(code); };

const [cmd = 'snapshot', ...rest] = process.argv.slice(2);
const flags = { at: 'HEAD', to: WIKI, force: false };
const words = [];
for (let i = 0; i < rest.length; i++) {
  if (rest[i] === '--force') flags.force = true;
  else if (rest[i] === '--at' || rest[i] === '--to') flags[rest[i].slice(2)] = rest[++i] ?? fail(USAGE, 2);
  else words.push(rest[i]);
}

// A path is relative to wiki/ and stays inside it; a revision never reads as an option.
const page = w => {
  const p = String(w ?? '.').replace(/\\/g, '/').replace(/^\.?\/+/, '').replace(/^wiki\//, '') || '.';
  if (path.posix.isAbsolute(p) || /^[a-z]:/i.test(p) || p.split('/').includes('..')) fail(`${w} is not a path under wiki/`, 2);
  return p;
};
if (!/^[\w][\w^~@{}./:-]*$/.test(flags.at)) fail(`${flags.at} is not a snapshot`, 2);
if (!['snapshot', 'log', 'restore'].includes(cmd) || (cmd === 'restore' ? words.length !== 1 : words.length > (cmd === 'log' ? 1 : 0))) fail(USAGE, 2);
if (!fs.existsSync(WIKI)) fail('there is no wiki/ folder to back up', 1);

try {
  if (cmd === 'snapshot') {
    withLock(vaultPath('.state', 'backup.lock'), () => {
      if (!fs.existsSync(path.join(GIT_DIR, 'HEAD'))) writeText(path.join(GIT_DIR, 'README.txt'), README);
      const first = backupInit(GIT_DIR, WIKI);
      const { commit, files } = backupSnapshot(GIT_DIR, WIKI, `snapshot ${new Date().toISOString()}`);
      // A snapshot with nothing to commit leaves the repository as it was, so the outcome checks read this instead.
      writeJson(vaultPath('.state', 'backup.json'), { at: new Date().toISOString() });
      console.log(commit ? `${first ? 'created the backup; ' : ''}snapshot ${commit}: ${files} changed file${files === 1 ? '' : 's'}` : 'no changes since the last snapshot');
    });
  } else {
    if (!fs.existsSync(path.join(GIT_DIR, 'HEAD'))) fail('no backup yet: run node tools/backup.mjs first', 1);
    if (cmd === 'log') {
      console.log(backupLog(GIT_DIR, WIKI, words[0] ? page(words[0]) : null, 30).trimEnd());
    } else {
      const want = page(words[0]);
      const files = backupFiles(GIT_DIR, WIKI, flags.at, want);
      if (!files.length) fail(`snapshot ${flags.at} holds no ${want}; node tools/backup.mjs log ${want} lists the snapshots that touched it`, 1);
      const dest = path.resolve(flags.to);
      if (!fs.statSync(dest, { throwIfNoEntry: false })?.isDirectory()) fail(`${flags.to} is not an existing folder`, 2);
      if (/^(?:raw|derived|\.state|\.live)(?:\/|$)/i.test(vaultRel(dest) ?? '')) fail(`${flags.to} is a folder only the vault's tools write; restore into wiki/ or a folder of your own`, 2);
      const there = files.filter(f => isFileAt(path.join(dest, ...f.split('/'))));
      if (there.length && !flags.force) fail(`${there.length} of ${files.length} file${files.length === 1 ? '' : 's'} already exist in ${dest}, such as ${there[0]}; add --force to overwrite, or --to <folder> to restore elsewhere`, 1);
      // The pages --force overwrites in wiki/ are saved in a snapshot first, so a restore can itself be undone. The
      // snapshot moves HEAD, so the revision is pinned before it.
      const at = backupCommit(GIT_DIR, WIKI, flags.at) || fail(`${flags.at} is not a snapshot`, 1);
      const saved = there.length && /^wiki(?:\/|$)/.test(vaultRel(dest) ?? '')
        ? withLock(vaultPath('.state', 'backup.lock'), () => backupSnapshot(GIT_DIR, WIKI, `snapshot before restoring ${want} from ${flags.at} ${new Date().toISOString()}`).commit)
        : null;
      backupRestore(GIT_DIR, dest, at, files);
      console.log(`restored ${files.length} file${files.length === 1 ? '' : 's'} from ${flags.at} into ${dest}${saved ? `; what it overwrote is in snapshot ${saved}` : ''}`);
    }
  }
} catch (e) {
  fail(`backup failed: ${e.message}`);
}
