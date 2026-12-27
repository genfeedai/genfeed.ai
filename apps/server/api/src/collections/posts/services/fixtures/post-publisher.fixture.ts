import { randomUUID } from 'node:crypto';
import { silentLogger } from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import type { openPostGenerationWorld } from '@api/collections/posts/services/fixtures/post-generation.world.fixture';
import {
  SCHEDULED_POST_ACTION_IDS,
  type ScheduledPostWorkflowInput,
} from '@api/collections/posts/services/scheduled-post-workflow-definition';
import { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import { TargetExecutionState } from '@genfeedai/contracts';
import { ScheduledPostDeliveryService } from '@workers/services/scheduled-post-delivery.service';
import { ScheduledPostDiscoveryService } from '@workers/services/scheduled-post-discovery.service';
import { ScheduledPostExecutionGuardService } from '@workers/services/scheduled-post-execution-guard.service';
import { ScheduledPostFailureService } from '@workers/services/scheduled-post-failure.service';
import { ScheduledPostPublishFollowUps } from '@workers/services/scheduled-post-publish-follow-ups';
import { ScheduledPostWorkflowService } from '@workers/services/scheduled-post-workflow.service';
import { ScheduledPostXBilling } from '@workers/services/scheduled-post-x-billing';
import { SchedulerPublishStateService } from '@workers/services/scheduler-publish-state.service';

type Action = (request: unknown) => Promise<unknown>;

/** A collaborator whose every method answers nothing. */
const ignored = () =>
  new Proxy({}, { get: () => async () => undefined }) as never;

/**
 * The real publish workflow steps over a world's database, in the order the
 * workflow runs them. Channel readiness, quota and X credits always allow the
 * post, so only the publisher's own rules can stop it. `sent` holds what the
 * stand-in platform received.
 */
export function openPostPublisher(
  world: ReturnType<typeof openPostGenerationWorld>,
) {
  const { db, organizationId, posts, prisma, recorder, references, userId } =
    world;
  const database = prisma as never;
  const sent: string[] = [];
  const hooks: {
    /** Runs while the platform has the post and has not answered yet. */
    duringSend?: () => Promise<unknown>;
    /** The platform can tell whether it has a post, and it has none. */
    isAbsenceKnown?: boolean;
  } = {};
  const actions = new Map<string, Action>();
  const runner = {
    registerAction: (id: string, action: Action) => actions.set(id, action),
    registerWorkflow: () => undefined,
    terminalFailures: { register: () => undefined },
  } as never;
  const state = new SchedulerPublishStateService(
    database,
    silentLogger,
    new PostLifecycleService(prisma, silentLogger),
  );
  const failures = new ScheduledPostFailureService(
    silentLogger,
    recorder,
    state,
  );
  const billing = new ScheduledPostXBilling(
    silentLogger,
    { check: async () => null } as never,
    { deductCreditsFromOrganization: async () => undefined } as never,
    database,
    { get: () => 'https://app.test' } as never,
  );
  const delivery = new ScheduledPostDeliveryService(
    silentLogger,
    failures,
    {
      findOne: ({ id }: { id: string }) =>
        db.credential.findFirst({ where: { id, organizationId } }),
    } as never,
    {
      findOne: ({ id }: { id: string }) =>
        db.organization.findFirst({ where: { id } }),
    } as never,
    { checkQuota: async () => ({ allowed: true }) } as never,
    {
      getPublisher: (platform: string) => ({
        ...(hooks.isAbsenceKnown && { verifyPublished: async () => null }),
        publish: async ({ post }: { post: { description: string } }) => {
          sent.push(post.description);
          await hooks.duringSend?.();
          return {
            executionState: TargetExecutionState.PUBLISHED,
            externalId: randomUUID(),
            platform,
            success: true,
            url: 'https://platform.test/post',
          };
        },
      }),
    } as never,
    runner,
    new ScheduledPostPublishFollowUps(
      silentLogger,
      database,
      failures,
      ignored(),
      ignored(),
      billing,
    ),
    state,
    billing,
    {
      resolveForCredentials: async () =>
        new Map([[world.credentialId, { canSchedule: true, diagnostics: [] }]]),
    } as never,
    database,
    ignored(),
    ignored(),
    { recover: async (_post: unknown, cause: unknown) => ({ cause }) } as never,
  );
  delivery.onModuleInit();
  new ScheduledPostWorkflowService(
    recorder,
    delivery,
    new ScheduledPostDiscoveryService(posts),
    ignored(),
    new ScheduledPostExecutionGuardService(references, ignored()),
    silentLogger,
    failures,
    world.approvals,
    database,
    ignored(),
    runner,
  ).onModuleInit();

  /** Delivery links the post to its execution; the workflow rows stay out. */
  async function createExecution(): Promise<string> {
    const id = randomUUID();
    await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
      await tx.workflowExecution.create({
        data: {
          id,
          organizationId,
          userId,
          workflowId: 'publish',
          workflowVersionId: 'publish',
        },
      });
    });
    return id;
  }

  async function run(request: ScheduledPostWorkflowInput) {
    const executionId = await createExecution();
    const step = async (id: string, input: Record<string, unknown>) => {
      const action = actions.get(id);
      if (!action) throw new Error(`No publish step ${id}`);
      return action({ input, provenance: { executionId } });
    };
    const { CLAIM, DELIVER, FAIL, FINALIZE } = SCHEDULED_POST_ACTION_IDS;
    try {
      const claim = await step(CLAIM, { request });
      const result = await step(DELIVER, { claim, request });
      return await step(FINALIZE, { claim, delivery: result, request });
    } catch (error: unknown) {
      const workflowError =
        error instanceof Error ? error.message : String(error);
      return step(FAIL, { request, workflowError });
    }
  }

  return { hooks, run, sent };
}
