import { Readable } from 'node:stream';
import type {
  AgentSourceArtifact,
  AgentSourceDownloadOptions,
  AgentSourceDownloadScope,
  AgentSourceIngestInput,
  AgentSourceJobEnvelopeObservation,
  AgentSourceJobObservation,
} from '@api/services/agent-source-ingest/agent-source-ingest.interface';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  FILES_REQUEST_TIMEOUT_MS,
  FilesRetryPolicy,
  sendFilesRequest,
} from '@api/services/files-microservice/client/files-request-retry.util';
import { CLIPPER_AUDIO_EXTRACTION_JOB_TIMEOUT_MS } from '@genfeedai/contracts/constants';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { filesServiceAuthHeaders } from '@libs/auth/files-service-key';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import {
  resolveSafeDestination,
  safeFetch,
} from '@libs/security/destination-guard';
import { Traced } from '@libs/tracing/traced';
import { HttpService } from '@nestjs/axios';
import {
  BadRequestException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';

const YOUTUBE_SHORTS_OR_EMBED_PATH_PATTERN = /^\/(?:shorts|embed)\/([^/]+)$/;
const YOUTUBE_VIDEO_ID_PATTERN = /^[a-zA-Z0-9_-]{11}$/;

export class AgentSourceImportPendingError extends ServiceUnavailableException {}
export class AgentSourceExtractionFailedError extends ServiceUnavailableException {}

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
function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function normalizeJobObservation(
  value: unknown,
  storageId: string,
  jobId: string,
  scope: AgentSourceDownloadScope,
  expectedSourceUrl: string,
  strict: boolean,
): AgentSourceJobEnvelopeObservation {
  const envelope = record(value);
  const job =
    'state' in envelope || 'status' in envelope
      ? envelope
      : record(envelope.data);
  const data = record(job.data);
  if (
    strict &&
    (jobId !== `agent-source-${storageId}` ||
      job.jobId !== jobId ||
      data.id !== jobId ||
      data.ingredientId !== storageId ||
      data.organizationId !== scope.organizationId ||
      data.userId !== scope.userId ||
      data.type !== 'video-to-audio' ||
      record(data.params).inputPath !== expectedSourceUrl)
  )
    return { state: 'uncertain' };
  const state = strict ? job.state : (job.status ?? job.state);
  if (state === 'failed' || (!strict && state === 'FAILED'))
    return { state: 'failed' };
  if (state === 'completed' || (!strict && state === 'COMPLETED')) {
    const result = record(job.result ?? job);
    if (
      typeof result.sourceUrl !== 'string' ||
      !result.sourceUrl.trim() ||
      typeof result.sourceS3Key !== 'string' ||
      !result.sourceS3Key.trim()
    )
      return { state: 'failed' };
    if (strict) {
      try {
        const url = new URL(result.sourceUrl);
        if (
          url.protocol !== 'https:' ||
          url.username ||
          url.password ||
          !url.hostname ||
          result.sourceS3Key !== `ingredients/videos/${storageId}` ||
          result.success === false
        )
          return { state: 'failed' };
      } catch {
        return { state: 'failed' };
      }
      if (
        result.sourceDurationSeconds !== undefined &&
        (typeof result.sourceDurationSeconds !== 'number' ||
          !Number.isFinite(result.sourceDurationSeconds) ||
          result.sourceDurationSeconds < 0)
      )
        return { state: 'uncertain' };
    }
    return {
      state: 'completed',
      sourceUrl: result.sourceUrl,
      sourceS3Key: result.sourceS3Key,
      sourceDurationSeconds:
        typeof result.sourceDurationSeconds === 'number'
          ? result.sourceDurationSeconds
          : undefined,
    };
  }
  return {
    state:
      !strict ||
      [
        'waiting',
        'active',
        'delayed',
        'prioritized',
        'waiting-children',
        'paused',
      ].includes(String(state))
        ? 'pending'
        : 'uncertain',
  };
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
  constructor(
    private readonly files: FilesClientService,
    private readonly http: HttpService,
    private readonly config: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  /** The internal service key every files-service route requires. */
  private filesAuthHeaders(): Record<string, string> {
    return filesServiceAuthHeaders((key) => this.config.get(key));
  }

  async normalizeUrl(raw: string): Promise<string> {
    const destination = await resolveSafeDestination(raw);
    const url = destination.url;
    url.hash = '';
    if (
      ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(
        url.hostname,
      )
    ) {
      const videoId =
        url.hostname === 'youtu.be'
          ? url.pathname.slice(1)
          : url.pathname === '/watch'
            ? url.searchParams.get('v')
            : url.pathname.match(YOUTUBE_SHORTS_OR_EMBED_PATH_PATTERN)?.[1];
      if (
        url.protocol !== 'https:' ||
        !videoId ||
        !YOUTUBE_VIDEO_ID_PATTERN.test(videoId)
      )
        throw new BadRequestException('Use a valid HTTPS YouTube video URL.');
      return `https://www.youtube.com/watch?v=${videoId}`;
    }
    return url.href;
  }

  async download(
    url: string,
    ingredientId: string,
    kind: AgentSourceIngestInput['kind'],
    context: AgentSourceDownloadScope,
    pendingJobId?: string,
    onJobQueued?: (jobId: string) => Promise<void>,
    options: AgentSourceDownloadOptions = {
      requeueMissingJob: true,
      requireJobIdentity: false,
    },
  ): Promise<AgentSourceArtifact> {
    if (new URL(url).hostname === 'www.youtube.com') {
      if (kind && kind !== 'video')
        throw new BadRequestException(
          'YouTube sources must be imported as video.',
        );
      let extractionMayExist = Boolean(pendingJobId);
      try {
        return await this.downloadYoutube(
          url,
          ingredientId,
          context,
          pendingJobId,
          async (jobId) => {
            await onJobQueued?.(jobId);
            extractionMayExist = true;
          },
          options,
        );
      } catch (error) {
        if (
          !extractionMayExist ||
          error instanceof AgentSourceExtractionFailedError
        )
          throw error;
        this.logger.error('Source extraction could not be observed', error, {
          service: AgentSourceDownloadService.name,
          ingredientId,
          organizationId: context.organizationId,
        });
        throw new AgentSourceImportPendingError(
          'Source extraction may still be running. Reopen this import to observe its existing job.',
          { cause: error },
        );
      }
    }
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

  private async downloadYoutube(
    url: string,
    ingredientId: string,
    context: AgentSourceDownloadScope,
    pendingJobId?: string,
    onJobQueued?: (jobId: string) => Promise<void>,
    options: AgentSourceDownloadOptions = {},
  ): Promise<AgentSourceArtifact> {
    const baseUrl = this.config.get('GENFEEDAI_MICROSERVICES_FILES_URL');
    if (typeof baseUrl !== 'string' || !baseUrl)
      throw new AgentSourceExtractionFailedError(
        'Source import storage is not configured.',
      );
    const expectedJobId = `agent-source-${ingredientId}`;
    const jobId = pendingJobId ?? expectedJobId;
    if (!pendingJobId) {
      await onJobQueued?.(expectedJobId);
      await this.enqueueYoutube(url, ingredientId, context, baseUrl);
    }
    const deadline = Date.now() + CLIPPER_AUDIO_EXTRACTION_JOB_TIMEOUT_MS;
    let requeuedMissingJob = false;
    while (Date.now() < deadline) {
      let envelope: Record<string, unknown>;
      try {
        const observation = await sendFilesRequest(
          () =>
            this.http.get<unknown>(
              `${baseUrl}/v1/files/job/${encodeURIComponent(jobId)}`,
              {
                headers: this.filesAuthHeaders(),
                timeout: FILES_REQUEST_TIMEOUT_MS.STANDARD,
              },
            ),
          {
            logger: this.logger,
            operation: 'pollSourceJob',
            retryPolicy: FilesRetryPolicy.IDEMPOTENT,
          },
        );
        envelope = record(observation.data);
      } catch (error) {
        if (
          options.requeueMissingJob === false ||
          jobId !== expectedJobId ||
          requeuedMissingJob ||
          !this.isMissingJob(error)
        )
          throw options.requireJobIdentity
            ? new AgentSourceImportPendingError(
                'Source extraction could not be correlated.',
              )
            : error;
        requeuedMissingJob = true;
        await this.enqueueYoutube(url, ingredientId, context, baseUrl);
        continue;
      }
      const observation = normalizeJobObservation(
        envelope,
        ingredientId,
        jobId,
        context,
        url,
        options.requireJobIdentity === true,
      );
      if (observation.state === 'failed') {
        const job =
          'state' in envelope || 'status' in envelope
            ? envelope
            : record(envelope.data);
        const state = job.status ?? job.state;
        throw new AgentSourceExtractionFailedError(
          !options.requireJobIdentity &&
            ['completed', 'COMPLETED'].includes(String(state))
            ? 'Source extraction completed without a durable video.'
            : 'Source extraction failed.',
        );
      }
      if (observation.state === 'uncertain' && options.requireJobIdentity)
        throw new AgentSourceImportPendingError(
          'Source extraction could not be correlated.',
        );
      if (observation.state === 'completed') {
        const ready = await this.probeCompletedSource(
          observation,
          options.requireJobIdentity === true,
        );
        if (ready.state === 'ready') return ready.artifact;
        throw new AgentSourceImportPendingError(
          'Source metadata could not be observed.',
        );
      }
      await sleep(2_000);
    }
    throw new AgentSourceImportPendingError(
      'Source extraction is still running; reopen this import before retrying.',
    );
  }
  async observeQueuedSource(
    storageId: string,
    jobId: string,
    scope: AgentSourceDownloadScope,
    expectedSourceUrl: string,
  ): Promise<AgentSourceJobObservation> {
    const baseUrl = this.config.get('GENFEEDAI_MICROSERVICES_FILES_URL');
    if (typeof baseUrl !== 'string' || !baseUrl) return { state: 'uncertain' };
    try {
      const response = await sendFilesRequest(
        () =>
          this.http.get<unknown>(
            `${baseUrl}/v1/files/job/${encodeURIComponent(jobId)}`,
            {
              headers: this.filesAuthHeaders(),
              timeout: FILES_REQUEST_TIMEOUT_MS.STANDARD,
            },
          ),
        {
          logger: this.logger,
          operation: 'observeQueuedSource',
          retryPolicy: FilesRetryPolicy.IDEMPOTENT,
        },
      );
      const observation = normalizeJobObservation(
        response.data,
        storageId,
        jobId,
        scope,
        expectedSourceUrl,
        true,
      );
      return observation.state === 'completed'
        ? this.probeCompletedSource(observation, true)
        : observation;
    } catch (error) {
      return { state: this.isMissingJob(error) ? 'missing' : 'uncertain' };
    }
  }
  private async probeCompletedSource(
    observation: Extract<
      AgentSourceJobEnvelopeObservation,
      { state: 'completed' }
    >,
    strict: boolean,
  ): Promise<AgentSourceJobObservation> {
    try {
      const metadata = await this.files.extractMetadataFromUrl(
        observation.sourceUrl,
      );
      if (
        strict &&
        [
          metadata.width,
          metadata.height,
          metadata.size,
          observation.sourceDurationSeconds ?? metadata.duration,
        ].some(
          (value) =>
            typeof value !== 'number' || !Number.isFinite(value) || value < 0,
        )
      )
        return { state: 'uncertain' };
      return {
        state: 'ready',
        artifact: {
          publicUrl: observation.sourceUrl,
          storageKey: observation.sourceS3Key,
          kind: 'video',
          extension: 'MP4',
          duration: finiteNonnegative(
            observation.sourceDurationSeconds ?? metadata.duration,
          ),
          width: finiteNonnegative(metadata.width),
          height: finiteNonnegative(metadata.height),
          size: finiteNonnegative(metadata.size),
          hasAudio: metadata.hasAudio === true,
        },
      };
    } catch (error) {
      if (!strict) throw error;
      return { state: 'uncertain' };
    }
  }
  private async enqueueYoutube(
    url: string,
    ingredientId: string,
    context: AgentSourceDownloadScope,
    baseUrl: string,
  ): Promise<void> {
    const expectedJobId = `agent-source-${ingredientId}`;
    const response = await sendFilesRequest(
      () =>
        this.http.post<unknown>(
          `${baseUrl}/v1/files/process/video`,
          {
            id: expectedJobId,
            ingredientId,
            organizationId: context.organizationId,
            userId: context.userId,
            params: { inputPath: url },
            type: 'video-to-audio',
          },
          {
            headers: this.filesAuthHeaders(),
            timeout: FILES_REQUEST_TIMEOUT_MS.STANDARD,
          },
        ),
      { logger: this.logger, operation: 'enqueueYoutube' },
    );
    const payload = record(response.data);
    const jobId = payload.jobId ?? record(payload.data).jobId;
    if (jobId !== expectedJobId) {
      throw new ServiceUnavailableException(
        'Files did not honor the source extraction job identity.',
      );
    }
  }

  /** The files service answers 404 for a job it no longer holds. */
  private isMissingJob(error: unknown): boolean {
    return record(record(error).response).status === 404;
  }
}
