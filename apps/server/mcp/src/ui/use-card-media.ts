import type {
  McpCard,
  McpCardPost,
} from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  PostListProps,
  PreviewBridge,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import { readFirstCard } from '@mcp/ui/card-preview-data';
import { mediaUrl } from '@mcp/ui/card-urls';
import { useCallback, useEffect, useRef, useState } from 'react';

/** A fresh status read, keeping the title and facts the card already shows. */
export function mergeFresh(
  item: McpCard,
  next: McpCard,
  fresh: McpCard,
): McpCard {
  return {
    ...fresh,
    id: fresh.id || next.id,
    title: next.title || fresh.title,
    facts: next.facts ?? fresh.facts,
    promptFacts: next.promptFacts ?? fresh.promptFacts,
    description:
      item.facts?.length || item.promptFacts?.length
        ? [
            ...new Set([item.description, fresh.description].filter(Boolean)),
          ].join('\n')
        : fresh.description,
  };
}
/** Whether the card has a file address its host allows it to show. */
export function hasShowableMedia(
  item: McpCard,
  origins: readonly string[],
): boolean {
  return Boolean(
    mediaUrl(item.url, origins) ||
      (item.kind === 'image'
        ? mediaUrl(item.thumbnailUrl, origins)
        : undefined),
  );
}
function mediaKey(item: McpCard): string {
  if (item.kind === 'post') {
    return JSON.stringify([
      item.mediaUrl,
      item.media?.map(({ url, thumbnailUrl }) => [url, thumbnailUrl]),
    ]);
  }
  return item.url || item.thumbnailUrl || '';
}
/**
 * The host call that reads a job again. Hosts list, and let a card call, only
 * the merged tools, and the server refuses the retired `get_job_status` name,
 * so the card asks `check_job` like the model does. `organization` stays at the
 * top level, where the server scopes the call to the card's organization.
 */
export function jobStatusCall(jobId: string, organization?: string) {
  return {
    name: 'check_job',
    arguments: {
      action: 'job',
      input: { jobId },
      ...(organization ? { organization } : {}),
    },
  };
}
/** Reads the asset again through the host; undefined when it cannot be read. */
export async function readFreshCard(
  bridge: PreviewBridge,
  next: McpCard,
  item: McpCard,
  readCard: (result: unknown) => McpCard | undefined,
): Promise<McpCard | undefined> {
  if (!next.id) return undefined;
  try {
    if (next.kind === 'post') {
      const fresh = readCard(
        await bridge.request('tools/call', {
          name: 'get_content',
          arguments: {
            action: 'posts',
            input: { postId: next.id },
            ...(item.organization ? { organization: item.organization } : {}),
          },
        }),
      );
      // Refresh only the URLs of the same ordered attachments. A saved
      // review must never show different media under its original caption.
      if (
        fresh?.kind !== 'post' ||
        fresh.id !== next.id ||
        fresh.media?.length !== next.media?.length ||
        next.media?.some(
          (slide, index) =>
            slide.id !== fresh.media?.[index]?.id ||
            slide.kind !== fresh.media?.[index]?.kind,
        )
      )
        return undefined;
      return { ...next, media: fresh.media, mediaUrl: fresh.mediaUrl };
    }
    const fresh = readCard(
      await bridge.request(
        'tools/call',
        jobStatusCall(next.id, item.organization),
      ),
    );
    return fresh ? mergeFresh(item, next, fresh) : undefined;
  } catch {
    return undefined;
  }
}
/** The posts of a list card, read again; none when the read fails. */
export async function rereadPosts(
  bridge: PreviewBridge,
  { organization, reread }: McpCard,
): Promise<McpCardPost[]> {
  if (!reread) return [];
  try {
    const fresh = readFirstCard(
      await bridge.request('tools/call', {
        name: 'get_insights',
        arguments: { ...reread, ...(organization ? { organization } : {}) },
      }),
    );
    return fresh?.posts ?? [];
  } catch {
    return [];
  }
}
/** Whether a signed Genfeed media link is past its `Expires` time. */
function isExpired(value: string | undefined, origins: readonly string[]) {
  const url = mediaUrl(value, origins);
  const expires = Number(url && new URL(url).searchParams.get('Expires'));
  return expires > 0 && expires * 1000 <= Date.now();
}
/**
 * The posts of a list card with links that load. A signed link lasts minutes
 * and the card stays in the conversation, so a card opened with expired links,
 * or whose picture fails, reads its posts again once. Only the links change:
 * the rows, their order and their numbers stay what the person was shown.
 */
