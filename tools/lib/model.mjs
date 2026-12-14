// A session's model id can carry a context-window suffix, as claude-opus-5-5[1m]; a mark and a config name the bare id.
export const bareModel = m => String(m).replace(/\[[^\]]*\]$/, '');

const ID = /^claude-([a-z]+)-(\d{1,2}(?:-\d{1,2})*)(?:-\d{8})?$/;
const parts = id => {
  const m = ID.exec(bareModel(id));
  return m ? { family: m[1], version: m[2].split('-').map(Number) } : null;
};
const newer = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};

// The highest-versioned of seen that is of id's family and newer than id, bare, or null.
export function newerOfFamily(id, seen) {
  const mine = parts(id);
  if (!mine) return null;
  let best = null;
  for (const m of seen) {
    const p = parts(m);
    if (p && p.family === mine.family && newer(p.version, best?.version ?? mine.version)) best = { ...p, id: bareModel(m).replace(/-\d{8}$/, '') };
  }
  return best?.id ?? null;
}
