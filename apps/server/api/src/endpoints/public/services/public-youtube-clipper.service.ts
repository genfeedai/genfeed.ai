import { hashToken } from '@api/auth/shared/pkce.util';
import { generateClipSrt } from '@api/collections/clipper-projects/services/clip-srt.util';
import { CLIPPER_ANALYSIS_WORKFLOW_ID } from '@api/collections/clipper-projects/services/clipper-analysis-workflow-definition';
import {
  PublicToolUploadService,
  type UploadedVideoSource,
} from '@api/collections/workflows/services/public-tool-upload.service';
import {
  PUBLIC_LONG_FORM_ORGANIZATION_ID,
  PUBLIC_LONG_FORM_USER_ID,
  YOUTUBE_LONG_FORM_ACTION_IDS,
} from '@api/collections/workflows/services/youtube-long-form-workflow.service';
import {
  type SystemWorkflowActionRequest,
  type SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import {
  PublicClipperToolStoreService,
  type StoredPublicYoutubeClipperSession,
} from '@api/services/public-clipper-tool/public-clipper-tool-store.service';
import { createGenfeedActionNode } from '@genfeedai/actions';
import { JobState } from '@genfeedai/contracts';
import {
  LLM_DEFAULTS,
  PUBLIC_TOOL_SOURCE_MAX_DURATION_SECONDS,
} from '@genfeedai/contracts/constants';
import {
  CLIPPER_SOURCE_SCHEMA_VERSION,
  type ClipperSourceContract,
  type IPublicYoutubeClipperRecommendation,
  type IPublicYoutubeClipperToolSession,
} from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  GoneException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';

const MAX_FREE_RECOMMENDATIONS = 3;
/** The page stops polling once the preview is ready, so its link must last. */
const PREVIEW_URL_EXPIRES_IN_SECONDS = 3600;
const PORTRAIT_JOB_SUFFIX = '-portrait';
const MIN_IDEMPOTENCY_KEY_LENGTH = 8;
const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]+$/;
const PUBLIC_YOUTUBE_CLIPPER_CREATE_WORKFLOW_ID =
  'public-youtube-clipper.create';
const PUBLIC_YOUTUBE_CLIPPER_READ_WORKFLOW_ID = 'public-youtube-clipper.read';
const PUBLIC_YOUTUBE_CLIPPER_PREVIEW_WORKFLOW_ID =
  'public-youtube-clipper.preview';
const PUBLIC_YOUTUBE_CLIPPER_SESSION_GONE_CODE =
  'public_youtube_clipper_expired_or_claimed';

const PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS = {
  CREATE_SESSION: 'youtube.clipper.create-session',
  DISPATCH_PREVIEW: 'youtube.clipper.dispatch-preview',
  READ_SESSION: 'youtube.clipper.read-session',
  RELEASE_SESSION: 'youtube.clipper.release-session',
  RESERVE_PREVIEW: 'youtube.clipper.reserve-preview',
} as const;

type PublicYoutubeClipperSessionEnvelope = {
  analysisJobs: Array<{
    highlightFallback: 'deterministic';
    highlightModel: string;
    language: string;
    maxClips: number;
    maxSourceDurationSeconds: number;
    minViralityScore: number;
    orgId: string;
    projectId: string;
    source: ClipperSourceContract;
    userId: string;
    youtubeUrl: string;
  }>;
  idempotencyKey?: string;
  isNew: boolean;
  previewToken: string;
  session: StoredPublicYoutubeClipperSession;
  source: UploadedVideoSource;
};

type PublicYoutubeClipperPreviewEnvelope = {
  highlight: StoredPublicYoutubeClipperSession['highlights'][number];
  jobId: string;
  previewToken: string;
  reserved: StoredPublicYoutubeClipperSession;
};

@Traced()
@Injectable()
export class PublicYoutubeClipperService implements OnModuleInit {
  constructor(
    private readonly configService: ConfigService,
    private readonly fileQueueService: FileQueueService,
    private readonly filesClientService: FilesClientService,
    private readonly logger: LoggerService,
    private readonly runner: SystemWorkflowRunnerService,
    private readonly store: PublicClipperToolStoreService,
    private readonly uploads: PublicToolUploadService,
  ) {}

