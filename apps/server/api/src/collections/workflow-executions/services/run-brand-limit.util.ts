import { AsyncLocalStorage } from 'node:async_hooks';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { parseWorkflowActor } from '@api/authorization/brand-access/workflow-actor.util';
import { isScheduledFireRequestId } from '@api/collections/scheduled-conversations/utils/scheduled-turn-request-id.util';
import type { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import {
  hasAllBrandAccess,
  readApiKeyAllowedBrandIds,
} from '@genfeedai/contracts/constants';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import {
  type BrandLimit,
  getFullBrandLimit,
  narrowestLimit,
  runAcrossBrands,
  runUnderBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

/**
 * Where a run, and a workflow version saved by a brand-limited API key, keep
 * the brands the later work is held to (#9130). Written by the server only.
 */
const STORED_BRAND_LIMIT_KEY = 'brandLimit';

/**
 * Next to it: where shared characters are added. What a limited key saved before
 * keys could use those has none, and keeps to the key's brands until it is saved
 * again.
 */
const STORED_SHARED_CHARACTERS_KEY = 'brandLimitSharedCharactersIn';

/** And, on a run or a queued job, whose brands they are. */
const STORED_LIMIT_HOLDER_KEY = 'brandLimitHeldByUserId';

/** On a run without a limit: the member who started it with every brand. */
const STORED_FULL_ACCESS_KEY = 'everyBrandHeldByUserId';

/** Shown on the failed run of somebody who lost every brand it was held to. */
export const LOST_RUN_BRANDS_MESSAGE =
  'This run did not start: the person who started it no longer has access to its brands.';

/** Set while the graph of a run that nobody started by hand is executing. */
const unattendedWork = new AsyncLocalStorage<true>();

/** What a new execution says about who and what starts it. */
type RunSource = {
  inputValues?: unknown;
  metadata?: unknown;
  trigger?: string | null;
  workflowId: string;
  workflowVersionId: string;
};

/** Whether a schedule, an event or an agent on its own started this run. */
function isUnattendedRun(
  run: Pick<RunSource, 'inputValues' | 'trigger'>,
): boolean {
  const request = readRecord(readRecord(run.inputValues).request);
  return (
    run.trigger === WorkflowExecutionTrigger.SCHEDULED ||
    run.trigger === WorkflowExecutionTrigger.EVENT ||
    request.source === 'proactive' ||
    isScheduledFireRequestId(request.clientRequestId)
  );
}

/** The brands stored on a run or a workflow version, undefined for no limit. */
export function readStoredBrandLimit(holder: unknown): BrandLimit | undefined {
  const {
    [STORED_BRAND_LIMIT_KEY]: value,
    [STORED_SHARED_CHARACTERS_KEY]: sharedCharactersIn,
    [STORED_LIMIT_HOLDER_KEY]: heldByUserId,
  } = readRecord(holder);
  if (value === undefined || value === null) return undefined;
  return {
    // A damaged value holds the work to no brand rather than to every brand.
    brandIds: Array.isArray(value)
      ? value.filter((id): id is string => typeof id === 'string')
      : [],
    ...(typeof sharedCharactersIn === 'string' ? { sharedCharactersIn } : {}),
    ...(typeof heldByUserId === 'string' ? { heldByUserId } : {}),
  };
}

/** A copy of the holder carrying `limit`, and never a value it came with. */
export function withStoredBrandLimit<T extends object>(
  holder: T,
  limit: BrandLimit | undefined,
): T {
  const {
    [STORED_BRAND_LIMIT_KEY]: _brandIds,
    [STORED_SHARED_CHARACTERS_KEY]: _sharedCharactersIn,
    [STORED_LIMIT_HOLDER_KEY]: _heldByUserId,
    [STORED_FULL_ACCESS_KEY]: _everyBrandHeldByUserId,
    ...rest
  } = holder as Record<string, unknown>;
  if (!limit) return rest as T;
  return {
    ...rest,
    [STORED_BRAND_LIMIT_KEY]: [...limit.brandIds],
    ...(limit.sharedCharactersIn
      ? { [STORED_SHARED_CHARACTERS_KEY]: limit.sharedCharactersIn }
      : {}),
    ...(limit.heldByUserId
      ? { [STORED_LIMIT_HOLDER_KEY]: limit.heldByUserId }
      : {}),
  } as T;
}

/** The brands of the API key a saved actor or principal stands for. */
const readActorBrandLimit = traced(
  'readActorBrandLimit',
  async (
    prisma: PrismaService,
    organizationId: string,
    actor: unknown,
  ): Promise<BrandLimit | undefined> => {
    const { apiKeyId } = readRecord(actor);
    if (typeof apiKeyId !== 'string' || !apiKeyId) return undefined;
    const key = await prisma.apiKey.findFirst({
      select: { metadata: true },
      where: { id: apiKeyId, organizationId },
    });
    const brandIds = key && readApiKeyAllowedBrandIds(key.metadata);
    return brandIds
      ? { brandIds, sharedCharactersIn: organizationId }
      : undefined;
  },
);

/**
 * The brands whoever a schedule runs for has now: a member's own, or those of
 * their API key that they still have. A workflow Genfeed set up runs for the
 * platform, and self-hosted has no member brands.
 */
const readScheduleActorBrandLimit = traced(
  'readScheduleActorBrandLimit',
  async (
    prisma: PrismaService,
    organizationId: string,
    workflow: {
      platformSeedKey: string | null;
      scheduleInitiatingActor: unknown;
    } | null,
  ): Promise<BrandLimit | undefined> => {
    const actor = workflow?.scheduleInitiatingActor;
    return actor && !workflow.platformSeedKey && isCloudDeployment()
      ? new BrandAccessService(prisma).memberBrandLimit(
          parseWorkflowActor(actor, organizationId),
        )
      : readActorBrandLimit(prisma, organizationId, actor);
  },
);

/**
 * The brands a new run is held to: those of the request or run that starts it
 * and of the key a queued turn acts for. A run nobody starts by hand is also
 * held to the brands the workflow version was saved with, to those the person
 * or key behind the schedule has now, and to the key behind the strategy; that
 * includes a manual run started from inside such a run. A run a person starts
 * follows that person. Undefined when none of these is limited.
 */
export const resolveRunBrandLimit = traced(
  'resolveRunBrandLimit',
  async (
    prisma: PrismaService,
    organizationId: string,
    run: RunSource,
  ): Promise<BrandLimit | undefined> => {
    const current = getFullBrandLimit();
    const isByHand =
      run.trigger === WorkflowExecutionTrigger.MANUAL &&
      !unattendedWork.getStore() &&
      !isUnattendedRun(run);
    // These lookups decide the limit, so the current one must not hide them.
    const stored = await runAcrossBrands(async () => {
      const version = isByHand
        ? null
        : await prisma.workflowVersion.findFirst({
            select: { graph: true },
            where: {
              graph: { not: Prisma.AnyNull, path: [STORED_BRAND_LIMIT_KEY] },
              id: run.workflowVersionId,
              organizationId,
            },
          });
      const request = readRecord(readRecord(run.inputValues).request);
      const strategyId = readRecord(run.metadata).strategyId;
      const strategy =
        !isByHand && typeof strategyId === 'string'
          ? await prisma.agentStrategy.findFirst({
              select: { scheduleInitiatingActor: true },
              where: scopedWhere(organizationId, { id: strategyId }),
            })
          : null;
      const scheduled =
        run.trigger === WorkflowExecutionTrigger.SCHEDULED
          ? await prisma.workflow.findFirst({
              select: { platformSeedKey: true, scheduleInitiatingActor: true },
              where: scopedWhere(organizationId, { id: run.workflowId }),
            })
          : null;
      return [
        readStoredBrandLimit(version?.graph),
        ...(await Promise.all(
          [request.initiatingPrincipal, strategy?.scheduleInitiatingActor].map(
            (actor) => readActorBrandLimit(prisma, organizationId, actor),
          ),
        )),
        await readScheduleActorBrandLimit(prisma, organizationId, scheduled),
      ];
    });
    return narrowestLimit([current, ...stored]);
  },
);

/**
 * What a new run stores about its brands: its limit or, without one, the owner
 * or admin who started it, so that their role can be read again at the start.
 * A run nobody starts by hand, a platform superadmin without a membership and
 * self-hosted, which has no member brands, record nobody.
 */
export const withRunBrandLimit = traced(
  'withRunBrandLimit',
  async <T extends object>(
    prisma: PrismaService,
    actor: { organizationId: string; userId: string },
    run: RunSource,
    metadata: T,
  ): Promise<T> => {
    const { organizationId, userId } = actor;
    const limit = await resolveRunBrandLimit(prisma, organizationId, run);
    const stored = withStoredBrandLimit(metadata, limit);
    if (
      limit ||
      !isCloudDeployment() ||
      userId === SYSTEM_WORKFLOW_PRINCIPAL_ID ||
      unattendedWork.getStore() ||
      isUnattendedRun(run)
    ) {
      return stored;
    }
    const member = await prisma.member.findFirst({
      select: { role: { select: { key: true } } },
      where: scopedWhere(organizationId, { isActive: true, userId }),
    });
    return hasAllBrandAccess(member?.role?.key)
      ? { ...stored, [STORED_FULL_ACCESS_KEY]: userId }
      : stored;
  },
);

/** The brand a run works in: its own, or that of its workflow. */
const readRunBrandId = traced(
  'readRunBrandId',
  async (
    prisma: PrismaService,
    organizationId: string,
    run: { metadata?: unknown; workflowId: string },
  ): Promise<string | undefined> => {
    const { brandId } = readRecord(run.metadata);
    if (typeof brandId === 'string') return brandId;
    const workflow = await prisma.workflow.findFirst({
      select: { brandId: true },
      where: scopedWhere(organizationId, { id: run.workflowId }),
    });
    return workflow?.brandId ?? undefined;
  },
);

/**
 * The brands of a run that started without a limit: none to hold it to while
 * its starter is still an owner or admin, otherwise those they have now. A run
 * in a brand they do not have is refused.
 */
const readStarterBrandLimit = traced(
  'readStarterBrandLimit',
  async (
    prisma: PrismaService,
    organizationId: string,
    run: { metadata?: unknown; workflowId: string },
  ): Promise<BrandLimit | undefined> => {
    const userId = readRecord(run.metadata)[STORED_FULL_ACCESS_KEY];
    if (typeof userId !== 'string') return undefined;
    const limit = await readMemberBrandLimit(prisma, organizationId, userId);
    if (!limit) return undefined;
    const brandId = await readRunBrandId(prisma, organizationId, run);
    if (
      limit.brandIds.length === 0 ||
      (brandId && !limit.brandIds.includes(brandId))
    ) {
      throw new ForbiddenException(LOST_RUN_BRANDS_MESSAGE);
    }
    return limit;
  },
);

/** The brands a member has now, none for somebody who left. */
const readMemberBrandLimit = traced(
  'readMemberBrandLimit',
  (
    prisma: PrismaService,
    organizationId: string,
    userId: string,
  ): Promise<BrandLimit | undefined> =>
    runAcrossBrands(() =>
      new BrandAccessService(prisma).memberBrandLimit({
        organizationId,
        userId,
      }),
    ).catch((error: unknown) => {
      if (error instanceof ForbiddenException) return { brandIds: [] };
      throw error;
    }),
);

/**
 * A stored limit without the brands its holder lost since. Work that has no
 * brand left is refused rather than run on nothing.
 */
const withoutLostBrands = traced(
  'withoutLostBrands',
  async (
    prisma: PrismaService,
    organizationId: string,
    stored: BrandLimit,
  ): Promise<BrandLimit | undefined> => {
    const { heldByUserId: userId } = stored;
    if (!userId) return stored;
    // The holder's own brands, not those of a key: `stored` has that limit.
    const current = await readMemberBrandLimit(prisma, organizationId, userId);
    const limit = narrowestLimit([stored, current]);
    if (stored.brandIds.length > 0 && limit?.brandIds.length === 0) {
      throw new ForbiddenException(LOST_RUN_BRANDS_MESSAGE);
    }
    return limit;
  },
);

/**
 * Runs the graph of a stored run under the brands that run is held to, as far
 * as whoever started it still has them. Read again each time the graph starts:
 * a run can wait in a queue long after its request.
 */
export const runUnderStoredBrandLimit = traced(
  'runUnderStoredBrandLimit',
  async <T>(
    executions:
      | Pick<WorkflowExecutionsService, 'findOne' | 'prisma'>
      | undefined,
    run: { executionId: string; organizationId: string },
    work: () => Promise<T>,
  ): Promise<T> => {
    const execution = await runAcrossBrands(
      async () =>
        await executions?.findOne(
          {
            id: run.executionId,
            isDeleted: false,
            organizationId: run.organizationId,
          },
          [],
        ),
    );
    const stored = readStoredBrandLimit(execution?.metadata);
    const limit = narrowestLimit([
      getFullBrandLimit(),
      executions && stored
        ? await withoutLostBrands(executions.prisma, run.organizationId, stored)
        : stored,
      executions && execution && !stored
        ? await readStarterBrandLimit(
            executions.prisma,
            run.organizationId,
            execution,
          )
        : undefined,
    ]);
    const limited = () => runUnderBrandLimit(limit, work);
    return execution && isUnattendedRun(execution)
      ? unattendedWork.run(true, limited)
      : limited();
  },
);
