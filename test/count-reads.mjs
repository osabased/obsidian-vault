// A preload that appends to $READS_LOG each path a tool reads whose path matches $READS_MATCH, a regex, so a test sees
// which files a hook opened.
import fs from 'node:fs';

const log = process.env.READS_LOG;
const match = process.env.READS_MATCH && new RegExp(process.env.READS_MATCH);
const note = p => {
  const s = typeof p === 'string' ? p : p instanceof URL ? p.pathname : null;
  if (log && match && s && match.test(s.split(String.fromCharCode(92)).join('/'))) fs.appendFileSync(log, `${s}\n`);
};
const wrap = (obj, name) => {
  const orig = obj[name];
  obj[name] = function (p, ...rest) {
    note(p);
    return orig.call(this, p, ...rest);
  };
};
wrap(fs, 'readFileSync');
wrap(fs, 'openSync');
wrap(fs.promises, 'readFile');
wrap(fs.promises, 'open');
