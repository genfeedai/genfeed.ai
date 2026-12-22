import { AsyncLocalStorage } from 'node:async_hooks';
import { isScheduledFireRequestId } from '@api/collections/scheduled-conversations/utils/scheduled-turn-request-id.util';
import type { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { scopedWhere } from '@api/index';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { readApiKeyAllowedBrandIds } from '@genfeedai/contracts/constants';
import { Prisma } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import {
  getBrandLimit,
  runAcrossBrands,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

/**
 * Where a run, and a workflow version saved by a brand-limited API key, keep
 * the brands the later work is held to (#9130). Written by the server only.
 */
const STORED_BRAND_LIMIT_KEY = 'brandLimit';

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

function readStoredBrandLimit(holder: unknown): string[] | undefined {
  const value = readRecord(holder)[STORED_BRAND_LIMIT_KEY];
  if (value === undefined || value === null) return undefined;
  // A damaged value holds the work to no brand rather than to every brand.
  return Array.isArray(value)
    ? value.filter((id): id is string => typeof id === 'string')
    : [];
}

/** The brands every one of the given limits allows; undefined when none limits. */
function narrowestLimit(
  limits: Array<readonly string[] | undefined>,
): string[] | undefined {
  const defined = limits.filter((limit) => limit !== undefined);
  return defined.length === 0
    ? undefined
    : defined[0].filter((id) => defined.every((limit) => limit.includes(id)));
}

/** A copy of the holder carrying `brandIds`, and never a value it came with. */
export function withStoredBrandLimit<T extends object>(
  holder: T,
  brandIds: readonly string[] | undefined,
): T {
  const { [STORED_BRAND_LIMIT_KEY]: _carried, ...rest } = holder as Record<
    string,
    unknown
  >;
  return (
    brandIds ? { ...rest, [STORED_BRAND_LIMIT_KEY]: [...brandIds] } : rest
  ) as T;
}

/** The brands of the API key a saved actor or principal stands for. */
const readActorBrandLimit = traced(
  'readActorBrandLimit',
  async (
    prisma: PrismaService,
    organizationId: string,
    actor: unknown,
  ): Promise<string[] | undefined> => {
    const { apiKeyId } = readRecord(actor);
    if (typeof apiKeyId !== 'string' || !apiKeyId) return undefined;
    const key = await prisma.apiKey.findFirst({
      select: { metadata: true },
      where: { id: apiKeyId, organizationId },
    });
    return key ? readApiKeyAllowedBrandIds(key.metadata) : undefined;
  },
);

/**
 * The brands a new run is held to: those of the request or run that starts it
 * and of the key a queued turn acts for. A run nobody starts by hand is also
 * held to the key that saved the workflow version, the schedule or the
 * strategy; that includes a manual run started from inside such a run. A run a
 * person starts follows that person. Undefined when none of these is limited.
 */
export const resolveRunBrandLimit = traced(
  'resolveRunBrandLimit',
  async (
    prisma: PrismaService,
    organizationId: string,
    run: RunSource,
  ): Promise<string[] | undefined> => {
    const current = getBrandLimit();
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
              select: { scheduleInitiatingActor: true },
              where: scopedWhere(organizationId, { id: run.workflowId }),
            })
          : null;
      return [
        readStoredBrandLimit(version?.graph),
        ...(await Promise.all(
          [
            request.initiatingPrincipal,
            strategy?.scheduleInitiatingActor,
            scheduled?.scheduleInitiatingActor,
          ].map((actor) => readActorBrandLimit(prisma, organizationId, actor)),
        )),
      ];
    });
    return narrowestLimit([current, ...stored]);
  },
);

/** Runs the graph of a stored run under the brands that run is held to. */
export const runUnderStoredBrandLimit = traced(
  'runUnderStoredBrandLimit',
  async <T>(
    executions: Pick<WorkflowExecutionsService, 'findOne'> | undefined,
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
    const limit = narrowestLimit([
      getBrandLimit(),
      readStoredBrandLimit(execution?.metadata),
    ]);
    const limited = () => (limit ? runWithBrandLimit(limit, work) : work());
    return execution && isUnattendedRun(execution)
      ? unattendedWork.run(true, limited)
      : limited();
  },
);
