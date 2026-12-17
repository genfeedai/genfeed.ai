import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import {
  createApiObserver,
  MAX_BYTES,
  MAX_RECORDS,
} from './api-observer-core.mjs';
import {
  createSamplerController,
  createSamplerWriter,
  installPassiveSamplerStop,
  readIsolatedSampler,
  readSamplerOwned,
  reserveSamplerBudget,
  runDatabaseSampler,
  SAMPLER_SLOTS,
  startDatabaseSampler,
  validateSamplerData,
} from './database-sampler-core.mjs';

function directory(t) {
  const d = mkdtempSync(join(tmpdir(), 'sampler-owned-'));
  chmodSync(d, 0o700);
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}
const binding = {
  version: 1,
  producer: 'api',
  runNonce: 'a'.repeat(32),
  sourceSha: 'b'.repeat(40),
};
function sealedFixture(t, { database = [], api = [], mutate = () => {} } = {}) {
  const d = directory(t),
    control = new SharedArrayBuffer(24);
  let clock = 100;
  const db = [],
    a = [];
  const timers = [];
  const pool = Object.assign(new EventEmitter(), {
    idleCount: 0,
    totalCount: 0,
    query: async () => ({ rows: [] }),
    end: async () => {},
  });
  const apiInstance = createApiObserver({
    producer: 'api',
    databaseSampler: binding,
    databaseWorker: () => ({
      readyObservedAt: 101,
      stopRequestedAt: 200,
      stopCompletedAt: 202,
      state: 'complete',
    }),
    now: () => clock,
    write: (line) => a.push(JSON.parse(line)),
    setIntervalImpl: () => ({ unref() {} }),
    clearIntervalImpl: () => {},
  });
  clock = 101;
  const dbInstance = createApiObserver({
    producer: 'database',
    databaseSampler: { ...binding, producer: 'database' },
    pool,
    now: () => clock,
    write: (line) => db.push(JSON.parse(line)),
    setIntervalImpl: (fn) => {
      timers.push(fn);
      return { unref() {} };
    },
    clearIntervalImpl: () => {},
  });
  a.push(...api);
  db.push(...database);
  clock = 201;
  dbInstance.stop();
  clock = 203;
  apiInstance.stop();
  for (const records of [a, db]) {
    const f = records.at(-1);
    f.records = records.length - 1;
    f.databaseSamples = records.filter((r) => r.kind === 'database').length;
    f.tenantFailures = records.filter((r) => r.kind === 'tenantFailure').length;
  }
  const dbWriter = createSamplerWriter(
    d,
    'database-observations.ndjson',
    control,
  );
  for (const r of db) dbWriter.write(`${JSON.stringify(r)}\n`);
  const meta = dbWriter.close();
  const seal = {
    version: 1,
    runNonce: binding.runNonce,
    sourceSha: binding.sourceSha,
    state: 'complete',
    readyAt: 101,
    stopReceivedAt: 200,
    sealedAt: 202,
    ...meta,
  };
  mutate({ api: a, database: db, seal });
  writeFileSync(
    join(d, 'database-observations.ndjson'),
    `${db.map((r) => JSON.stringify(r)).join('\n')}\n`,
    { mode: 0o600 },
  );
  // Mutation fixtures intentionally retain the original digest, proving independent validation.
  const apiWriter = createSamplerWriter(d, 'api-observations.ndjson', control);
  for (const r of a) apiWriter.write(`${JSON.stringify(r)}\n`);
  apiWriter.close();
  const sealWriter = createSamplerWriter(
    d,
    'database-observations.seal.json',
    control,
  );
  sealWriter.write(`${JSON.stringify(seal)}\n`);
  sealWriter.close();
  return {
    directory: d,
    api: a,
    db,
    seal,
    control,
    buffer: readFileSync(join(d, 'api-observations.ndjson')),
    sourceSha: binding.sourceSha,
  };
}

