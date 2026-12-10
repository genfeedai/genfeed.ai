'use client';

import { useRef } from 'react';
import { useSceneLoop } from './_scene-loop';

/**
 * The brief, played: the board empties, the request is typed in, the drafts
 * come back one tile at a time, then "ready for review". The classes that
 * hide and show each part live on the board itself, keyed on `data-phase`.
 */
const PHASES = ['blank', 'ask', 'make', 'done'] as const;
const DURATIONS = [700, 1500, 3400, 5000] as const;
const RESTING_STEP = PHASES.indexOf('done');

export default function HomeBriefScene({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const sceneRef = useRef<HTMLDivElement>(null);
  const { isPlaying, step } = useSceneLoop(sceneRef, DURATIONS, RESTING_STEP);

  return (
    <div
      className="group/brief"
      data-phase={PHASES[step] ?? 'done'}
      data-state={isPlaying ? 'play' : 'static'}
      data-testid="home-brief-scene"
      ref={sceneRef}
    >
      {children}
    </div>
  );
}
