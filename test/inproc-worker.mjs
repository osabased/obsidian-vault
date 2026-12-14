// The worker half of test/inproc.mjs: runs one tool script as its own process would, with the argv, stdin and exit
// code a process has. The Worker gives it its env, and the parent sets the cwd and holds it until this posts.
import fs from 'node:fs';
import os from 'node:os';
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
// os.homedir() reads the process's env, not the worker's.
const homedir = os.homedir;
os.homedir = () => process.env[process.platform === 'win32' ? 'USERPROFILE' : 'HOME'] || homedir();
syncBuiltinESMExports();
process.argv = [process.execPath, file, ...args];

// What node prints for an error nothing caught.
const report = e => `${inspect(e)}\n\nNode.js ${process.version}\n`;
let posted = false;
function post(code) {
  if (posted) return;
  posted = true;
  for (const db of opened) if (db.isOpen) db.close();
  port.postMessage({ code, stdout, stderr });
  Atomics.store(done, 0, 1);
  Atomics.notify(done, 0);
}
let settled = false;
let exited = false;
const exit = process.exit;
process.exit = function () {
  exited = true;
  return exit.apply(this, arguments);
};
// process.exit called from an exit listener ends the process there, through reallyExit.
const reallyExit = process.reallyExit;
process.reallyExit = function (code) {
  post(code);
  return reallyExit.apply(this, arguments);
};
// A process has run its exit listeners, the script's own among them, before spawnSync returns, so this posts once they
// have all run, with the code node would give.
let emitted = false;
const emit = process.emit;
process.emit = function (event, code) {
  if (event !== 'exit' || emitted) return emit.apply(this, arguments);
  emitted = true;
  if (!exited && !settled) {
    process.exitCode = code = 13;
    stderr += `Warning: Detected unsettled top-level await at ${pathToFileURL(file).href}\n`;
  }
  let result;
  try {
    result = emit.call(this, event, code);
    code = process.exitCode ?? code;
  } catch (e) {
    // An exit listener that throws ends a process with code 1, or with the exit code already set.
    code = process.exitCode || 1;
    stderr += report(e);
  }
  post(code);
  return result;
};
const fail = e => {
  stderr += report(e);
  process.exit(1);
};
process.on('uncaughtException', fail);
import(pathToFileURL(file).href).then(() => { settled = true; }, fail);
