import fs from 'node:fs';
import path from 'node:path';

// The copy of tools/ in <root>/.live/ that .live/current names, or null when there is none whole. Imported by the
// plugin's launchers from their own tools/ and by the server from its .live copy, so it uses nothing but node.
export const TREE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

export function installedCopy(root) {
  const live = path.join(root, '.live');
  let sha;
  try { sha = fs.readFileSync(path.join(live, 'managed'), 'utf8').trim(); }
  catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  if (!TREE.test(sha)) throw new Error('Invalid .live/managed release id');
  const dir = path.join(live, 'installed', sha);
  if (fs.readFileSync(path.join(dir, '.tree'), 'utf8').trim() !== sha) throw new Error('Incomplete installed vault release');
  return dir;
}

export function currentCopy(root) {
  const installed = installedCopy(root);
  if (installed) return installed;
  const live = path.join(root, '.live');
  try {
    const tree = fs.readFileSync(path.join(live, 'current'), 'utf8').trim();
    if (TREE.test(tree) && fs.existsSync(path.join(live, tree, '.tree'))) return path.join(live, tree);
  } catch {}
  return null;
}

// The copy of current a .live copy of tools/ at tools was made from, when current names another copy now: a process
// started before a commit keeps running the copy it started from. Null for tools outside .live, or still current.
export function superseded(tools, root) {
  const tree = path.basename(tools);
  const current = currentCopy(root);
  return TREE.test(tree) && current !== null && path.basename(current) !== tree ? current : null;
}
