import { IngredientStatus, TargetExecutionState } from '..';

/** Marks an ingredient as a copy converted to fit one channel. */
export const CHANNEL_VIDEO_GENERATION_SOURCE = 'channel-video-conversion';

/**
 * A scheduled post waits for its converted copy, and the copy is the media
 * linked to it. `processing` alone is not enough: any asset can be processing,
 * and a post that is paused or published is not waiting.
 */
export function isConvertingChannelVideo(
  targetExecutionState: string | null | undefined,
  media: readonly {
    generationSource?: string | null;
    status?: string | null;
  }[],
): boolean {
  return (
    targetExecutionState === TargetExecutionState.SCHEDULED &&
    media.some(
      (item) =>
        item.generationSource === CHANNEL_VIDEO_GENERATION_SOURCE &&
        item.status === IngredientStatus.PROCESSING,
    )
  );
}
