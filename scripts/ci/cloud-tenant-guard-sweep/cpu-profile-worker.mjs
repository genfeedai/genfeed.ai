import { Session } from 'node:inspector';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { captureCpuProfile, validateWorkerData } from './cpu-profile-core.mjs';

if (isMainThread) throw new Error('CPU diagnostic worker entry rejected');
const { directory } = validateWorkerData(workerData);
await captureCpuProfile({ directory, session: new Session() });
// Keep the unref'd worker parked until the parent closes it or the process
// exits so the worker never tears down its MainThreadInterface while the main
// thread is still draining the inspector disconnect (Node.js #67079).
if (parentPort) {
  await new Promise((resolve) => {
    parentPort.on('message', (message) => {
      if (message === 'close') {
        parentPort.close();
        resolve();
      }
    });
  });
}
