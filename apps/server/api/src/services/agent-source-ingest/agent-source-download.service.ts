import { Readable } from 'node:stream';
import type {
  AgentSourceArtifact,
  AgentSourceIngestInput,
} from '@api/services/agent-source-ingest/agent-source-ingest.interface';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { YOUTUBE_DOWNLOAD_REFUSAL } from '@genfeedai/contracts/interfaces';
import { isYouTubeSourceUrl } from '@helpers/utm/youtube-url.helper';
import {
  resolveSafeDestination,
  safeFetch,
} from '@libs/security/destination-guard';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const SOURCE_HEADERS_TIMEOUT_MS = 60_000;
const SOURCE_BODY_TIMEOUT_MS = 300_000;
const MAX_SOURCE_BYTES = 200 * 1024 * 1024;
const MIME_TYPES: Readonly<
  Record<string, Pick<AgentSourceArtifact, 'kind' | 'extension'>>
> = {
  'image/jpeg': { kind: 'image', extension: 'JPEG' },
  'image/png': { kind: 'image', extension: 'PNG' },
  'image/gif': { kind: 'image', extension: 'GIF' },
  'image/webp': { kind: 'image', extension: 'WEBP' },
  'video/mp4': { kind: 'video', extension: 'MP4' },
  'video/webm': { kind: 'video', extension: 'WEBM' },
  'video/quicktime': { kind: 'video', extension: 'MOV' },
  'audio/mpeg': { kind: 'audio', extension: 'MP3' },
  'audio/wav': { kind: 'audio', extension: 'WAV' },
  'audio/x-wav': { kind: 'audio', extension: 'WAV' },
};

function finiteNonnegative(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}
async function* boundedBody(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
) {
  const reader = body.getReader();
  const cancel = () => {
    void reader.cancel(signal.reason).catch(() => undefined);
  };
  signal.addEventListener('abort', cancel, { once: true });
  let bytes = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const result = await reader.read();
      signal.throwIfAborted();
      if (result.done) return;
      bytes += result.value.byteLength;
      if (bytes > MAX_SOURCE_BYTES)
        throw new BadRequestException(
          'Source exceeds the 200 MB import limit.',
        );
      yield result.value;
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    await reader.cancel();
    reader.releaseLock();
  }
}

@Traced()
@Injectable()
export class AgentSourceDownloadService {
  constructor(private readonly files: FilesClientService) {}

  async normalizeUrl(raw: string): Promise<string> {
    if (isYouTubeSourceUrl(raw))
      throw new BadRequestException(YOUTUBE_DOWNLOAD_REFUSAL);
    const destination = await resolveSafeDestination(raw);
    const url = destination.url;
    url.hash = '';
    return url.href;
  }

  async download(
    url: string,
    ingredientId: string,
    kind: AgentSourceIngestInput['kind'],
  ): Promise<AgentSourceArtifact> {
    if (isYouTubeSourceUrl(url))
      throw new BadRequestException(YOUTUBE_DOWNLOAD_REFUSAL);
    const request = new AbortController();
    const headersTimer = setTimeout(
      () =>
        request.abort(
          new ServiceUnavailableException('Source response headers timed out.'),
        ),
      SOURCE_HEADERS_TIMEOUT_MS,
    );
    let response: Response;
    try {
      response = await safeFetch(url, { signal: request.signal });
    } finally {
      clearTimeout(headersTimer);
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new BadRequestException('The source could not be downloaded.');
    }
    const contentType =
      response.headers
        .get('content-type')
        ?.split(';')[0]
        ?.trim()
        .toLowerCase() ?? '';
    const media = MIME_TYPES[contentType];
    if (!media || (kind && media.kind !== kind)) {
      await response.body.cancel();
      throw new BadRequestException(
        'The URL must return a supported media file matching the selected kind.',
      );
    }
    const length = Number(response.headers.get('content-length'));
    if (Number.isFinite(length) && length > MAX_SOURCE_BYTES) {
      await response.body.cancel();
      throw new BadRequestException('Source exceeds the 200 MB import limit.');
    }
    const bodyTimer = setTimeout(
      () =>
        request.abort(
          new ServiceUnavailableException(
            'Source download exceeded the five-minute transfer limit.',
          ),
        ),
      SOURCE_BODY_TIMEOUT_MS,
    );
    const stream = Readable.from(boundedBody(response.body, request.signal));
    try {
      const uploaded = await this.files.uploadStreamToS3(
        ingredientId,
        media.kind === 'image'
          ? 'images'
          : media.kind === 'video'
            ? 'videos'
            : 'audios',
        {
          contentType,
          data: stream,
          filename: `source.${media.extension.toLowerCase()}`,
        },
      );
      if (!uploaded.publicUrl || typeof uploaded.s3Key !== 'string')
        throw new ServiceUnavailableException(
          'Source storage did not return a durable artifact.',
        );
      return {
        ...media,
        publicUrl: uploaded.publicUrl,
        storageKey: uploaded.s3Key,
        width: finiteNonnegative(uploaded.width),
        height: finiteNonnegative(uploaded.height),
        duration: finiteNonnegative(uploaded.duration),
        size: finiteNonnegative(uploaded.size),
        hasAudio: uploaded.hasAudio === true,
      };
    } finally {
      clearTimeout(bodyTimer);
      stream.destroy();
      request.abort();
    }
  }
}
