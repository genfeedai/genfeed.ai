import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { awaitChildResult } from './cpu-profile-child-result.mjs';
import { validateCpuProfile } from './cpu-profile-core.mjs';

// A seal that is not complete is named by what happened. The sampler getting
// no CPU in its window leaves `sampleCount: 0`, which the profile validator
// reports as `invalidSchema` (#9918); say that instead of the generic reason.
function describeUnsealedProfile(directory) {
  let seal;
  try {
    seal = readFileSync(join(directory, 'cpu-profile-seal.json'), 'utf8');
  } catch {
    return 'CPU profile seal unavailable';
  }
  try {
    const { sampleCount, startedAt, stoppedAt } = JSON.parse(seal);
    if (sampleCount === 0)
      return `The inspector returned a profile with no samples after ${stoppedAt - startedAt} ms (the sampler got no CPU in its window): ${seal}`;
  } catch {
    // An unreadable seal is reported as written below.
  }
  return seal;
}

function assertWorkloadSampled(raw, filePath, functionName) {
  const real = realpathSync(filePath);
  const expectedUrls = [pathToFileURL(real).href, real];
  const ids = new Set(
    raw.nodes
      .filter(
        (node) =>
          node.callFrame.functionName === functionName &&
          expectedUrls.includes(node.callFrame.url) &&
          node.callFrame.lineNumber >= 0,
      )
      .map((node) => node.id),
  );
  assert.ok(
    ids.size > 0,
    `expected function "${functionName}" from ${real} to appear in profile nodes`,
  );
  assert.ok(
    raw.samples.some((id) => ids.has(id)),
    `main-isolate busy function "${functionName}" must be sampled`,
  );
}

function makeOwnedDir(t, prefix = 'cpu-main-proof-') {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  chmodSync(directory, 0o700);
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  return directory;
}

