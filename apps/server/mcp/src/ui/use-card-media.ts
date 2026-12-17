import type { McpCard } from '@mcp/shared/interfaces/mcp-app.interface';
import type { PreviewBridge } from '@mcp/shared/interfaces/mcp-preview.interface';
import { mediaUrl } from '@mcp/ui/card-urls';
import { useCallback, useRef, useState } from 'react';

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
    hasError: failedKey !== null && failedKey === key,
    isReloading,
    onError,
    onReload: current.id ? () => void reload(key, true) : undefined,
  };
}
