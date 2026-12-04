export interface StoredObject {
  /** Base64, so the engine can snapshot the state as JSON. */
  body: string;
  contentType: string;
  etag: string;
  lastModified: string;
}

export interface MultipartUpload {
  bucket: string;
  key: string;
  contentType: string;
  /** Part number to base64 body. */
  parts: Record<number, string>;
}

export interface StorageState {
  /** Bucket to key to object. */
  buckets: Record<string, Record<string, StoredObject>>;
  uploads: Record<string, MultipartUpload>;
  counter: number;
}

export function emptyState(
  buckets: StorageState['buckets'] = {},
): StorageState {
  return { buckets: structuredClone(buckets), counter: 0, uploads: {} };
}
