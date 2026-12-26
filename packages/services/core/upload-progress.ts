import type { AxiosProgressEvent } from 'axios';

export type UploadProgressCallback = (
  progress: number,
  loaded: number,
  total: number,
) => void;

/**
 * Report an upload's progress as a percentage. The browser cannot always tell
 * how large the request is; the percentage then stays at 0 until the upload
 * completes, instead of counting bytes as percent.
 */
export function reportUploadProgress(
  event: Pick<AxiosProgressEvent, 'loaded' | 'total'>,
  onProgress?: UploadProgressCallback,
): void {
  const total = event.total ?? 0;
  const progress = total > 0 ? Math.round((event.loaded * 100) / total) : 0;
  onProgress?.(progress, event.loaded, total);
}
