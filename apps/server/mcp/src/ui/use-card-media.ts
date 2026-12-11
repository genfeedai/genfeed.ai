import type { McpCard } from '@mcp/shared/interfaces/mcp-app.interface';
import type { PreviewBridge } from '@mcp/shared/interfaces/mcp-preview.interface';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/** Reads the first card out of a host tool result. */
export type CardReader = (result: unknown) => McpCard | undefined;

/** A fresh status read, keeping the title and facts the card already shows. */
function mergeFresh(item: McpCard, next: McpCard, fresh: McpCard): McpCard {
  return {
    ...fresh,
    id: fresh.id || next.id,
    title: next.title || fresh.title,
    facts: next.facts ?? fresh.facts,
    description: item.facts?.length
      ? [item.description, fresh.description].filter(Boolean).join('\n')
      : fresh.description,
  };
}
function mediaKey(item: McpCard): string {
  return item.url || item.thumbnailUrl || '';
}
export function usePendingCard(
  item: McpCard,
  bridge: PreviewBridge,
  readCard: CardReader,
  onUpdate?: (current: McpCard) => void,
) {
  const [current, setCurrent] = useState(item);
  const currentRef = useRef(current);
  currentRef.current = current;
  // use-effect-audit: ignore polls the job status through the host bridge, aborting and clearing the timer on cleanup
  useEffect(() => {
    const abortController = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setCurrent(item);
    function poll(next: McpCard) {
      if (abortController.signal.aborted || !next.isPending) return;
      if (!next.id) return;
      timer = setTimeout(() => {
        bridge
          .request('tools/call', {
            name: 'get_job_status',
            arguments: { jobId: next.id, organization: item.organization },
          })
          .then((result) => {
            if (abortController.signal.aborted) return;
            const fresh = readCard(result);
            if (!fresh) return poll(next);
            const updated = mergeFresh(item, next, fresh);
            flushSync(() => {
              setCurrent(updated);
              onUpdate?.(updated);
            });
            bridge.resize();
            poll(updated);
          })
          .catch(() => abortController.signal.aborted || poll(next));
      }, 5000);
    }
    poll(item);
    return () => {
      abortController.abort();
      clearTimeout(timer);
    };
  }, [item, bridge, readCard, onUpdate]);
  // A signed media link lasts minutes, but the card outlives it in the
  // conversation. Reading the asset again signs a fresh one.
  const refresh = useCallback(async (): Promise<McpCard | undefined> => {
    const next = currentRef.current;
    if (!next.id) return undefined;
    try {
      const result = await bridge.request('tools/call', {
        name: 'get_job_status',
        arguments: { jobId: next.id, organization: item.organization },
      });
      const fresh = readCard(result);
      if (!fresh) return undefined;
      const updated = mergeFresh(item, next, fresh);
      flushSync(() => {
        setCurrent(updated);
        onUpdate?.(updated);
      });
      bridge.resize();
      return updated;
    } catch {
      return undefined;
    }
  }, [bridge, item, readCard, onUpdate]);
  return { current, isUntrackable: !current.id, refresh };
}
/**
 * A file that will not load. The first failure re-reads the asset once for a
 * fresh link; if that does not help, or there is no id to read, the card says
 * the preview is unavailable and offers a manual reload.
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
    async (failing: string) => {
      isReloadingRef.current = true;
      setIsReloading(true);
      const fresh = await refresh();
      isReloadingRef.current = false;
      setIsReloading(false);
      if (!fresh || mediaKey(fresh) === failing) setFailedKey(failing);
      else setFailedKey(null);
      resize();
    },
    [refresh, resize],
  );
  const key = mediaKey(current);
  const onError = useCallback(() => {
    if (isReloadingRef.current) return;
    if (current.id && autoRetriedFor.current !== current.id) {
      autoRetriedFor.current = current.id;
      void reload(key);
      return;
    }
    setFailedKey(key);
    resize();
  }, [current.id, key, reload, resize]);
  return {
    hasError: failedKey !== null && failedKey === key,
    isReloading,
    onError,
    onReload: current.id ? () => void reload(key) : undefined,
  };
}
