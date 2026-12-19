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

const VIDEO_URL_PATTERN = /\.(mp4|m4v|mov|webm)(?:[?#]|$)/i;

export type TwitterUploadMediaType = 'video/mp4' | TwitterSupportedImageMime;

function resolveTwitterUploadMediaType(
  contentType: string | null,
  url: string,
): TwitterUploadMediaType {
  const normalized = contentType?.trim().toLowerCase();
  if (normalized?.startsWith('video/')) return 'video/mp4';
  if (!normalized?.startsWith('image/') && VIDEO_URL_PATTERN.test(url)) {
    return 'video/mp4';
  }
  return resolveTwitterImageMime(contentType, url);
}

function twitterMediaMaxBytes(kind: 'image' | 'video'): number {
  const maxBytes = getPlatformMediaSpec(
    CredentialPlatform.TWITTER,
    kind,
  )?.maxFileSizeBytes;
  if (!maxBytes) throw new Error('Twitter media size limit is unavailable');
  return maxBytes;
}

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

async function downloadTwitterFile(
  url: string,
  maxBytes: number,
  configuredMediaUrl: string | undefined,
  source: TwitterMediaSource,
) {
  return downloadBounded(url, {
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
}

export async function downloadTwitterMedia(
  url: string,
  mediaType: 'image/jpeg' | 'video/mp4',
  configuredMediaUrl?: string,
  source: TwitterMediaSource = 'external',
): Promise<Buffer> {
  const { data } = await downloadTwitterFile(
    url,
    twitterMediaMaxBytes(mediaType === 'image/jpeg' ? 'image' : 'video'),
    configuredMediaUrl,
    source,
  );
  return data;
}

/**
 * Download media whose kind the caller doesn't know (a workflow reply only
 * carries a URL) and read its type from the response, then the URL.
 */
export const downloadDetectedTwitterMedia = traced(
  'downloadDetectedTwitterMedia',
  async (
    url: string,
    configuredMediaUrl?: string,
    source: TwitterMediaSource = 'external',
  ): Promise<{ buffer: Buffer; mediaType: TwitterUploadMediaType }> => {
    const { data, headers } = await downloadTwitterFile(
      url,
      twitterMediaMaxBytes('video'),
      configuredMediaUrl,
      source,
    );
    const mediaType = resolveTwitterUploadMediaType(
      headers.get('content-type'),
      url,
    );
    if (
      mediaType !== 'video/mp4' &&
      data.length > twitterMediaMaxBytes('image')
    ) {
      throw new Error('Twitter media exceeds its size limit');
    }
    return { buffer: data, mediaType };
  },
);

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
    const maxBytes = twitterMediaMaxBytes('image');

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
