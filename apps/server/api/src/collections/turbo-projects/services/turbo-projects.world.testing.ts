import { createCreditsWorld } from '@api/collections/credits/services/credits.world.testing';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { TurboIdeasBriefService } from '@api/collections/turbo-projects/services/turbo-ideas-brief.service';
import { TurboProjectCreditsService } from '@api/collections/turbo-projects/services/turbo-project-credits.service';
import { TurboProjectIdeaDispatchService } from '@api/collections/turbo-projects/services/turbo-project-idea-dispatch.service';
import { TurboProjectIdeaGenerationService } from '@api/collections/turbo-projects/services/turbo-project-idea-generation.service';
import { TurboProjectQuoteService } from '@api/collections/turbo-projects/services/turbo-project-quote.service';
import { TurboProjectReconcileService } from '@api/collections/turbo-projects/services/turbo-project-reconcile.service';
import { TurboProjectSchedulingService } from '@api/collections/turbo-projects/services/turbo-project-scheduling.service';
import { TurboProjectsService } from '@api/collections/turbo-projects/services/turbo-projects.service';
import type { BatchWorkflowExecutionService } from '@api/collections/workflows/services/batch-workflow-execution.service';
import type { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import {
  BRAND,
  createTurboRunWorld,
  LATER,
  MEMBER,
  ORG,
} from '@api/services/turbo-run/turbo-run.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  IngredientCategory,
  ReviewDecision,
  TurboProjectItemStatus,
  TurboProjectKind,
  TurboProjectStatus,
  TurboProjectStep,
} from '@genfeedai/contracts';
import type {
  ITurboProjectScope,
  TurboIdea,
} from '@genfeedai/contracts/interfaces';

export const SCOPE: ITurboProjectScope = {
  organizationId: ORG,
  userId: MEMBER,
};

/** The collaborators of a constructor that the fakes below stand in for. */
type Fake<
  T extends abstract new (
    ...args: never[]
  ) => unknown,
  N extends number,
> = ConstructorParameters<T>[N];

/**
 * The Turbo project services on the turbo run world: a real review inbox,
 * real posts and approvals, and a real credit wallet. The workflow engine,
 * the job queue, the model prices and the idea writer are fakes that record.
 */