test('producer split rejects disabled direct ticks and leaves combined timer contract unchanged', () => {
  const pool = Object.assign(new EventEmitter(), { end: async () => {} });
  for (const mode of ['api', 'database', 'combined']) {
    const periods = [],
      lines = [];
    const f = createApiObserver({
      producer: mode,
      pool,
      write: (l) => lines.push(JSON.parse(l)),
      setIntervalImpl: (_fn, period) => {
        periods.push(period);
        return { unref() {} };
      },
      clearIntervalImpl: () => {},
    });
    assert.deepEqual(
      periods,
      mode === 'api' ? [1000] : mode === 'database' ? [2000] : [1000, 2000],
    );
    if (mode === 'api') assert.throws(f.databaseTick, /disabled/);
    if (mode === 'database') assert.throws(f.runtimeTick, /disabled/);
    f.stop();
    assert.equal(lines.at(-1).unavailable, false);
  }
  assert.throws(() => createApiObserver({ producer: 'unknown' }));
});
test('shared budget consumes reservations before writes and never expands either combined cap', () => {
  for (const [slot, cap] of [
    [SAMPLER_SLOTS.bytes, MAX_BYTES],
    [SAMPLER_SLOTS.records, MAX_RECORDS],
  ]) {
    const control = new SharedArrayBuffer(24),
      state = new Int32Array(control);
    Atomics.store(state, slot, cap - 1);
    reserveSamplerBudget(control, 1);
    assert.throws(() => reserveSamplerBudget(control, 1));
    assert.equal(Atomics.load(state, SAMPLER_SLOTS.fatal), 1);
    assert.throws(() => reserveSamplerBudget(control, 0, 0));
  }
});
test('exact private workerData excludes env/import/path injections', (t) => {
  const data = {
    version: 1,
    directory: directory(t),
    sourceSha: binding.sourceSha,
    runNonce: binding.runNonce,
    connectionString: 'private-url',
    control: new SharedArrayBuffer(24),
  };
  assert.equal(validateSamplerData(data), data);
  for (const patch of [
    { extra: true },
    { control: new SharedArrayBuffer(4) },
    { sourceSha: 'bad' },
    { runNonce: 'bad' },
    { connectionString: null },
  ])
    assert.throws(() => validateSamplerData({ ...data, ...patch }));
});
test('writer rejects reuse and symlink and keeps owned streams private', (t) => {
  const d = directory(t),
    control = new SharedArrayBuffer(24);
  const w = createSamplerWriter(d, 'api-observations.ndjson', control);
  w.write('safe\n');
  const meta = w.close();
  assert.equal(meta.bytes, 5);
  assert.equal(meta.records, 1);
  assert.throws(() => w.write('late\n'));
  assert.throws(() =>
    createSamplerWriter(d, 'api-observations.ndjson', control),
  );
  symlinkSync(
    join(d, 'api-observations.ndjson'),
    join(d, 'database-observations.ndjson'),
  );
  assert.throws(() =>
    createSamplerWriter(d, 'database-observations.ndjson', control),
  );
});
test('independent sealed producer reader conserves both streams and excludes private binding', (t) => {
  const f = sealedFixture(t);
  const result = readIsolatedSampler(f.directory, f.buffer, f.sourceSha);
  assert.equal(result.records.length, 2);
  assert.equal(result.records[0].databaseSampler, undefined);
  assert.equal(result.records.at(-1).databaseWorker, undefined);
  assert.equal(result.records.at(-1).records, 1);
});
for (const [label, mutate] of [
  [
    'hash',
    ({ seal }) => {
      seal.sha256 = '0'.repeat(64);
    },
  ],
  [
    'size',
    ({ seal }) => {
      seal.bytes++;
    },
  ],
  [
    'count',
    ({ seal }) => {
      seal.records++;
    },
  ],
  [
    'source',
    ({ seal }) => {
      seal.sourceSha = 'c'.repeat(40);
    },
  ],
  [
    'nonce',
    ({ seal }) => {
      seal.runNonce = 'c'.repeat(32);
    },
  ],
  [
    'clock',
    ({ seal }) => {
      seal.readyAt = 99;
    },
  ],
  [
    'early-stop',
    ({ api }) => {
      api.at(-1).databaseWorker.stopCompletedAt = 199;
    },
  ],
  [
    'worker-failed',
    ({ api }) => {
      api.at(-1).databaseWorker.state = 'failed';
    },
  ],
  [
    'API-db',
    ({ api }) => {
      api.splice(1, 0, {
        kind: 'database',
        start: 110,
        end: 120,
        outcome: 'success',
        groups: [],
      });
    },
  ],
  [
    'regression',
    ({ api }) => {
      api.splice(1, 0, {
        kind: 'runtime',
        start: 99,
        end: 99,
        tickLagMs: 0,
        eventLoopMaxMs: null,
        eventLoopP99Ms: null,
        cpuUserUs: 0,
        cpuSystemUs: 0,
        activeRequests: 0,
        observerWriteMaxUs: 0,
      });
    },
  ],
])
  test(`sealed collector rejects ${label}`, (t) => {
    const f = sealedFixture(t, { mutate });
    assert.throws(() =>
      readIsolatedSampler(f.directory, f.buffer, f.sourceSha),
    );
  });
