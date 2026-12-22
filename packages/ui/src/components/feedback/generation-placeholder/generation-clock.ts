const TICK_MS = 500;

const listeners = new Set<() => void>();
let tick = 0;
let timer: ReturnType<typeof setInterval> | undefined;

/**
 * One shared clock for every placeholder and run timer on the page: a single
 * interval while any is mounted, none otherwise. Its snapshot is a tick count, so a component
 * re-renders on each tick and reads the time during render.
 */
export function subscribeGenerationClock(listener: () => void): () => void {
  listeners.add(listener);
  if (!timer) {
    timer = setInterval(() => {
      tick += 1;
      for (const notify of listeners) notify();
    }, TICK_MS);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

export function subscribeNothing(): () => void {
  return () => {};
}

export function readGenerationClockTick(): number {
  return tick;
}
