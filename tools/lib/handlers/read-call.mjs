import { vaultRel, cwdOf, inVaultFolder, recordUse } from '../vault.mjs';

const PAGE = /^wiki\/[^/]+\/(?:[^/]+\/)*[^/]+\.md$/i;

// A Read of a page or a saved source counts as the page opened, for the bloat report in /lint. The hook runs on every
// Read in every session, so it loads no notes, and rules.mjs only for a page's key, which keyOf gives from its path.
export async function readCall(event) {
  const cwd = cwdOf(event);
  const rel = vaultRel(event.path, cwd);
  const key = !rel ? null : PAGE.test(rel) ? (await import('../rules.mjs')).keyOf(rel) : /^raw\/refs\/./i.test(rel) ? rel : null;
  if (key) recordUse('read', [key], { vault: inVaultFolder(cwd) });
  return null;
}