export function useFreshPosts({
  onReread,
  onResize,
  origins,
  posts,
}: Pick<PostListProps, 'onReread' | 'onResize' | 'origins' | 'posts'>) {
  const [fresh, setFresh] = useState<ReadonlyMap<string, McpCardPost>>(
    new Map(),
  );
  const readFor = useRef<readonly McpCardPost[] | null>(null);
  const reread = useCallback(async () => {
    if (!onReread || readFor.current === posts) return;
    readFor.current = posts;
    const next = await onReread();
    // Another result replaced the card while this read was out.
    if (readFor.current !== posts) return;
    setFresh(new Map(next.map((post) => [post.id, post])));
    onResize();
  }, [onReread, onResize, posts]);
  const hasExpired = posts.some(
    ({ account, cover }) =>
      isExpired(cover?.url, origins) || isExpired(account?.avatarUrl, origins),
  );
  useEffect(() => {
    if (hasExpired) void reread();
  }, [hasExpired, reread]);
  return {
    posts: posts.map((post): McpCardPost => {
      const next = fresh.get(post.id);
      if (!next) return post;
      const avatarUrl = next.account?.avatarUrl;
      return {
        ...post,
        account:
          post.account && avatarUrl
            ? { ...post.account, avatarUrl }
            : post.account,
        cover: next.cover ?? post.cover,
      };
    }),
    reread,
  };
}
/**
 * A file that will not load. The first failure re-reads the asset once for a
 * fresh link; if that does not help, or there is no id to read, the card says
 * the preview is unavailable and offers a manual reload. A manual reload that
 * reads the asset shows the player again even on the same address, since the
 * person asked for another try; only a failed read keeps the notice.
 */
export function useMediaFailure(
  current: McpCard,
  refresh: () => Promise<McpCard | undefined>,
  resize: () => void,
) {
  const [retryVersion, setRetryVersion] = useState(0);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [isReloading, setIsReloading] = useState(false);
  const autoRetriedFor = useRef<string | null>(null);
  const isReloadingRef = useRef(false);
  const reload = useCallback(
    async (failing: string, isManual: boolean) => {
      isReloadingRef.current = true;
      setIsReloading(true);
      const fresh = await refresh();
      isReloadingRef.current = false;
      setIsReloading(false);
      const isStillFailing =
        !fresh || (!isManual && mediaKey(fresh) === failing);
      // A post stays mounted underneath its failure notice. Recreate its
      // image elements when retrying the same URLs so the browser loads them.
      if (isManual && fresh?.kind === 'post' && mediaKey(fresh) === failing) {
        setRetryVersion((version) => version + 1);
      }
      setFailedKey(isStillFailing ? failing : null);
      resize();
    },
    [refresh, resize],
  );
  const key = mediaKey(current);
  const onError = useCallback(() => {
    if (isReloadingRef.current) return;
    if (current.id && autoRetriedFor.current !== current.id) {
      autoRetriedFor.current = current.id;
      void reload(key, false);
      return;
    }
    setFailedKey(key);
    resize();
  }, [current.id, key, reload, resize]);
  return {
    retryVersion,
    hasError: failedKey !== null && failedKey === key,
    isReloading,
    onError,
    onReload: current.id ? () => void reload(key, true) : undefined,
  };
}
