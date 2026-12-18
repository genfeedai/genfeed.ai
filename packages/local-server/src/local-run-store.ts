import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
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
import {
  LOCAL_RUN_STORE_SCHEMA_SQL,
  type LocalRunEventRecord,
  type LocalRunRecord,
  type LocalRunStatus,
  parseDecisionRow,
  parseDelegationRow,
  parseEventRow,
  parseForkRow,
  parseOutputRow,
  parseRunRow,
  readNullableStringField,
} from './local-run-store.helpers';
import { buildMcpOutputKey } from './mcp-output-extractor';

export type { LocalRunEventRecord, LocalRunRecord, LocalRunStatus };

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
    this.db.exec(LOCAL_RUN_STORE_SCHEMA_SQL);
    this.ensureColumn('local_delegations', 'brand_id', 'TEXT');
    this.ensureColumn('local_delegations', 'workspace_folder', 'TEXT');
  }

  private ensureColumn(
    table: string,
    column: string,
    definition: string,
  ): void {
    const rows = this.db.prepare(`PRAGMA table_info(${table})`).all();
    const exists = rows.some((row) => isRecord(row) && row.name === column);
    if (!exists) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  /**
   * Transitions runs left in `running` from a prior process crash to `failed`
   * so startup recovery never leaves stale active turns behind.
   */
  retireOrphanedRuns(
    reason = 'Local control plane restarted before turn finished.',
  ): number {
    const timestamp = this.now().toISOString();
    const errorCode = 'process-interrupted';
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db
        .prepare(`
          INSERT INTO local_run_events (turn_id, thread_id, kind, payload_json, created_at)
          SELECT turn_id, thread_id, 'run.failed', ?, COALESCE(completed_at, ?)
          FROM local_runs WHERE status = 'running'
        `)
        .run(JSON.stringify({ errorCode, errorMessage: reason }), timestamp);
      const info = this.db
        .prepare(`
          UPDATE local_runs
          SET status = 'failed',
              error_code = ?,
              error_message = ?,
              completed_at = COALESCE(completed_at, ?),
              updated_at = ?
          WHERE status = 'running'
        `)
        .run(errorCode, reason, timestamp, timestamp);
      this.db.exec('COMMIT');
      return Number(info.changes);
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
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
    const existing = this.db
      .prepare(
        'SELECT active_runtime_key FROM local_thread_bindings WHERE thread_id = ?',
      )
      .get(input.threadId);
    const previousRuntimeKey = isRecord(existing)
      ? readNullableStringField(existing, 'active_runtime_key')
      : null;
    const isRuntimeChange =
      input.activeRuntimeKey != null &&
      previousRuntimeKey !== null &&
      previousRuntimeKey !== input.activeRuntimeKey;
    // A session id and model belong to one runtime. When the runtime changes,
    // keep only values the caller supplied for the new runtime instead of
    // silently inheriting the previous runtime's session/model.
    const modelAssignment =
      isRuntimeChange || input.activeModel !== undefined
        ? 'excluded.active_model'
        : 'COALESCE(excluded.active_model, local_thread_bindings.active_model)';
    const sessionAssignment =
      isRuntimeChange || input.activeSessionId !== undefined
        ? 'excluded.active_session_id'
        : 'COALESCE(excluded.active_session_id, local_thread_bindings.active_session_id)';
    this.db
      .prepare(`
        INSERT INTO local_thread_bindings (
          thread_id, active_runtime_key, active_model, active_session_id,
          parent_thread_id, source_turn_id, specialist_role, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(thread_id) DO UPDATE SET
          active_runtime_key = COALESCE(excluded.active_runtime_key, local_thread_bindings.active_runtime_key),
          active_model = ${modelAssignment},
          active_session_id = ${sessionAssignment},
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

  /**
   * A child thread id must be new. Reusing an existing id would let a
   * fork/delegation rebind, and later read or cancel, an unrelated thread.
   */
  private assertChildThreadIdAvailable(
    parentThreadId: string,
    childThreadId: string,
  ): void {
    if (childThreadId === parentThreadId) {
      throw new Error(
        'A child thread id must differ from its parent thread id.',
      );
    }
    const existing = this.db
      .prepare(
        'SELECT parent_thread_id FROM local_thread_bindings WHERE thread_id = ?',
      )
      .get(childThreadId);
    if (!isRecord(existing)) {
      return;
    }
    throw new Error('Child thread id is already bound to a thread.');
  }

  forkThread(
    input: IDesktopLocalThreadForkRequest & { childThreadId: string },
  ): IDesktopLocalThreadForkRecord {
    const createdAt = this.now().toISOString();
    const forkId = `fork_${crypto.randomBytes(10).toString('base64url')}`;
    const childThreadId = input.childThreadId.trim();
    if (!childThreadId) throw new Error('A child thread id is required.');
    this.assertChildThreadIdAvailable(input.parentThreadId, childThreadId);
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
    this.assertChildThreadIdAvailable(input.parentThreadId, childThreadId);
    const runtimeKey = input.runtimeKey ?? specialist.defaultRuntimeKey;
    const workflowSlug =
      input.workflowSlug?.trim() || specialist.defaultWorkflowSlug;
    if (
      workflowSlug &&
      !WORKFLOW_CATALOG_DATA.some((entry) => entry.key === workflowSlug)
    ) {
      throw new Error('Unknown catalog workflow.');
    }

    this.db
      .prepare(`
        INSERT INTO local_delegations (
          task_id, parent_thread_id, child_thread_id, role, title, brief,
          runtime_key, model, workflow_slug, brand_id, workspace_folder,
          status, summary, created_at, completed_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', NULL, ?, NULL, ?)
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
        input.brandId?.trim() || null,
        input.workspaceFolder?.trim() || null,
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
    childThreadId?: string | null;
    status: DesktopLocalDelegationStatus;
    summary?: string | null;
    taskId: string;
  }): IDesktopLocalDelegationRecord | null {
    if (this.isClosed) {
      return null;
    }
    const timestamp = this.now().toISOString();
    if (input.childThreadId) {
      const delegation = this.getDelegation(input.taskId);
      if (!delegation) return null;
      const child = this.getThreadLineage(input.childThreadId);
      if (
        input.childThreadId === delegation.parentThreadId ||
        (child.parentThreadId &&
          child.parentThreadId !== delegation.parentThreadId)
      ) {
        throw new Error('Invalid delegation child thread.');
      }
      this.upsertThreadBinding({
        threadId: input.childThreadId,
        parentThreadId: delegation.parentThreadId,
        specialistRole: delegation.role,
      });
    }
    const isTerminal =
      input.status === 'completed' ||
      input.status === 'failed' ||
      input.status === 'cancelled';

    this.db
      .prepare(`
        UPDATE local_delegations
        SET status = ?,
            child_thread_id = COALESCE(?, child_thread_id),
            summary = COALESCE(?, summary),
            completed_at = CASE WHEN ? THEN COALESCE(completed_at, ?) ELSE completed_at END,
            updated_at = ?
        WHERE task_id = ?
      `)
      .run(
        input.status,
        input.childThreadId?.trim() || null,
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