test('passive adapter never adds a lone signal handler, precedes later application handlers and detaches after last removal', () => {
  const target = new EventEmitter(),
    order = [];
  const drain = installPassiveSamplerStop(() => {
    order.push('drain');
    return 1;
  }, target);
  assert.equal(target.listenerCount('SIGTERM'), 0);
  const app = () => order.push('app');
  target.on('SIGTERM', app);
  assert.equal(target.listenerCount('SIGTERM'), 2);
  target.emit('SIGTERM');
  assert.deepEqual(order, ['drain', 'app']);
  target.emit('exit');
  assert.equal(order.filter((x) => x === 'drain').length, 1);
  assert.equal(drain(), 1);
  const other = new EventEmitter();
  installPassiveSamplerStop(() => {}, other);
  other.on('SIGINT', app);
  other.removeListener('SIGINT', app);
  assert.equal(other.listenerCount('SIGINT'), 0);
});

test('database-only fake cadence never overlaps or loses a terminal pending sample during drain', async () => {
  let resolveQuery,
    calls = 0,
    clock = 100;
  const records = [];
  const pool = Object.assign(new EventEmitter(), {
    idleCount: 0,
    totalCount: 0,
    query: () => {
      calls++;
      pool.emit('connect');
      return new Promise((resolve) => {
        resolveQuery = resolve;
      });
    },
    end: async () => {},
  });
  const f = createApiObserver({
    producer: 'database',
    pool,
    write: (l) => records.push(JSON.parse(l)),
    now: () => clock,
    setIntervalImpl: () => ({ unref() {} }),
    clearIntervalImpl: () => {},
  });
  clock = 200;
  f.databaseTick();
  await Promise.resolve();
  clock = 201;
  f.databaseTick();
  assert.equal(calls, 1);
  assert.equal(records.find((r) => r.kind === 'database').outcome, 'busy');
  const drained = f.drain();
  clock = 202;
  resolveQuery({ rows: [] });
  await drained;
  f.stop({ poolEnded: true });
  assert.equal(records.filter((r) => r.kind === 'database').length, 2);
  assert.equal(records.at(-1).databaseIncomplete, 0);
  assert.equal(records.at(-1).databaseSamples, 2);
});

for (const [label, mutate] of [
  [
    'request-in-worker',
    ({ database }) =>
      database.splice(1, 0, { kind: 'ingress', sequence: 1, at: 102 }),
  ],
  [
    'duplicate-header',
    ({ database }) => database.splice(1, 0, { ...database[0] }),
  ],
  ['missing-footer', ({ database }) => database.pop()],
  [
    'db-counter',
    ({ database }) => {
      database.at(-1).databaseSamples = 1;
    },
  ],
  [
    'worker-runtime',
    ({ database }) => {
      database.at(-1).runtimeSamples = 1;
    },
  ],
  [
    'sample-outside-life',
    ({ database }) => {
      database.splice(1, 0, {
        kind: 'database',
        start: 99,
        end: 102,
        outcome: 'success',
        groups: [],
      });
      database.at(-1).databaseSamples = 1;
      database.at(-1).records++;
    },
  ],
  [
    'future-stop',
    ({ api }) => {
      api.at(-1).databaseWorker.stopRequestedAt = 204;
    },
  ],
])
  test(`independent producer schema rejects ${label} before merge`, (t) => {
    const f = sealedFixture(t, { mutate });
    assert.throws(() =>
      readIsolatedSampler(f.directory, f.buffer, f.sourceSha),
    );
  });