  onModuleInit(): void {
    this.runner.registerAction(
      PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.CREATE_SESSION,
      (request) => this.createSessionAction(request),
    );
    this.runner.registerAction(
      PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.READ_SESSION,
      (request) => this.readSessionAction(request),
    );
    this.runner.registerAction(
      PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.RELEASE_SESSION,
      (request) => this.releaseSessionAction(request),
    );
    this.runner.registerAction(
      PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.RESERVE_PREVIEW,
      (request) => this.reservePreviewAction(request),
    );
    this.runner.registerAction(
      PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.DISPATCH_PREVIEW,
      (request) => this.dispatchPreviewAction(request),
    );

    this.runner.registerWorkflow({
      canonicalId: PUBLIC_YOUTUBE_CLIPPER_CREATE_WORKFLOW_ID,
      definition: {
        edges: [
          {
            id: 'source-to-session',
            source: 'resolve-source',
            target: 'create-session',
            targetHandle: 'source',
          },
          {
            id: 'session-to-analysis-items',
            source: 'create-session',
            sourceHandle: 'analysisJobs',
            target: 'schedule-analysis',
            targetHandle: 'items',
          },
          {
            id: 'session-to-response',
            source: 'create-session',
            sourceHandle: 'previewToken',
            target: 'read-session',
            targetHandle: 'previewToken',
          },
          {
            id: 'analysis-to-response',
            source: 'schedule-analysis',
            target: 'read-session',
            targetHandle: 'analysisDispatch',
          },
          {
            id: 'analysis-failure-to-release',
            source: 'schedule-analysis',
            sourceHandle: 'failure',
            target: 'release-session',
            targetHandle: 'failure',
          },
        ],
        inputVariables: [
          {
            key: 'uploadToken',
            label: 'Uploaded video',
            required: true,
            type: 'string',
          },
          {
            key: 'idempotencyKey',
            label: 'Idempotency key',
            required: false,
            type: 'string',
          },
        ],
        nodes: [
          this.actionNode(
            'resolve-source',
            YOUTUBE_LONG_FORM_ACTION_IDS.RESOLVE_SOURCE,
            'Read uploaded video',
            ['uploadToken'],
            0,
          ),
          this.actionNode(
            'create-session',
            PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.CREATE_SESSION,
            'Create clip session',
            ['idempotencyKey'],
            280,
          ),
          createGenfeedActionNode({
            actionId: 'workflow.for-each',
            id: 'schedule-analysis',
            parameters: {
              childWorkflowId: CLIPPER_ANALYSIS_WORKFLOW_ID,
              itemInputKey: 'job',
              maxConcurrency: 1,
              mode: 'scheduled',
            },
            position: { x: 0, y: 560 },
          }),
          this.actionNode(
            'read-session',
            PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.READ_SESSION,
            'Read clip session',
            [],
            840,
          ),
          this.actionNode(
            'release-session',
            PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.RELEASE_SESSION,
            'Release failed clip session',
            [],
            840,
          ),
        ],
      },
      description:
        'Reads an uploaded video, creates an idempotent session, and dispatches clip analysis.',
      label: 'Public YouTube Clip Creation',
      resultNodeId: 'read-session',
      retention: SystemWorkflowRetention.KEPT,
      version: 2,
    });
    this.runner.registerWorkflow(this.readWorkflowDefinition());
    this.runner.registerWorkflow({
      canonicalId: PUBLIC_YOUTUBE_CLIPPER_PREVIEW_WORKFLOW_ID,
      definition: {
        edges: [
          {
            id: 'reservation-to-dispatch',
            source: 'reserve-preview',
            target: 'dispatch-preview',
            targetHandle: 'previewEnvelope',
          },
        ],
        inputVariables: [
          {
            key: 'previewToken',
            label: 'Preview token',
            required: true,
            type: 'string',
          },
          {
            key: 'recommendationId',
            label: 'Recommendation ID',
            required: false,
            type: 'string',
          },
        ],
        nodes: [
          this.actionNode(
            'reserve-preview',
            PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.RESERVE_PREVIEW,
            'Reserve clip preview',
            ['previewToken', 'recommendationId'],
            0,
          ),
          this.actionNode(
            'dispatch-preview',
            PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.DISPATCH_PREVIEW,
            'Dispatch clip preview',
            [],
            280,
          ),
        ],
      },
      description: 'Reserves and dispatches one public YouTube clip preview.',
      label: 'Public YouTube Clip Preview',
      resultNodeId: 'dispatch-preview',
      retention: SystemWorkflowRetention.KEPT,
      version: 1,
    });
  }

