import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type { IDesktopCliAgentMcpOutput } from '@genfeedai/contracts/desktop';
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

/**
 * Durable SQLite WAL store for local control-plane runs, provider session
 * bindings, append-only orchestration events, and gateway-intercepted outputs.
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

    this.recordRunEvent(input.turnId, input.threadId, 'run.started', {
      model: input.model ?? null,
      runtimeKey: input.runtimeKey,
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

  close(): void {
    if (this.isClosed) {
      return;
    }
    this.isClosed = true;
    this.db.close();
  }
}
