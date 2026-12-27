import type {
  ManualReviewTurboRunPayload,
  TurboRunItemDecision,
  WorkflowInterfaceField,
  WorkflowInterfaceSchema,
  WorkflowTriggerScope,
} from '@genfeedai/agent/services/agent-api.types';
import type { AgentBaseApiService } from '@genfeedai/agent/services/agent-base-api.service';
import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type { ITurboRunSummary } from '@genfeedai/contracts/interfaces';

export async function getWorkflowInterface(
  api: AgentBaseApiService,
  workflowId: string,
  signal?: AbortSignal,
): Promise<WorkflowInterfaceSchema> {
  const json = await api.fetchJson<{
    data?: WorkflowInterfaceSchema;
    inputs?: Record<string, WorkflowInterfaceField>;
    outputs?: Record<string, WorkflowInterfaceField>;
  }>(
    `${api.config.baseUrl}/workflows/${workflowId}/interface`,
    { signal },
    'Failed to fetch workflow interface',
  );

  return (
    json.data ?? {
      inputs: json.inputs ?? {},
      outputs: json.outputs ?? {},
    }
  );
}

export async function triggerWorkflow(
  api: AgentBaseApiService,
  workflowId: string,
  inputValues?: Record<string, unknown>,
  signal?: AbortSignal,
  scope?: WorkflowTriggerScope,
): Promise<{ id: string; status: string }> {
  return api.fetchJson<{ id: string; status: string }>(
    `${api.config.baseUrl}/workflow-executions`,
    {
      body: JSON.stringify({
        inputValues: inputValues ?? {},
        ...(scope ?? {}),
        workflowId,
      }),
      method: 'POST',
      signal,
    },
    'Failed to trigger workflow',
  );
}

export async function createManualReviewTurboRun(
  api: AgentBaseApiService,
  payload: ManualReviewTurboRunPayload,
  signal?: AbortSignal,
): Promise<{
  id: string;
  items: Array<{ id: string; postId?: string }>;
}> {
  return api.fetchJson<{
    id: string;
    items: Array<{ id: string; postId?: string }>;
  }>(
    `${api.config.baseUrl}/turbo-runs/manual-review`,
    {
      body: JSON.stringify(payload),
      method: 'POST',
      signal,
    },
    'Failed to create manual review batch',
  );
}

/** Live state of one run, so its chat card can show progress and the drafts. */
export async function getTurboRun(
  api: AgentBaseApiService,
  turboRunId: string,
  signal?: AbortSignal,
): Promise<ITurboRunSummary> {
  return api.fetchResource<ITurboRunSummary>(
    `${api.config.baseUrl}${API_ENDPOINTS.TURBO_RUNS}/${encodeURIComponent(turboRunId)}`,
    { signal },
    'Failed to fetch the Turbo run',
    'Invalid Turbo run response.',
  );
}

/** Approves or refuses one draft of a run and returns the run as it now is. */
export async function decideTurboRunItem(
  api: AgentBaseApiService,
  turboRunId: string,
  itemId: string,
  decision: TurboRunItemDecision,
): Promise<ITurboRunSummary> {
  return api.fetchResource<ITurboRunSummary>(
    `${api.config.baseUrl}${API_ENDPOINTS.TURBO_RUNS}/${encodeURIComponent(turboRunId)}/items/action`,
    {
      body: JSON.stringify({ ...decision, itemIds: [itemId] }),
      headers: await api.headers(),
      method: 'POST',
    },
    'Could not save this decision.',
    'Invalid Turbo run response.',
  );
}
