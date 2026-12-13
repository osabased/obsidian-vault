// The worker half of test/inproc.mjs: runs one tool script as its own process would, with the argv, stdin and exit
// code a process has. The Worker gives it its env, and the parent sets the cwd and holds it until this posts.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { pathToFileURL } from 'node:url';
import { inspect } from 'node:util';
import { workerData } from 'node:worker_threads';

const { file, args, input, port, done } = workerData;
// A worker's performance.now() counts from the process's start, and a hook's deadline from the hook's own.
const now = performance.now.bind(performance);
const began = now();
performance.now = () => now() - began;
let stdout = '';
let stderr = '';
const sink = add => function write(chunk, encoding, cb) {
  add(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
  const callback = typeof encoding === 'function' ? encoding : cb;
  if (callback) process.nextTick(callback);
  return true;
};
process.stdout.write = sink(s => { stdout += s; });
process.stderr.write = sink(s => { stderr += s; });

const readFileSync = fs.readFileSync;
fs.readFileSync = function (f, options) {
  if (f !== 0) return readFileSync.apply(this, arguments);
  const bytes = Buffer.from(input, 'utf8');
  const encoding = typeof options === 'string' ? options : options?.encoding;
  return encoding ? bytes.toString(encoding) : bytes;
};
// A process's exit closes the databases it left open before spawnSync returns; a worker's teardown closes them only after
// it has posted, while the test may already be removing their folder.
const sqlite = process.getBuiltinModule('node:sqlite');
const opened = [];
sqlite.DatabaseSync = class DatabaseSync extends sqlite.DatabaseSync {
  constructor(...args) {
    super(...args);
    opened.push(this);
  }
};
syncBuiltinESMExports();
process.argv = [process.execPath, file, ...args];

// A process has run its exit listeners, the script's own among them, before spawnSync returns, so this posts once they
// have all run.
// What node prints for an error nothing caught.
const report = e => `${inspect(e)}\n\nNode.js ${process.version}\n`;
let posted = false;
const emit = process.emit;
process.emit = function (event, code) {
  if (event !== 'exit' || posted) return emit.apply(this, arguments);
  posted = true;
  let result;
  // An exit listener that throws ends a process with code 1, or with the exit code already set.
  try { result = emit.apply(this, arguments); } catch (e) { code ||= 1; stderr += report(e); }
  for (const db of opened) if (db.isOpen) db.close();
  port.postMessage({ code, stdout, stderr });
  Atomics.store(done, 0, 1);
  Atomics.notify(done, 0);
  return result;
};
const fail = e => {
  stderr += report(e);
  process.exit(1);
};
process.on('uncaughtException', fail);
import(pathToFileURL(file).href).catch(fail);
