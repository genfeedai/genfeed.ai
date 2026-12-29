import {
  downloadBounded,
  publisherMediaDestination,
} from '@libs/security/bounded-download';
import { traced } from '@libs/tracing/traced';
import { BadRequestException } from '@nestjs/common';

export interface PublisherAttachment {
  buffer: Buffer;
  contentType: string;
}

export interface PublisherAttachmentRequest {
  /** Named in the rejection shown to the user. */
  providerName: string;
  url: string;
  /** The only origin allowed to resolve to the private network. */
  configuredMediaUrl: string;
  maxBytes: number;
  timeoutMs: number;
}

/**
 * Media a publisher re-uploads to a provider: no redirects, one deadline and a
 * hard byte ceiling. Server-side publisher calls only.
 */
export const downloadPublisherAttachment = traced(
  'downloadPublisherAttachment',
  async ({
    providerName,
    url,
    configuredMediaUrl,
    maxBytes,
    timeoutMs,
  }: PublisherAttachmentRequest): Promise<PublisherAttachment> => {
    const limit = `${Math.floor(maxBytes / (1024 * 1024))} MB limit`;
    const { data, headers } = await downloadBounded(url, {
      createError: (reason, response) => {
        const isRefusedBeforeReading =
          reason === 'failed' ||
          Number(response?.headers.get('content-length')) > maxBytes;
        return new BadRequestException(
          isRefusedBeforeReading
            ? `${providerName} media could not be downloaded within the ${limit}`
            : `${providerName} media exceeds the ${limit}`,
        );
      },
      deadlineMs: timeoutMs,
      destination: {
        ...publisherMediaDestination(url, configuredMediaUrl, true),
        maxRedirects: 0,
      },
      maxBytes,
      timeoutError: new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      ),
    });
    return {
      buffer: data,
      contentType: headers.get('content-type') || 'application/octet-stream',
    };
  },
);
