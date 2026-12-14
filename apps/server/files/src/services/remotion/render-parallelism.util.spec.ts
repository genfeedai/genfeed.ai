import os from 'node:os';
import {
  readRenderMachine,
  resolveRenderParallelism,
} from '@files/services/remotion/render-parallelism.util';
import { afterEach, describe, expect, it, vi } from 'vitest';

const GIB = 1024 ** 3;
const PORTRAIT_HD = { height: 1920, width: 1080 };
const PORTRAIT_4K = { height: 3840, width: 2160 };

describe('resolveRenderParallelism', () => {
  it.each([
    { cpus: 1, expected: 1, frame: PORTRAIT_HD, gib: 2, name: 'files task' },
    // A container can see more CPUs than its task may use; memory decides.
    { cpus: 4, expected: 1, frame: PORTRAIT_HD, gib: 2, name: 'small memory' },
    { cpus: 4, expected: 4, frame: PORTRAIT_HD, gib: 8, name: 'render task' },
    { cpus: 8, expected: 8, frame: PORTRAIT_HD, gib: 16, name: 'large task' },
    { cpus: 4, expected: 3, frame: PORTRAIT_4K, gib: 8, name: '4K export' },
    { cpus: 64, expected: 8, frame: PORTRAIT_HD, gib: 256, name: 'ceiling' },
    { cpus: 4, expected: 1, frame: PORTRAIT_HD, gib: 0.5, name: 'tiny host' },
  ])(
    'draws $expected frames at once: $name ($cpus CPUs, $gib GiB)',
    ({ cpus, expected, frame, gib }) => {
      const { concurrency } = resolveRenderParallelism(
        { cpus, memoryBytes: gib * GIB },
        frame,
      );
      expect(concurrency).toBe(expected);
    },
  );

  it('encodes while it draws only when frames are drawn in parallel', () => {
    expect(
      resolveRenderParallelism({ cpus: 4, memoryBytes: 8 * GIB }, PORTRAIT_HD),
    ).toEqual({
      concurrency: 4,
      disableSharedMemoryCapture: true,
      disallowParallelEncoding: false,
      offthreadVideoCacheSizeInBytes: 2 * GIB,
      offthreadVideoThreads: 2,
    });
    expect(
      resolveRenderParallelism({ cpus: 2, memoryBytes: 2 * GIB }, PORTRAIT_HD),
    ).toEqual({
      concurrency: 1,
      disableSharedMemoryCapture: false,
      disallowParallelEncoding: true,
      offthreadVideoCacheSizeInBytes: GIB / 2,
      offthreadVideoThreads: 1,
    });
  });
});

describe('readRenderMachine', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    { constrained: 8 * GIB, expected: 8 * GIB, name: 'a container limit' },
    { constrained: 0, expected: 64 * GIB, name: 'no known limit' },
    { constrained: 2 ** 63, expected: 64 * GIB, name: 'an unlimited cgroup' },
  ])('reads the memory of $name', ({ constrained, expected }) => {
    vi.spyOn(os, 'availableParallelism').mockReturnValue(4);
    vi.spyOn(os, 'totalmem').mockReturnValue(64 * GIB);
    vi.spyOn(process, 'constrainedMemory').mockReturnValue(constrained);

    expect(readRenderMachine()).toEqual({ cpus: 4, memoryBytes: expected });
  });
});
