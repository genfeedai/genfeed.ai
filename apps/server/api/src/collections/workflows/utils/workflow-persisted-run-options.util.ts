import type { WorkflowExecutionDocument } from '@api/collections/workflow-executions/schemas/workflow-execution.schema';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import type { ValidatedAgentScope } from '@genfeedai/contracts/interfaces';

/** The event a run started with, read back from its own row. */
export function readStoredTriggerEvent(
  execution: Pick<
    WorkflowExecutionDocument,
    'inputValues' | 'metadata' | 'organizationId' | 'userId'
  >,
  defaultPlatform = 'manual',
): TriggerEvent {
  const { platform, triggerType } = execution.metadata ?? {};
  return {
    data: execution.inputValues ?? {},
    organizationId: execution.organizationId,
    platform: typeof platform === 'string' ? platform : defaultPlatform,
    type: typeof triggerType === 'string' ? triggerType : 'manual',
    userId: execution.userId,
  };
}

/**
 * The nodes a partial run was started for, as recorded on its execution.
 * `undefined` for a full run, or when the record holds no usable list.
 */
export function readSelectedNodeIds(metadata: unknown): string[] | undefined {
  const recorded =
    typeof metadata === 'object' && metadata !== null
      ? (metadata as Record<string, unknown>).selectedNodeIds
      : undefined;
  if (
    !Array.isArray(recorded) ||
    recorded.length === 0 ||
    !recorded.every((id): id is string => typeof id === 'string')
  ) {
    return undefined;
  }

  return recorded;
}

/** The lock rule a run started with, so a run resumed after a delay keeps it. */
export function readRespectLocks(metadata: unknown): boolean | undefined {
  const recorded =
    typeof metadata === 'object' && metadata !== null
      ? (metadata as Record<string, unknown>).respectLocks
      : undefined;
  return typeof recorded === 'boolean' ? recorded : undefined;
}

/** The agent scope a run was started under, as recorded on its execution. */
export function readPersistedAgentScope(
  metadata: Record<string, unknown> | undefined,
  userId: string,
  organizationId: string,
): ValidatedAgentScope | undefined {
  const value = metadata?.agentScope;
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Delayed workflow has invalid durable agent scope.');
  }
  const scope = value as Record<string, unknown>;
  const source = scope.source;
  const brandId = scope.brandId;
  if (
    typeof scope.threadId !== 'string' ||
    typeof scope.contextVersion !== 'number' ||
    !Number.isInteger(scope.contextVersion) ||
    scope.contextVersion < 1 ||
    scope.organizationId !== organizationId ||
    typeof scope.isLegacyFallback !== 'boolean' ||
    (brandId !== undefined && typeof brandId !== 'string') ||
    ![
      'explicit',
      'thread_created',
      'legacy_execution_policy',
      'legacy_message_history',
      'legacy_organization_only',
    ].includes(String(source))
  ) {
    throw new Error('Delayed workflow has invalid durable agent scope.');
  }
  return {
    brandId: typeof brandId === 'string' ? brandId : undefined,
    contextVersion: scope.contextVersion,
    isLegacyFallback: scope.isLegacyFallback,
    isVersionExplicit: true,
    organizationId,
    provenanceId:
      typeof scope.provenanceId === 'string' ? scope.provenanceId : undefined,
    source: source as ValidatedAgentScope['source'],
    threadId: scope.threadId,
    userId,
  };
}
