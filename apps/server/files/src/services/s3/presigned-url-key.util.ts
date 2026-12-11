/**
 * Prefixes whose objects a caller may have re-signed from a URL it already
 * holds. Covers are written under a random key, so the old URL is the only
 * thing that names them.
 */
const LEADING_SLASHES = /^\/+/;
const REFRESHABLE_KEY_PREFIXES = ['thumbnails/'] as const;

/**
 * The stored key behind a presigned S3 GET URL for this bucket, or undefined
 * when the URL is not one: it must be https, carry a signature, point at S3
 * (virtual-hosted or path style) for `bucket`, and name a refreshable key.
 */
export function readRefreshableKeyFromPresignedUrl(
  value: string,
  bucket: string,
): string | undefined {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || !url.searchParams.has('X-Amz-Signature')) {
    return undefined;
  }
  const host = url.hostname.toLowerCase();
  const bucketName = bucket.toLowerCase();
  let path = decodeURIComponent(url.pathname.replace(LEADING_SLASHES, ''));
  if (host.startsWith(`${bucketName}.s3`) && host.endsWith('.amazonaws.com')) {
    // Virtual-hosted style: the bucket is in the host name.
  } else if (
    host.startsWith('s3') &&
    host.endsWith('.amazonaws.com') &&
    path.toLowerCase().startsWith(`${bucketName}/`)
  ) {
    path = path.slice(bucketName.length + 1);
  } else {
    return undefined;
  }
  return REFRESHABLE_KEY_PREFIXES.some((prefix) => path.startsWith(prefix))
    ? path
    : undefined;
}
