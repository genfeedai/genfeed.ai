'use client';

import {
  TrendsService,
  type TrendVideoPlaybackResult,
} from '@genfeedai/services/social/trends.service';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCallback } from 'react';

/**
 * Asks the server for a playable copy of a TikTok or Instagram trend video, by
 * trend video id or, for a Discovery feed tile, by its source reference id or
 * its followed creator's post id.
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
      kind: 'reference' | 'source_post' | 'video' = 'video',
    ): Promise<TrendVideoPlaybackResult> => {
      try {
        const service = await getTrendsService();
        if (kind === 'reference') return await service.getReferencePlayback(id);
        if (kind === 'source_post') {
          return await service.getSourcePostPlayback(id);
        }
        return await service.getVideoPlayback(id);
      } catch {
        return { status: 'unavailable' };
      }
    },
    [getTrendsService],
  );
}
