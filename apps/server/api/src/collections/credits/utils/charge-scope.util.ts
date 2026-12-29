import type { ChargeScopeRuntime } from '@api/collections/credits/interfaces/charge-scope.interface';
import type { SystemWorkflowActionRequest } from '@api/collections/workflows/system-workflow-runner.service';

export function chargeScopeRuntime(
  chargeScope: string | undefined,
): ChargeScopeRuntime | undefined {
  return chargeScope ? { chargeScope } : undefined;
}

/**
 * The workload a workflow step charges against: the caller's charge scope when
 * the run has one, otherwise the run itself, so each new run is charged.
 */
export function chargedWorkloadId(
  request: Pick<SystemWorkflowActionRequest, 'provenance' | 'runtimeContext'>,
  step: string | number,
): string {
  const runtime = request.runtimeContext;
  const chargeScope =
    runtime && typeof runtime === 'object'
      ? (runtime as Partial<ChargeScopeRuntime>).chargeScope
      : undefined;
  const scope =
    typeof chargeScope === 'string' && chargeScope.length > 0
      ? chargeScope
      : request.provenance.executionId;
  return `${scope}:${request.provenance.nodeId ?? step}`;
}
