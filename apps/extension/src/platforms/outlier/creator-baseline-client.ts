import type {
  OutlierCreatorBaseline,
  OutlierLibraryListedPlatform,
} from '@genfeedai/contracts/interfaces/analytics/outlier-library.interface';
import { OUTLIER_BASELINE_EVENT } from '~services/outlier-baseline-event';

const CACHE_TTL_MS = 10 * 60 * 1000;
const FAILURE_TTL_MS = 60 * 1000;
const BATCH_SIZE = 50;

interface CacheEntry {
  baseline: OutlierCreatorBaseline | null;
  expiresAtMs: number;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<void>>();

function cacheKey(platform: string, handle: string): string {
  return `${platform}:${handle.toLowerCase()}`;
}

async function request(
  platform: OutlierLibraryListedPlatform,
  handles: string[],
): Promise<OutlierCreatorBaseline[] | null> {
  try {
    const reply: unknown = await chrome.runtime.sendMessage({
      event: OUTLIER_BASELINE_EVENT,
      handles,
      platform,
    });
    const { data, success } = (reply ?? {}) as {
      data?: unknown;
      success?: unknown;
    };
    return success === true && Array.isArray(data)
      ? (data as OutlierCreatorBaseline[])
      : null;
  } catch {
    return null;
  }
}

async function load(
  platform: OutlierLibraryListedPlatform,
  handles: string[],
): Promise<void> {
  const rows = await request(platform, handles);
  const nowMs = Date.now();
  if (rows === null) {
    // Signed out or the API is unreachable: try again soon, not on every scan.
    for (const handle of handles) {
      cache.set(cacheKey(platform, handle), {
        baseline: null,
        expiresAtMs: nowMs + FAILURE_TTL_MS,
      });
    }
    return;
  }
  const byHandle = new Map(rows.map((row) => [row.handle.toLowerCase(), row]));
  for (const handle of handles) {
    cache.set(cacheKey(platform, handle), {
      baseline: byHandle.get(handle.toLowerCase()) ?? null,
      expiresAtMs: nowMs + CACHE_TTL_MS,
    });
  }
}

/**
 * The typical post of each creator, from the outlier library through the
 * background. A creator the library has no ready baseline for is `null`; both
 * answers are kept for a while so scrolling a profile asks once.
 */
export async function getCreatorBaselines(
  platform: OutlierLibraryListedPlatform,
  handles: readonly string[],
): Promise<Map<string, OutlierCreatorBaseline | null>> {
  const nowMs = Date.now();
  const unique = [...new Set(handles.map((handle) => handle.toLowerCase()))];
  const missing = unique.filter((handle) => {
    const entry = cache.get(cacheKey(platform, handle));
    return !entry || entry.expiresAtMs <= nowMs;
  });
  const waits: Promise<void>[] = [];
  for (let start = 0; start < missing.length; start += BATCH_SIZE) {
    const batch = missing.slice(start, start + BATCH_SIZE);
    const key = `${platform}:${batch.join(',')}`;
    const pending =
      inFlight.get(key) ??
      load(platform, batch).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
    waits.push(pending);
  }
  await Promise.all(waits);
  return new Map(
    unique.map((handle) => [
      handle,
      cache.get(cacheKey(platform, handle))?.baseline ?? null,
    ]),
  );
}

/** Forgets what was loaded, for a signed-out or switched workspace and for tests. */
export function clearCreatorBaselines(): void {
  cache.clear();
  inFlight.clear();
}
