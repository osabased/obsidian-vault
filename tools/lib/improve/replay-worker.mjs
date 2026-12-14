import { parentPort } from 'node:worker_threads';
import { runExam } from './replay.mjs';

parentPort.on('message', async exam => {
  try {
    parentPort.postMessage({ id: exam.id, result: await runExam(exam) });
  } catch (e) {
    parentPort.postMessage({ id: exam.id, error: `exam ${exam.id}: ${e?.message ?? e}` });
  }
});
