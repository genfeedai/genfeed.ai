import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
  IDesktopCreativeDecisionAnswerRequest,
  IDesktopCreativeDecisionItem,
  IDesktopCreativeDecisionOption,
  IDesktopLocalDelegateTaskRequest,
  IDesktopLocalDelegationRecord,
  IDesktopLocalThreadForkRecord,
  IDesktopLocalThreadForkRequest,
  IDesktopLocalThreadLineage,
} from '@genfeedai/contracts/desktop';
import {
  getContentSpecialist,
  isContentSpecialistRole,
} from './content-specialist-roster';
import { buildMcpOutputKey } from './mcp-output-extractor';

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

export interface RecordRunStartInput {
  model?: string | null;
  runtimeKey: string;
  sessionId?: string | null;
  specialistRole?: ContentSpecialistRole | null;
  startedAt?: string;
  threadId: string;
  turnId: string;
  workspaceFolder?: string | null;
}

export interface RecordRunFinishInput {
  completedAt?: string;
  errorCode?: string | null;
  errorMessage?: string | null;
  model?: string | null;
  sessionId?: string | null;
  status: Exclude<LocalRunStatus, 'running'>;
  turnId: string;
}

export interface ListLocalRunsOptions {
  limit?: number;
  status?: LocalRunStatus;
  threadId?: string;
}

export interface CreateCreativeDecisionInput {
  description?: string;
  kind: DesktopCreativeDecisionKind;
  options: IDesktopCreativeDecisionOption[];
  threadId: string;
  title: string;
  turnId?: string | null;
}

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

function readStringField(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === 'string' ? value : '';
}

