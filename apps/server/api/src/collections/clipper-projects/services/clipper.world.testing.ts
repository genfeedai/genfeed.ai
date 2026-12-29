import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandsService } from '@api/collections/brands/services/brands.service';
import { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import { ClipperAnalysisWorkflowQueueService } from '@api/collections/clipper-projects/services/clipper-analysis-workflow-queue.service';
import { ClipperContinuityWorkflowService } from '@api/collections/clipper-projects/services/clipper-continuity-workflow.service';
import { ClipperFactoryWorkflowQueueService } from '@api/collections/clipper-projects/services/clipper-factory-workflow-queue.service';
import { ClipperGenerationRequestService } from '@api/collections/clipper-projects/services/clipper-generation-request.service';
import { ClipperIdentityResolutionService } from '@api/collections/clipper-projects/services/clipper-identity-resolution.service';
import { ClipperProjectIngestionService } from '@api/collections/clipper-projects/services/clipper-project-ingestion.service';
import { ClipperYoutubeOwnershipService } from '@api/collections/clipper-projects/services/clipper-youtube-ownership.service';
import { ClipperResultsService } from '@api/collections/clipper-results/clipper-results.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import type {
  SystemWorkflowActionExecutor,
  SystemWorkflowRunnerService,
  SystemWorkflowTerminalFailureHandler,
} from '@api/collections/workflows/system-workflow-runner.service';
import type { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { HeyGenIdentityService } from '@api/services/integrations/heygen/services/heygen-identity.service';
import type { YoutubeMetadataService } from '@api/services/integrations/youtube/services/modules/youtube-metadata.service';
import { PresignedUploadService } from '@api/services/uploads/presigned-upload.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { HttpService } from '@nestjs/axios';
import type { ModuleRef } from '@nestjs/core';
import { of, throwError } from 'rxjs';

export const ORG = 'corganization01';
export const OTHER_ORG = 'corganization02';
export const USER = 'cuserowner001';

/** One job handed to the workflow queue. */
type QueuedWorkflow = {
  canonicalId: string;
  inputValues: Record<string, unknown>;
  jobId: string;
  options: unknown;
  organizationId: string;
  userId?: string;
};

const TABLES = {
  defaults: {
    clipperProject: {
      brandId: null,
      config: {},
      continuityQaStatus: 'not-required',
      continuityWorkflowExecutionId: null,
      error: null,
      failedClipCount: 0,
      pendingClipCount: 0,
      progress: 0,
      readiness: {},
      readyClipCount: 0,
      status: 'pending',
      terminalAt: null,
      userId: USER,
      workflowExecutionId: null,
    },
    clipperResult: {
      data: {},
      ingredientId: null,
      status: 'completed',
      userId: USER,
      viralityScore: 0,
    },
    ingredient: {
      brandId: null,
      metadataId: null,
      mimeType: null,
      providerData: null,
      reviewStatus: null,
      s3Key: null,
    },
  },
  relations: {
    ingredient: {
      metadata: { from: 'metadataId', table: 'metadata', to: 'id' },
    },
    workflowExecution: {
      nodeResults: {
        from: 'id',
        isMany: true,
        table: 'workflowExecutionNodeResult',
        to: 'executionId',
      },
    },
  },
} as const;

/**
 * The fake has no SQL engine. The continuity report is the one raw statement
 * here, so its columns and row filter are applied as the statement words them.
 */
function writeContinuityReport(
  rows: Row[],
  strings: readonly string[],
  [report, status, projectId, organizationId]: readonly unknown[],
): number {
  const statement = strings.join('?');
  const matched = rows.filter(
    (row) =>
      row.id === projectId &&
      (!statement.includes('"organizationId" =') ||
        row.organizationId === organizationId) &&
      (!statement.includes('"isDeleted" = false') || row.isDeleted !== true),
  );
  for (const row of matched) {
    row.config = {
      ...(row.config as Row),
      continuityQa: JSON.parse(String(report)),
    };
    if (statement.includes('"continuityQaStatus" =')) {
      row.continuityQaStatus = status;
    }
  }
  return matched.length;
}

/**
 * Real clip project, clip result and continuity services on in-memory tables.
 * Only the queue, the module switch and the workflow engine are stand-ins.
 */
export function createClipperWorld() {
  const tables = createInMemoryTables(TABLES);
  const statements: string[] = [];
  const hooks = {
    /** Runs before each query; write to a table here to race the service. */
    onQuery: (_statement: string): void => undefined,
  };
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: {
        $executeRaw: async (
          strings: TemplateStringsArray,
          ...values: unknown[]
        ) =>
          writeContinuityReport(
            tables.table('clipperProject'),
            strings,
            values,
          ),
        // Uploaded storage in use.
        $queryRaw: async () => [],
      },
      onQuery: (statement) => {
        statements.push(statement);
        hooks.onQuery(statement);
      },
    }) as object,
  );
  const logger = createMockLogger();

  const queue = {
    jobs: [] as QueuedWorkflow[],
    /** Runs on each job; throw to make the queue refuse it. */
    onAdd: (_job: QueuedWorkflow): void => undefined,
  };
  const workflowQueue = {
    queueSystemWorkflow: async (
      job: Omit<QueuedWorkflow, 'jobId' | 'options'>,
      jobId: string,
      options: unknown,
    ) => {
      const queued = { ...job, jobId, options };
      queue.onAdd(queued);
      queue.jobs.push(queued);
      return jobId;
    },
  } as unknown as WorkflowExecutionQueueService;

  const actions = new Map<string, SystemWorkflowActionExecutor>();
  const terminalFailures = new Map<
    string,
    SystemWorkflowTerminalFailureHandler
  >();
  const workflows: string[] = [];
  const runner = {
    registerAction: (
      actionId: string,
      executor: SystemWorkflowActionExecutor,
    ) => {
      actions.set(actionId, executor);
    },
    registerWorkflow: ({ canonicalId }: { canonicalId: string }) => {
      workflows.push(canonicalId);
    },
    terminalFailures: {
      register: (
        canonicalId: string,
        handler: SystemWorkflowTerminalFailureHandler,
      ) => {
        terminalFailures.set(canonicalId, handler);
      },
    },
  } as unknown as SystemWorkflowRunnerService;

  const modules = {
    /** Answers in turn; once they run out the module is open. */
    answers: [] as boolean[],
  };
  const moduleAccess = {
    canStartWork: async (organizationId: string, moduleId: string) =>
      organizationId === ORG && moduleId === 'clipper'
        ? (modules.answers.shift() ?? true)
        : false,
  } as unknown as OrganizationModuleAccessService;

  const results = new ClipperResultsService(prisma, logger);
  const continuity = new ClipperContinuityWorkflowService(
    logger,
    prisma,
    results,
    workflowQueue,
    runner,
    moduleAccess,
  );
  const projects = new ClipperProjectsService(
    prisma,
    logger,
    results,
    continuity,
  );

  const stored = (table: string, id: string): Row => {
    const row = tables.table(table).find((candidate) => candidate.id === id);
    if (!row) throw new Error(`No ${table} ${id}`);
    return row;
  };

  return {
    actions,
    addClip: (id: string, values: Row = {}) =>
      tables.insert('clipperResult', {
        id,
        organizationId: ORG,
        projectId: 'project-1',
        ...values,
      }),
    addProject: (id = 'project-1', values: Row = {}) =>
      tables.insert('clipperProject', {
        id,
        organizationId: ORG,
        ...values,
      }),
    clip: (id: string) => stored('clipperResult', id),
    continuity,
    hooks,
    logger,
    modules,
    prisma,
    project: (id = 'project-1') => stored('clipperProject', id),
    projects,
    queue,
    results,
    /** Runs a registered action the way the engine does, as one member. */
    run: (
      actionId: string,
      input: Record<string, unknown>,
      actor: { organizationId?: string; userId?: string } = {},
    ) => {
      const action = actions.get(actionId);
      if (!action) throw new Error(`No action ${actionId}`);
      return action({
        context: {
          executionId: 'execution-1',
          nodeId: actionId,
          organizationId: actor.organizationId ?? ORG,
          runId: 'execution-1',
          userId: actor.userId ?? USER,
          workflowId: 'workflow-1',
        },
        input,
        provenance: {
          executionId: 'execution-1',
          workflowId: 'workflow-1',
          workflowLabel: 'Clips',
        },
      } as unknown as Parameters<SystemWorkflowActionExecutor>[0]);
    },
    runner,
    statements,
    stored,
    tables,
    terminalFailures,
    workflowQueue,
    workflows,
  };
}

