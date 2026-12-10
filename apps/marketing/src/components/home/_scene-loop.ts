'use client';

import { type RefObject, useCallback, useEffect, useState } from 'react';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** How much of a scene has to be on screen before it starts to play. */
const VISIBLE_RATIO = 0.35;

interface SceneLoop {
  /** Moves to a step now, as a click on the scene's button does. */
  goTo: (step: number) => void;
  /** True once the scene runs its loop; false for the finished picture. */
  isPlaying: boolean;
  /** The step the scene shows. */
  step: number;
}

/**
 * Plays a homepage scene as a loop of steps while it is on screen.
 *
 * Before the page runs any script, for anyone who asks for less motion, and
 * once the scene leaves the screen, it shows `restingStep`: the finished
 * picture, so the crawler and the reduced-motion reader still see the whole
 * story. A visitor can still step through it with the scene's own button,
 * which calls `goTo`; the timer restarts from the step they moved to.
 */
export function useSceneLoop(
  sceneRef: RefObject<HTMLElement | null>,
  durations: readonly number[],
  restingStep: number,
): SceneLoop {
  const [step, setStep] = useState(restingStep);
  const [isPlaying, setIsPlaying] = useState(false);
  const stepCount = durations.length;

  // use-effect-audit: ignore IntersectionObserver that plays the scene while visible
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene || window.matchMedia(REDUCED_MOTION_QUERY).matches) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        setIsPlaying(entry.isIntersecting);
        setStep(entry.isIntersecting ? 0 : restingStep);
      },
      { threshold: VISIBLE_RATIO },
    );
    observer.observe(scene);
    return () => observer.disconnect();
  }, [restingStep, sceneRef]);

  // use-effect-audit: ignore timer that moves a playing scene to its next step
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setTimeout(
      () => setStep((current) => (current + 1) % stepCount),
      durations[step] ?? 0,
    );
    return () => window.clearTimeout(timer);
  }, [durations, isPlaying, step, stepCount]);

  const goTo = useCallback(
    (next: number) => setStep(((next % stepCount) + stepCount) % stepCount),
    [stepCount],
  );

  return { goTo, isPlaying, step };
}