  private readWorkflowDefinition(): SystemWorkflowGraphDefinition {
    return {
      canonicalId: PUBLIC_YOUTUBE_CLIPPER_READ_WORKFLOW_ID,
      definition: {
        edges: [],
        inputVariables: [
          {
            key: 'previewToken',
            label: 'Preview token',
            required: true,
            type: 'string',
          },
        ],
        nodes: [
          this.actionNode(
            'read-session',
            PUBLIC_YOUTUBE_CLIPPER_ACTION_IDS.READ_SESSION,
            'Read clip session',
            ['previewToken'],
            0,
          ),
        ],
      },
      description:
        'Reads one public YouTube clip session through the workflow engine.',
      label: 'Public YouTube Clip Read',
      resultNodeId: 'read-session',
      retention: SystemWorkflowRetention.KEPT,
      version: 1,
    };
  }

  async create(
    uploadToken: string,
    idempotencyKey?: string,
  ): Promise<IPublicYoutubeClipperToolSession> {
    await this.uploads.requireUploaded(uploadToken);
    const normalizedIdempotencyKey =
      this.normalizeIdempotencyKey(idempotencyKey);
    try {
      const { result } =
        await this.runner.runWorkflow<IPublicYoutubeClipperToolSession>({
          actionType: 'public-youtube-clipper-create',
          canonicalId: PUBLIC_YOUTUBE_CLIPPER_CREATE_WORKFLOW_ID,
          inputValues: {
            ...(normalizedIdempotencyKey
              ? { idempotencyKey: normalizedIdempotencyKey }
              : {}),
            uploadToken,
          },
          metadata: { origin: 'website-free-tool' },
          organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
          source: 'PublicYoutubeClipperService.create',
          userId: PUBLIC_LONG_FORM_USER_ID,
        });
      return result;
    } catch (error) {
      if (this.hasErrorCode(error, PUBLIC_YOUTUBE_CLIPPER_SESSION_GONE_CODE)) {
        throw this.expiredSession();
      }
      throw error;
    }
  }

  async read(previewToken: string): Promise<IPublicYoutubeClipperToolSession> {
    try {
      const { result } =
        await this.runner.runWorkflow<IPublicYoutubeClipperToolSession>({
          actionType: 'public-youtube-clipper-read',
          canonicalId: PUBLIC_YOUTUBE_CLIPPER_READ_WORKFLOW_ID,
          inputValues: { previewToken },
          metadata: { origin: 'website-free-tool' },
          organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
          source: 'PublicYoutubeClipperService.read',
          userId: PUBLIC_LONG_FORM_USER_ID,
        });
      return result;
    } catch (error) {
      if (this.hasErrorCode(error, PUBLIC_YOUTUBE_CLIPPER_SESSION_GONE_CODE)) {
        throw this.expiredSession();
      }
      throw error;
    }
  }

  async requestPreview(
    previewToken: string,
    requestedRecommendationId?: string,
  ): Promise<IPublicYoutubeClipperToolSession> {
    try {
      const { result } =
        await this.runner.runWorkflow<IPublicYoutubeClipperToolSession>({
          actionType: 'public-youtube-clipper-preview',
          canonicalId: PUBLIC_YOUTUBE_CLIPPER_PREVIEW_WORKFLOW_ID,
          inputValues: {
            previewToken,
            recommendationId: requestedRecommendationId,
          },
          metadata: { origin: 'website-free-tool' },
          organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
          source: 'PublicYoutubeClipperService.requestPreview',
          userId: PUBLIC_LONG_FORM_USER_ID,
        });
      return result;
    } catch (error) {
      if (this.hasErrorCode(error, PUBLIC_YOUTUBE_CLIPPER_SESSION_GONE_CODE)) {
        throw this.expiredSession();
      }
      throw error;
    }
  }

