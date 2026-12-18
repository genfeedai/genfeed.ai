import {
  CredentialPlatform,
  INGREDIENT_UNUSABLE_STATUSES,
  IngredientStatus,
} from '@genfeedai/contracts';
import type { IMediaReadinessConversion } from '@genfeedai/contracts/interfaces';

/** Marks an ingredient as a copy converted to fit one channel. */
export const CHANNEL_VIDEO_GENERATION_SOURCE = 'channel-video-conversion';

export function channelVideoActionId(
  platform: CredentialPlatform,
  sourceId: string,
): string {
  return `channel-video:${platform}:${sourceId}`;
}

/** The channel an ingredient is a copy for; null when it is no copy. */
export function readChannelVideoPlatform(row: {
  generationSource: string | null;
  parentId: string | null;
  sourceActionId: string | null;
}): CredentialPlatform | null {
  const { parentId } = row;
  if (row.generationSource !== CHANNEL_VIDEO_GENERATION_SOURCE || !parentId) {
    return null;
  }
  return (
    Object.values(CredentialPlatform).find(
      (platform) =>
        row.sourceActionId === channelVideoActionId(platform, parentId),
    ) ?? null
  );
}

/** The conversion state of an ingredient row; undefined when it is no copy. */
export function readChannelVideoConversion(row: {
  generationError?: string | null;
  generationSource?: string | null;
  status?: string | null;
}): IMediaReadinessConversion | undefined {
  if (row.generationSource !== CHANNEL_VIDEO_GENERATION_SOURCE) {
    return undefined;
  }
  if (row.status === IngredientStatus.PROCESSING) {
    return { state: 'processing' };
  }
  return INGREDIENT_UNUSABLE_STATUSES.some((status) => status === row.status)
    ? { reason: row.generationError ?? undefined, state: 'failed' }
    : { state: 'ready' };
}