test('missing or unsafe worker seal cannot reuse healthy API evidence', (t) => {
  const f = sealedFixture(t);
  rmSync(join(f.directory, 'database-observations.seal.json'));
  assert.throws(() => readIsolatedSampler(f.directory, f.buffer, f.sourceSha));
  symlinkSync(
    join(f.directory, 'api-observations.ndjson'),
    join(f.directory, 'database-observations.seal.json'),
  );
  assert.throws(() => readIsolatedSampler(f.directory, f.buffer, f.sourceSha));
});
test('actual concurrent workers share one byte cap and conservative failed reservations', async () => {
  const control = new SharedArrayBuffer(24),
    state = new Int32Array(control);
  const module = new URL('./database-sampler-core.mjs', import.meta.url).href;
  const code = `const {workerData,parentPort}=require('node:worker_threads');(async()=>{const {reserveSamplerBudget,MAX_BYTES}=await import(${JSON.stringify(module)});const s=new Int32Array(workerData);while(!Atomics.load(s,0))Atomics.wait(s,0,0,100);let failed=false;try{reserveSamplerBudget(workerData,4194304);reserveSamplerBudget(workerData,1);}catch{failed=true;}parentPort.postMessage({failed});parentPort.close();})()`;
  const workers = [0, 1].map(
    () =>
      new Worker(code, {
        eval: true,
        workerData: control,
        env: {},
        execArgv: [],
      }),
  );
  const finished = workers.map(
    (w) =>
      new Promise((resolve, reject) => {
        w.once('exit', (code) =>
          code === 0 ? resolve() : reject(Error('worker failed')),
        );
        w.once('error', reject);
      }),
  );
  Atomics.store(state, 0, 1);
  Atomics.notify(state, 0);
  await Promise.all(finished);
  assert.equal(Atomics.load(state, 3), 1);
  assert.ok(Atomics.load(state, 4) > MAX_BYTES);
  assert.throws(() => reserveSamplerBudget(control, 0, 0));
});

async function controlledStop(
  t,
  { onMessage = () => {}, onWait = () => {} } = {},
) {
  const d = directory(t),
    control = new SharedArrayBuffer(24),
    state = new Int32Array(control),
    data = {
      version: 1,
      directory: d,
      sourceSha: binding.sourceSha,
      runNonce: binding.runNonce,
      connectionString: 'private-url',
      control,
    };
  let clock = 10,
    clockCalls = 0;
  const waits = [],
    messages = [];
  const worker = Object.assign(new EventEmitter(), {
    unref() {},
    postMessage: (message) => {
      messages.push(message);
      onMessage({
        state,
        setClock: (n) => {
          clock = n;
        },
      });
    },
  });
  const pending = createSamplerController(worker, data, {
    monotonicNow: () => {
      clockCalls++;
      return clock;
    },
    wait: (_state, slot, expected, remaining) => {
      assert.equal(slot, 2);
      assert.equal(expected, 0);
      waits.push(remaining);
      onWait({
        state,
        remaining,
        count: waits.length,
        setClock: (n) => {
          clock = n;
        },
        advance: (n) => {
          clock += n;
        },
      });
    },
  });
  Atomics.store(state, 0, 1);
  worker.emit('message', {
    type: 'ready',
    version: 1,
    runNonce: data.runNonce,
    readyAt: Date.now(),
  });
  const controller = await pending;
  return { controller, state, waits, messages, clockCalls: () => clockCalls };
}
test('single injected monotonic stop deadline consumes exactly2000/1500/500 remaining waits without rearm', async (t) => {
  const f = await controlledStop(t, {
    onWait: ({ advance, count }) => advance([500, 1000, 500][count - 1]),
  });
  const receipt = f.controller.stop();
  assert.equal(receipt.state, 'timeout');
  assert.deepEqual(f.waits, [2000, 1500, 500]);
  assert.equal(f.messages.length, 1);
  assert.equal(Atomics.load(f.state, 1), 1);
  assert.equal(Atomics.load(f.state, 3), 1);
  const calls = f.clockCalls();
  assert.equal(f.controller.stop(), receipt);
  assert.equal(f.clockCalls(), calls);
  assert.deepEqual(f.waits, [2000, 1500, 500]);
  assert.equal(f.messages.length, 1);
});
test('postMessage consuming the whole budget starts zero waits and stays fatal', async (t) => {
  const f = await controlledStop(t, {
    onMessage: ({ setClock }) => setClock(2010),
  });
  assert.equal(f.controller.stop().state, 'timeout');
  assert.deepEqual(f.waits, []);
  assert.equal(Atomics.load(f.state, 3), 1);
});
for (const [label, ack, time, expected] of [
  ['early', 1, 510, 'complete'],
  ['failed', 2, 510, 'failed'],
  ['late', 1, 2011, 'timeout'],
  ['exact-deadline', 1, 2010, 'complete'],
])
  test(`native acknowledgment first observed ${label} respects absolute deadline`, async (t) => {
    const f = await controlledStop(t, {
      onWait: ({ state, setClock }) => {
        Atomics.store(state, 2, ack);
        setClock(time);
      },
    });
    const receipt = f.controller.stop();
    assert.equal(receipt.state, expected);
    assert.deepEqual(f.waits, [2000]);
    assert.equal(Atomics.load(f.state, 3), expected === 'complete' ? 0 : 1);
    assert.equal(f.controller.stop(), receipt);
  });