  private async createSessionAction(
    request: SystemWorkflowActionRequest,
  ): Promise<PublicYoutubeClipperSessionEnvelope> {
    const source = this.readSource(request.input.source);
    const idempotencyKey =
      typeof request.input.idempotencyKey === 'string'
        ? request.input.idempotencyKey
        : undefined;
    const sourceArtifact = {
      contentType: source.contentType,
      mediaUrl: source.mediaUrl,
      storageKey: source.storageKey,
    };
    const sourceFingerprint = hashToken(source.storageKey);
    const created = await this.store.createSession({
      ...(idempotencyKey ? { idempotencyKey } : {}),
      language: 'en',
      sourceArtifact,
      sourceFingerprint,
      uploadArtifactId: source.uploadArtifactId,
    });
    return {
      analysisJobs: created.isNew
        ? [
            {
              highlightFallback: 'deterministic',
              highlightModel: LLM_DEFAULTS.fastText,
              language: created.session.language,
              maxClips: MAX_FREE_RECOMMENDATIONS,
              maxSourceDurationSeconds: PUBLIC_TOOL_SOURCE_MAX_DURATION_SECONDS,
              minViralityScore: 0,
              orgId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
              projectId: this.store.toWorkerProjectId(created.previewToken),
              source: {
                artifact: sourceArtifact,
                contentType: source.contentType,
                fingerprint: sourceFingerprint,
                flow: 'review',
                kind: 'upload',
                maxRetries: 0,
                retryCount: 0,
                schemaVersion: CLIPPER_SOURCE_SCHEMA_VERSION,
                status: 'queued',
                updatedAt: created.session.createdAt,
              },
              userId: PUBLIC_LONG_FORM_USER_ID,
              youtubeUrl: source.mediaUrl,
            },
          ]
        : [],
      ...(idempotencyKey ? { idempotencyKey } : {}),
      isNew: created.isNew,
      previewToken: created.previewToken,
      session: created.session,
      source,
    };
  }

  private async readSessionAction(
    request: SystemWorkflowActionRequest,
  ): Promise<IPublicYoutubeClipperToolSession> {
    const previewToken = this.requiredString(
      request.input.previewToken,
      'previewToken',
    );
    return this.withSessionGoneMarker(async () => {
      let session = await this.store.getSession(previewToken);
      session = await this.reconcilePreview(previewToken, session);
      return this.toResponse(previewToken, session);
    });
  }

  private async releaseSessionAction(
    request: SystemWorkflowActionRequest,
  ): Promise<{ previewToken?: string; released: boolean }> {
    const failure = this.readRecord(request.input.failure);
    const nodeOutputs = this.readRecord(failure.nodeOutputs);
    const envelope = this.readRecord(nodeOutputs['create-session']);
    if (envelope.isNew !== true) {
      return { released: false };
    }
    const previewToken = this.requiredString(
      envelope.previewToken,
      'failure.nodeOutputs.create-session.previewToken',
    );
    const session = this.readRecord(envelope.session);
    const sourceFingerprint = this.requiredString(
      session.sourceFingerprint,
      'failure.nodeOutputs.create-session.session.sourceFingerprint',
    );
    const idempotencyKey = this.readString(envelope.idempotencyKey);
    await this.store.releaseFailedSession(
      previewToken,
      sourceFingerprint,
      idempotencyKey,
    );
    return { previewToken, released: true };
  }

  private async reservePreviewAction(
    request: SystemWorkflowActionRequest,
  ): Promise<PublicYoutubeClipperPreviewEnvelope> {
    const previewToken = this.requiredString(
      request.input.previewToken,
      'previewToken',
    );
    return this.withSessionGoneMarker(async () => {
      const current = await this.store.getSession(previewToken);
      const recommendationId =
        (typeof request.input.recommendationId === 'string'
          ? request.input.recommendationId
          : undefined) ?? current.highlights[0]?.id;
      if (!recommendationId) {
        throw this.noRecommendation();
      }
      const jobId = `public-youtube-preview-${current.id}`;
      const reserved = await this.store.reservePreview(
        previewToken,
        recommendationId,
        jobId,
      );
      const highlight = reserved.highlights.find(
        (candidate) => candidate.id === recommendationId,
      );
      if (!highlight) {
        throw this.noRecommendation();
      }
      return { highlight, jobId, previewToken, reserved };
    });
  }

