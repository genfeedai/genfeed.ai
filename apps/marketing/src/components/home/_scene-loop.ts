'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** How much of a scene has to be on screen before it starts to play. */
const VISIBLE_RATIO = 0.35;

interface SceneSnapshot {
  readonly isPlaying: boolean;
  readonly step: number;
}

interface SceneLoop extends SceneSnapshot {
  /** Moves to a step now, as a click on the scene's button does. */
  goTo: (step: number) => void;
  /** Goes on the scene's root element: it plays while that is on screen. */
  sceneRef: (element: HTMLElement | null) => () => void;
}

/**
 * The scene's clock, outside React: an IntersectionObserver starts and stops
 * it, a timer moves it a step at a time, and React reads it through
 * `useSyncExternalStore`, so no effect owns the observer or the timer.
 */
function createSceneStore(
  durations: readonly number[],
  restingStep: number,
  playback: 'loop' | 'once',
) {
  const stepCount = durations.length;
  const resting: SceneSnapshot = { isPlaying: false, step: restingStep };
  /** A one-shot scene opens on its first step and ends on the resting one. */
  const opening: SceneSnapshot =
    playback === 'once' ? { isPlaying: false, step: 0 } : resting;
  const listeners = new Set<() => void>();
  let snapshot = opening;
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function publish(next: SceneSnapshot): void {
    snapshot = next;
    for (const listener of listeners) {
      listener();
    }
  }

  function schedule(): void {
    clearTimeout(timer);
    timer = undefined;
    if (!snapshot.isPlaying) return;
    timer = setTimeout(() => {
      const step = (snapshot.step + 1) % stepCount;
      publish(
        playback === 'once' && step === restingStep
          ? resting
          : { isPlaying: true, step },
      );
      schedule();
    }, durations[snapshot.step] ?? 0);
  }

  return {
    attach(element: HTMLElement): () => void {
      if (
        (playback === 'once' && started) ||
        window.matchMedia(REDUCED_MOTION_QUERY).matches
      ) {
        return () => undefined;
      }
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry) return;
          if (playback === 'once') {
            if (!entry.isIntersecting || started) return;
            started = true;
            observer.disconnect();
          }
          publish(
            entry.isIntersecting ? { isPlaying: true, step: 0 } : resting,
          );
          schedule();
        },
        { threshold: VISIBLE_RATIO },
      );
      observer.observe(element);
      return () => {
        observer.disconnect();
        clearTimeout(timer);
        timer = undefined;
        if (playback === 'once' && started) snapshot = resting;
      };
    },
    getServerSnapshot: (): SceneSnapshot => opening,
    getSnapshot: (): SceneSnapshot => snapshot,
    goTo(next: number): void {
      const step = ((next % stepCount) + stepCount) % stepCount;
      publish({ isPlaying: snapshot.isPlaying, step });
      schedule();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * Loops while visible by default. A one-shot scene shows its first step until
 * it enters the screen, then runs through to its resting step and stays there,
 * even if the visitor scrolls away.
 *
 * Before the page runs any script and for anyone who asks for less motion, a
 * one-shot scene holds its first step. A looping scene shows `restingStep`
 * then, and whenever it leaves the screen: the finished picture, so the crawler
 * and the reduced-motion reader still see the whole story. A visitor can still step through it with the scene's own button,
 * which calls `goTo`; the timer restarts from the step they moved to.
 */
export function useSceneLoop(
  durations: readonly number[],
  restingStep: number,
  playback: 'loop' | 'once' = 'loop',
): SceneLoop {
  const [store] = useState(() =>
    createSceneStore(durations, restingStep, playback),
  );
  const { isPlaying, step } = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getServerSnapshot,
  );
  const sceneRef = useCallback(
    (element: HTMLElement | null) =>
      element ? store.attach(element) : () => undefined,
    [store],
  );

  return { goTo: store.goTo, isPlaying, sceneRef, step };
}
