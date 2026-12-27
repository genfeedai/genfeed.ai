import { AsyncLocalStorage } from 'node:async_hooks';
import { getOrganizationModuleExecutionContext } from '@api/common/organization-modules/organization-module-execution.context';
import {
  ORGANIZATION_MODULES,
  type OrganizationModuleId,
} from '@genfeedai/contracts/constants';
import { WORKFLOW_EXECUTION_QUEUE } from '@genfeedai/contracts/queue';

/**
 * How long after its delay ended a paused run is still recovered. A run that
 * waited longer is left to the stale-run sweep: its content and its spending
 * are out of date, so it must not start again by surprise. A run whose module
 * was refused for this long is ended with that reason (#14819).
 */
export const DELAY_RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;

const workflowQueue = new AsyncLocalStorage<string>();

/** Set by a queue worker, so a run it pauses resumes on the same queue. */
export function runOnWorkflowQueue<T>(queueName: string, work: () => T): T {
  return workflowQueue.run(queueName, work);
}

type DelayRefusal = { moduleId: OrganizationModuleId; since: Date };

/** A delay that has not been resumed yet, as its step recorded it. */
export type DelayPause = {
  moduleId?: OrganizationModuleId;
  /** What the delay hands to the next step. */
  output: Record<string, unknown>;
  queueName: string;
  /** The module that refused to let the run go on, and since when. */
  refusal?: DelayRefusal;
  resumeAt: Date;
};

/**
 * The step's output while the run is paused. It holds everything a resume
 * needs, so the run can be recovered from its rows alone.
 */
export function buildDelayPauseOutput(
  output: Record<string, unknown>,
): Record<string, unknown> {
  const moduleId = getOrganizationModuleExecutionContext()?.moduleId;
  return {
    ...output,
    paused: true,
    resume: {
      ...(moduleId ? { moduleId } : {}),
      queueName: workflowQueue.getStore() ?? WORKFLOW_EXECUTION_QUEUE,
    },
  };
}

/** The stored output of a paused step, with the refusal it now waits on. */
export function addDelayRefusal(
  stored: Record<string, unknown>,
  { moduleId, since }: { moduleId: string; since: Date },
): Record<string, unknown> {
  return {
    ...stored,
    resume: {
      ...(stored.resume as Record<string, unknown> | undefined),
      refusal: { moduleId, since: since.toISOString() },
    },
  };
}

const isModuleId = (value: unknown): value is OrganizationModuleId =>
  typeof value === 'string' && Object.hasOwn(ORGANIZATION_MODULES, value);

function readDelayRefusal(stored: unknown): DelayRefusal | null {
  const { moduleId, since } = (stored ?? {}) as Record<string, unknown>;
  if (!isModuleId(moduleId) || typeof since !== 'string') return null;
  const date = new Date(since);
  return Number.isNaN(date.getTime()) ? null : { moduleId, since: date };
}

export function readDelayPause(stored: unknown): DelayPause | null {
  if (typeof stored !== 'object' || stored === null) return null;
  const { paused, resume, ...output } = stored as Record<string, unknown>;
  if (paused !== true || typeof output.resumeAt !== 'string') return null;
  const resumeAt = new Date(output.resumeAt);
  if (Number.isNaN(resumeAt.getTime())) return null;
  // A pause recorded before the route was stored has none.
  const { moduleId, queueName, refusal } = (resume ?? {}) as Record<
    string,
    unknown
  >;
  const readRefusal = readDelayRefusal(refusal);
  return {
    ...(isModuleId(moduleId) ? { moduleId } : {}),
    ...(readRefusal ? { refusal: readRefusal } : {}),
    output,
    queueName:
      typeof queueName === 'string' ? queueName : WORKFLOW_EXECUTION_QUEUE,
    resumeAt,
  };
}