  private async dispatchPreviewAction(
    request: SystemWorkflowActionRequest,
  ): Promise<IPublicYoutubeClipperToolSession> {
    const envelope = this.readPreviewEnvelope(request.input.previewEnvelope);
    const { highlight, jobId, previewToken, reserved } = envelope;
    try {
      const response = await this.fileQueueService.processVideo({
        id: jobId,
        ingredientId: jobId,
        organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
        params: {
          captionContent: generateClipSrt(
            reserved.transcriptSegments,
            highlight.start_time,
            highlight.end_time,
          ),
          endTime: highlight.end_time,
          s3Key: reserved.sourceVideoS3Key,
          startTime: highlight.start_time,
        },
        type: 'clip-trim',
        userId: PUBLIC_LONG_FORM_USER_ID,
      });
      const updated = await this.withSessionGoneMarker(() =>
        this.store.patchByToken(previewToken, {
          preview: {
            jobId: response.jobId || jobId,
            recommendationId: highlight.id,
            status: 'generating',
          },
        }),
      );
      return this.toResponse(previewToken, updated);
    } catch (error) {
      if (this.hasErrorCode(error, PUBLIC_YOUTUBE_CLIPPER_SESSION_GONE_CODE)) {
        throw error;
      }
      this.logger.warn('Public YouTube preview dispatch failed', {
        code: 'public_youtube_preview_dispatch_failed',
        error,
        sessionId: reserved.id,
      });
      const failed = await this.withSessionGoneMarker(() =>
        this.store.patchByToken(previewToken, {
          preview: { recommendationId: highlight.id, status: 'failed' },
        }),
      );
      return this.toResponse(previewToken, failed);
    }
  }

  private async reconcilePreview(
    previewToken: string,
    session: StoredPublicYoutubeClipperSession,
  ): Promise<StoredPublicYoutubeClipperSession> {
    const jobId = session.preview.jobId;
    if (!jobId || !['generating', 'queued'].includes(session.preview.status)) {
      return session;
    }

    try {
      const status = await this.fileQueueService.getJobStatus(jobId);
      if (status.state === JobState.FAILED) {
        return this.store.patchByToken(previewToken, {
          preview: {
            recommendationId: session.preview.recommendationId,
            status: 'failed',
          },
        });
      }
      if (status.state !== JobState.COMPLETED) {
        return session;
      }

      const result = this.readRecord(status.result);
      const url =
        this.readString(result.url) ?? this.readString(result.outputUrl);
      if (!url) {
        return this.store.patchByToken(previewToken, {
          preview: {
            recommendationId: session.preview.recommendationId,
            status: 'failed',
          },
        });
      }

      const s3Key = this.readString(result.s3Key);
      if (s3Key && !jobId.endsWith(PORTRAIT_JOB_SUFFIX)) {
        return await this.dispatchPortraitPreview(previewToken, session, s3Key);
      }

      return this.store.patchByToken(previewToken, {
        preview: {
          recommendationId: session.preview.recommendationId,
          s3Key,
          status: 'ready',
          url,
        },
      });
    } catch (error) {
      this.logger.warn('Public YouTube preview status unavailable', {
        code: 'public_youtube_preview_status_unavailable',
        error,
        sessionId: session.id,
      });
      return session;
    }
  }

  /** The cut keeps the source's shape; the preview is a vertical clip. */
  private async dispatchPortraitPreview(
    previewToken: string,
    session: StoredPublicYoutubeClipperSession,
    s3Key: string,
  ): Promise<StoredPublicYoutubeClipperSession> {
    const previewId = `public-youtube-preview-${session.id}`;
    const portraitJobId = `${previewId}${PORTRAIT_JOB_SUFFIX}`;
    await this.fileQueueService.processVideo({
      id: portraitJobId,
      ingredientId: previewId,
      organizationId: PUBLIC_LONG_FORM_ORGANIZATION_ID,
      params: {
        framingMode: 'contain-blur',
        height: 1920,
        isPersistedOutputOnly: true,
        s3Key,
        width: 1080,
      },
      type: 'convert-to-portrait',
      userId: PUBLIC_LONG_FORM_USER_ID,
    });
    return this.store.patchByToken(previewToken, {
      preview: {
        jobId: portraitJobId,
        recommendationId: session.preview.recommendationId,
        status: 'generating',
      },
    });
  }

  /** The stored link stays canonical; only the reader gets a signed one. */
  private async readablePreview(
    session: StoredPublicYoutubeClipperSession,
  ): Promise<
    Pick<IPublicYoutubeClipperToolSession['preview'], 'status' | 'url'>
  > {
    const { s3Key, status, url } = session.preview;
    if (
      !url ||
      !s3Key ||
      !this.configService.isAuthorizedMediaDeliveryEnabled
    ) {
      return { status, ...(url ? { url } : {}) };
    }
    try {
      return {
        status,
        url: await this.filesClientService.getPresignedDownloadUrlForObjectKey(
          s3Key,
          PREVIEW_URL_EXPIRES_IN_SECONDS,
        ),
      };
    } catch (error) {
      this.logger.warn('Public YouTube preview link unavailable', {
        code: 'public_youtube_preview_link_unavailable',
        error,
        sessionId: session.id,
      });
      // Still in progress for the page, so its next poll asks for a link again.
      return { status: 'generating' };
    }
  }

