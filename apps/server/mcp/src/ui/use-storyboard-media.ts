import type { McpCardStoryboard } from '@mcp/shared/interfaces/mcp-app.interface';
import type { PreviewBridge } from '@mcp/shared/interfaces/mcp-preview.interface';
import { readFirstCard } from '@mcp/ui/card-preview-data';
import { mediaUrl, trustedImageUrl } from '@mcp/ui/card-urls';
import { jobStatusCall } from '@mcp/ui/use-card-media';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Frame reads in flight at once; a storyboard can name two dozen assets. */
const READS_AT_ONCE = 4;

/**
 * A short-lived link for every asset the frames name, read the way media cards
 * read theirs. Reading is the only call a storyboard makes.
 */
export function useStoryboardMedia(
  bridge: PreviewBridge,
  { frames }: McpCardStoryboard,
  organization: string | undefined,
) {
  const [urls, setUrls] = useState<ReadonlyMap<string, string | null>>(
    new Map(),
  );
  const retried = useRef(new Set<string>());
  const assetKinds = JSON.stringify([
    ...new Map(
      frames.flatMap(({ media }) =>
        media ? [[media.assetId, media.kind] as const] : [],
      ),
    ),
  ]);
  const read = useCallback(
    async (assetId: string, kind: string) => {
      let url: string | undefined;
      try {
        const card = readFirstCard(
          await bridge.request(
            'tools/call',
            jobStatusCall(assetId, organization),
          ),
        );
        url =
          kind === 'image'
            ? trustedImageUrl(card?.url, bridge.origins) ||
              trustedImageUrl(card?.thumbnailUrl, bridge.origins)
            : mediaUrl(card?.url, bridge.origins);
      } catch {
        url = undefined;
      }
      setUrls((current) => new Map(current).set(assetId, url ?? null));
    },
    [bridge, organization],
  );
  // use-effect-audit: ignore reads the frame assets through the host bridge once per storyboard
  useEffect(() => {
    let isStopped = false;
    const queue: [string, string][] = JSON.parse(assetKinds);
    async function drain() {
      for (let next = queue.shift(); next && !isStopped; next = queue.shift()) {
        await read(...next);
      }
    }
    for (let worker = 0; worker < READS_AT_ONCE; worker += 1) void drain();
    return () => {
      isStopped = true;
    };
  }, [assetKinds, read]);
  /** A link that stops loading has expired: read it once more, then give up. */
  const onError = useCallback(
    (assetId: string, kind: string) => {
      if (retried.current.has(assetId)) {
        setUrls((current) => new Map(current).set(assetId, null));
        return;
      }
      retried.current.add(assetId);
      void read(assetId, kind);
    },
    [read],
  );
  return { urls, onError };
}
