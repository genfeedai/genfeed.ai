import { useSyncExternalStore } from 'react';

export type PollStatus = 'error' | 'gone' | 'loading' | 'ok';

export interface PollSnapshot<T> {
  readonly data: T | null;
  readonly status: PollStatus;
}

export interface PollStore<T> {
  /** Reads the value now and resumes polling, for a change the page just made. */
  refresh: () => void;
  getServerSnapshot: () => PollSnapshot<T>;
  getSnapshot: () => PollSnapshot<T>;
  subscribe: (listener: () => void) => () => void;
}

interface PollOptions<T> {
  fetch: () => Promise<T>;
  intervalMs: number;
  /** A finished value stops the polling. */
  isDone: (value: T) => boolean;
  /** An error that means the thing no longer exists, so polling stops. */
  isGone: (error: unknown) => boolean;
  maxPolls: number;
}

const LOADING: PollSnapshot<never> = { data: null, status: 'loading' };

/**
 * A store that loads a value and keeps polling it until it is done. It polls
 * only while a component is subscribed, so React owns the lifetime: no effect
 * is needed to start or clear the timer.
 */
export function createPollStore<T>(options: PollOptions<T>): PollStore<T> {
  const listeners = new Set<() => void>();
  let snapshot: PollSnapshot<T> = LOADING;
  let run = 0;
  let attempt = 0;
  let isFinished = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function publish(next: PollSnapshot<T>): void {
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  }

  async function tick(id: number): Promise<void> {
    try {
      const value = await options.fetch();
      if (id !== run) return;
      publish({ data: value, status: 'ok' });
      if (options.isDone(value)) {
        isFinished = true;
        return;
      }
    } catch (error) {
      if (id !== run) return;
      if (options.isGone(error)) {
        isFinished = true;
        publish({ data: snapshot.data, status: 'gone' });
        return;
      }
      if (snapshot.status !== 'ok') {
        publish({ data: snapshot.data, status: 'error' });
      }
    }
    if (attempt < options.maxPolls) {
      attempt += 1;
      timer = setTimeout(() => void tick(id), options.intervalMs);
    }
  }

  function start(): void {
    run += 1;
    attempt = 0;
    void tick(run);
  }

  function stop(): void {
    run += 1;
    if (timer) clearTimeout(timer);
    timer = undefined;
  }

  return {
    getServerSnapshot: () => LOADING,
    getSnapshot: () => snapshot,
    refresh() {
      isFinished = false;
      if (listeners.size > 0) {
        if (timer) clearTimeout(timer);
        start();
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1 && !isFinished) start();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) stop();
      };
    },
  };
}

const noopSubscribe = (): (() => void) => () => undefined;
const getLoading = (): PollSnapshot<never> => LOADING;

/** The latest value of a poll store; a null store stays loading and never fetches. */
export function usePollSnapshot<T>(
  store: PollStore<T> | null,
): PollSnapshot<T> {
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getSnapshot : getLoading,
    store ? store.getServerSnapshot : getLoading,
  );
}

/**
 * Runs `fire` once when the component first reaches the browser. Analytics is
 * a system outside React, so the call is made on subscribe rather than in an
 * effect.
 */
export function createOnceStore(fire: () => void): {
  getSnapshot: () => null;
  subscribe: () => () => void;
} {
  let hasFired = false;
  return {
    getSnapshot: () => null,
    subscribe() {
      if (!hasFired) {
        hasFired = true;
        fire();
      }
      return () => undefined;
    },
  };
}
