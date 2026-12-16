'use client';

import type { PlatformPreviewLinkCard } from '@genfeedai/props/components/platform-preview.props';
import { PostsService } from '@genfeedai/services/content/posts.service';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { viewerKeyPart } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useQueries } from '@tanstack/react-query';
import { extractFirstUrl } from '@ui/posts/platform-preview/platform-preview.helpers';
import { useMemo } from 'react';
import { useDebounce } from '@/hooks/utils/use-debounce/use-debounce';

/** Long enough that a link being typed is read once, not per keystroke. */
const TYPING_PAUSE_MS = 500;
const LINK_STALE_MS = 10 * 60_000;

/**
 * The cards the first link of each text shares, keyed by link. A link whose
 * page cannot be read has no entry; its card then shows the domain alone.
 */
export function useLinkPreviews(
  texts: readonly string[],
): Readonly<Record<string, PlatformPreviewLinkCard | undefined>> {
  const { orgId, userId } = useAuthIdentity();
  const getService = useAuthedService((token) =>
    PostsService.getInstance(token),
  );
  // A URL holds no whitespace, so the joined list is a stable value to debounce.
  const joinedUrls = useDebounce(
    [...new Set(texts.map(extractFirstUrl).filter((url) => url !== null))].join(
      '\n',
    ),
    TYPING_PAUSE_MS,
  );
  const urls = joinedUrls ? joinedUrls.split('\n') : [];
  const reads = useQueries({
    queries: urls.map((url) => ({
      enabled: Boolean(userId),
      queryFn: async () => (await getService()).getLinkPreview(url),
      queryKey: ['link-preview', url, viewerKeyPart(userId, orgId)],
      retry: false,
      staleTime: LINK_STALE_MS,
    })),
  });

  const signature = JSON.stringify(
    urls.map((url, index) => [url, reads[index]?.data ?? null]),
  );
  return useMemo(() => {
    const cards: Record<string, PlatformPreviewLinkCard | undefined> = {};
    for (const [url, preview] of JSON.parse(signature) as Array<
      [string, Awaited<ReturnType<PostsService['getLinkPreview']>>]
    >) {
      cards[url] = preview
        ? {
            description: preview.description ?? undefined,
            imageUrl: preview.imageUrl ?? undefined,
            title: preview.title,
            url,
          }
        : undefined;
    }
    return cards;
  }, [signature]);
}
