import os from 'node:os';
import type { RenderMediaOptions } from '@remotion/renderer';

const MIB = 1024 ** 2;
/** Node, FFmpeg and the first Chromium processes, before any tab draws. */
const RESERVED_MEMORY_BYTES = 1536 * MIB;
/** What one more Chromium tab costs, and what its 1080p frames add to that. */
const TAB_MEMORY_BYTES = 256 * MIB;
const FULL_HD_FRAME_MEMORY_BYTES = 256 * MIB;
const FULL_HD_PIXELS = 1920 * 1080;
/** Tabs past this mostly wait for the compositor and the encoder. */
const MAX_CONCURRENCY = 8;

export interface RenderMachine {
  cpus: number;
  memoryBytes: number;
}

export type RenderParallelism = Required<
  Pick<
    RenderMediaOptions,
    | 'disableSharedMemoryCapture'
    | 'disallowParallelEncoding'
    | 'offthreadVideoCacheSizeInBytes'
    | 'offthreadVideoThreads'
  >
> & { concurrency: number };

/** The CPUs and memory this process may use, container limits included. */
export function readRenderMachine(): RenderMachine {
  const total = os.totalmem();
  // 0 when unknown, and far above the physical memory when unlimited.
  const constrained = process.constrainedMemory();
  return {
    cpus: os.availableParallelism(),
    memoryBytes: constrained > 0 ? Math.min(constrained, total) : total,
  };
}

/**
 * How many frames a render draws at once: one Chromium tab per CPU, as far as
 * memory allows at this frame size. A machine without room for a second tab
 * renders one frame at a time and encodes afterwards.
 */
export function resolveRenderParallelism(
  machine: RenderMachine,
  frame: { height: number; width: number },
): RenderParallelism {
  // Remotion's own default is half the memory, which leaves none for the tabs.
  const offthreadVideoCacheSizeInBytes = Math.floor(machine.memoryBytes / 4);
  const tabMemory =
    TAB_MEMORY_BYTES +
    FULL_HD_FRAME_MEMORY_BYTES *
      ((frame.width * frame.height) / FULL_HD_PIXELS);
  const tabsInMemory = Math.floor(
    (machine.memoryBytes -
      RESERVED_MEMORY_BYTES -
      offthreadVideoCacheSizeInBytes) /
      tabMemory,
  );
  const concurrency = Math.max(
    1,
    Math.min(machine.cpus, tabsInMemory, MAX_CONCURRENCY),
  );
  const isParallel = concurrency > 1;

  return {
    concurrency,
    // Shared-memory frames change the pixel format of a parallel encode.
    disableSharedMemoryCapture: isParallel,
    disallowParallelEncoding: !isParallel,
    offthreadVideoCacheSizeInBytes,
    offthreadVideoThreads: isParallel ? 2 : 1,
  };
}