export function createTurboProjectsWorld() {
  const runs = createTurboRunWorld({
    defaults: {
      turboProject: {
        quote: null,
        reviewTurboRunId: null,
        revision: 0,
        settings: {},
        workflowId: null,
      },
      turboProjectItem: {
        caption: null,
        dispatch: null,
        dispatchedAt: null,
        error: null,
        idea: null,
        inputCategory: null,
        inputIngredientId: null,
        outputCategory: null,
        outputIngredientId: null,
        postId: null,
        retryCount: 0,
        reviewItemId: null,
        reviewTurboRunId: null,
        scheduledAt: null,
        scheduledTargets: [],
        workflowExecutionId: null,
        workflowItemIndex: null,
      },
    },
    relations: {
      turboProject: {
        items: {
          from: 'id',
          isMany: true,
          table: 'turboProjectItem',
          to: 'projectId',
        },
      },
    },
  });
  const { cache, logger, prisma } = runs;
  const credits = createCreditsWorld();

  const settings = { areIdeasEnabled: true };
  const platformSettings = {
    getFeatureSettings: async () => ({
      flags: { turbo_ideas: settings.areIdeasEnabled },
    }),
  } as unknown as PlatformSettingsService;

  /** Workflow runs the engine started, oldest first. */
  const batches: Row[] = [];
  const engine = {
    /** Set to make the next start fail. */
    startError: null as Error | null,
    /** Runs when a start reaches the engine. */
    onStart: (): void => {},
  };
  const batchExecution = {
    startBatchExecution: async (input: Row) => {
      engine.onStart();
      if (engine.startError) throw engine.startError;
      batches.push(input);
      return `execution-${batches.length}`;
    },
  } as unknown as BatchWorkflowExecutionService;
  const workflows = {
    findOwnedOrThrow: async (id: string, where: Row) => {
      const workflow = await prisma.workflow.findFirst({
        where: scopedWhere(String(where.organizationId), { id }),
      });
      if (!workflow) throw new NotFoundException('Workflow', id);
      return workflow;
    },
  } as unknown as WorkflowsService;

  /** Idea jobs on the queue, oldest first. */
  const jobs: Row[] = [];
  const queue = { error: null as Error | null };
  const dispatcher = new TurboProjectIdeaDispatchService(
    prisma,
    logger,
    new TurboProjectCreditsService(credits.service),
    {} as Fake<typeof TurboProjectIdeaDispatchService, 3>,
    {} as Fake<typeof TurboProjectIdeaDispatchService, 4>,
    {} as Fake<typeof TurboProjectIdeaDispatchService, 5>,
    {} as Fake<typeof TurboProjectIdeaDispatchService, 6>,
    {
      queueSystemWorkflow: async (request: { inputValues: { job: Row } }) => {
        const { error } = queue;
        if (error) throw error;
        jobs.push(request.inputValues.job);
      },
    } as unknown as Fake<typeof TurboProjectIdeaDispatchService, 7>,
    {
      runWithRegisteredWorkflowModule: async (
        _workflow: Row,
        operation: () => Promise<void>,
      ) => operation(),
    } as unknown as Fake<typeof TurboProjectIdeaDispatchService, 8>,
  );
  const reconcile = new TurboProjectReconcileService(
    prisma,
    logger,
    cache,
    runs.runs,
    new TurboProjectCreditsService(credits.service),
    dispatcher,
  );

  /** What one idea costs, by the model the price list picks. */
  const prices = { image: 4, video: 20 };
  /** Set when the organization runs the model on its own provider key. */
  const byok = { isActive: false };
  const quotes = new TurboProjectQuoteService(
    {
      estimate: async ({ category }: { category: string }) => {
        const format = category.toLowerCase() === 'video' ? 'video' : 'image';
        return {
          credits: prices[format],
          isAvailable: true,
          modelKey: `model-${format}`,
        };
      },
    } as unknown as Fake<typeof TurboProjectQuoteService, 0>,
    {
      validateModelForOrg: async () => ({ provider: 'replicate' }),
    } as unknown as Fake<typeof TurboProjectQuoteService, 1>,
    {
      isByokActiveForProvider: async () => byok.isActive,
    } as unknown as Fake<typeof TurboProjectQuoteService, 2>,
    {} as Fake<typeof TurboProjectQuoteService, 3>,
  );
  const ideaGeneration = new TurboProjectIdeaGenerationService(
    prisma,
    logger,
    quotes,
    credits.service,
    dispatcher,
    platformSettings,
  );

  /** What the idea writer was asked, and what it answers. */
  const writer = {
    briefs: [] as Row[],
    ideas: [] as TurboIdea[],
    /** What the brand brief says; empty when it cannot be read. */
    briefText: 'Guardrails: never promise cures.',
    /** Set when the brief fell back to the default packs. */
    isDefaultStyle: false,
    /** Runs while the ideas are being written. */
    onWrite: async (): Promise<void> => {},
  };
  const projects = new TurboProjectsService(
    prisma,
    logger,
    reconcile,
    batchExecution,
    workflows,
    runs.runs,
    ideaGeneration,
    {
      generateTurboIdeas: async (
        brandId: string,
        dto: Row,
        organizationId: string,
        brief: string,
      ) => {
        writer.briefs.push({ brandId, brief, dto, organizationId });
        await writer.onWrite();
        return writer.ideas;
      },
    } as unknown as Fake<typeof TurboProjectsService, 7>,
    platformSettings,
    new TurboIdeasBriefService(
      {
        formatBriefWithinBudget: () => writer.briefText,
        resolveTextBrief: async () => ({
          receipts: writer.isDefaultStyle
            ? { brandOs: 'none', fallback: 'default_packs' }
            : {},
        }),
      } as unknown as Fake<typeof TurboIdeasBriefService, 0>,
      logger,
    ),
  );
  const scheduling = new TurboProjectSchedulingService(
    prisma,
    logger,
    reconcile,
    runs.posts,
    runs.runs,
    runs.locks,
  );

  const project = (overrides: Row = {}) =>
    runs.seed('turboProject', {
      brandId: BRAND,
      id: 'project-1',
      kind: TurboProjectKind.WORKFLOW,
      name: 'Product shots',
      organizationId: ORG,
      status: TurboProjectStatus.DRAFT,
      step: TurboProjectStep.INPUTS,
      userId: MEMBER,
      workflowId: 'workflow-1',
      ...overrides,
    });
  const projectItem = (id: string, overrides: Row = {}) =>
    runs.seed('turboProjectItem', {
      id,
      inputCategory: IngredientCategory.IMAGE,
      inputIngredientId: `input-${id}`,
      organizationId: ORG,
      position: runs.rows('turboProjectItem').length,
      projectId: 'project-1',
      status: TurboProjectItemStatus.PENDING,
      ...overrides,
    });
  /** A generated item in the review inbox, with its draft post. */
  const reviewedItem = (
    id: string,
    decision?: 'approved' | 'rejected',
    overrides: Row = {},
  ) => {
    runs.seedPost(`post-${id}`, {
      credentialId: null,
      description: 'Stored caption',
      reviewDecision: decision ? decision.toUpperCase() : null,
      scheduledDate: new Date(LATER),
    });
    runs.seedRun(`run-${id}`, [
      runs.item(`review-${id}`, {
        postId: `post-${id}`,
        ...(decision ? { reviewDecision: decision as ReviewDecision } : {}),
      }),
    ]);
    return projectItem(id, {
      caption: 'Stored caption',
      outputCategory: IngredientCategory.IMAGE,
      outputIngredientId: `image-post-${id}`,
      postId: `post-${id}`,
      reviewItemId: `review-${id}`,
      reviewTurboRunId: `run-${id}`,
      status:
        decision === 'approved'
          ? TurboProjectItemStatus.APPROVED
          : TurboProjectItemStatus.READY,
      ...overrides,
    });
  };
  runs.seed('workflow', { id: 'workflow-1', organizationId: ORG });

  return {
    ...runs,
    batches,
    byok,
    credits,
    dispatcher,
    engine,
    ideaGeneration,
    jobs,
    prices,
    project,
    projectItem,
    projects,
    queue,
    reconcile,
    reviewedItem,
    scheduling,
    settings,
    writer,
  };
}

export type TurboProjectsWorld = ReturnType<typeof createTurboProjectsWorld>;
