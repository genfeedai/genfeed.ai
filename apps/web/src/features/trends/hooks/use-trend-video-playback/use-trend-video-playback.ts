'use client';

import {
  TrendsService,
  type TrendVideoPlaybackResult,
} from '@genfeedai/services/social/trends.service';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCallback } from 'react';

/**
 * Asks the server for a playable copy of a TikTok or Instagram trend video, by
 * trend video id or, for a Discovery feed tile, by source reference id.
 * Resolves to what the player shows next: the copy, an upgrade prompt, or
 * "cannot be played here".
 */
export function useTrendVideoPlayback() {
  const getTrendsService = useAuthedService((token: string) =>
    TrendsService.getInstance(token),
  );

  return useCallback(
    async (
      id: string,
      kind: 'reference' | 'video' = 'video',
    ): Promise<TrendVideoPlaybackResult> => {
      try {
        const service = await getTrendsService();
        return kind === 'reference'
          ? await service.getReferencePlayback(id)
          : await service.getVideoPlayback(id);
      } catch {
        return { status: 'unavailable' };
      }
    },
    [getTrendsService],
  );
}
