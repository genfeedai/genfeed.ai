'use client';

import { ActivityKey } from '@genfeedai/contracts';
import type { INotificationInboxItem } from '@genfeedai/contracts/interfaces';
import { IngredientsService } from '@genfeedai/services/content/ingredients.service';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { viewerKeyPart } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useQueries } from '@tanstack/react-query';
import { useMemo } from 'react';

/** A signed preview URL lives for minutes; read it again well before it lapses. */
const PREVIEW_STALE_MS = 4 * 60_000;

type PreviewTarget = { id: string; isVideo: boolean };

function previewTargets(
  items: readonly INotificationInboxItem[],
): PreviewTarget[] {
  const targets = new Map<string, PreviewTarget>();
  for (const { activity } of items) {
    const isVideo = activity?.key === ActivityKey.VIDEO_GENERATED;
    if (
      (isVideo || activity?.key === ActivityKey.IMAGE_GENERATED) &&
      activity.entityId
    ) {
      targets.set(activity.entityId, { id: activity.entityId, isVideo });
    }
  }
  return [...targets.values()];
}

/**
 * Signed preview URLs for the finished image and video rows of the inbox, keyed
 * by ingredient id. An inbox row carries only the activity, not its ingredient,
 * and a stored file is never readable by a URL built from its id, so each
 * picture is read through the ingredient's media grant.
 */
export function useInboxGenerationPreviews(
  items: readonly INotificationInboxItem[],
): Record<string, string | undefined> {
  const { orgId, userId } = useAuthIdentity();
  const getService = useAuthedService((token) =>
    IngredientsService.getInstance(token),
  );
  const targets = previewTargets(items);
  const reads = useQueries({
    queries: targets.map(({ id, isVideo }) => ({
      enabled: Boolean(userId),
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const grant = await (await getService()).previewGrant(id, signal);
        if (grant?.state !== 'READY') return null;
        return (isVideo ? grant.thumbnailUrl : grant.url) ?? null;
      },
      queryKey: [
        'inbox-generation-preview',
        id,
        isVideo,
        viewerKeyPart(userId, orgId),
      ],
      retry: false,
      staleTime: PREVIEW_STALE_MS,
    })),
  });

  const signature = JSON.stringify(
    targets.map(({ id }, index) => [id, reads[index]?.data ?? null]),
  );
  return useMemo(() => {
    const urls: Record<string, string | undefined> = {};
    for (const [id, url] of JSON.parse(signature) as Array<
      [string, string | null]
    >) {
      urls[id] = url ?? undefined;
    }
    return urls;
  }, [signature]);
}
