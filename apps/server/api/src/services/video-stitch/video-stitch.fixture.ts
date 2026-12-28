import type { CaptionsService } from '@api/collections/captions/services/captions.service';
import type { AssetGateService } from '@api/collections/organization-settings/services/asset-gate.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { VideoStitchService } from '@api/services/video-stitch/video-stitch.service';
import type { WhisperService } from '@api/services/whisper/whisper.service';
import type { InternalMediaDocumentsInput } from '@api/shared/services/shared/media-documents.types';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import { IngredientStatus, JobState } from '@genfeedai/contracts';
import type { IFileProcessingJob } from '@genfeedai/contracts/interfaces';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { EventEmitter2 } from '@nestjs/event-emitter';

/**
 * In-memory collaborators for specs that drive the real VideoStitchService
 * (#5460). Fakes record what the service did instead of mocking it, so the
 * stitch, caller and parity specs assert one behaviour. Nothing here reaches
 * a database, queue or provider.
 */
export interface StitchFixtureRow {
  brandId: string | null;
  category: string;
  generationError: string | null;
  generationSource: string | null;
  generationStage?: string | null;
  id: string;
  isDefault?: boolean;
  isDeleted: boolean;
  mergeSettings: unknown;
  metadataId: string | null;
  organizationId: string | null;
  parentId?: string | null;
  providerData?: unknown;
  s3Key: string | null;
  sourceActionId: string | null;
  sources: string[];
  status: string;
  transformations: string[];
  updatedAt?: Date;
  userId: string | null;
  workflowExecutionId?: string | null;
}

export interface StitchFixtureBrand {
  backgroundColor: string;
  endCardAssetId: string | null;
  endCardDurationSeconds: number;
  id: string;
  isDeleted: boolean;
  isEndCardEnabled: boolean;
  isLutEnabled?: boolean;
  lutStorageKey?: string | null;
  organizationId: string;
}

export interface StitchFixtureAsset {
  category: string;
  cloudObjectKey: string | null;
  id: string;
  isDeleted: boolean;
  mimeType: string | null;
  parentBrandId: string;
  parentOrgId: string;
  parentType: string;
}

export interface StitchFixtureEvent {
  args: unknown[];
  name: string;
}

type Where = Record<string, unknown>;

function matchesCondition(value: unknown, condition: unknown): boolean {
  if (
    condition !== null &&
    typeof condition === 'object' &&
    !Array.isArray(condition)
  ) {
    const record = condition as Record<string, unknown>;
    if ('startsWith' in record) {
      return (
        typeof value === 'string' && value.startsWith(String(record.startsWith))
      );
    }
    if ('lt' in record) {
      return value instanceof Date && value < (record.lt as Date);
    }
    if ('in' in record) {
      return (record.in as unknown[]).includes(value);
    }
    if ('not' in record) {
      return value !== record.not;
    }
    return true;
  }
  return value === condition;
}

function matches(row: object, where: Where): boolean {
  const record = row as Record<string, unknown>;
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'OR') {
      return (condition as Where[]).some((branch) => matches(row, branch));
    }
    return matchesCondition(record[key], condition);
  });
}

function project(row: StitchFixtureRow, select?: Record<string, unknown>) {
  if (!select) {
    return { ...row };
  }
  const projected: Record<string, unknown> = {};
  for (const key of Object.keys(select)) {
    projected[key] =
      key === '_count'
        ? { sources: row.sources.length }
        : (row as unknown as Record<string, unknown>)[key];
  }
  return projected;
}

export class VideoStitchFixture {
  readonly events: StitchFixtureEvent[] = [];
  readonly failWaitFor = new Map<string, Error>();
  /** Status reads that fail like an unreachable files service. */
  readonly failStatusFor = new Map<string, Error>();
  /** How many times each job's status was read, failed reads included. */
  readonly statusReads = new Map<string, number>();
  readonly jobResults = new Map<string, Record<string, unknown>>();
  readonly jobStates = new Map<string, JobState>();
  /** Jobs the queue still holds; anything else answers 404 like the files service. */
  readonly knownJobs = new Set<string>();
  readonly queued: IFileProcessingJob[] = [];
  readonly rows = new Map<string, StitchFixtureRow>();
  readonly brands = new Map<string, StitchFixtureBrand>();
  readonly assets = new Map<string, StitchFixtureAsset>();
  readonly service: VideoStitchService;
  /** Makes caption transcription fail, as Whisper does on silent input. */
  isTranscriptionFailing = false;
  /** Makes the completion socket event throw, as a flaky publisher can. */
  isCompletionEventFailing = false;
  /** Makes a listener of the finished-video event throw. */
  isCheckEventFailing = false;
  private sequence = 0;

