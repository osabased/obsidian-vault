// Runs a tool script in a worker thread of the test process instead of a node process of its own, for the cost of
// spawning: the worker starts with a fresh module graph, its own env, argv and stdin, and the cwd given, and the test
// blocks until it exits, as spawnSync does. Returns what spawnSync would, as { code, stdout, stderr }.
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';

const BOOT = new URL('./inproc-worker.mjs', import.meta.url);

export function runInWorker(file, args, { input = '', env, cwd }) {
  const done = new Int32Array(new SharedArrayBuffer(4));
  const was = process.cwd();
  // A worker can't change its cwd, and while this thread waits nothing else in the process reads it.
  try { process.chdir(cwd); } catch (error) { return { code: null, stdout: '', stderr: '', error }; }
  const { port1, port2 } = new MessageChannel();
  try {
    const worker = new Worker(BOOT, { workerData: { file, args, input, port: port2, done }, transferList: [port2], env, argv: [], execArgv: [], stdout: true, stderr: true });
    // A worker that dies without its exit event, as one out of memory does, would leave this waiting where spawnSync returns.
    if (Atomics.wait(done, 0, 0, 600e3) === 'timed-out') {
      worker.unref();
      worker.terminate();
      return { code: null, stdout: '', stderr: '', error: new Error(`${file} was still running in its worker after 600 s`) };
    }
    return receiveMessageOnPort(port1).message;
  } finally {
    process.chdir(was);
    port1.close();
  }
}
