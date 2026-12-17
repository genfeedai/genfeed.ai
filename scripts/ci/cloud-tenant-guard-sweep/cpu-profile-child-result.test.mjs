import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  awaitChildResult,
  sanitizeChildDiagnostics,
} from './cpu-profile-child-result.mjs';

function fixtureChild(t, source) {
  const directory = mkdtempSync(join(tmpdir(), 'cpu-child-result-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  const file = join(directory, 'child.mjs');
  writeFileSync(file, source);
  const child = fork(file, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  t.after(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });
  return child;
}

test('a child that fails before sending a result reports its exit status, phase, and complete stderr', async (t) => {
  // A write larger than the pipe buffer, flushed as the process exits, is the
  // case where `exit` can fire before the last of stderr has been read.
  const child = fixtureChild(
    t,
    `process.stderr.write('first line\\n' + 'x'.repeat(200000) + '\\nlast line\\n', () => process.exit(3));`,
  );

  await assert.rejects(
    awaitChildResult(child, { watchdogMs: 15000 }),
    (error) => {
      assert.match(error.message, /exit 3/);
      assert.match(error.message, /phase starting/);
      assert.match(error.message, /first line/);
      assert.match(error.message, /last line\n$/);
      return true;
    },
  );
});

test('a child that sends phase updates then its result resolves the result and leaves no watchdog behind', async (t) => {
  const child = fixtureChild(
    t,
    `process.send({ type: 'phase', phase: 'busy-main' }, () => {
  process.send({ sealedWhileBusy: true }, () => process.disconnect());
});`,
  );

  assert.deepEqual(await awaitChildResult(child, { watchdogMs: 15000 }), {
    sealedWhileBusy: true,
  });
});

test('a child that aborts with empty stderr reports signal and last phase', async (t) => {
  const child = fixtureChild(
    t,
    `process.send({ type: 'phase', phase: 'profiler-started' }, () => {
  process.kill(process.pid, 'SIGABRT');
});`,
  );

  await assert.rejects(
    awaitChildResult(child, { watchdogMs: 15000 }),
    (error) => {
      assert.match(error.message, /signal SIGABRT/);
      assert.match(error.message, /phase profiler-started/);
      assert.match(error.message, /\(stderr empty\)/);
      return true;
    },
  );
});

test('a child that exits 0 without sending a result fails immediately with phase', async (t) => {
  const child = fixtureChild(
    t,
    `process.send({ type: 'phase', phase: 'trigger-written' }, () => process.exit(0));`,
  );

  await assert.rejects(
    awaitChildResult(child, { watchdogMs: 15000 }),
    (error) => {
      assert.match(
        error.message,
        /exited without result \(exit 0, phase trigger-written\)/,
      );
      return true;
    },
  );
});

test('a child that never answers is killed by the watchdog and reports its phase', async (t) => {
  const child = fixtureChild(
    t,
    `process.send({ type: 'phase', phase: 'stalled' }); setInterval(() => {}, 1000);`,
  );

  await assert.rejects(
    awaitChildResult(child, { watchdogMs: 300 }),
    /exceeded child watchdog \(phase/,
  );
});

test('diagnostics sanitize control bytes and handle stderr, extra diagnostics, throwing getter, and spawn errors', async () => {
  assert.equal(sanitizeChildDiagnostics(''), '');
  assert.equal(sanitizeChildDiagnostics(null), '');
  assert.equal(
    sanitizeChildDiagnostics('ok\x00\x07\t\n\x1bline'),
    'ok\t\nline',
  );

  const fake1 = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    kill() {},
  });
  const p1 = awaitChildResult(fake1, {
    watchdogMs: 5000,
    getDiagnostics: () => 'seal=incomplete',
  });
  fake1.stderr.emit('data', 'boom\x00');
  fake1.emit('close', null, 'SIGABRT');
  await assert.rejects(p1, /seal=incomplete; stderr: boom/);

  const fake2 = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    kill() {},
  });
  const p2 = awaitChildResult(fake2, {
    watchdogMs: 5000,
    getDiagnostics: () => {
      throw new Error('broken');
    },
  });
  fake2.emit('close', 2, null);
  await assert.rejects(p2, /diagnostics unavailable \(stderr empty\)/);

  const fakeNullDiag = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    kill() {},
  });
  const pNullDiag = awaitChildResult(fakeNullDiag, {
    watchdogMs: 5000,
    getDiagnostics: () => null,
  });
  fakeNullDiag.emit('close', 2, null);
  await assert.rejects(pNullDiag, /exit 2, phase starting\): \(stderr empty\)/);

  const fake3 = Object.assign(new EventEmitter(), {
    kill() {},
  });
  const p3 = awaitChildResult(fake3, { watchdogMs: 5000 });
  fake3.emit('error', new Error('spawn EACCES'));
  await assert.rejects(p3, /spawn EACCES/);

  // A close event arriving after a result message is ignored cleanly.
  const fake4 = Object.assign(new EventEmitter(), {
    stderr: new EventEmitter(),
    kill() {},
  });
  const p4 = awaitChildResult(fake4, { watchdogMs: 5000 });
  fake4.emit('message', { ok: true });
  fake4.emit('close', 1, null);
  assert.deepEqual(await p4, { ok: true });
});
