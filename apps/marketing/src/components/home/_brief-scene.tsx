'use client';

import { createContext, useContext } from 'react';
import { useSceneLoop } from './_scene-loop';

/**
 * The brief, played once: a finished campaign, a new request typed over the
 * old one, the request sent, then each draft replaced by the new campaign's.
 * The board is full at every step. The classes that swap each part live on
 * the board itself, keyed on `data-phase`.
 */
const PHASES = ['first', 'ask', 'send', 'make', 'done'] as const;
/** `make` outlasts the last tile's swap: 1050ms of stagger and a 500ms fade. */
const DURATIONS = [2200, 1500, 450, 1700, 0] as const;
const RESTING_STEP = PHASES.indexOf('done');
const MAKE_STEP = PHASES.indexOf('make');

const NextCampaignContext = createContext(false);

/** Whether the board has moved on to the second campaign. */
export function useIsNextCampaign(): boolean {
  return useContext(NextCampaignContext);
}

export default function HomeBriefScene({
  children,
}: {
  children: React.ReactNode;
}): React.ReactElement {
  const { isPlaying, sceneRef, step } = useSceneLoop(
    DURATIONS,
    RESTING_STEP,
    'once',
  );

  return (
    <div
      className="group/brief"
      data-brief-scene=""
      data-phase={PHASES[step] ?? 'done'}
      data-state={isPlaying ? 'play' : 'static'}
      data-testid="home-brief-scene"
      ref={sceneRef}
    >
      <NextCampaignContext value={step >= MAKE_STEP}>
        {children}
      </NextCampaignContext>
    </div>
  );
}