function inProcessSamplerData(t) {
  const d = directory(t);
  const control = new SharedArrayBuffer(24);
  return {
    data: {
      version: 1,
      directory: d,
      sourceSha: binding.sourceSha,
      runNonce: binding.runNonce,
      connectionString: 'postgres://127.0.0.1:1/test',
      control,
    },
    state: new Int32Array(control),
  };
}

function fakePort() {
  const port = new EventEmitter();
  port.messages = [];
  port.closed = false;
  port.postMessage = (message) => port.messages.push(message);
  port.close = () => {
    port.closed = true;
  };
  return port;
}

test('runDatabaseSampler in-process covers start, normal sampling, stop, exit code, and seal', async (t) => {
  const { data, state } = inProcessSamplerData(t);
  let clock = 1000;
  let tickFn;
  let cleared = false;
  const port = fakePort();
  const processTarget = Object.assign(new EventEmitter(), { exitCode: 0 });
  const pool = Object.assign(new EventEmitter(), {
    idleCount: 0,
    totalCount: 0,
    query: async () => {
      pool.totalCount = 1;
      pool.emit('connect');
      pool.idleCount = 1;
      return { rows: [] };
    },
    end: async () => {},
  });
  await runDatabaseSampler(data, pool, port, {
    now: () => clock,
    setIntervalImpl: (fn) => {
      tickFn = fn;
      return { unref() {} };
    },
    clearIntervalImpl: () => {
      cleared = true;
    },
    processTarget,
  });
  assert.equal(Atomics.load(state, SAMPLER_SLOTS.ready), 1);
  assert.equal(port.messages.length, 1);
  assert.equal(port.messages[0].type, 'ready');
  assert.equal(port.messages[0].readyAt, 1000);

  clock = 1050;
  tickFn();
  await new Promise((resolve) => setImmediate(resolve));

  clock = 1100;
  Atomics.store(state, SAMPLER_SLOTS.stop, 1);
  const stopListener = port.listeners('message')[0];
  await stopListener({ type: 'stop', stopRequestedAt: 1090 });
  assert.equal(cleared, true);
  assert.equal(port.closed, true);
  assert.equal(processTarget.exitCode, 0);

  processTarget.emit('exit', 0);
  assert.equal(Atomics.load(state, SAMPLER_SLOTS.exit), 1);

  const seal = JSON.parse(
    readFileSync(
      join(data.directory, 'database-observations.seal.json'),
      'utf8',
    ),
  );
  assert.equal(seal.state, 'complete');
  assert.equal(seal.readyAt, 1000);
  assert.equal(seal.stopReceivedAt, 1100);
});