  private async toResponse(
    previewToken: string,
    session: StoredPublicYoutubeClipperSession,
  ): Promise<IPublicYoutubeClipperToolSession> {
    const preview = await this.readablePreview(session);
    return {
      ...(session.status === 'failed'
        ? { errorCode: 'public_youtube_clipper_processing_failed' }
        : {}),
      expiresAt: session.expiresAt,
      id: session.id,
      preview: {
        ...(session.preview.recommendationId
          ? { recommendationId: session.preview.recommendationId }
          : {}),
        ...preview,
      },
      previewToken,
      progress: session.progress,
      recommendations: session.highlights
        .slice(0, MAX_FREE_RECOMMENDATIONS)
        .map(
          (highlight): IPublicYoutubeClipperRecommendation => ({
            clipType: highlight.clip_type,
            endTime: highlight.end_time,
            id: highlight.id,
            score: highlight.virality_score,
            startTime: highlight.start_time,
            summary: highlight.summary,
            tags: highlight.tags,
            title: highlight.title,
          }),
        ),
      status: session.status,
      transcript: session.transcriptSegments,
    };
  }

  private normalizeIdempotencyKey(value?: string): string | undefined {
    const key = value?.trim();
    if (!key) {
      return undefined;
    }
    if (
      key.length < MIN_IDEMPOTENCY_KEY_LENGTH ||
      key.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
      !IDEMPOTENCY_KEY_PATTERN.test(key)
    ) {
      throw new BadRequestException({
        code: 'public_youtube_clipper_idempotency_key_invalid',
        detail: 'The idempotency key is invalid.',
        title: 'Bad Request',
      });
    }
    return key;
  }

  private expiredSession(): GoneException {
    return new GoneException({
      code: PUBLIC_YOUTUBE_CLIPPER_SESSION_GONE_CODE,
      detail: 'This free-tool session has expired or was already claimed.',
      title: 'Gone',
    });
  }

  private hasErrorCode(error: unknown, code: string): boolean {
    return error instanceof Error && error.message.includes(`[${code}]`);
  }

  private async withSessionGoneMarker<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof GoneException) {
        throw new Error(`[${PUBLIC_YOUTUBE_CLIPPER_SESSION_GONE_CODE}]`);
      }
      throw error;
    }
  }

  private noRecommendation(): BadRequestException {
    return new BadRequestException({
      code: 'public_youtube_clipper_no_recommendation',
      detail: 'No eligible clip recommendation is available for preview.',
      title: 'Bad Request',
    });
  }

  private actionNode(
    id: string,
    actionId: string,
    label: string,
    inputVariableKeys: string[],
    x: number,
  ) {
    return createGenfeedActionNode({
      actionId,
      id,
      position: { x, y: 120 },
      inputVariableKeys,
      label,
    });
  }

  private readSource(value: unknown): UploadedVideoSource {
    const record = this.readRecord(value);
    return {
      contentType: this.requiredString(
        record.contentType,
        'source.contentType',
      ),
      mediaUrl: this.requiredString(record.mediaUrl, 'source.mediaUrl'),
      storageKey: this.requiredString(record.storageKey, 'source.storageKey'),
      title: this.requiredString(record.title, 'source.title'),
      uploadArtifactId: this.requiredString(
        record.uploadArtifactId,
        'source.uploadArtifactId',
      ),
    };
  }

  private readPreviewEnvelope(
    value: unknown,
  ): PublicYoutubeClipperPreviewEnvelope {
    const record = this.readRecord(value);
    return {
      highlight: this.readRecord(
        record.highlight,
      ) as unknown as PublicYoutubeClipperPreviewEnvelope['highlight'],
      jobId: this.requiredString(record.jobId, 'jobId'),
      previewToken: this.requiredString(record.previewToken, 'previewToken'),
      reserved: this.readRecord(
        record.reserved,
      ) as unknown as StoredPublicYoutubeClipperSession,
    };
  }

  private requiredString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
      throw new Error(`Missing required public clip action input: ${field}`);
    }
    return value.trim();
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 ? value : undefined;
  }
}
