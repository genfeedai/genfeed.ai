import type { JsonApiCollectionResponse } from '@genfeedai/contracts/interfaces';
import { useAsyncItem } from '@/hooks/use-async-data';
import { apiRequest } from '@/services/api/base-http.service';

const POLL_MS = 4_000;
/** About ten minutes, enough for a video. */
const MAX_POLLS = 150;
const FAILED = new Set(['archived', 'cancelled', 'failed', 'rejected']);

interface AssetAttributes {
  cdnUrl?: string | null;
  status?: string | null;
  url?: string | null;
}

/** Waits until the media is made, and resolves to its address. */
async function waitForAsset(
  token: string,
  id: string,
  signal?: AbortSignal,
): Promise<{ data: string }> {
  for (let poll = 0; poll < MAX_POLLS && !signal?.aborted; poll += 1) {
    const { data } = await apiRequest<
      JsonApiCollectionResponse<AssetAttributes>
    >(token, 'ingredients/batch', { params: { ids: id } });
    const asset = data[0]?.attributes;
    const status = asset?.status?.toLowerCase() ?? '';
    if (FAILED.has(status)) throw new Error('This could not be made.');
    const url = asset?.url ?? asset?.cdnUrl;
    if (url && status !== 'processing') return { data: url };
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error('This is taking long. Open the thread again later.');
}

/** The address of media the agent made, once it is ready. */
export function useGeneratedAsset(id: string) {
  return useAsyncItem(waitForAsset, id, 'media');
}