function readNullableStringField(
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

function parseRunRow(raw: unknown): LocalRunRecord | null {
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

function parseEventRow(raw: unknown): LocalRunEventRecord | null {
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

function parseOutputRow(raw: unknown): IDesktopCliAgentMcpOutput | null {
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

function parseForkRow(raw: unknown): IDesktopLocalThreadForkRecord | null {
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

function parseDelegationRow(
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

function parseDecisionRow(raw: unknown): IDesktopCreativeDecisionItem | null {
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

/**
 * Durable SQLite WAL store for local control-plane runs, provider session
 * bindings, thread forks, content specialist delegations, Creative Decision
 * Inbox items, append-only orchestration events, and intercepted MCP outputs.
 */
export class LocalRunStore {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;
  private isClosed = false;

  constructor(databasePath: string, options?: { now?: () => Date }) {
    this.now = options?.now ?? (() => new Date());

    if (databasePath !== ':memory:') {
      const dir = path.dirname(databasePath);
      fs.mkdirSync(dir, { mode: 0o700, recursive: true });
    }

    this.db = new DatabaseSync(databasePath);
    if (databasePath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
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
    `);
  }

  /**
   * Transitions runs left in `running` from a prior process crash to `failed`
   * so startup recovery never leaves stale active turns behind.
   */
  retireOrphanedRuns(
    reason = 'Local control plane restarted before turn finished.',
  ): number {
    const timestamp = this.now().toISOString();
    const stmt = this.db.prepare(`
      UPDATE local_runs
      SET status = 'failed',
          error_code = 'process-interrupted',
          error_message = ?,
          completed_at = COALESCE(completed_at, ?),
          updated_at = ?
      WHERE status = 'running'
    `);
    const info = stmt.run(reason, timestamp, timestamp);
    return Number(info.changes);
  }

  recordRunStart(input: RecordRunStartInput): LocalRunRecord {
    const startedAt = input.startedAt ?? this.now().toISOString();
    this.db
      .prepare(`
        INSERT INTO local_runs (
          turn_id, thread_id, runtime_key, model, session_id,
          workspace_folder, status, started_at, completed_at,
          error_code, error_message, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'running', ?, NULL, NULL, NULL, ?)
        ON CONFLICT(turn_id) DO UPDATE SET
          thread_id = excluded.thread_id,
          runtime_key = excluded.runtime_key,
          model = COALESCE(excluded.model, local_runs.model),
          session_id = COALESCE(excluded.session_id, local_runs.session_id),
          workspace_folder = COALESCE(excluded.workspace_folder, local_runs.workspace_folder),
          status = 'running',
          updated_at = excluded.updated_at
      `)
      .run(
        input.turnId,
        input.threadId,
        input.runtimeKey,
        input.model ?? null,
        input.sessionId ?? null,
        input.workspaceFolder ?? null,
        startedAt,
        startedAt,
      );

    this.upsertThreadBinding({
      activeModel: input.model ?? null,
      activeRuntimeKey: input.runtimeKey,
      activeSessionId: input.sessionId ?? null,
      ...(input.specialistRole !== undefined
        ? { specialistRole: input.specialistRole }
        : {}),
      threadId: input.threadId,
      updatedAt: startedAt,
    });

    this.recordRunEvent(input.turnId, input.threadId, 'run.started', {
      model: input.model ?? null,
      runtimeKey: input.runtimeKey,
      ...(input.specialistRole ? { specialistRole: input.specialistRole } : {}),
      workspaceFolder: input.workspaceFolder ?? null,
    });

    const created = this.getRun(input.turnId);
    if (!created) {
      throw new Error(`Failed to persist local run ${input.turnId}.`);
    }
    return created;
  }

  recordRunEvent(
    turnId: string,
    threadId: string,
    kind: string,
    payload: Record<string, unknown>,
  ): void {
    if (this.isClosed) {
      return;
    }
    const createdAt = this.now().toISOString();
    this.db
      .prepare(`
        INSERT INTO local_run_events (turn_id, thread_id, kind, payload_json, created_at)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(turnId, threadId, kind, JSON.stringify(payload), createdAt);
  }

  /**
   * Persists newly intercepted structured MCP outputs for a turn and returns
   * only the outputs that were not already recorded for that turn.
   */
  recordRunOutputs(
    turnId: string,
    threadId: string,
    outputs: readonly IDesktopCliAgentMcpOutput[],
  ): IDesktopCliAgentMcpOutput[] {
    if (this.isClosed || outputs.length === 0) {
      return [];
    }

    const createdAt = this.now().toISOString();
    const insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO local_run_outputs (
        turn_id, thread_id, output_key, output_json, created_at
      ) VALUES (?, ?, ?, ?, ?)
    `);

    const inserted: IDesktopCliAgentMcpOutput[] = [];
    for (const output of outputs) {
      const outputKey = buildMcpOutputKey(output);
      const info = insertStmt.run(
        turnId,
        threadId,
        outputKey,
        JSON.stringify(output),
        createdAt,
      );
      if (Number(info.changes) > 0) {
        inserted.push(output);
      }
    }

    if (inserted.length > 0) {
      this.recordRunEvent(turnId, threadId, 'mcp.outputs_intercepted', {
        count: inserted.length,
        tools: [...new Set(inserted.map((entry) => entry.toolName))],
      });
    }

    return inserted;
  }

  recordRunFinish(input: RecordRunFinishInput): LocalRunRecord | null {
    if (this.isClosed) {
      return null;
    }
    const completedAt = input.completedAt ?? this.now().toISOString();
    this.db
      .prepare(`
        UPDATE local_runs
        SET status = ?,
            model = COALESCE(?, model),
            session_id = COALESCE(?, session_id),
            error_code = ?,
            error_message = ?,
            completed_at = ?,
            updated_at = ?
        WHERE turn_id = ?
      `)
      .run(
        input.status,
        input.model ?? null,
        input.sessionId ?? null,
        input.errorCode ?? null,
        input.errorMessage ?? null,
        completedAt,
        completedAt,
        input.turnId,
      );

    const updated = this.getRun(input.turnId);
    if (updated) {
      this.upsertThreadBinding({
        activeModel: updated.model,
        activeRuntimeKey: updated.runtimeKey,
        activeSessionId: updated.sessionId,
        threadId: updated.threadId,
        updatedAt: completedAt,
      });
      this.recordRunEvent(
        updated.turnId,
        updated.threadId,
        `run.${input.status}`,
        {
          ...(input.errorCode ? { errorCode: input.errorCode } : {}),
          ...(input.errorMessage ? { errorMessage: input.errorMessage } : {}),
          ...(input.model ? { model: input.model } : {}),
          ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        },
      );
    }
    return updated;
  }

  getRun(turnId: string): LocalRunRecord | null {
    const row = this.db
      .prepare('SELECT * FROM local_runs WHERE turn_id = ?')
      .get(turnId);
    return parseRunRow(row);
  }

  listRuns(options?: ListLocalRunsOptions): LocalRunRecord[] {
    const limit = Math.max(
      1,
      Math.min(options?.limit ?? DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT),
    );
    const clauses: string[] = [];
    const params: (number | string)[] = [];

    if (options?.threadId) {
      clauses.push('thread_id = ?');
      params.push(options.threadId);
    }
    if (options?.status) {
      clauses.push('status = ?');
      params.push(options.status);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT * FROM local_runs ${where} ORDER BY started_at DESC LIMIT ?`,
      )
      .all(...params, limit);

    return rows.flatMap((row) => {
      const parsed = parseRunRow(row);
      return parsed ? [parsed] : [];
    });
  }

  listRunEvents(turnId: string, limit = 200): LocalRunEventRecord[] {
    const boundedLimit = Math.max(1, Math.min(limit, 1_000));
    const rows = this.db
      .prepare(
        'SELECT * FROM local_run_events WHERE turn_id = ? ORDER BY id ASC LIMIT ?',
      )
      .all(turnId, boundedLimit);

    return rows.flatMap((row) => {
      const parsed = parseEventRow(row);
      return parsed ? [parsed] : [];
    });
  }

  listRunOutputs(turnId: string): IDesktopCliAgentMcpOutput[] {
    const rows = this.db
      .prepare(
        'SELECT output_json FROM local_run_outputs WHERE turn_id = ? ORDER BY id ASC',
      )
      .all(turnId);

    return rows.flatMap((row) => {
      const parsed = parseOutputRow(row);
      return parsed ? [parsed] : [];
    });
  }

  upsertThreadBinding(input: {
    activeModel?: string | null;
    activeRuntimeKey?: string | null;
    activeSessionId?: string | null;
    parentThreadId?: string | null;
    sourceTurnId?: string | null;
    specialistRole?: ContentSpecialistRole | null;
    threadId: string;
    updatedAt?: string;
  }): void {
    if (this.isClosed) {
      return;
    }
    const updatedAt = input.updatedAt ?? this.now().toISOString();
    this.db
      .prepare(`
        INSERT INTO local_thread_bindings (
          thread_id, active_runtime_key, active_model, active_session_id,
          parent_thread_id, source_turn_id, specialist_role, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET
          active_runtime_key = COALESCE(excluded.active_runtime_key, local_thread_bindings.active_runtime_key),
          active_model = COALESCE(excluded.active_model, local_thread_bindings.active_model),
          active_session_id = COALESCE(excluded.active_session_id, local_thread_bindings.active_session_id),
          parent_thread_id = COALESCE(excluded.parent_thread_id, local_thread_bindings.parent_thread_id),
          source_turn_id = COALESCE(excluded.source_turn_id, local_thread_bindings.source_turn_id),
          specialist_role = COALESCE(excluded.specialist_role, local_thread_bindings.specialist_role),
          updated_at = excluded.updated_at
      `)
      .run(
        input.threadId,
        input.activeRuntimeKey ?? null,
        input.activeModel ?? null,
        input.activeSessionId ?? null,
        input.parentThreadId ?? null,
        input.sourceTurnId ?? null,
        input.specialistRole ?? null,
        updatedAt,
      );
  }

  forkThread(
    input: IDesktopLocalThreadForkRequest,
  ): IDesktopLocalThreadForkRecord {
    const createdAt = this.now().toISOString();
    const forkId = `fork_${crypto.randomBytes(10).toString('base64url')}`;
    const childThreadId =
      input.childThreadId?.trim() ||
      `fork-thread-${crypto.randomBytes(8).toString('base64url')}`;
    const title = input.title?.trim() || 'Variation branch';
    const parentLineage = this.getThreadLineage(input.parentThreadId);

    this.db
      .prepare(`
        INSERT INTO local_thread_forks (
          fork_id, parent_thread_id, child_thread_id, source_turn_id, title, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(
        forkId,
        input.parentThreadId,
        childThreadId,
        input.sourceTurnId ?? null,
        title,
        createdAt,
      );

    this.upsertThreadBinding({
      activeModel: parentLineage.activeModel,
      activeRuntimeKey: parentLineage.activeRuntimeKey,
      parentThreadId: input.parentThreadId,
      sourceTurnId: input.sourceTurnId ?? null,
      specialistRole: parentLineage.specialistRole,
      threadId: childThreadId,
      updatedAt: createdAt,
    });

    return {
      childThreadId,
      createdAt,
      forkId,
      parentThreadId: input.parentThreadId,
      sourceTurnId: input.sourceTurnId ?? null,
      title,
    };
  }

  getThreadLineage(threadId: string): IDesktopLocalThreadLineage {
    const binding = this.db
      .prepare('SELECT * FROM local_thread_bindings WHERE thread_id = ?')
      .get(threadId);
    const bindingRecord = isRecord(binding) ? binding : null;
    const roleRaw = bindingRecord
      ? readNullableStringField(bindingRecord, 'specialist_role')
      : null;

    const forkRows = this.db
      .prepare(
        'SELECT * FROM local_thread_forks WHERE parent_thread_id = ? ORDER BY created_at DESC',
      )
      .all(threadId);

    return {
      activeModel: bindingRecord
        ? readNullableStringField(bindingRecord, 'active_model')
        : null,
      activeRuntimeKey: bindingRecord
        ? readNullableStringField(bindingRecord, 'active_runtime_key')
        : null,
      activeSessionId: bindingRecord
        ? readNullableStringField(bindingRecord, 'active_session_id')
        : null,
      childDelegations: this.listDelegations(threadId),
      childForks: forkRows.flatMap((row) => {
        const parsed = parseForkRow(row);
        return parsed ? [parsed] : [];
      }),
      parentThreadId: bindingRecord
        ? readNullableStringField(bindingRecord, 'parent_thread_id')
        : null,
      sourceTurnId: bindingRecord
        ? readNullableStringField(bindingRecord, 'source_turn_id')
        : null,
      specialistRole: isContentSpecialistRole(roleRaw) ? roleRaw : null,
      threadId,
    };
  }

  createDelegation(
    input: IDesktopLocalDelegateTaskRequest,
  ): IDesktopLocalDelegationRecord {
    const specialist = getContentSpecialist(input.role);
    const createdAt = this.now().toISOString();
    const taskId = `task_${crypto.randomBytes(10).toString('base64url')}`;
    const childThreadId =
      input.childThreadId?.trim() ||
      `child-${input.role}-${crypto.randomBytes(6).toString('base64url')}`;
    const runtimeKey = input.runtimeKey ?? specialist.defaultRuntimeKey;
    const workflowSlug =
      input.workflowSlug !== undefined
        ? input.workflowSlug
        : specialist.defaultWorkflowSlug;

    this.db
      .prepare(`
        INSERT INTO local_delegations (
          task_id, parent_thread_id, child_thread_id, role, title, brief,
          runtime_key, model, workflow_slug, status, summary,
          created_at, completed_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', NULL, ?, NULL, ?)
      `)
      .run(
        taskId,
        input.parentThreadId,
        childThreadId,
        input.role,
        input.title.trim() || specialist.name,
        input.brief.trim(),
        runtimeKey,
        input.model ?? null,
        workflowSlug,
        createdAt,
        createdAt,
      );

    this.upsertThreadBinding({
      activeModel: input.model ?? null,
      activeRuntimeKey: runtimeKey,
      parentThreadId: input.parentThreadId,
      specialistRole: input.role,
      threadId: childThreadId,
      updatedAt: createdAt,
    });

    const created = this.getDelegation(taskId);
    if (!created) {
      throw new Error(`Failed to persist delegation ${taskId}.`);
    }
    return created;
  }

  updateDelegationStatus(input: {
    status: DesktopLocalDelegationStatus;
    summary?: string | null;
    taskId: string;
  }): IDesktopLocalDelegationRecord | null {
    if (this.isClosed) {
      return null;
    }
    const timestamp = this.now().toISOString();
    const isTerminal =
      input.status === 'completed' ||
      input.status === 'failed' ||
      input.status === 'cancelled';

    this.db
      .prepare(`
        UPDATE local_delegations
        SET status = ?,
            summary = COALESCE(?, summary),
            completed_at = CASE WHEN ? THEN COALESCE(completed_at, ?) ELSE completed_at END,
            updated_at = ?
        WHERE task_id = ?
      `)
      .run(
        input.status,
        input.summary ?? null,
        isTerminal ? 1 : 0,
        timestamp,
        timestamp,
        input.taskId,
      );

    return this.getDelegation(input.taskId);
  }

  getDelegation(taskId: string): IDesktopLocalDelegationRecord | null {
    const row = this.db
      .prepare('SELECT * FROM local_delegations WHERE task_id = ?')
      .get(taskId);
    return parseDelegationRow(row);
  }

  listDelegations(parentThreadId?: string): IDesktopLocalDelegationRecord[] {
    const rows = parentThreadId
      ? this.db
          .prepare(
            'SELECT * FROM local_delegations WHERE parent_thread_id = ? ORDER BY created_at DESC LIMIT 100',
          )
          .all(parentThreadId)
      : this.db
          .prepare(
            'SELECT * FROM local_delegations ORDER BY created_at DESC LIMIT 100',
          )
          .all();

    return rows.flatMap((row) => {
      const parsed = parseDelegationRow(row);
      return parsed ? [parsed] : [];
    });
  }

  createDecision(
    input: CreateCreativeDecisionInput,
  ): IDesktopCreativeDecisionItem {
    if (input.options.length === 0) {
      throw new Error('Creative decision requires at least one option.');
    }
    const createdAt = this.now().toISOString();
    const decisionId = `dec_${crypto.randomBytes(10).toString('base64url')}`;

    this.db
      .prepare(`
        INSERT INTO local_creative_decisions (
          decision_id, thread_id, turn_id, kind, title, description,
          options_json, status, selected_option_id, reason, created_at, answered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, NULL)
      `)
      .run(
        decisionId,
        input.threadId,
        input.turnId ?? null,
        input.kind,
        input.title.trim(),
        input.description?.trim() || null,
        JSON.stringify(input.options),
        createdAt,
      );

    const created = this.getDecision(decisionId);
    if (!created) {
      throw new Error(`Failed to persist decision ${decisionId}.`);
    }
    return created;
  }

  getDecision(decisionId: string): IDesktopCreativeDecisionItem | null {
    const row = this.db
      .prepare('SELECT * FROM local_creative_decisions WHERE decision_id = ?')
      .get(decisionId);
    return parseDecisionRow(row);
  }

  listDecisions(
    status?: DesktopCreativeDecisionStatus,
  ): IDesktopCreativeDecisionItem[] {
    const rows = status
      ? this.db
          .prepare(
            'SELECT * FROM local_creative_decisions WHERE status = ? ORDER BY created_at DESC LIMIT 100',
          )
          .all(status)
      : this.db
          .prepare(
            'SELECT * FROM local_creative_decisions ORDER BY created_at DESC LIMIT 100',
          )
          .all();

    return rows.flatMap((row) => {
      const parsed = parseDecisionRow(row);
      return parsed ? [parsed] : [];
    });
  }

  countPendingDecisions(): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM local_creative_decisions WHERE status = 'pending'",
      )
      .get();
    if (!isRecord(row)) {
      return 0;
    }
    return typeof row.count === 'number' ? row.count : Number(row.count) || 0;
  }

  answerDecision(
    input: IDesktopCreativeDecisionAnswerRequest,
  ): IDesktopCreativeDecisionItem | null {
    const existing = this.getDecision(input.decisionId);
    if (existing?.status !== 'pending') {
      return null;
    }
    const option = existing.options.find((item) => item.id === input.optionId);
    if (!option) {
      throw new Error(`Unknown option id "${input.optionId}" for decision.`);
    }
    if (option.requireReason && !input.reason?.trim()) {
      throw new Error('This option requires a brief reason.');
    }

    const answeredAt = this.now().toISOString();
    this.db
      .prepare(`
        UPDATE local_creative_decisions
        SET status = 'answered',
            selected_option_id = ?,
            reason = ?,
            answered_at = ?
        WHERE decision_id = ? AND status = 'pending'
      `)
      .run(
        option.id,
        input.reason?.trim() || null,
        answeredAt,
        input.decisionId,
      );

    return this.getDecision(input.decisionId);
  }

  withdrawDecision(
    decisionId: string,
    reason?: string,
  ): IDesktopCreativeDecisionItem | null {
    const existing = this.getDecision(decisionId);
    if (existing?.status !== 'pending') {
      return null;
    }
    const answeredAt = this.now().toISOString();
    this.db
      .prepare(`
        UPDATE local_creative_decisions
        SET status = 'withdrawn',
            reason = ?,
            answered_at = ?
        WHERE decision_id = ? AND status = 'pending'
      `)
      .run(reason?.trim() || null, answeredAt, decisionId);

    return this.getDecision(decisionId);
  }

  close(): void {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    this.db.close();
  }
}
