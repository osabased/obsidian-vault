export const EFFECTS = 'wiki/roblox-dev/vfx-effects';
export const SHEET = /^(.+?)-layers(?:-\d+)?\.md$/;
// An effect page is a slug with a settings sheet.
export const effectSlugs = files => [...new Set(files.map(f => SHEET.exec(f)?.[1]).filter(Boolean))].sort();
export const option = (args, k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);

// Up to n items, one from each group in turn.
export function spread(groups, n) {
  const lists = [...groups], out = [];
  for (let i = 0; out.length < n && lists.some(l => l[i]); i++) for (const l of lists) if (l[i] && out.length < n) out.push(l[i]);
  return out;
}
