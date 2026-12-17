import assert from 'node:assert/strict';
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  atomicCpuFile,
  CPU_LIMITS,
  captureCpuProfile,
  cpuActivation,
  digestCpu,
  normalizeV8TimeDeltas,
  readCpuTrigger,
  validateCpuProfile,
  validateCpuSeal,
  validateWorkerData,
  writeCpuTrigger,
} from './cpu-profile-core.mjs';

const frame = (name = 'busy') => ({
  functionName: name,
  scriptId: '1',
  url: 'file:///private/busy.mjs',
  lineNumber: 1,
  columnNumber: 0,
});
const profile = () => ({
  nodes: [
    { id: 1, callFrame: { ...frame('(root)'), url: '' }, children: [2] },
    { id: 2, callFrame: frame() },
  ],
  startTime: 1,
  endTime: 101,
  samples: [2, 2],
  timeDeltas: [40, 50],
});
function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'cpu-core-'));
  chmodSync(directory, 0o700);
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  return directory;
}
const scaled = {
  ...CPU_LIMITS,
  triggerMs: 20,
  pollMs: 1,
  captureMs: 1,
  watchdogMs: 30,
};
const seal = (directory) =>
  JSON.parse(readFileSync(join(directory, 'cpu-profile-seal.json'), 'utf8'));