test('actual worker inspector seals main-isolate CPU while deterministic main code remains busy', async (t) => {
  const directory = makeOwnedDir(t);
  const core = new URL('./cpu-profile-core.mjs', import.meta.url).href;
  const childFile = join(directory, 'busy-child.mjs');
  const importFile = join(directory, 'inherited-import.mjs');
  const importCount = join(directory, 'import-count');
  writeFileSync(
    importFile,
    `import { appendFileSync } from 'node:fs';
appendFileSync(${JSON.stringify(importCount)}, 'x', { mode: 0o600 });`,
    { mode: 0o600 },
  );

  // SharedArrayBuffer layout (Int32Array, 4 slots):
  //   flags[0]: lifecycle state (0=init, 1=started, 2=complete, 3=incomplete)
  //   flags[1]: main thread accumulated >= 40ms of on-CPU time inside staticBusyMainProof
  //   flags[2]: atomic trigger file written on disk
  //   flags[3]: worker entered trigger wait loop
  const workerCode = `
const { parentPort, workerData } = require('node:worker_threads');
const { Session } = require('node:inspector');
// Register the shutdown listener before captureCpuProfile so the worker event
// loop stays ref'd while awaiting Atomics.waitAsync on trigger/busy signals,
// and remains parked until the main thread drains the inspector disconnect
// (Node.js #67079).
const closed = new Promise((resolve) => {
  parentPort.on('message', (message) => {
    if (message === 'close') {
      parentPort.close();
      resolve();
    }
  });
});
(async () => {
  const { captureCpuProfile, CPU_LIMITS } = await import(${JSON.stringify(core)});
  const flags = new Int32Array(workerData.flags);
  let started = false;
  const waitSlot = async (slot) => {
    while (Atomics.load(flags, slot) === 0) {
      const res = Atomics.waitAsync(flags, slot, 0, 25000);
      if (res.async) await res.value;
    }
  };
  await captureCpuProfile({
    directory: workerData.directory,
    session: new Session(),
    limits: {
      ...CPU_LIMITS,
      captureMs: 1,
      watchdogMs: 25000,
      triggerMs: 25000,
      pollMs: 1,
    },
    delay: async () => {
      if (!started) {
        Atomics.store(flags, 3, 1);
        Atomics.notify(flags, 3);
        await waitSlot(2);
        return;
      }
      await waitSlot(1);
    },
    onStarted: () => {
      started = true;
      Atomics.store(flags, 0, 1);
      parentPort.postMessage({
        started: true,
        isolatedEnv: process.env.CPU_PRIVATE_SENTINEL === undefined,
        isolatedImports: process.execArgv.length === 0,
      });
    },
    onSealed: (seal) => {
      Atomics.store(flags, 0, seal.state === 'complete' ? 2 : 3);
      parentPort.postMessage({ state: seal.state });
    },
  });
  await closed;
})().catch((error) => {
  process.stderr.write(String(error?.stack ?? error));
  process.exitCode = 1;
  parentPort.close();
});
`;

  const childSource = `
import { Worker } from 'node:worker_threads';
import { writeCpuTrigger } from ${JSON.stringify(core)};

const sendPhase = (phase) => process.send({ type: 'phase', phase });
const flags = new SharedArrayBuffer(16);
const state = new Int32Array(flags);
let delayedTimerRan = false;

sendPhase('spawning-worker');
const worker = new Worker(${JSON.stringify(workerCode)}, {
  eval: true,
  execArgv: [],
  env: {},
  workerData: { directory: ${JSON.stringify(directory)}, flags },
});
worker.once('error', (error) => {
  process.stderr.write(String(error?.stack ?? error));
  process.exitCode = 1;
});

// Write the trigger atomically while the worker is alive and polling.
writeCpuTrigger(${JSON.stringify(directory)});
Atomics.store(state, 2, 1);
Atomics.notify(state, 2);
sendPhase('trigger-written');

function staticBusyMainProof() {
  const cpuStart = process.threadCpuUsage();
  let value = 0;
  let signaled = false;
  let result;
  while ((result = Atomics.load(state, 0)) !== 2 && result !== 3) {
    for (let i = 0; i < 4000; i++) {
      value = (value + Math.sqrt(value + 123.4)) % 100000;
    }
    if (!signaled && process.threadCpuUsage(cpuStart).user >= 40_000) {
      signaled = true;
      Atomics.store(state, 1, 1);
      Atomics.notify(state, 1);
    }
  }
  return { sealedWhileBusy: result === 2, value };
}

worker.once('message', (message) => {
  sendPhase('busy-main');
  setTimeout(() => {
    delayedTimerRan = true;
  }, 0);
  const result = staticBusyMainProof();
  const delayedWhileBusy = delayedTimerRan;
  sendPhase('sealed');
  // Yield once to libuv so the main thread drains the inspector disconnect
  // request before telling the worker to exit.
  setImmediate(() => {
    worker.once('exit', (code) => {
      if (code !== 0) {
        process.stderr.write('worker exited with code ' + code);
        process.exitCode = 1;
        process.disconnect();
        return;
      }
      sendPhase('worker-closed');
      process.send(
        {
          started: message.started === true,
          isolatedEnv: message.isolatedEnv,
          isolatedImports: message.isolatedImports,
          sealedWhileBusy: result.sealedWhileBusy,
          delayedTimerRan: delayedWhileBusy,
        },
        () => process.disconnect(),
      );
    });
    worker.postMessage('close');
  });
});
`;

  writeFileSync(childFile, childSource, { mode: 0o600 });
  const child = fork(childFile, [], {
    execArgv: ['--import', pathToFileURL(importFile).href],
    env: { CPU_PRIVATE_SENTINEL: 'PRIVATE_PARENT_SENTINEL' },
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  t.after(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });
  const result = await awaitChildResult(child, {
    watchdogMs: 30000,
    getDiagnostics: () => describeUnsealedProfile(directory),
  });
  assert.equal(result.started, true);
  assert.equal(result.isolatedEnv, true);
  assert.equal(result.isolatedImports, true);
  assert.equal(readFileSync(importCount, 'utf8'), 'x');
  assert.equal(
    result.sealedWhileBusy,
    true,
    result.sealedWhileBusy === true
      ? undefined
      : describeUnsealedProfile(directory),
  );
  assert.equal(result.delayedTimerRan, false);
  const raw = JSON.parse(
    readFileSync(join(directory, 'cpu-profile.raw.json'), 'utf8'),
  );
  validateCpuProfile(raw);
  assertWorkloadSampled(raw, childFile, 'staticBusyMainProof');
  const exit = await new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null)
      resolve({ code: child.exitCode, signal: child.signalCode });
    else child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  assert.deepEqual(exit, { code: 0, signal: null });
});

test('injected SIGABRT in the inspector child fails with signal and phase even when stderr is empty', async (t) => {
  const directory = makeOwnedDir(t, 'cpu-abort-');
  const childFile = join(directory, 'abort-child.mjs');
  writeFileSync(
    childFile,
    `process.send({ type: 'phase', phase: 'busy-main' }, () => {
  process.kill(process.pid, 'SIGABRT');
});`,
    { mode: 0o600 },
  );
  const child = fork(childFile, [], {
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
  });
  t.after(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });
  await assert.rejects(
    awaitChildResult(child, {
      watchdogMs: 15000,
      getDiagnostics: () => describeUnsealedProfile(directory),
    }),
    (error) => {
      assert.match(error.message, /signal SIGABRT/);
      assert.match(error.message, /phase busy-main/);
      assert.match(error.message, /CPU profile seal unavailable/);
      assert.match(error.message, /\(stderr empty\)/);
      return true;
    },
  );
});

