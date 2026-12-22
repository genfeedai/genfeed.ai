import {
  type FilesUploadGrant,
  normalizeUploadMimeType,
} from '@libs/auth/files-upload-token';
import {
  BadRequestException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';

/**
 * The upload a token allows. The token decides the destination; the body only
 * supplies bytes, which must be base64, of the signed content type and size.
 * Every other source type reads a path or URL on the server's behalf.
 */
export function applyUploadGrant(grant: FilesUploadGrant, source: unknown) {
  const { contentType, data, type } = (source ?? {}) as {
    contentType?: unknown;
    data?: unknown;
    type?: unknown;
  };
  if (type !== 'base64' || typeof data !== 'string') {
    throw new BadRequestException(
      'This upload URL accepts a base64 source only',
    );
  }

  if (
    typeof contentType !== 'string' ||
    normalizeUploadMimeType(contentType) !== grant.contentType
  ) {
    throw new UnsupportedMediaTypeException(
      `This upload URL was issued for ${grant.contentType}`,
    );
  }

  // A data URL prefix is not part of the file.
  const base64 = data.startsWith('data:')
    ? data.slice(data.indexOf(',') + 1)
    : data;
  if (Buffer.byteLength(base64, 'base64') > grant.maxBytes) {
    throw new PayloadTooLargeException(
      `The file exceeds the ${grant.maxBytes} byte limit of this upload URL`,
    );
  }

  return {
    key: grant.key,
    source: {
      contentType: grant.contentType,
      data: base64,
      type: 'base64' as const,
    },
    type: grant.type,
  };
}
