// The fewest removed and added lines that turn a into b, by Myers' diff, with the common head and tail taken off first,
// since a page change touches few lines of many. Removed lines come before added ones where both fit. Its work grows
// with the edits, so it gives null once they pass maxEdits.
export function lineOps(a, b, maxEdits) {
  const [head, tail] = commonEnds(a, b);
  const mid = middleOps(a.slice(head, a.length - tail), b.slice(head, b.length - tail), maxEdits);
  return mid && [...a.slice(0, head).map(l => [' ', l]), ...mid, ...a.slice(a.length - tail).map(l => [' ', l])];
}

// How many lines a and b share at their start and, after those, at their end.
export function commonEnds(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  return [head, tail];
}

// v[k] is how far along x the furthest path with k more removals than additions reaches; each round's v is kept to
// walk the path back.
function middleOps(x, y, maxEdits) {
  const [n, m] = [x.length, y.length];
  if (!n || !m) return n + m > maxEdits ? null : [...x.map(l => ['-', l]), ...y.map(l => ['+', l])];
  const most = Math.min(n + m, maxEdits);
  const off = most + 1;
  const v = new Int32Array(2 * most + 3);
  const trace = [];
  for (let d = 0; d <= most; d++) {
    trace.push(v.slice(off - d, off + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let i = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1;
      let j = i - k;
      while (i < n && j < m && x[i] === y[j]) { i++; j++; }
      v[off + k] = i;
      if (i >= n && j >= m) return walkBack(x, y, trace);
    }
  }
  return null;
}

function walkBack(x, y, trace) {
  const out = [];
  let [i, j] = [x.length, y.length];
  for (let d = trace.length - 1; d > 0; d--) {
    const at = k => trace[d][k + d];
    const k = i - j;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const from = down ? k + 1 : k - 1;
    const [pi, pj] = [at(from), at(from) - from];
    while (i > pi && j > pj) { out.push([' ', x[--i]]); j--; }
    out.push(down ? ['+', y[--j]] : ['-', x[--i]]);
  }
  while (i > 0) out.push([' ', x[--i]]);
  return out.reverse();
}