test('runDatabaseSampler rejects nonzero slots, pre-ready fatal, stop protocol errors, clock regression, and nonzero exit', async (t) => {
  // Non-zero initial control slot fails immediately.
  {
    const { data, state } = inProcessSamplerData(t);
    Atomics.store(state, SAMPLER_SLOTS.ready, 1);
    await assert.rejects(
      runDatabaseSampler(data, new EventEmitter(), fakePort(), {
        processTarget: new EventEmitter(),
      }),
      { message: 'Database sampler evidence unavailable' },
    );
  }

  // Budget exhausted before ready triggers fatal check before port.on.
  {
    const { data, state } = inProcessSamplerData(t);
    Atomics.store(state, SAMPLER_SLOTS.bytes, MAX_BYTES);
    await assert.rejects(
      runDatabaseSampler(
        data,
        Object.assign(new EventEmitter(), { end: async () => {} }),
        fakePort(),
        {
          setIntervalImpl: () => ({ unref() {} }),
          clearIntervalImpl: () => {},
          processTarget: new EventEmitter(),
        },
      ),
      { message: 'Database sampler evidence unavailable' },
    );
  }

  // Stop without SAMPLER_SLOTS.stop === 1, clock regression, drain failure, and fatal flag.
  for (const scenario of [
    'missing-stop-slot',
    'clock-regression',
    'drain-throws',
    'fatal-during-stop',
    'duplicate-stop',
  ]) {
    const { data, state } = inProcessSamplerData(t);
    const clock = 500;
    const port = fakePort();
    const processTarget = Object.assign(new EventEmitter(), { exitCode: 0 });
    const pool = Object.assign(new EventEmitter(), {
      idleCount: 0,
      totalCount: 0,
      query: async () => ({ rows: [] }),
      end: async () => {
        if (scenario === 'drain-throws') throw new Error('end failed');
        if (scenario === 'fatal-during-stop')
          Atomics.store(state, SAMPLER_SLOTS.fatal, 1);
      },
    });
    await runDatabaseSampler(data, pool, port, {
      now: () => clock,
      setIntervalImpl: () => ({ unref() {} }),
      clearIntervalImpl: () => {},
      processTarget,
    });
    const stopListener = port.listeners('message')[0];
    if (scenario !== 'missing-stop-slot')
      Atomics.store(state, SAMPLER_SLOTS.stop, 1);
    if (scenario === 'clock-regression') {
      await stopListener({ type: 'stop', stopRequestedAt: 600 });
    } else if (scenario === 'duplicate-stop') {
      await stopListener({ type: 'stop', stopRequestedAt: 500 });
      assert.equal(processTarget.exitCode, 0);
      await stopListener({ type: 'stop', stopRequestedAt: 500 });
    } else {
      await stopListener({ type: 'stop', stopRequestedAt: 500 });
    }
    assert.equal(processTarget.exitCode, 1);
    assert.equal(Atomics.load(state, SAMPLER_SLOTS.fatal), 1);
    assert.equal(Atomics.load(state, SAMPLER_SLOTS.exit), 2);
    assert.equal(port.closed, true);
    processTarget.emit('exit', 1);
    assert.equal(Atomics.load(state, SAMPLER_SLOTS.exit), 2);
  }
});

test('startDatabaseSampler spawns real database-sampler-worker and completes clean stop', async (t) => {
  const { data } = inProcessSamplerData(t);
  await assert.rejects(startDatabaseSampler({ ...data, version: 2 }), {
    message: 'Database sampler evidence unavailable',
  });
  const controller = await startDatabaseSampler(data);
  t.after(() => controller.worker.terminate());
  const receipt = controller.stop();
  assert.equal(receipt.state, 'complete');
  const seal = JSON.parse(
    readFileSync(
      join(data.directory, 'database-observations.seal.json'),
      'utf8',
    ),
  );
  assert.equal(seal.state, 'complete');
});