function session(result = profile()) {
  const calls = [];
  return {
    calls,
    connectToMainThread() {
      calls.push('connect');
    },
    disconnect() {
      calls.push('disconnect');
    },
    post(name, params, callback) {
      calls.push([name, params]);
      callback(null, name === 'Profiler.stop' ? { profile: result } : {});
    },
  };
}
test('activation requires exact validated CI prerequisites; worker refuses malformed data', (t) => {
  const directory = fixture(t);
  const env = {
    CLOUD_SWEEP_CPU_PROFILE: '1',
    CLOUD_SWEEP_DIAGNOSTICS: '1',
    CI: 'true',
    GITHUB_ACTIONS: 'true',
    GENFEED_CLOUD: 'true',
    NODE_ENV: 'test',
  };
  assert.equal(cpuActivation({}, false), false);
  assert.equal(cpuActivation(env, true), true);
  for (const key of Object.keys(env))
    assert.throws(() =>
      cpuActivation(
        { ...env, [key]: key === 'CLOUD_SWEEP_CPU_PROFILE' ? '1' : 'false' },
        key !== 'CLOUD_SWEEP_CPU_PROFILE',
      ),
    );
  assert.throws(() =>
    validateWorkerData({
      version: 1,
      directory,
      repositoryRoot: '/tmp',
      secret: 'TOKEN',
    }),
  );
  assert.equal(
    validateWorkerData({ version: 1, directory, repositoryRoot: '/tmp' })
      .directory,
    directory,
  );
  assert.equal(existsSync(join(directory, 'cpu-profile-seal.json')), false);
});
test('exclusive trigger validates shape, ownership mode and symlinks', (t) => {
  const directory = fixture(t);
  writeCpuTrigger(directory, 2);
  assert.equal(readCpuTrigger(directory).trigger.at, 2);
  assert.throws(() => writeCpuTrigger(directory, 3));
  chmodSync(join(directory, 'cpu-profile-trigger.json'), 0o644);
  assert.throws(() => readCpuTrigger(directory));
  rmSync(join(directory, 'cpu-profile-trigger.json'));
  symlinkSync('/tmp/missing', join(directory, 'cpu-profile-trigger.json'));
  assert.throws(() => readCpuTrigger(directory));
});
test('capture commands run once in order, atomically seal exact digest and preserve native session', async (t) => {
  const directory = fixture(t);
  writeCpuTrigger(directory);
  const instance = session();
  await captureCpuProfile({ directory, session: instance, limits: scaled });
  const value = validateCpuSeal(seal(directory));
  assert.equal(value.state, 'complete');
  assert.deepEqual(
    instance.calls.filter(Array.isArray).map((value) => value[0]),
    [
      'Profiler.enable',
      'Profiler.setSamplingInterval',
      'Profiler.start',
      'Profiler.stop',
    ],
  );
  assert.equal(
    value.rawSha256,
    digestCpu(readFileSync(join(directory, 'cpu-profile.raw.json'))),
  );
  assert.equal(value.sampleCount, 2);
  assert.equal(value.actualDurationUs, 100);
  assert.equal(value.plannedDurationMs, 90000);
  assert.equal(existsSync(join(directory, 'cpu-profile.raw.json.tmp')), false);
  assert.throws(() =>
    atomicCpuFile(directory, 'cpu-profile.raw.json', Buffer.from('{}')),
  );
});
test('missing/malformed/replaced triggers never create a second capture', async (t) => {
  const directory = fixture(t);
  let clock = 0;
  await captureCpuProfile({
    directory,
    session: session(),
    limits: scaled,
    monotonic: () => clock,
    delay: async (ms) => {
      clock += ms;
    },
  });
  assert.equal(seal(directory).reason, 'triggerMissing');
  const malformed = fixture(t);
  writeFileSync(
    join(malformed, 'cpu-profile-trigger.json'),
    '{"version":1,"phase":"other","at":1}',
    { mode: 0o600 },
  );
  await captureCpuProfile({
    directory: malformed,
    session: session(),
    limits: scaled,
    delay: () => Promise.resolve(),
  });
  assert.equal(seal(malformed).reason, 'triggerInvalid');
  const badJson = fixture(t);
  writeFileSync(join(badJson, 'cpu-profile-trigger.json'), '{bad-json', {
    mode: 0o600,
  });
  await captureCpuProfile({
    directory: badJson,
    session: session(),
    limits: scaled,
    delay: () => Promise.resolve(),
  });
  assert.equal(seal(badJson).reason, 'triggerInvalid');
  const unsafeTrigger = fixture(t);
  writeFileSync(
    join(unsafeTrigger, 'cpu-profile-trigger.json'),
    JSON.stringify({ version: 1, phase: 'strict', at: 1 }),
    { mode: 0o644 },
  );
  await captureCpuProfile({
    directory: unsafeTrigger,
    session: session(),
    limits: scaled,
    delay: () => Promise.resolve(),
  });
  assert.equal(seal(unsafeTrigger).reason, 'fileUnsafe');
  const replaced = fixture(t);
  writeCpuTrigger(replaced);
  await captureCpuProfile({
    directory: replaced,
    session: session(),
    limits: scaled,
    delay: () => Promise.resolve(),
    onStarted: () =>
      writeFileSync(join(replaced, 'cpu-profile-trigger.json'), '{}'),
  });
  assert.equal(seal(replaced).reason, 'triggerInvalid');
});
test('errors and watchdog are sealed once, late callbacks cannot overwrite', async (t) => {
  const directory = fixture(t);
  writeCpuTrigger(directory);
  const instance = session();
  instance.post = (_name, _params, callback) =>
    callback(new Error('SECRET_ERROR_STACK'));
  await captureCpuProfile({
    directory,
    session: instance,
    limits: scaled,
    delay: () => Promise.resolve(),
  });
  assert.equal(seal(directory).reason, 'inspectorFailure');
  assert.ok(
    !readFileSync(join(directory, 'cpu-profile-seal.json'), 'utf8').includes(
      'SECRET',
    ),
  );
  const hung = fixture(t);
  writeCpuTrigger(hung);
  let late;
  let fireWatchdog;
  let cleared = 0;
  const stalled = session();
  stalled.post = (_name, _params, callback) => {
    late = callback;
  };
  const pending = captureCpuProfile({
    directory: hung,
    session: stalled,
    limits: scaled,
    setTimeoutImpl: (fn) => {
      fireWatchdog = fn;
      return 42;
    },
    clearTimeoutImpl: (id) => {
      if (id === 42) cleared++;
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(typeof fireWatchdog, 'function');
  fireWatchdog();
  await pending;
  assert.equal(seal(hung).reason, 'deadlineExceeded');
  assert.ok(cleared >= 1);
  late(null, {});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(seal(hung).reason, 'deadlineExceeded');
});
test('profile graph, exact fields, samples, time weights, depth and capacity fail closed', () => {
  assert.equal(validateCpuProfile(profile()).sampledUs, 90);
  for (const mutate of [
    (p) => p.nodes.push(p.nodes[1]),
    (p) => (p.nodes[1].children = [1]),
    (p) => (p.samples = [99, 2]),
    (p) => (p.timeDeltas = [200, 1]),
    (p) => (p.timeDeltas = [1]),
    (p) => (p.nodes[1].private = 'secret'),
  ]) {
    const p = profile();
    mutate(p);
    assert.throws(() => validateCpuProfile(p));
  }
  assert.throws(() =>
    validateCpuProfile(profile(), { ...CPU_LIMITS, nodes: 1 }),
  );
  assert.throws(() =>
    validateCpuProfile(profile(), { ...CPU_LIMITS, depth: 1 }),
  );
});
test('invalid returned timing seals incomplete without emitting raw profile', async (t) => {
  const directory = fixture(t);
  writeCpuTrigger(directory);
  const p = profile();
  p.timeDeltas = [200, 1];
  await captureCpuProfile({ directory, session: session(p), limits: scaled });
  assert.equal(seal(directory).reason, 'invalidTiming');
  assert.equal(existsSync(join(directory, 'cpu-profile.raw.json')), false);
});

test('atomic seal refuses an existing dangling target symlink without overwriting it', (t) => {
  const directory = fixture(t);
  symlinkSync(
    '/tmp/absent-cpu-profile-target',
    join(directory, 'cpu-profile.raw.json'),
  );
  assert.throws(() =>
    atomicCpuFile(directory, 'cpu-profile.raw.json', Buffer.from('{}')),
  );
  assert.equal(existsSync(join(directory, 'cpu-profile.raw.json.tmp')), false);
});

test('capture disconnects once before onSealed, tolerates disconnect errors, and handles finish write failures', async (t) => {
  const directory = fixture(t);
  writeCpuTrigger(directory);
  const order = [];
  const instance = session();
  instance.disconnect = () => {
    order.push('disconnect');
    throw new Error('disconnect boom');
  };
  await captureCpuProfile({
    directory,
    session: instance,
    limits: scaled,
    delay: () => Promise.resolve(),
    onSealed: (s) => order.push(`sealed:${s.state}`),
  });
  assert.deepEqual(order, ['disconnect', 'sealed:complete']);

  // Pre-existing raw target causes finish() to fail closed into an incomplete seal.
  const preRaw = fixture(t);
  writeCpuTrigger(preRaw);
  writeFileSync(join(preRaw, 'cpu-profile.raw.json'), '{}', { mode: 0o600 });
  const events = [];
  await captureCpuProfile({
    directory: preRaw,
    session: session(),
    limits: scaled,
    delay: () => Promise.resolve(),
    onSealed: (s) => events.push(s),
  });
  assert.equal(seal(preRaw).state, 'incomplete');
  assert.equal(seal(preRaw).reason, 'fileUnsafe');
  assert.equal(events.length, 1);

  // Pre-existing seal is never overwritten when finish() fails.
  const preSeal = fixture(t);
  writeCpuTrigger(preSeal);
  writeFileSync(join(preSeal, 'cpu-profile-seal.json'), '{"locked":true}', {
    mode: 0o600,
  });
  let sealedCalled = false;
  await captureCpuProfile({
    directory: preSeal,
    session: session(),
    limits: scaled,
    delay: () => Promise.resolve(),
    onSealed: () => {
      sealedCalled = true;
    },
  });
  assert.equal(
    readFileSync(join(preSeal, 'cpu-profile-seal.json'), 'utf8'),
    '{"locked":true}',
  );
  assert.equal(sealedCalled, false);

  // Unwritable directory during finish swallows secondary seal-write failure cleanly.
  const unwritable = fixture(t);
  writeCpuTrigger(unwritable);
  try {
    await captureCpuProfile({
      directory: unwritable,
      session: session(),
      limits: scaled,
      delay: () => Promise.resolve(),
      onStarted: () => chmodSync(unwritable, 0o500),
    });
  } finally {
    chmodSync(unwritable, 0o700);
  }
  assert.equal(existsSync(join(unwritable, 'cpu-profile-seal.json')), false);

  // Non-CPU_REASONS error during connectToMainThread maps to inspectorFailure.
  const connectErr = fixture(t);
  writeCpuTrigger(connectErr);
  const broken = session();
  broken.connectToMainThread = () => {
    throw new Error('plain connect error');
  };
  await captureCpuProfile({
    directory: connectErr,
    session: broken,
    limits: scaled,
    delay: () => Promise.resolve(),
  });
  assert.equal(seal(connectErr).reason, 'inspectorFailure');
});

test('trigger, file safety, profile, and seal validators reject all invalid boundary cases', (t) => {
  const directory = fixture(t);
  assert.throws(() => writeCpuTrigger(directory, -1));
  writeFileSync(join(directory, 'blocker'), 'x', { mode: 0o600 });
  assert.throws(() =>
    atomicCpuFile(directory, 'blocker/nested.json', Buffer.from('{}')),
  );

  // Validate cpuError fallback and seal schema rejection branches.
  const validSeal = {
    version: 1,
    state: 'complete',
    reason: null,
    triggerAt: 1,
    startedAt: 2,
    stoppedAt: 3,
    sealedAt: 4,
    plannedDurationMs: CPU_LIMITS.captureMs,
    samplingIntervalUs: CPU_LIMITS.intervalUs,
    actualDurationUs: 100,
    sampleCount: 2,
    nodeCount: 2,
    rawBytes: 10,
    rawSha256: 'a'.repeat(64),
  };
  assert.equal(validateCpuSeal(validSeal), validSeal);
  for (const patch of [
    { version: 2 },
    { state: 'other' },
    { reason: 'triggerMissing' },
    { state: 'incomplete', reason: 'notAReason' },
    { plannedDurationMs: 1 },
    { samplingIntervalUs: 1 },
    { sealedAt: -1 },
    { startedAt: -1 },
    { sampleCount: -1 },
    { rawSha256: 'not-hex' },
    { triggerAt: null },
    { rawSha256: null },
    { sampleCount: 0 },
    { nodeCount: 0 },
  ]) {
    assert.throws(() => validateCpuSeal({ ...validSeal, ...patch }));
  }

  // Additional profile validator branches: empty samples, endTime < startTime,
  // unknown child, disconnected roots, cycle, samples capacity, overflow.
  for (const mutate of [
    (p) => (p.endTime = 0),
    (p) => {
      p.samples = [];
      p.timeDeltas = [];
    },
    (p) => (p.nodes[0].children = [99]),
    (p) => {
      p.nodes[0].children = [];
    },
    (p) => {
      p.nodes.push({ id: 3, callFrame: frame('a'), children: [4] });
      p.nodes.push({ id: 4, callFrame: frame('b'), children: [3] });
    },
    (p) => {
      p.timeDeltas = [Number.MAX_SAFE_INTEGER, 1];
      p.endTime = Number.MAX_SAFE_INTEGER;
    },
  ]) {
    const p = profile();
    mutate(p);
    assert.throws(() => validateCpuProfile(p));
  }
  assert.throws(() =>
    validateCpuProfile(profile(), { ...CPU_LIMITS, samples: 1 }),
  );
});

test('normalizeV8TimeDeltas folds negative V8 skew deltas monotonically without inflating duration', async (t) => {
  const clean = profile();
  assert.equal(normalizeV8TimeDeltas(clean), clean);
  assert.equal(normalizeV8TimeDeltas(null), null);
  const nonInteger = { ...profile(), timeDeltas: [-5, 1.5] };
  assert.equal(normalizeV8TimeDeltas(nonInteger), nonInteger);

  // Leading negative delta (-5) followed by compensating delta (+45) -> [0, 40].
  const leading = { ...profile(), timeDeltas: [-5, 45] };
  assert.deepEqual(normalizeV8TimeDeltas(leading).timeDeltas, [0, 40]);

  // Mid-stream negative delta: [40, -5, 55] -> cursor [40, 35, 90] -> [40, 0, 50].
  const mid = {
    ...profile(),
    samples: [2, 2, 2],
    timeDeltas: [40, -5, 55],
  };
  assert.deepEqual(normalizeV8TimeDeltas(mid).timeDeltas, [40, 0, 50]);

  // End-to-end inside captureCpuProfile: negative V8 skew seals complete and passes validateCpuProfile.
  const directory = fixture(t);
  writeCpuTrigger(directory);
  await captureCpuProfile({
    directory,
    session: session(leading),
    limits: scaled,
    delay: () => Promise.resolve(),
  });
  const s = validateCpuSeal(seal(directory));
  assert.equal(s.state, 'complete');
  const raw = JSON.parse(
    readFileSync(join(directory, 'cpu-profile.raw.json'), 'utf8'),
  );
  assert.deepEqual(raw.timeDeltas, [0, 40]);
  assert.equal(validateCpuProfile(raw).sampledUs, 40);
});