export const BRAND = 'cbrandfirst001';
export const FOREIGN_BRAND = 'cbrandforeign1';
export const VIDEO_ID = 'dQw4w9WgXcQ';
export const YOUTUBE_URL = `https://youtu.be/${VIDEO_ID}`;
export const WATCH_URL = `https://www.youtube.com/watch?v=${VIDEO_ID}`;

export const ingestionUser = (values: Partial<AuthenticatedUser> = {}) =>
  ({
    id: 'clegacyuser01',
    organizationId: ORG,
    userId: USER,
    ...values,
  }) as AuthenticatedUser;

/** The real ingestion service with its real upload, identity and queue services. */
export function createClipperIngestionWorld() {
  const world = createClipperWorld();
  const brandConfig = {
    heygenAvatarId: 'avatar-brand',
    heygenVoiceId: 'voice-brand',
  };
  world.tables.insert('brand', {
    agentConfig: brandConfig,
    id: BRAND,
    organizationId: ORG,
  });
  world.tables.insert('brand', {
    agentConfig: brandConfig,
    id: FOREIGN_BRAND,
    organizationId: OTHER_ORG,
  });
  world.tables.insert('credential', {
    brandId: BRAND,
    externalId: 'channel-own',
    isConnected: true,
    organizationId: ORG,
    platform: 'YOUTUBE',
  });

  const youtube = {
    ownerChannel: 'channel-own',
    title: undefined as string | undefined,
    titleRequests: [] as unknown[],
  };
  /** The object store: what was signed, and what it holds under a key. */
  const storage = {
    deleted: [] as string[],
    grants: [] as Row[],
    isPublicUrlIssued: true,
    probe: (): Row => ({
      duration: 600,
      hasAudio: true,
      height: 1080,
      size: 4_000_000,
      width: 1920,
    }),
  };
  const references: Row[] = [];

  const config = asConfigService({
    cdnUrl: 'https://cdn.test',
    get: () => undefined,
    isAuthorizedMediaDeliveryEnabled: false,
  });
  const moduleRef = {
    get: (token: unknown) => {
      if (token === IngredientsService) return ingredients;
      if (token === MetadataService) return metadata;
      return {};
    },
  } as unknown as ModuleRef;
  const ingredients = new IngredientsService(
    world.prisma,
    world.logger,
    moduleRef,
  );
  const metadata = new MetadataService(world.prisma, world.logger);
  const uploads = new PresignedUploadService(
    {
      deleteStoredObject: async (key: string) => {
        storage.deleted.push(key);
      },
      getPresignedDownloadUrlForObjectKey: async (key: string) =>
        `https://storage.test/${key}`,
      getPresignedUploadUrl: async (
        key: string,
        folder: string,
        contentType: string,
        maxBytes: number,
        sizeBytes: number,
      ) => {
        const s3Key = `ingredients/${folder}/${key}`;
        storage.grants.push({ contentType, maxBytes, s3Key, sizeBytes });
        return {
          publicUrl: storage.isPublicUrlIssued
            ? `https://cdn.test/${s3Key}`
            : '',
          s3Key,
          uploadUrl: `https://uploads.test/${s3Key}`,
        };
      },
      uploadToExistingObject: async () => storage.probe(),
    } as unknown as FilesClientService,
    new SharedService(moduleRef),
    ingredients,
    metadata,
    world.logger,
    config,
  );
  const identities = new ClipperIdentityResolutionService(
    world.prisma,
    new HeyGenIdentityService({} as unknown as HeyGenService),
  );
  const service = new ClipperProjectIngestionService(
    world.projects,
    new ClipperFactoryWorkflowQueueService(world.workflowQueue),
    new ClipperAnalysisWorkflowQueueService(world.workflowQueue),
    new ClipperGenerationRequestService(world.projects, identities, {
      resolveBrandKitAssets: async (
        brandId: string,
        organizationId: string,
      ) => ({
        references:
          brandId === BRAND && organizationId === ORG ? references : [],
      }),
    } as unknown as BrandsService),
    identities,
    ingredients,
    uploads,
    {
      get: (url: string, options: unknown) => {
        youtube.titleRequests.push([url, options]);
        return youtube.title === undefined
          ? throwError(() => new Error('metadata unavailable'))
          : of({ data: { title: youtube.title } });
      },
    } as unknown as HttpService,
    config,
    new ClipperYoutubeOwnershipService(world.prisma, {
      getVideoMetadata: async () => ({ channelId: youtube.ownerChannel }),
      isApiKeyConfigured: () => true,
    } as unknown as YoutubeMetadataService),
  );

  const projects = () => world.tables.table('clipperProject');
  const only = () => {
    const [project, ...others] = projects();
    if (!project || others.length > 0) throw new Error('Expected one project');
    return project;
  };
  const configOf = () => only().config as Row;
  const sourceOf = () => configOf().source as Row;
  const jobs = () =>
    world.queue.jobs.map(({ canonicalId, inputValues }) => ({
      canonicalId,
      job: inputValues.job as Row,
    }));
  const refuseQueue = () => {
    world.queue.onAdd = () => {
      throw new Error('Queue unavailable');
    };
  };
  const prepare = (values: Row = {}, as = ingestionUser()) =>
    service.prepareUpload(as, {
      contentType: 'video/mp4',
      filename: 'podcast.mp4',
      flow: 'review',
      sizeBytes: 4_000_000,
      ...values,
    });
  const finalize = (ingredientId: string, as = ingestionUser()) =>
    service.finalizeUpload(as, String(projects()[0]?.id), ingredientId);
  const upload = async (values: Row = {}) => {
    const prepared = await prepare(values);
    return () => finalize(prepared.ingredientId);
  };
  /** A project whose source job failed, as the workflow leaves it. */
  const failedSource = (values: Row = {}, settings: Row = {}) =>
    world.addProject('project-1', {
      config: {
        settings: { flow: 'review', maxClips: 6, ...settings },
        source: {
          fingerprint: 'sha256:test',
          flow: 'review',
          jobId: 'clipper-analysis-project-1',
          kind: 'youtube',
          maxRetries: 3,
          retryCount: 0,
          schemaVersion: 1,
          status: 'failed',
          updatedAt: '2026-08-26T12:00:00.000Z',
          ...values,
        },
        sourceVideoUrl: YOUTUBE_URL,
      },
      status: 'failed',
    });

  return {
    ...world,
    configOf,
    failedSource,
    finalize,
    jobs,
    only,
    prepare,
    projects,
    references,
    refuseQueue,
    service,
    sourceOf,
    storage,
    upload,
    youtube,
  };
}