test('createSamplerController rejects invalid options, malformed ready messages, and marks fatal on post-ready errors/messages', async (t) => {
  const { data, state } = inProcessSamplerData(t);
  const worker = Object.assign(new EventEmitter(), {
    unref() {},
    postMessage() {},
  });
  await assert.rejects(
    createSamplerController(worker, data, { monotonicNow: 'nope' }),
    { message: 'Database sampler evidence unavailable' },
  );

  // Bad ready message (future readyAt > now()).
  {
    const f = inProcessSamplerData(t);
    const w = Object.assign(new EventEmitter(), {
      unref() {},
      postMessage() {},
    });
    const pending = createSamplerController(w, f.data, { now: () => 100 });
    Atomics.store(f.state, SAMPLER_SLOTS.ready, 1);
    w.emit('message', {
      type: 'ready',
      version: 1,
      runNonce: f.data.runNonce,
      readyAt: 200,
    });
    await assert.rejects(pending, {
      message: 'Database sampler evidence unavailable',
    });
    assert.equal(Atomics.load(f.state, SAMPLER_SLOTS.fatal), 1);
  }

  // Post-ready worker error and unexpected worker message mark fatal.
  {
    const f = inProcessSamplerData(t);
    const w = Object.assign(new EventEmitter(), {
      unref() {},
      postMessage() {},
    });
    const pending = createSamplerController(w, f.data, { now: () => 100 });
    Atomics.store(f.state, SAMPLER_SLOTS.ready, 1);
    w.emit('message', {
      type: 'ready',
      version: 1,
      runNonce: f.data.runNonce,
      readyAt: 100,
    });
    await pending;
    assert.equal(Atomics.load(f.state, SAMPLER_SLOTS.fatal), 0);
    w.emit('error', new Error('late worker error'));
    assert.equal(Atomics.load(f.state, SAMPLER_SLOTS.fatal), 1);
    Atomics.store(f.state, SAMPLER_SLOTS.fatal, 0);
    w.emit('message', { unexpected: true });
    assert.equal(Atomics.load(f.state, SAMPLER_SLOTS.fatal), 1);
  }
  assert.equal(Atomics.load(state, SAMPLER_SLOTS.fatal), 0);
});

test('writer, reader, and budget validation cover invalid filenames, double close, invalid SAB, and runtime bounds', (t) => {
  const d = directory(t);
  const control = new SharedArrayBuffer(24);
  assert.throws(() => reserveSamplerBudget(new SharedArrayBuffer(4), 1));
  assert.throws(() => createSamplerWriter(d, 'not-allowed.json', control));
  assert.equal(Atomics.load(new Int32Array(control), SAMPLER_SLOTS.fatal), 1);

  const control2 = new SharedArrayBuffer(24);
  const w = createSamplerWriter(d, 'api-observations.ndjson', control2);
  w.close();
  assert.throws(() => w.close());

  // Unowned/unsafe mode rejected by readSamplerOwned.
  const bad = join(d, 'database-observations.seal.json');
  writeFileSync(bad, '{}\n', { mode: 0o644 });
  assert.throws(() => readSamplerOwned(d, 'database-observations.seal.json'));

  // parseProducer rejects runtime record ending after footer endedAt.
  const f = sealedFixture(t, {
    api: [
      {
        kind: 'runtime',
        start: 150,
        end: 250,
        tickLagMs: 0,
        eventLoopMaxMs: null,
        eventLoopP99Ms: null,
        cpuUserUs: 0,
        cpuSystemUs: 0,
        activeRequests: 0,
        observerWriteMaxUs: 0,
      },
    ],
  });
  assert.throws(() => readIsolatedSampler(f.directory, f.buffer, f.sourceSha));

  // parseProducer accepts busy sample overlapping an in-flight query that bumped
  // connection generation, and still rejects regressed generation after completion.
  const overlapping = sealedFixture(t, {
    database: [
      {
        kind: 'database',
        start: 110,
        end: 110,
        outcome: 'busy',
        connectionStateAtStart: 'unknown',
        connectionGenerationBefore: 1,
        connectionGenerationAfter: 1,
        diagnostic: { category: 'busy', name: 'NONE', code: 'NONE' },
        groups: [],
      },
      {
        kind: 'database',
        start: 105,
        end: 120,
        outcome: 'success',
        connectionStateAtStart: 'initial',
        connectionGenerationBefore: 0,
        connectionGenerationAfter: 1,
        diagnostic: null,
        groups: [],
      },
    ],
  });
  assert.equal(
    readIsolatedSampler(
      overlapping.directory,
      overlapping.buffer,
      overlapping.sourceSha,
    ).database.filter((r) => r.kind === 'database').length,
    2,
  );

  const regressedAfterComplete = sealedFixture(t, {
    database: [
      {
        kind: 'database',
        start: 105,
        end: 120,
        outcome: 'success',
        connectionStateAtStart: 'initial',
        connectionGenerationBefore: 0,
        connectionGenerationAfter: 1,
        diagnostic: null,
        groups: [],
      },
      {
        kind: 'database',
        start: 125,
        end: 125,
        outcome: 'busy',
        connectionStateAtStart: 'unknown',
        connectionGenerationBefore: 0,
        connectionGenerationAfter: 0,
        diagnostic: { category: 'busy', name: 'NONE', code: 'NONE' },
        groups: [],
      },
    ],
  });
  assert.throws(() =>
    readIsolatedSampler(
      regressedAfterComplete.directory,
      regressedAfterComplete.buffer,
      regressedAfterComplete.sourceSha,
    ),
  );
});

