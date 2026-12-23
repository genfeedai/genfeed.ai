import type {
  AgentInputRequest,
  AgentThread,
  AgentThreadSnapshot,
} from '@genfeedai/agent/models/agent-chat.model';
import {
  AgentWorkEventStatus,
  AgentWorkEventType,
} from '@genfeedai/agent/models/agent-chat.model';
import { extractLastGeneratedAssetFromMetadata } from '@genfeedai/agent/utils/extract-last-generated-asset.util';
import {
  AgentRuntimeState,
  resolveAgentRuntimeState,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';

export type MappedSnapshotRunStatus =
  | 'idle'
  | 'running'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'awaiting_input'
  | 'awaiting_confirmation'
  | 'interrupted'
  | 'restoring';

export function isAgentRunActive(status: MappedSnapshotRunStatus): boolean {
  return status === 'running' || status === 'cancelling';
}

export function mapSnapshotRunStatus(
  status?: string | null,
): MappedSnapshotRunStatus {
  const resolved = resolveAgentRuntimeState({ snapshotStatus: status });
  switch (resolved) {
    case AgentRuntimeState.READY:
      return 'idle';
    case AgentRuntimeState.RUNNING:
      return 'running';
    case AgentRuntimeState.AWAITING_INPUT:
      return 'awaiting_input';
    case AgentRuntimeState.AWAITING_CONFIRMATION:
      return 'awaiting_confirmation';
    case AgentRuntimeState.INTERRUPTED:
      return 'interrupted';
    case AgentRuntimeState.RESTORING:
      return 'restoring';
    case AgentRuntimeState.COMPLETED:
      return 'completed';
    case AgentRuntimeState.FAILED:
      return 'failed';
    case AgentRuntimeState.CANCELLED:
      return 'cancelled';
  }
}

export function readSnapshotRunError(
  snapshot: AgentThreadSnapshot,
): string | null {
  if (mapSnapshotRunStatus(snapshot.activeRun?.status) !== 'failed') {
    return null;
  }

  const activeRunId = snapshot.activeRun?.runId;
  let failedEntry: AgentThreadSnapshot['timeline'][number] | undefined;
  for (let index = snapshot.timeline.length - 1; index >= 0; index -= 1) {
    const entry = snapshot.timeline[index];
    if (!entry) {
      continue;
    }
    if (activeRunId && entry.runId !== activeRunId) {
      continue;
    }

    const sourceEventType = readPayloadString(entry, 'sourceEventType');
    if (
      entry.kind === 'error' ||
      entry.status?.toLowerCase() === 'failed' ||
      sourceEventType === 'error.raised' ||
      sourceEventType === 'run.failed'
    ) {
      failedEntry = entry;
      break;
    }
  }

  const detail = failedEntry?.detail?.trim();
  if (detail) {
    return detail;
  }

  const payloadError = failedEntry?.payload?.error;
  if (typeof payloadError === 'string' && payloadError.trim()) {
    return payloadError.trim();
  }

  // The run failed without a thread error event; the server reconciles the
  // failed execution's own error onto the active run.
  const runError = snapshot.activeRun?.error?.trim();
  return runError || 'Agent generation failed. Please retry.';
}

function readPayloadString(
  entry: AgentThreadSnapshot['timeline'][number],
  key: string,
): string | undefined {
  const value = entry.payload?.[key];
  return typeof value === 'string' ? value : undefined;
}

function mapTimelineEventType(
  entry: AgentThreadSnapshot['timeline'][number],
): AgentWorkEventType | null {
  const payloadEvent = readPayloadString(entry, 'event');
  const sourceEventType = readPayloadString(entry, 'sourceEventType');

  switch (payloadEvent) {
    case AgentWorkEventType.STARTED:
      return AgentWorkEventType.STARTED;
    case AgentWorkEventType.TOOL_STARTED:
      return AgentWorkEventType.TOOL_STARTED;
    case AgentWorkEventType.TOOL_COMPLETED:
      return AgentWorkEventType.TOOL_COMPLETED;
    case AgentWorkEventType.INPUT_REQUESTED:
      return AgentWorkEventType.INPUT_REQUESTED;
    case AgentWorkEventType.INPUT_SUBMITTED:
      return AgentWorkEventType.INPUT_SUBMITTED;
    case AgentWorkEventType.COMPLETED:
      return AgentWorkEventType.COMPLETED;
    case AgentWorkEventType.FAILED:
      return AgentWorkEventType.FAILED;
    case AgentWorkEventType.CANCELLED:
      return AgentWorkEventType.CANCELLED;
    default:
      break;
  }

  switch (sourceEventType) {
    case 'tool.started':
    case 'tool.progress':
      return AgentWorkEventType.TOOL_STARTED;
    case 'tool.completed':
      return AgentWorkEventType.TOOL_COMPLETED;
    case 'input.requested':
      return AgentWorkEventType.INPUT_REQUESTED;
    case 'input.resolved':
      return AgentWorkEventType.INPUT_SUBMITTED;
    case 'run.completed':
    case 'work.completed':
      return AgentWorkEventType.COMPLETED;
    case 'run.failed':
      return AgentWorkEventType.FAILED;
    case 'run.cancelled':
      return AgentWorkEventType.CANCELLED;
    case 'thread.turn_started':
    case 'work.started':
    case 'work.updated':
      return AgentWorkEventType.STARTED;
    default:
      break;
  }

  switch (entry.kind) {
    case 'tool':
      return entry.status === 'completed' ||
        entry.status === 'failed' ||
        entry.status === 'cancelled'
        ? AgentWorkEventType.TOOL_COMPLETED
        : AgentWorkEventType.TOOL_STARTED;
    case 'input':
      return entry.status === 'completed'
        ? AgentWorkEventType.INPUT_SUBMITTED
        : AgentWorkEventType.INPUT_REQUESTED;
    case 'work':
      if (entry.status === 'completed') return AgentWorkEventType.COMPLETED;
      if (entry.status === 'failed') return AgentWorkEventType.FAILED;
      if (entry.status === 'cancelled') return AgentWorkEventType.CANCELLED;
      if (
        entry.label.toLowerCase().includes('completed') ||
        entry.label.toLowerCase() === 'run completed'
      ) {
        return AgentWorkEventType.COMPLETED;
      }
      if (entry.label.toLowerCase().includes('failed')) {
        return AgentWorkEventType.FAILED;
      }
      if (entry.label.toLowerCase().includes('cancelled')) {
        return AgentWorkEventType.CANCELLED;
      }
      return AgentWorkEventType.STARTED;
    case 'error':
      return AgentWorkEventType.FAILED;
    default:
      return null;
  }
}

function mapTimelineStatus(
  entry: AgentThreadSnapshot['timeline'][number],
): AgentWorkEventStatus {
  const status = entry.status?.toLowerCase();

  switch (status) {
    case 'completed':
    case 'succeeded':
    case 'success':
      return AgentWorkEventStatus.COMPLETED;
    case 'failed':
    case 'error':
      return AgentWorkEventStatus.FAILED;
    case 'cancelled':
    case 'canceled':
      return AgentWorkEventStatus.CANCELLED;
    case 'running':
      return AgentWorkEventStatus.RUNNING;
    case 'pending':
    case 'queued':
      return AgentWorkEventStatus.PENDING;
    default:
      break;
  }

  const sourceEventType = readPayloadString(entry, 'sourceEventType');

  switch (sourceEventType) {
    case 'tool.completed':
    case 'input.resolved':
    case 'run.completed':
    case 'work.completed':
      return AgentWorkEventStatus.COMPLETED;
    case 'run.failed':
    case 'error.raised':
      return AgentWorkEventStatus.FAILED;
    case 'run.cancelled':
      return AgentWorkEventStatus.CANCELLED;
    case 'tool.started':
    case 'tool.progress':
    case 'thread.turn_started':
    case 'work.started':
    case 'work.updated':
      return AgentWorkEventStatus.RUNNING;
    default:
      break;
  }

  const normalizedLabel = entry.label.toLowerCase();

  if (normalizedLabel.includes('completed')) {
    return AgentWorkEventStatus.COMPLETED;
  }
  if (normalizedLabel.includes('failed')) {
    return AgentWorkEventStatus.FAILED;
  }
  if (normalizedLabel.includes('cancelled')) {
    return AgentWorkEventStatus.CANCELLED;
  }

  return entry.kind === 'tool' || entry.kind === 'work'
    ? AgentWorkEventStatus.RUNNING
    : AgentWorkEventStatus.PENDING;
}

export function mapSnapshotWorkEvents(snapshot: AgentThreadSnapshot) {
  type WorkEvent = {
    createdAt: (typeof snapshot.timeline)[number]['createdAt'];
    debug:
      | import('@genfeedai/utils/progress/structured-progress-event.util').StructuredProgressDebugPayload
      | undefined;
    detail: (typeof snapshot.timeline)[number]['detail'];
    estimatedDurationMs: number | undefined;
    event: NonNullable<ReturnType<typeof mapTimelineEventType>>;
    id: (typeof snapshot.timeline)[number]['id'];
    inputRequestId: string | undefined;
    label: (typeof snapshot.timeline)[number]['label'];
    parameters: Record<string, unknown> | undefined;
    phase: string | undefined;
    progress: number | undefined;
    remainingDurationMs: number | undefined;
    resultSummary: string | undefined;
    runId: string | undefined;
    startedAt: string | undefined;
    status: ReturnType<typeof mapTimelineStatus>;
    threadId: string;
    toolCallId: string | undefined;
    toolName: string | undefined;
  };

  const events = snapshot.timeline.reduce<WorkEvent[]>((acc, entry) => {
    const event = mapTimelineEventType(entry);
    if (!event) {
      return acc;
    }

    const payloadToolName = readPayloadString(entry, 'toolName');
    const payloadToolCallId = readPayloadString(entry, 'toolCallId');
    const payloadInputRequestId = readPayloadString(entry, 'inputRequestId');
    const payloadStartedAt = readPayloadString(entry, 'startedAt');

    acc.push({
      createdAt: entry.createdAt,
      debug: entry.payload?.debug as
        | import('@genfeedai/utils/progress/structured-progress-event.util').StructuredProgressDebugPayload
        | undefined,
      detail: entry.detail,
      estimatedDurationMs:
        typeof entry.payload?.estimatedDurationMs === 'number'
          ? entry.payload.estimatedDurationMs
          : undefined,
      event,
      id: entry.id,
      inputRequestId: entry.requestId ?? payloadInputRequestId,
      label: entry.label,
      parameters:
        entry.payload &&
        typeof entry.payload.parameters === 'object' &&
        entry.payload.parameters !== null
          ? (entry.payload.parameters as Record<string, unknown>)
          : undefined,
      phase:
        typeof entry.payload?.phase === 'string'
          ? entry.payload.phase
          : undefined,
      progress:
        typeof entry.payload?.progress === 'number'
          ? entry.payload.progress
          : undefined,
      remainingDurationMs:
        typeof entry.payload?.remainingDurationMs === 'number'
          ? entry.payload.remainingDurationMs
          : undefined,
      resultSummary:
        typeof entry.payload?.resultSummary === 'string'
          ? entry.payload.resultSummary
          : undefined,
      runId: entry.runId ?? undefined,
      startedAt: payloadStartedAt,
      status: mapTimelineStatus(entry),
      threadId: snapshot.threadId,
      toolCallId: payloadToolCallId,
      toolName: entry.toolName ?? payloadToolName,
    });
    return acc;
  }, []);

  const isRunLive =
    snapshot.activeRun?.status === 'queued' ||
    snapshot.activeRun?.status === 'running';

  if (isRunLive) {
    // The timeline holds the whole thread. The live work view shows only the
    // run in progress, so earlier runs' steps, question cards and task panels
    // do not come back after a reload.
    const activeRun = snapshot.activeRun;
    const startedAt = activeRun?.startedAt
      ? Date.parse(activeRun.startedAt)
      : Number.NaN;
    return events.filter((event) => {
      if (event.runId) {
        return !activeRun?.runId || event.runId === activeRun.runId;
      }
      // Events recorded without a run belong to the run only when they
      // started with it.
      return (
        Number.isNaN(startedAt) || Date.parse(event.createdAt) >= startedAt
      );
    });
  }

  // Snapshot says the run is done (or never had an active run). Orphaned
  // tool.started rows still map to RUNNING via mapTimelineStatus and were
  // rehydrated as a live "Working for 26m…" row forever. Settle them.
  const pendingInputIds = new Set(
    snapshot.pendingInputRequests
      .map((request) => request.requestId)
      .filter((id): id is string => Boolean(id)),
  );

  return events.map((event) => {
    if (
      event.status !== AgentWorkEventStatus.RUNNING &&
      event.status !== AgentWorkEventStatus.PENDING
    ) {
      return event;
    }

    if (
      event.event === AgentWorkEventType.INPUT_REQUESTED &&
      event.inputRequestId &&
      pendingInputIds.has(event.inputRequestId)
    ) {
      return event;
    }

    return {
      ...event,
      status: AgentWorkEventStatus.COMPLETED,
    };
  });
}

export function mapSnapshotPendingInputRequest(
  snapshot: AgentThreadSnapshot,
): AgentInputRequest | null {
  const pendingInputRequest = snapshot.pendingInputRequests.at(-1);

  if (!pendingInputRequest) {
    return null;
  }

  return {
    allowFreeText: pendingInputRequest.allowFreeText,
    ...(pendingInputRequest.dismissible !== undefined
      ? { dismissible: pendingInputRequest.dismissible }
      : {}),
    isMultiSelect: pendingInputRequest.isMultiSelect,
    maxSelections: pendingInputRequest.maxSelections,
    fieldId: pendingInputRequest.fieldId,
    inputRequestId: pendingInputRequest.requestId,
    metadata: pendingInputRequest.metadata,
    options: pendingInputRequest.options,
    prompt: pendingInputRequest.prompt,
    ...(pendingInputRequest.questions?.length
      ? { questions: pendingInputRequest.questions }
      : {}),
    recommendedOptionId: pendingInputRequest.recommendedOptionId,
    runId:
      pendingInputRequest.runId ??
      snapshot.timeline.findLast(
        (entry) => entry.requestId === pendingInputRequest.requestId,
      )?.runId ??
      undefined,
    threadId: snapshot.threadId,
    title: pendingInputRequest.title,
  };
}

export function buildThreadSummaryFromSnapshot(
  snapshot: AgentThreadSnapshot,
  options?: {
    existingThread?: AgentThread;
    isVisible?: boolean;
    now?: string;
  },
): Pick<
  AgentThread,
  | 'attentionState'
  | 'decisionHref'
  | 'lastActivityAt'
  | 'lastAssistantPreview'
  | 'lastGeneratedAssetUrl'
  | 'pendingInputCount'
  | 'runStatus'
  | 'runtimeState'
> {
  const now = options?.now ?? new Date().toISOString();
  const isVisible = options?.isVisible ?? false;
  const existingThread = options?.existingThread;
  const hasPendingInput = snapshot.pendingInputRequests.length > 0;
  const hasPendingPlanApproval = Boolean(
    snapshot.latestProposedPlan?.awaitingApproval,
  );
  const runtimeState = resolveAgentRuntimeState({
    hasPendingConfirmation: hasPendingPlanApproval,
    pendingInputCount: snapshot.pendingInputRequests.length,
    snapshotStatus: snapshot.activeRun?.status,
  });
  const isRunning = runtimeState === AgentRuntimeState.RUNNING;
  const hasAssistantUpdate = Boolean(snapshot.lastAssistantMessage);
  const inputRequestId = snapshot.pendingInputRequests.at(-1)?.requestId;
  const search = new URLSearchParams();
  if (inputRequestId) {
    search.set('inputRequestId', inputRequestId);
  } else if (hasPendingPlanApproval) {
    search.set('decision', 'confirmation');
  }
  const query = search.toString();

  return {
    attentionState:
      runtimeState === AgentRuntimeState.AWAITING_INPUT ||
      runtimeState === AgentRuntimeState.AWAITING_CONFIRMATION
        ? 'needs-input'
        : isRunning
          ? isVisible
            ? null
            : 'running'
          : hasAssistantUpdate && !isVisible
            ? 'updated'
            : null,
    decisionHref: query
      ? `${APP_ROUTES.AGENT.ROOT}/${snapshot.threadId}?${query}`
      : `${APP_ROUTES.AGENT.ROOT}/${snapshot.threadId}`,
    lastActivityAt:
      snapshot.lastAssistantMessage?.createdAt ??
      snapshot.activeRun?.completedAt ??
      snapshot.activeRun?.startedAt ??
      existingThread?.lastActivityAt ??
      existingThread?.updatedAt ??
      now,
    lastAssistantPreview:
      snapshot.lastAssistantMessage?.content.slice(0, 280) ??
      existingThread?.lastAssistantPreview,
    lastGeneratedAssetUrl:
      extractLastGeneratedAssetFromMetadata(
        snapshot.lastAssistantMessage?.metadata,
      )?.url ?? existingThread?.lastGeneratedAssetUrl,
    pendingInputCount:
      snapshot.pendingInputRequests.length + (hasPendingPlanApproval ? 1 : 0),
    runStatus:
      hasPendingInput || hasPendingPlanApproval
        ? 'waiting_input'
        : ((snapshot.activeRun?.status as AgentThread['runStatus']) ?? 'idle'),
    runtimeState,
  };
}
