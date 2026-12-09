import { CredentialPlatform } from '@genfeedai/contracts';
import { getPlatformMediaSpec } from '@genfeedai/contracts/constants';
import {
  downloadBounded,
  publisherMediaDestination,
} from '@libs/security/bounded-download';
import { traced } from '@libs/tracing/traced';

/** Internal publisher provenance; never derive it from workflow or DTO fields. */
export type TwitterMediaSource = 'external' | 'publisher';

type TwitterSupportedImageMime =
  | 'image/gif'
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp';

function resolveTwitterImageMime(
  contentType: string | null,
  url: string,
): TwitterSupportedImageMime {
  const normalized = contentType?.split(';')[0]?.trim().toLowerCase();
  if (
    normalized === 'image/png' ||
    normalized === 'image/gif' ||
    normalized === 'image/webp' ||
    normalized === 'image/jpeg'
  ) {
    return normalized;
  }
  if (normalized === 'image/jpg') {
    return 'image/jpeg';
  }
  const pathname = (() => {
    try {
      return new URL(url).pathname.toLowerCase();
    } catch {
      return url.toLowerCase();
    }
  })();
  if (pathname.endsWith('.png')) return 'image/png';
  if (pathname.endsWith('.webp')) return 'image/webp';
  if (pathname.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

export async function downloadTwitterMedia(
  url: string,
  mediaType: 'image/jpeg' | 'video/mp4',
  configuredMediaUrl?: string,
  source: TwitterMediaSource = 'external',
): Promise<Buffer> {
  const maxBytes = getPlatformMediaSpec(
    CredentialPlatform.TWITTER,
    mediaType === 'image/jpeg' ? 'image' : 'video',
  )?.maxFileSizeBytes;
  if (!maxBytes) throw new Error('Twitter media size limit is unavailable');

  const { data } = await downloadBounded(url, {
    createError: (reason) =>
      new Error(
        reason === 'failed'
          ? 'Twitter media download failed'
          : 'Twitter media exceeds its size limit',
      ),
    deadlineMs: 120_000,
    destination: publisherMediaDestination(
      url,
      configuredMediaUrl,
      source === 'publisher',
    ),
    maxBytes,
    timeoutError: new Error('Twitter media download timed out'),
  });
  return data;
}

/**
 * Download an image for X upload (cover or inline X Article image) and detect
 * its X-supported MIME type (`image/jpeg`, `image/png`, `image/gif`, `image/webp`).
 */
export const downloadTwitterImage = traced(
  'downloadTwitterImage',
  async (
    url: string,
    configuredMediaUrl?: string,
    source: TwitterMediaSource = 'external',
  ): Promise<{ buffer: Buffer; mediaType: TwitterSupportedImageMime }> => {
    const maxBytes = getPlatformMediaSpec(
      CredentialPlatform.TWITTER,
      'image',
    )?.maxFileSizeBytes;
    if (!maxBytes) throw new Error('Twitter media size limit is unavailable');

    const { data, headers } = await downloadBounded(url, {
      createError: (reason) =>
        new Error(
          reason === 'failed'
            ? 'Twitter image download failed'
            : 'Twitter image exceeds its size limit',
        ),
      deadlineMs: 120_000,
      destination: publisherMediaDestination(
        url,
        configuredMediaUrl,
        source === 'publisher',
      ),
      maxBytes,
      timeoutError: new Error('Twitter image download timed out'),
    });

    return {
      buffer: data,
      mediaType: resolveTwitterImageMime(headers.get('content-type'), url),
    };
  },
);
