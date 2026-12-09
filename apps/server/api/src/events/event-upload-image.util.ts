export const EVENT_UPLOAD_MAX_BYTES = 10 * 1024 * 1024;

export interface EventUploadImageType {
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  extension: 'jpg' | 'png' | 'webp';
}

/**
 * The image type of an upload read from its first bytes. The browser's
 * `Content-Type` and the file name are the buyer's words, so they decide
 * nothing. Returns null for anything that is not a JPEG, PNG or WebP.
 */
export function detectEventUploadImageType(
  bytes: Buffer,
): EventUploadImageType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    return { contentType: 'image/jpeg', extension: 'jpg' };
  }
  if (
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  ) {
    return { contentType: 'image/png', extension: 'png' };
  }
  if (
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
    bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { contentType: 'image/webp', extension: 'webp' };
  }
  return null;
}
