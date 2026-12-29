/**
 * How a client sends bytes to the upload URL the API hands out: hosted storage
 * takes a PUT to its signed URL, a self-hosted server takes JSON on the Files
 * service.
 */
export function isSelfHostedUploadUrl(uploadUrl: string): boolean {
  return (
    uploadUrl.includes('/v1/files/upload') &&
    !uploadUrl.includes('s3.amazonaws.com')
  );
}

export interface SelfHostedUploadInput {
  contentType: string;
  /** The file as a `data:` URL; the Files service strips the prefix. */
  dataUrl: string;
  key: string;
  type: string;
}

export function buildSelfHostedUploadBody({
  contentType,
  dataUrl,
  key,
  type,
}: SelfHostedUploadInput) {
  return {
    key,
    source: { contentType, data: dataUrl, type: 'base64' as const },
    type,
  };
}
