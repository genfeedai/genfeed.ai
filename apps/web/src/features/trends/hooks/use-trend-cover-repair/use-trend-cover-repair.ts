'use client';

import {
  type TrendMediaKind,
  TrendsService,
} from '@genfeedai/services/social/trends.service';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCallback, useState } from 'react';

/** Repaired covers by row, shared by every tile of the page session. */
const repairedCovers = new Map<string, Promise<string | null>>();

export function resetRepairedCoversForTest(): void {
  repairedCovers.clear();
}

/**
 * TikTok signs its cover links for a few hours, so a stored cover can be dead
 * by the time a tile shows it. When it fails to load, this asks the server for
 * a lasting copy once per row and swaps it in. Other platforms keep the
 * caller's fallback.
 */
export function useTrendCoverRepair({
  id,
  kind,
  platform,
  thumbnail,
}: {
  id: string | null | undefined;
  kind: TrendMediaKind;
  platform: string | null | undefined;
  thumbnail: string | null | undefined;
}): { cover: string | null; repairCover: () => void } {
  const getTrendsService = useAuthedService((token: string) =>
    TrendsService.getInstance(token),
  );
  const [repaired, setRepaired] = useState<string | null>(null);
  const isRepairable = platform === 'tiktok' && Boolean(id);

  const repairCover = useCallback(() => {
    if (!isRepairable || !id) return;
    const key = `${kind}:${id}`;
    let pending = repairedCovers.get(key);
    if (!pending) {
      pending = getTrendsService()
        .then((service) => service.repairCover(id, kind))
        .catch(() => null);
      repairedCovers.set(key, pending);
    }
    void pending.then((url) => {
      if (url && url !== thumbnail) setRepaired(url);
    });
  }, [getTrendsService, id, isRepairable, kind, thumbnail]);

  return { cover: repaired ?? thumbnail ?? null, repairCover };
}
