export interface VideoTileRequest {
  /** Where the small copy goes: always a `public-tile` object. */
  destinationKey: string;
  /** The stored original. It is only read. */
  sourceKey: string;
}

export interface VideoTileResult {
  size: number;
  storageKey: string;
}
