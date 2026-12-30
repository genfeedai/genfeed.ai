import type { PreviewBridge } from '@mcp/shared/interfaces/mcp-preview.interface';
import { readFirstCard } from '@mcp/ui/card-preview-data';
import { mediaUrl, trustedImageUrl } from '@mcp/ui/card-urls';
import { jobStatusCall } from '@mcp/ui/use-card-media';
import { useCallback, useRef, useState } from 'react';

/** Frame reads in flight at once; a storyboard can name two dozen assets. */
const READS_AT_ONCE = 4;

/**
 * A short-lived link for each asset a frame shows, read the way media cards
 * read theirs, once the frame is on screen. Reading is the only call a
 * storyboard makes.
 */
export function useStoryboardMedia(
  bridge: PreviewBridge,
  organization: string | undefined,
) {
  const [urls, setUrls] = useState<ReadonlyMap<string, string | null>>(
    new Map(),
  );
  const requested = useRef(new Set<string>());
  const retried = useRef(new Set<string>());
  const queue = useRef<(() => Promise<void>)[]>([]);
  const inFlight = useRef(0);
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
  const drain = useCallback(() => {
    while (inFlight.current < READS_AT_ONCE) {
      const next = queue.current.shift();
      if (!next) return;
      inFlight.current += 1;
      void next().finally(() => {
        inFlight.current -= 1;
        drain();
      });
    }
  }, []);
  /** Asks for an asset's link; frames that share an asset ask once. */
  const load = useCallback(
    (assetId: string, kind: string) => {
      if (requested.current.has(assetId)) return;
      requested.current.add(assetId);
      queue.current.push(() => read(assetId, kind));
      drain();
    },
    [read, drain],
  );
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
  return { urls, load, onError };
}
