import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { ContentPlanItemsService } from '@api/collections/content-plan-items/services/content-plan-items.service';
import { ContentPlansService } from '@api/collections/content-plans/services/content-plans.service';
import {
  createPostGroupsWorld,
  MEMBER,
  ORG,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { ReviewablePostsService } from '@api/collections/posts/services/reviewable-posts.service';
import { BUILT_IN_SKILL_CATALOG } from '@api/collections/skills/constants/skill-validation.constant';
import {
  createSystemWorkflowRuntime,
  SYSTEM_WORKFLOW_TABLES,
} from '@api/collections/workflows/fixtures/system-workflow-runtime.fixture';
import { AUTOMATION_WORKFLOW_IDS } from '@api/collections/workflows/services/automation-workflow-definitions';
import { ContentProductionWorkflowService } from '@api/collections/workflows/services/content-production-workflow.service';
import { SystemWorkflowDefinitionRegistrarService } from '@api/collections/workflows/services/system-workflow-definition-registrar.service';
import { WorkflowAutomationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-automation-executor-registrar.service';
import { ContentEngineController } from '@api/services/content-engine/content-engine.controller';
import { ContentExecutionService } from '@api/services/content-engine/content-execution.service';
import { ContentPlannerService } from '@api/services/content-engine/content-planner.service';
import { ContentOrchestrationService } from '@api/services/content-orchestration/content-orchestration.service';
import type {
  PipelineStep,
  StepExecutionContext,
  StepResult,
} from '@api/services/content-orchestration/pipeline.interfaces';
import type {
  GeneratedContent,
  SkillRunContext,
} from '@api/services/skill-executor/interfaces/skill-executor.interfaces';
import { SkillWorkflowService } from '@api/services/skill-executor/skill-executor.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import { ActivitySource, ContentPlanItemType } from '@genfeedai/contracts';
import type { ContentPlanGeneration } from '@genfeedai/contracts/api-types/contracts';
import type { WorkflowEngine } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ModuleRef } from '@nestjs/core';
import type { Request } from 'express';

export const BRAND = 'brand-1';
export const OTHER_BRAND = 'brand-2';
export const OTHER_ORG = 'org-2';
/** What a written post and a media step cost in these specs. */
export const POST_CREDITS = 8;
export const MEDIA_CREDITS = 5;

export const REQUEST = {
  headers: {},
  url: '/brands/brand-1/content',
} as unknown as Request;
export const caller = (organizationId: string = ORG): AuthenticatedUser =>
  ({
    id: 'session-1',
    organizationId,
    userId: MEMBER,
  }) as unknown as AuthenticatedUser;

type PlannedItem = ContentPlanGeneration['items'][number];

/** An item the model plans for the writing skill. */
export const writing = (
  topic: string,
  columns: Partial<PlannedItem> = {},
): PlannedItem => ({
  platforms: ['twitter'],
  prompt: `Write about ${topic}`,
  topic,
  type: ContentPlanItemType.SKILL,
  ...columns,
});
/** An item the model plans as one generated picture. */
export const picture = (
  topic: string,
  columns: Partial<PlannedItem> = {},
): PlannedItem => ({
  pipelineSteps: [
    {
      aspectRatio: '1:1',
      model: 'fal',
      prompt: `A picture of ${topic}`,
      type: 'text-to-image',
    },
  ],
  platforms: ['instagram'],
  prompt: `Show ${topic}`,
  topic,
  type: ContentPlanItemType.MEDIA_PIPELINE,
  ...columns,
});

/** Skills and generated media are charged like this by their providers' callers. */
const work = (
  context: Pick<
    StepExecutionContext,
    'organizationId' | 'userId' | 'workloadId'
  >,
  credits: number,
) => ({
  credits,
  description: 'Generated content',
  organizationId: context.organizationId,
  source: ActivitySource.POST,
  userId: context.userId,
  workloadId: context.workloadId,
  workloadType: 'content',
});

/**
 * One brand and its content plans. The controller, the planner, the plans and
 * their items, the workflows that run them, the skill and media runs inside
 * them, the posts they save and the charge of each step are the real ones on
 * in-memory tables. The models that plan, write and draw are fakes, as are the
 * wallet, the brand's voice and the media storage.
 */
export function createContentEngineWorld({ balance = 100 } = {}) {
  const tables = createPostGroupsWorld({
    ...SYSTEM_WORKFLOW_TABLES,
    defaults: {
      contentPlan: { config: {}, executedCount: 0 },
      contentPlanItem: { data: {}, scheduledAt: null, status: 'pending' },
    },
    unique: {
      ...SYSTEM_WORKFLOW_TABLES.unique,
      post: ['organizationId', 'targetIdempotencyKey'],
    },
  });
  const { prisma, row, rows, seed } = tables;
  const logger = createMockLogger();
  const runtime = createSystemWorkflowRuntime(prisma, { insert: seed, rows });
  tables.world.onRawQuery = runtime.answerSql;
  const ledger = createStepChargeLedger({ balance });
  const locks = new Set<string>();
  const written: { params: Row; skill: string; voice: string }[] = [];
  const drawn: { from?: string; prompt?: string; step: PipelineStep }[] = [];
  const providers = {
    /** The model that draws, films and speaks; throw to make it fail. */
    draw: async (_step: PipelineStep): Promise<StepResult> => ({
      contentType: 'image/png',
      url: `https://cdn.example.com/${drawn.length}.png`,
    }),
    /** The model that plans; it answers with these items. */
    plan: [] as PlannedItem[],
    /** The brand's voice, or nothing when it has none. */
    voice: { tone: 'warm' } as { tone: string } | null,
    /** The model that writes; throw to make it fail. */
    write: async (params: Row): Promise<Partial<GeneratedContent>> => ({
      content: `Post about ${params.topic}`,
    }),
  };
  const unused = <Service>(): Service => ({}) as unknown as Service;

  const brands = {
    findForOrganization: async (organizationId: string) =>
      rows('brand').filter((brand) => brand.organizationId === organizationId),
    findOne: async ({ id, organizationId }: Row) =>
      rows('brand').find(
        (brand) => brand.id === id && brand.organizationId === organizationId,
      ) ?? null,
    resolveBrandKitAssets: async () => ({ references: [] }),
  };
  const skill = (slug: string) => ({
    execute: (context: SkillRunContext, params: Row) =>
      ledger.workCharge.run(work(context, POST_CREDITS), async () => {
        written.push({ params, skill: slug, voice: context.brandVoice });
        return {
          confidence: 0.9,
          content: '',
          metadata: {},
          platforms: context.platforms,
          skillSlug: slug,
          type: 'text',
          ...(await providers.write(params)),
        };
      }),
  });
  const skills = new SkillWorkflowService(
    {
      assertBrandSkillEnabled: async () => undefined,
      getSkillById: async (_organizationId: string, slug: string) => {
        const known = BUILT_IN_SKILL_CATALOG.find((one) => one.slug === slug);
        return known && { ...known, isEnabled: true, status: 'published' };
      },
    } as unknown as ConstructorParameters<typeof SkillWorkflowService>[0],
    runtime.runner,
    skill('content-geo-optimizer') as unknown as ConstructorParameters<
      typeof SkillWorkflowService
    >[2],
    skill('content-writing') as unknown as ConstructorParameters<
      typeof SkillWorkflowService
    >[3],
    skill('image-generation') as unknown as ConstructorParameters<
      typeof SkillWorkflowService
    >[4],
    skill('trend-discovery') as unknown as ConstructorParameters<
      typeof SkillWorkflowService
    >[5],
    skill('trend-remix') as unknown as ConstructorParameters<
      typeof SkillWorkflowService
    >[6],
  );
  const orchestration = new ContentOrchestrationService(
    logger,
    brands as unknown as ConstructorParameters<
      typeof ContentOrchestrationService
    >[1],
    {
      resolveCharacterReferences: async () => ({ personaId: null }),
    } as unknown as ConstructorParameters<
      typeof ContentOrchestrationService
    >[2],
    unused(),
    {
      createMediaDocumentsInternal: async () => ({
        ingredientData: seed('ingredient', { organizationId: ORG }),
        metadataData: seed('metadata', {}),
      }),
    } as unknown as ConstructorParameters<
      typeof ContentOrchestrationService
    >[4],
    { uploadToS3: async () => ({}) } as unknown as ConstructorParameters<
      typeof ContentOrchestrationService
    >[5],
    { patch: async () => ({}) } as unknown as ConstructorParameters<
      typeof ContentOrchestrationService
    >[6],
    { patch: async () => ({}) } as unknown as ConstructorParameters<
      typeof ContentOrchestrationService
    >[7],
    {
      execute: (step: PipelineStep, context: StepExecutionContext) =>
        ledger.workCharge.run(work(context, MEDIA_CREDITS), () => {
          drawn.push({
            from: context.previousResult?.url,
            prompt: context.globalPrompt,
            step,
          });
          return providers.draw(step);
        }),
    } as unknown as ConstructorParameters<
      typeof ContentOrchestrationService
    >[8],
    runtime.runner,
  );
  skills.onModuleInit();
  orchestration.onModuleInit();

  const plans = new ContentPlansService(prisma, logger);
  const items = new ContentPlanItemsService(prisma, logger);
  const planner = new ContentPlannerService(
    plans,
    items,
    brands as unknown as ConstructorParameters<typeof ContentPlannerService>[2],
    {
      completeStructured: async () => ({
        items: providers.plan,
        name: 'Planned week',
      }),
    } as unknown as ConstructorParameters<typeof ContentPlannerService>[3],
    logger,
    {
      build: async () => ({
        dataset: { importedPosts: 0, totalPosts: 0 },
        isColdStart: true,
        section: '',
      }),
    } as unknown as ConstructorParameters<typeof ContentPlannerService>[5],
  );
  const posts = new PostsService(prisma, logger, {
    completeMissions: async () => [],
  } as unknown as ConstructorParameters<typeof PostsService>[2]);
  const brandAccess = new BrandAccessService(prisma);
  const execution = new ContentExecutionService(
    plans,
    items,
    new ReviewablePostsService(prisma, posts, {
      recordPostRemixLineage: async () => undefined,
    } as unknown as ConstructorParameters<typeof ReviewablePostsService>[2]),
    skills,
    orchestration,
    {
      // Only somebody who may open the brand gets its voice, as in the app.
      assembleContext: async ({
        brandId,
        organizationId,
        userId = '',
      }: {
        brandId: string;
        organizationId: string;
        userId?: string;
      }) => {
        await brandAccess.assert({ organizationId, userId }, brandId);
        return (
          providers.voice && {
            brandId,
            brandName: 'Acme',
            layersUsed: ['brandIdentity'],
            voice: providers.voice,
          }
        );
      },
    } as unknown as ConstructorParameters<typeof ContentExecutionService>[5],
    logger,
  );
  const production = new ContentProductionWorkflowService(
    brands as unknown as ConstructorParameters<
      typeof ContentProductionWorkflowService
    >[0],
    planner,
    execution,
    prisma,
    {
      acquireLock: async (key: string) => {
        if (locks.has(key)) return false;
        locks.add(key);
        return true;
      },
      releaseLock: async (key: string) => locks.delete(key),
    } as unknown as ConstructorParameters<
      typeof ContentProductionWorkflowService
    >[4],
    unused(),
    {
      getOrganizationCreditsBalance: async () => ledger.balance(),
    } as unknown as ConstructorParameters<
      typeof ContentProductionWorkflowService
    >[6],
    logger,
  );
  new WorkflowAutomationExecutorRegistrarService(
    undefined,
    undefined,
    undefined,
    production,
  ).register(runtime.adapter as unknown as WorkflowEngine);
  new SystemWorkflowDefinitionRegistrarService(runtime.runner).onModuleInit();

  const controller = new ContentEngineController(
    planner,
    plans,
    items,
    unused(),
    unused(),
    { get: () => runtime.runner } as unknown as ModuleRef,
  );

  seed('organizationSetting', { organizationId: ORG });
  Object.assign(row('brand', BRAND), {
    agentConfig: {
      autoPublish: { enabled: true },
      strategy: { contentTypes: ['post'], platforms: ['twitter'] },
    },
    isActive: true,
    userId: MEMBER,
  });

  return {
    ...tables,
    controller,
    drawn,
    execution,
    items,
    ledger,
    planner,
    plans,
    providers,
    runner: runtime.runner,
    written,
    /** A member runs one item of a plan. */
    runItem: async (itemId: string): Promise<Row> =>
      controller.executeItem(
        caller(),
        BRAND,
        String(row('contentPlanItem', itemId).planId),
        itemId,
      ),
    /** The 30-minute sweep that plans and produces for opted-in brands. */
    produce: async (): Promise<Row> => {
      const { result } = await runtime.runner.runWorkflow<Row>({
        actionType: AUTOMATION_WORKFLOW_IDS.CONTENT_ENGINE,
        canonicalId: AUTOMATION_WORKFLOW_IDS.CONTENT_ENGINE,
        organizationId: ORG,
        source: 'schedule',
        userId: MEMBER,
      });
      return result;
    },
  };
}
