import {
  type AgentExternalRuntimeKey,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  ContentSpecialistRole,
  DesktopCreativeDecisionKind,
  DesktopCreativeDecisionStatus,
  DesktopLocalDelegationStatus,
  IDesktopCliAgentMcpOutput,
  IDesktopCreativeDecisionItem,
  IDesktopCreativeDecisionOption,
  IDesktopLocalDelegationRecord,
  IDesktopLocalThreadForkRecord,
} from '@genfeedai/contracts/desktop';
import { isContentSpecialistRole } from './content-specialist-roster';

export type LocalRunStatus = 'cancelled' | 'completed' | 'failed' | 'running';

export interface LocalRunRecord {
  completedAt: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  model: string | null;
  runtimeKey: string;
  sessionId: string | null;
  startedAt: string;
  status: LocalRunStatus;
  threadId: string;
  turnId: string;
  updatedAt: string;
  workspaceFolder: string | null;
}

export interface LocalRunEventRecord {
  createdAt: string;
  id: number;
  kind: string;
  payload: Record<string, unknown>;
  threadId: string;
  turnId: string;
}

export const LOCAL_RUN_STORE_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS local_runs (
    turn_id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    runtime_key TEXT NOT NULL,
    model TEXT,
    session_id TEXT,
    workspace_folder TEXT,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    error_code TEXT,
    error_message TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_local_runs_thread_started
    ON local_runs (thread_id, started_at DESC);

  CREATE INDEX IF NOT EXISTS idx_local_runs_status_updated
    ON local_runs (status, updated_at DESC);

  CREATE TABLE IF NOT EXISTS local_run_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    turn_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (turn_id) REFERENCES local_runs(turn_id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_local_run_events_turn_id
    ON local_run_events (turn_id, id ASC);

  CREATE TABLE IF NOT EXISTS local_run_outputs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    turn_id TEXT NOT NULL,
    thread_id TEXT NOT NULL,
    output_key TEXT NOT NULL,
    output_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(turn_id, output_key),
    FOREIGN KEY (turn_id) REFERENCES local_runs(turn_id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_local_run_outputs_turn_id
    ON local_run_outputs (turn_id, id ASC);

  CREATE TABLE IF NOT EXISTS local_thread_bindings (
    thread_id TEXT PRIMARY KEY,
    active_runtime_key TEXT,
    active_model TEXT,
    active_session_id TEXT,
    parent_thread_id TEXT,
    source_turn_id TEXT,
    specialist_role TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS local_thread_forks (
    fork_id TEXT PRIMARY KEY,
    parent_thread_id TEXT NOT NULL,
    child_thread_id TEXT NOT NULL,
    source_turn_id TEXT,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_local_thread_forks_parent
    ON local_thread_forks (parent_thread_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS local_delegations (
    task_id TEXT PRIMARY KEY,
    parent_thread_id TEXT NOT NULL,
    child_thread_id TEXT NOT NULL,
    role TEXT NOT NULL,
    title TEXT NOT NULL,
    brief TEXT NOT NULL,
    runtime_key TEXT NOT NULL,
    model TEXT,
    workflow_slug TEXT,
    brand_id TEXT,
    workspace_folder TEXT,
    status TEXT NOT NULL,
    summary TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_local_delegations_parent
    ON local_delegations (parent_thread_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS local_creative_decisions (
    decision_id TEXT PRIMARY KEY,
    thread_id TEXT NOT NULL,
    turn_id TEXT,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    options_json TEXT NOT NULL,
    status TEXT NOT NULL,
    selected_option_id TEXT,
    reason TEXT,
    created_at TEXT NOT NULL,
    answered_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_local_decisions_status_created
    ON local_creative_decisions (status, created_at DESC);
`;

export function readStringField(
  row: Record<string, unknown>,
  key: string,
): string {
  const value = row[key];
  return typeof value === 'string' ? value : '';
}

export function readNullableStringField(
  row: Record<string, unknown>,
  key: string,
): string | null {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

function parseRunStatus(value: string): LocalRunStatus {
  if (
    value === 'cancelled' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'running'
  ) {
    return value;
  }
  return 'failed';
}

function parseOutputKind(
  value: unknown,
): IDesktopCliAgentMcpOutput['kind'] | null {
  if (
    value === 'audio' ||
    value === 'image' ||
    value === 'text' ||
    value === 'video'
  ) {
    return value;
  }
  return null;
}

function parseDelegationStatus(value: string): DesktopLocalDelegationStatus {
  if (
    value === 'cancelled' ||
    value === 'completed' ||
    value === 'failed' ||
    value === 'queued' ||
    value === 'waiting_decision' ||
    value === 'working'
  ) {
    return value;
  }
  return 'failed';
}

function parseDecisionKind(value: string): DesktopCreativeDecisionKind {
  if (
    value === 'publish_confirm' ||
    value === 'storyboard_approval' ||
    value === 'tool_permission' ||
    value === 'variation_pick'
  ) {
    return value;
  }
  return 'variation_pick';
}

function parseDecisionStatus(value: string): DesktopCreativeDecisionStatus {
  if (value === 'answered' || value === 'pending' || value === 'withdrawn') {
    return value;
  }
  return 'withdrawn';
}

export function parseRunRow(raw: unknown): LocalRunRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  return {
    completedAt: readNullableStringField(raw, 'completed_at'),
    errorCode: readNullableStringField(raw, 'error_code'),
    errorMessage: readNullableStringField(raw, 'error_message'),
    model: readNullableStringField(raw, 'model'),
    runtimeKey: readStringField(raw, 'runtime_key'),
    sessionId: readNullableStringField(raw, 'session_id'),
    startedAt: readStringField(raw, 'started_at'),
    status: parseRunStatus(readStringField(raw, 'status')),
    threadId: readStringField(raw, 'thread_id'),
    turnId: readStringField(raw, 'turn_id'),
    updatedAt: readStringField(raw, 'updated_at'),
    workspaceFolder: readNullableStringField(raw, 'workspace_folder'),
  };
}

export function parseEventRow(raw: unknown): LocalRunEventRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  const id = typeof raw.id === 'number' ? raw.id : Number(raw.id);
  if (!Number.isFinite(id)) {
    return null;
  }
  let payload: Record<string, unknown> = {};
  const payloadJson = readStringField(raw, 'payload_json');
  if (payloadJson) {
    try {
      const parsed: unknown = JSON.parse(payloadJson);
      if (isRecord(parsed)) {
        payload = parsed;
      }
    } catch {
      payload = {};
    }
  }
  return {
    createdAt: readStringField(raw, 'created_at'),
    id,
    kind: readStringField(raw, 'kind'),
    payload,
    threadId: readStringField(raw, 'thread_id'),
    turnId: readStringField(raw, 'turn_id'),
  };
}

export function parseOutputRow(raw: unknown): IDesktopCliAgentMcpOutput | null {
  if (!isRecord(raw)) {
    return null;
  }
  const outputJson = readStringField(raw, 'output_json');
  if (!outputJson) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(outputJson);
    if (!isRecord(parsed) || typeof parsed.toolName !== 'string') {
      return null;
    }
    const kind = parseOutputKind(parsed.kind);
    if (!kind) {
      return null;
    }
    const threadSegments = Array.isArray(parsed.threadSegments)
      ? parsed.threadSegments.filter(
          (segment): segment is string => typeof segment === 'string',
        )
      : undefined;
    return {
      ...(typeof parsed.assetId === 'string'
        ? { assetId: parsed.assetId }
        : {}),
      kind,
      ...(typeof parsed.platform === 'string'
        ? { platform: parsed.platform }
        : {}),
      ...(typeof parsed.textContent === 'string'
        ? { textContent: parsed.textContent }
        : {}),
      ...(threadSegments && threadSegments.length > 0
        ? { threadSegments }
        : {}),
      ...(typeof parsed.thumbnailUrl === 'string'
        ? { thumbnailUrl: parsed.thumbnailUrl }
        : {}),
      ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
      toolName: parsed.toolName,
      ...(typeof parsed.url === 'string' ? { url: parsed.url } : {}),
    };
  } catch {
    return null;
  }
}

export function parseForkRow(
  raw: unknown,
): IDesktopLocalThreadForkRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  return {
    childThreadId: readStringField(raw, 'child_thread_id'),
    createdAt: readStringField(raw, 'created_at'),
    forkId: readStringField(raw, 'fork_id'),
    parentThreadId: readStringField(raw, 'parent_thread_id'),
    sourceTurnId: readNullableStringField(raw, 'source_turn_id'),
    title: readStringField(raw, 'title'),
  };
}

export function parseDelegationRow(
  raw: unknown,
): IDesktopLocalDelegationRecord | null {
  if (!isRecord(raw)) {
    return null;
  }
  const roleRaw = readStringField(raw, 'role');
  const role: ContentSpecialistRole = isContentSpecialistRole(roleRaw)
    ? roleRaw
    : 'orchestrator';
  const runtimeRaw = readStringField(raw, 'runtime_key');
  const runtimeKey: AgentExternalRuntimeKey = isAgentExternalRuntimeKey(
    runtimeRaw,
  )
    ? runtimeRaw
    : 'local/claude-cli';
  return {
    brandId: readNullableStringField(raw, 'brand_id'),
    brief: readStringField(raw, 'brief'),
    childThreadId: readStringField(raw, 'child_thread_id'),
    completedAt: readNullableStringField(raw, 'completed_at'),
    createdAt: readStringField(raw, 'created_at'),
    model: readNullableStringField(raw, 'model'),
    parentThreadId: readStringField(raw, 'parent_thread_id'),
    role,
    runtimeKey,
    status: parseDelegationStatus(readStringField(raw, 'status')),
    summary: readNullableStringField(raw, 'summary'),
    taskId: readStringField(raw, 'task_id'),
    title: readStringField(raw, 'title'),
    updatedAt: readStringField(raw, 'updated_at'),
    workflowSlug: readNullableStringField(raw, 'workflow_slug'),
    workspaceFolder: readNullableStringField(raw, 'workspace_folder'),
  };
}

function parseDecisionOptions(
  rawJson: string,
): IDesktopCreativeDecisionOption[] {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const options: IDesktopCreativeDecisionOption[] = [];
    for (const item of parsed) {
      if (
        !isRecord(item) ||
        typeof item.id !== 'string' ||
        typeof item.label !== 'string'
      ) {
        continue;
      }
      options.push({
        ...(typeof item.description === 'string'
          ? { description: item.description }
          : {}),
        id: item.id,
        label: item.label,
        ...(typeof item.previewUrl === 'string'
          ? { previewUrl: item.previewUrl }
          : {}),
        ...(typeof item.requireReason === 'boolean'
          ? { requireReason: item.requireReason }
          : {}),
      });
    }
    return options;
  } catch {
    return [];
  }
}

export function parseDecisionRow(
  raw: unknown,
): IDesktopCreativeDecisionItem | null {
  if (!isRecord(raw)) {
    return null;
  }
  const description = readNullableStringField(raw, 'description');
  return {
    answeredAt: readNullableStringField(raw, 'answered_at'),
    createdAt: readStringField(raw, 'created_at'),
    decisionId: readStringField(raw, 'decision_id'),
    ...(description ? { description } : {}),
    kind: parseDecisionKind(readStringField(raw, 'kind')),
    options: parseDecisionOptions(readStringField(raw, 'options_json')),
    reason: readNullableStringField(raw, 'reason'),
    selectedOptionId: readNullableStringField(raw, 'selected_option_id'),
    status: parseDecisionStatus(readStringField(raw, 'status')),
    threadId: readStringField(raw, 'thread_id'),
    title: readStringField(raw, 'title'),
    turnId: readNullableStringField(raw, 'turn_id'),
  };
}