test('readIsolatedSampler with final:false merges in-progress streams and rejects invalid partial records', (t) => {
  const apiHeader = {
    kind: 'header',
    protocol: 1,
    startedAt: 100,
    tenantFailuresVersion: 1,
    databaseSampler: binding,
  };
  const dbHeader = {
    kind: 'header',
    protocol: 1,
    startedAt: 101,
    tenantFailuresVersion: 1,
    databaseSampler: { ...binding, producer: 'database' },
  };
  const apiEvent = { kind: 'ingress', sequence: 1, at: 120 };
  const dbSample = {
    kind: 'database',
    start: 105,
    end: 115,
    outcome: 'success',
    connectionStateAtStart: 'initial',
    connectionGenerationBefore: 0,
    connectionGenerationAfter: 1,
    diagnostic: null,
    groups: [],
  };

  // Missing database file (ENOENT) is allowed while unsealed.
  const d1 = directory(t);
  const apiBuf1 = Buffer.from(
    `${JSON.stringify(apiHeader)}\n${JSON.stringify(apiEvent)}\n`,
  );
  const partial1 = readIsolatedSampler(d1, apiBuf1, binding.sourceSha, {
    final: false,
  });
  assert.equal(partial1.database.length, 0);
  assert.equal(partial1.records.length, 2);
  assert.equal(partial1.records[0].databaseSampler, undefined);

  // Present database file is validated and merged in timestamp order.
  const d2 = directory(t);
  writeFileSync(
    join(d2, 'database-observations.ndjson'),
    `${JSON.stringify(dbHeader)}\n${JSON.stringify(dbSample)}\n`,
    { mode: 0o600 },
  );
  const partial2 = readIsolatedSampler(d2, apiBuf1, binding.sourceSha, {
    final: false,
  });
  assert.equal(partial2.database.length, 2);
  assert.deepEqual(
    partial2.records.map((r) => r.kind),
    ['header', 'database', 'ingress'],
  );

  // Non-final rejects missing trailing newline, mismatched binding, wrong role record, and regression.
  writeFileSync(
    join(d2, 'database-observations.ndjson'),
    JSON.stringify(dbHeader),
    { mode: 0o600 },
  );
  assert.throws(() =>
    readIsolatedSampler(d2, apiBuf1, binding.sourceSha, { final: false }),
  );
  writeFileSync(
    join(d2, 'database-observations.ndjson'),
    `${JSON.stringify({ ...dbHeader, databaseSampler: { ...binding, producer: 'database', runNonce: 'c'.repeat(32) } })}\n`,
    { mode: 0o600 },
  );
  assert.throws(() =>
    readIsolatedSampler(d2, apiBuf1, binding.sourceSha, { final: false }),
  );
  writeFileSync(
    join(d2, 'database-observations.ndjson'),
    `${JSON.stringify(dbHeader)}\n${JSON.stringify(apiEvent)}\n`,
    { mode: 0o600 },
  );
  assert.throws(() =>
    readIsolatedSampler(d2, apiBuf1, binding.sourceSha, { final: false }),
  );

  // Non-final with a finalized API buffer (containing footer) enforces full sealed check.
  const sealed = sealedFixture(t);
  assert.equal(
    readIsolatedSampler(sealed.directory, sealed.buffer, sealed.sourceSha, {
      final: false,
    }).records.length,
    2,
  );
});
