/**
 * Upload token for a self-hosted install, where the client posts the bytes
 * straight to the files service instead of to a presigned S3 URL. The API
 * signs it into the upload URL and the files service verifies it, both with the
 * internal service key they already share (`GENFEEDAI_API_KEY`). The signature
 * is domain-separated, so it is not usable as anything else signed with that key.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  assertSafeObjectKey,
  assertSafeSegment,
} from '@genfeedai/storage/path-containment';

export const FILES_UPLOAD_TOKEN_QUERY_PARAM = 'uploadToken';
/** Matches the lifetime of a presigned S3 upload URL. */
export const FILES_UPLOAD_TOKEN_TTL_SECONDS = 3600;

const SIGNING_CONTEXT = 'genfeed:files-upload:v1:';

export interface FilesUploadGrant {
  /** Object key below `ingredients/<type>/`. */
  key: string;
  type: string;
  contentType: string;
  maxBytes: number;
}

/** A MIME type without parameters, so `video/webm;codecs=vp9` is `video/webm`. */
export function normalizeUploadMimeType(contentType: string): string {
  return contentType.split(';')[0]?.trim().toLowerCase() ?? '';
}

function sign(payload: string, serviceKey: string): Buffer {
  return createHmac('sha256', serviceKey)
    .update(`${SIGNING_CONTEXT}${payload}`)
    .digest();
}

export function signFilesUploadToken(
  grant: FilesUploadGrant,
  serviceKey: string,
  now: number = Date.now(),
): string {
  const createError = (message: string): Error => new Error(message);
  assertSafeSegment(grant.type, 'type', createError);
  assertSafeObjectKey(grant.key, createError);

  const payload = Buffer.from(
    JSON.stringify({
      ...grant,
      contentType: normalizeUploadMimeType(grant.contentType),
      expiresAt: now + FILES_UPLOAD_TOKEN_TTL_SECONDS * 1000,
    }),
  ).toString('base64url');

  return `${payload}.${sign(payload, serviceKey).toString('base64url')}`;
}

/** The grant a token carries, or `null` when it is forged, altered or expired. */
export function verifyFilesUploadToken(
  token: string,
  serviceKey: string,
  now: number = Date.now(),
): FilesUploadGrant | null {
  const [payload, signature, ...rest] = token.split('.');
  if (!payload || !signature || rest.length > 0 || !serviceKey) {
    return null;
  }

  const supplied = Buffer.from(signature, 'base64url');
  const expected = sign(payload, serviceKey);
  if (
    supplied.length !== expected.length ||
    !timingSafeEqual(supplied, expected)
  ) {
    return null;
  }

  // Only a holder of the service key can produce this payload.
  const { expiresAt, ...grant } = JSON.parse(
    Buffer.from(payload, 'base64url').toString('utf8'),
  ) as FilesUploadGrant & { expiresAt: number };

  return expiresAt > now ? grant : null;
}