test('normal child exit still fails if the expected workload function was absent from the sample', (t) => {
  const directory = makeOwnedDir(t, 'cpu-missing-fn-');
  const childFile = join(directory, 'busy-child.mjs');
  writeFileSync(childFile, '// fixture\n', { mode: 0o600 });
  const raw = {
    nodes: [
      {
        id: 1,
        callFrame: {
          functionName: '(root)',
          scriptId: '0',
          url: '',
          lineNumber: -1,
          columnNumber: -1,
        },
        children: [2],
      },
      {
        id: 2,
        callFrame: {
          functionName: 'unrelatedWork',
          scriptId: '1',
          url: pathToFileURL(realpathSync(childFile)).href,
          lineNumber: 0,
          columnNumber: 0,
        },
      },
    ],
    startTime: 10,
    endTime: 110,
    samples: [2, 2],
    timeDeltas: [40, 50],
  };
  validateCpuProfile(raw);
  assert.throws(
    () => assertWorkloadSampled(raw, childFile, 'staticBusyMainProof'),
    /expected function "staticBusyMainProof"/,
  );
  // Function appears in nodes, but was never sampled.
  raw.nodes[0].children.push(3);
  raw.nodes.push({
    id: 3,
    callFrame: {
      functionName: 'staticBusyMainProof',
      scriptId: '1',
      url: pathToFileURL(realpathSync(childFile)).href,
      lineNumber: 5,
      columnNumber: 0,
    },
  });
  validateCpuProfile(raw);
  assert.throws(
    () => assertWorkloadSampled(raw, childFile, 'staticBusyMainProof'),
    /must be sampled/,
  );
});

test('cpu-profile-worker rejects main-thread import, rejects malformed workerData, and seals invalid trigger before parking', async (t) => {
  const workerUrl = new URL('./cpu-profile-worker.mjs', import.meta.url);
  await assert.rejects(
    import(`${workerUrl.href}?main-check=${Date.now()}`),
    /CPU diagnostic worker entry rejected/,
  );

  const badWorker = new Worker(workerUrl, {
    execArgv: [],
    env: {},
    workerData: { invalid: true },
  });
  const badError = await new Promise((resolve) => {
    badWorker.once('error', resolve);
  });
  assert.match(badError.message, /CPU diagnostic unavailable/);

  const directory = makeOwnedDir(t, 'cpu-worker-entry-');
  writeFileSync(join(directory, 'cpu-profile-trigger.json'), '{"bad":true}', {
    mode: 0o600,
  });
  const worker = new Worker(workerUrl, {
    execArgv: [],
    env: {},
    workerData: {
      version: 1,
      directory,
      repositoryRoot: realpathSync(directory),
    },
  });
  t.after(() => worker.terminate());
  // Wait for the invalid trigger seal to appear on disk, then send 'close'
  // to verify the worker parked cleanly and exits 0 on explicit shutdown.
  const sealPath = join(directory, 'cpu-profile-seal.json');
  let seal;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      seal = JSON.parse(readFileSync(sealPath, 'utf8'));
      break;
    } catch {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  assert.equal(seal?.state, 'incomplete');
  assert.equal(seal?.reason, 'triggerInvalid');
  const exited = new Promise((resolve, reject) => {
    worker.once('exit', resolve);
    worker.once('error', reject);
  });
  // Unrelated messages do not exit the parked worker.
  worker.postMessage('noop');
  worker.postMessage('close');
  assert.equal(await exited, 0);
});

test('describeUnsealedProfile reports missing, zero-sample, malformed, and generic incomplete seals', (t) => {
  const directory = makeOwnedDir(t, 'cpu-describe-');
  assert.equal(
    describeUnsealedProfile(directory),
    'CPU profile seal unavailable',
  );
  const sealPath = join(directory, 'cpu-profile-seal.json');
  writeFileSync(
    sealPath,
    JSON.stringify({
      version: 1,
      state: 'incomplete',
      reason: 'invalidSchema',
      startedAt: 100,
      stoppedAt: 250,
      sampleCount: 0,
    }),
    { mode: 0o600 },
  );
  assert.match(
    describeUnsealedProfile(directory),
    /profile with no samples after 150 ms/,
  );
  writeFileSync(sealPath, 'not-json', { mode: 0o600 });
  assert.equal(describeUnsealedProfile(directory), 'not-json');
  const generic = JSON.stringify({
    version: 1,
    state: 'incomplete',
    reason: 'deadlineExceeded',
    sampleCount: 5,
  });
  writeFileSync(sealPath, generic, { mode: 0o600 });
  assert.equal(describeUnsealedProfile(directory), generic);
});