  constructor(isAuthorizedMediaDeliveryEnabled = false) {
    this.service = new VideoStitchService(
      this.activityRecorder() as unknown as ActivityRecorderService,
      this.assetGate() as unknown as AssetGateService,
      this.captions() as unknown as CaptionsService,
      this.queue() as unknown as FileQueueService,
      createMockLogger(this.logger()),
      asPrismaService(this.prisma()),
      this.shared() as unknown as SharedService,
      this.publisher() as unknown as NotificationsPublisherService,
      this.whisper() as unknown as WhisperService,
      { isAuthorizedMediaDeliveryEnabled } as ConfigService,
      {
        emit: (name: string, payload: unknown) => {
          this.record(name, payload);
          if (this.isCheckEventFailing) throw new Error('listener failed');
          return true;
        },
      } as unknown as EventEmitter2,
    );
  }

  addClip(overrides: Partial<StitchFixtureRow> & { id: string }): void {
    this.rows.set(overrides.id, {
      brandId: 'brand-1',
      category: 'VIDEO',
      generationError: null,
      generationSource: null,
      isDeleted: false,
      mergeSettings: null,
      metadataId: null,
      organizationId: 'org-1',
      s3Key: `ingredients/videos/${overrides.id}.mp4`,
      sourceActionId: null,
      sources: [],
      status: IngredientStatus.GENERATED,
      transformations: [],
      userId: 'user-1',
      ...overrides,
    });
  }

  /** A brand that closes finished videos with an end card from its kit. */
  addBrandWithEndCard(
    overrides: Partial<StitchFixtureBrand> = {},
    asset: Partial<StitchFixtureAsset> = {},
  ): void {
    const assetId = overrides.endCardAssetId ?? 'asset-1';
    this.assets.set(assetId, {
      category: 'LOGO',
      cloudObjectKey: `logos/${assetId}`,
      id: assetId,
      isDeleted: false,
      mimeType: 'image/png',
      parentBrandId: 'brand-1',
      parentOrgId: 'org-1',
      parentType: 'BRAND',
      ...asset,
    });
    this.brands.set('brand-1', {
      backgroundColor: '#112233',
      endCardAssetId: assetId,
      endCardDurationSeconds: 3,
      id: 'brand-1',
      isDeleted: false,
      isEndCardEnabled: true,
      organizationId: 'org-1',
      ...overrides,
    });
  }

  /** A brand that grades finished videos with a `.cube` LUT. */
  addBrandWithLut(overrides: Partial<StitchFixtureBrand> = {}): void {
    this.brands.set('brand-1', {
      backgroundColor: '#112233',
      endCardAssetId: null,
      endCardDurationSeconds: 3,
      id: 'brand-1',
      isDeleted: false,
      isEndCardEnabled: false,
      isLutEnabled: true,
      lutStorageKey: 'brand-luts/org-1/brand-1/lut.cube',
      organizationId: 'org-1',
      ...overrides,
    });
  }

  row(id: string): StitchFixtureRow {
    const row = this.rows.get(id);
    if (!row) throw new Error(`No fixture row ${id}`);
    return row;
  }

  outputs(): StitchFixtureRow[] {
    return [...this.rows.values()].filter(
      (row) =>
        !row.isDeleted && row.generationSource?.startsWith('video-stitch:'),
    );
  }

  eventNames(): string[] {
    return this.events.map((event) => event.name);
  }

  eventsNamed(name: string): unknown[][] {
    return this.events
      .filter((event) => event.name === name)
      .map((event) => event.args);
  }

  mergeJobs(): IFileProcessingJob[] {
    return this.queued.filter((job) => job.type === 'merge-videos');
  }

