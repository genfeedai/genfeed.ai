/**
 * Bounds a media download whose caller knows no tighter limit, so a source
 * cannot fill the disk.
 */
export const DEFAULT_DOWNLOAD_MAX_BYTES = 2 * 1024 * 1024 * 1024;
