'use client';

import { useSceneLoop } from './_scene-loop';

/**
 * The brief, played: the finished board fades out, the request is typed in,
 * the drafts fade back one tile at a time, then "ready for review". Kept
 * short so the board is never empty for long. The classes that
 * hide and show each part live on the board itself, keyed on `data-phase`.
 */
const PHASES = ['out', 'blank', 'ask', 'make', 'done'] as const;
const DURATIONS = [400, 80, 650, 1600, 5000] as const;
const RESTING_STEP = PHASES.indexOf('done');

export default function HomeBriefScene({
  children,
  playOnce = false,
}: {
  children: React.ReactNode;
  playOnce?: boolean;
}): React.ReactElement {
  const { isPlaying, sceneRef, step } = useSceneLoop(
    DURATIONS,
    RESTING_STEP,
    playOnce ? 'once' : 'loop',
  );

  return (
    <div
      className="group/brief"
      data-campaign={playOnce || undefined}
      data-phase={PHASES[step] ?? 'done'}
      data-state={isPlaying ? 'play' : 'static'}
      data-testid="home-brief-scene"
      ref={sceneRef}
    >
      {children}
    </div>
  );
}