  /** Simulates a job the queue lost or evicted. */
  /** Drops every job so a background tracker still polling gives up on its next read. */
  dropAllJobs(): void {
    this.knownJobs.clear();
  }

  dropJob(jobId: string): void {
    this.knownJobs.delete(jobId);
    this.jobStates.delete(jobId);
    this.jobResults.delete(jobId);
  }

  /** Makes the worker finish a job with a persisted output. */
  completeJob(jobId: string, s3Key: string): void {
    this.knownJobs.add(jobId);
    this.jobStates.set(jobId, JobState.COMPLETED);
    this.jobResults.set(jobId, {
      duration: 12,
      height: 1920,
      s3Key,
      size: 2048,
      success: true,
      url: `https://cdn.test/${s3Key}`,
      width: 1080,
    });
  }

  private status(jobId: string) {
    return {
      failedReason:
        this.jobStates.get(jobId) === JobState.FAILED
          ? 'ffmpeg exited'
          : undefined,
      jobId,
      result: this.jobResults.get(jobId),
      state: this.jobStates.get(jobId) ?? JobState.PENDING,
    };
  }

  private record(name: string, ...args: unknown[]): void {
    this.events.push({ args, name });
  }

  private prisma() {
    return {
      ingredient: {
        findFirst: async ({
          select,
          where,
        }: {
          orderBy?: unknown;
          select?: Record<string, unknown>;
          where: Where;
        }) => {
          const row = [...this.rows.values()].find((candidate) =>
            matches(candidate, where),
          );
          return row ? project(row, select) : null;
        },
        findMany: async ({
          select,
          where,
        }: {
          select?: Record<string, unknown>;
          where: Where;
        }) =>
          [...this.rows.values()]
            .filter((candidate) => matches(candidate, where))
            .map((row) => project(row, select)),
        updateMany: async ({ data, where }: { data: Where; where: Where }) => {
          const hits = [...this.rows.values()].filter((candidate) =>
            matches(candidate, where),
          );
          for (const hit of hits)
            Object.assign(hit, data, { updatedAt: new Date() });
          return { count: hits.length };
        },
      },
      brand: {
        findFirst: async ({
          select,
          where,
        }: {
          select?: Record<string, unknown>;
          where: Where;
        }) => {
          const brand = [...this.brands.values()].find((candidate) =>
            matches(candidate, where),
          );
          if (!brand || !select) return brand ?? null;
          return Object.fromEntries(
            Object.keys(select).map((key) => [
              key,
              (brand as unknown as Record<string, unknown>)[key],
            ]),
          );
        },
      },
      asset: {
        findFirst: async ({ where }: { where: Where }) =>
          [...this.assets.values()].find((candidate) =>
            matches(candidate, where),
          ) ?? null,
      },
      metadata: {
        updateMany: async ({ data, where }: { data: Where; where: Where }) => {
          this.record('metadata.update', where.id, data);
          return { count: 1 };
        },
      },
    };
  }

  private shared() {
    return {
      createMediaDocumentsInternal: async (
        input: InternalMediaDocumentsInput,
      ) => {
        // The partial unique index on active stitch outputs'
        // (organizationId, sourceActionId).
        const isStitch = input.generationSource?.startsWith('video-stitch:');
        const claimed = [...this.rows.values()].some(
          (row) =>
            isStitch &&
            !row.isDeleted &&
            row.generationSource?.startsWith('video-stitch:') &&
            row.organizationId === input.organizationId &&
            row.sourceActionId === input.sourceActionId,
        );
        if (claimed) {
          throw Object.assign(new Error('Unique constraint failed'), {
            code: 'P2002',
          });
        }
        this.sequence += 1;
        const id = `output-${this.sequence}`;
        this.rows.set(id, {
          brandId: input.brandId,
          category: String(input.category),
          generationError: null,
          generationSource: input.generationSource ?? null,
          generationStage: null,
          id,
          isDeleted: false,
          mergeSettings: input.mergeSettings ?? null,
          metadataId: `metadata-${this.sequence}`,
          organizationId: input.organizationId,
          parentId: input.parentId ?? null,
          providerData: input.providerData,
          s3Key: null,
          sourceActionId: input.sourceActionId ?? null,
          sources: [...new Set(input.sourceIds ?? [])],
          status: String(input.status),
          transformations: (input.transformations ?? []).map(String),
          updatedAt: new Date(),
          userId: input.userId,
          workflowExecutionId: input.workflowExecutionId ?? null,
        });
        return {
          ingredientData: { id },
          metadataData: { id: `metadata-${this.sequence}` },
        };
      },
    };
  }

  private queue() {
    return {
      findJobStatus: async (jobId: string) => {
        this.statusReads.set(jobId, (this.statusReads.get(jobId) ?? 0) + 1);
        const failure = this.failStatusFor.get(jobId);
        if (failure) throw failure;
        return this.knownJobs.has(jobId) ? this.status(jobId) : null;
      },
      getJobStatus: async (jobId: string) => {
        this.statusReads.set(jobId, (this.statusReads.get(jobId) ?? 0) + 1);
        const failure = this.failStatusFor.get(jobId);
        if (failure) throw failure;
        if (!this.knownJobs.has(jobId)) {
          throw new Error('Request failed with status code 404');
        }
        return this.status(jobId);
      },
      processVideo: async (job: IFileProcessingJob) => {
        this.queued.push(job);
        const jobId = job.id ?? `${job.type}-${this.queued.length}`;
        this.knownJobs.add(jobId);
        if (job.type === 'add-captions') {
          this.completeJob(jobId, `ingredients/videos/${job.ingredientId}`);
          // The captioned file differs in size from the merge it replaced.
          this.jobResults.set(jobId, {
            ...this.jobResults.get(jobId),
            size: 4096,
          });
        }
        return { jobId };
      },
      // Polls like the real queue client, so a spec can finish the job after
      // the caller started waiting.
      waitForJob: async (jobId: string) => {
        for (let attempt = 0; attempt < 100; attempt += 1) {
          if (!this.knownJobs.has(jobId) && !this.failWaitFor.has(jobId)) {
            throw new Error('Request failed with status code 404');
          }
          const failure = this.failWaitFor.get(jobId);
          if (failure) throw failure;
          const result = this.jobResults.get(jobId);
          if (result) return result;
          await new Promise((resolve) => setTimeout(resolve, 1));
        }
        throw new Error('Job timeout');
      },
    };
  }

  private activityRecorder() {
    return {
      record: async (input: Record<string, unknown>) => {
        this.record('activity.record', input);
        return { id: input.id };
      },
      update: async (ref: Record<string, unknown>, input: unknown) => {
        this.record('activity.update', ref, input);
        return null;
      },
    };
  }

  private publisher() {
    return {
      publishBackgroundTaskUpdate: async (payload: unknown) =>
        this.record('background', payload),
      publishMediaFailed: async (...args: unknown[]) =>
        this.record('media.failed', ...args),
      publishVideoComplete: async (...args: unknown[]) => {
        this.record('video.complete', ...args);
        if (this.isCompletionEventFailing) {
          throw new Error('Redis publish failed');
        }
      },
    };
  }

  private captions() {
    return {
      create: async (input: unknown) => {
        this.record('caption.create', input);
        return { id: 'caption-1' };
      },
      patch: async (id: string, input: unknown) =>
        this.record('caption.patch', id, input),
    };
  }

  private whisper() {
    return {
      generateCaptions: async (id: string, source?: unknown) => {
        this.record('whisper', id, source);
        // Transcription takes long enough for a concurrent completer to race.
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (this.isTranscriptionFailing) {
          throw new Error('No speech detected');
        }
        return 'caption content';
      },
    };
  }

  private assetGate() {
    return {
      markFirstAssetGenerated: async (organizationId: string) =>
        this.record('asset-gate', organizationId),
    };
  }

  private logger() {
    return {
      debug: (...args: unknown[]) => this.record('log.debug', ...args),
      error: (...args: unknown[]) => this.record('log.error', ...args),
      log: (...args: unknown[]) => this.record('log.info', ...args),
      warn: (...args: unknown[]) => this.record('log.warn', ...args),
    };
  }
}
