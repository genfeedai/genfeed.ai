import { sleep } from '@genfeedai/helpers/async/sleep.helper';
import type { BotHttpAdapter } from './bot-internal-api-client';
import {
  extractWorkflowExecutionSnapshot,
  isWorkflowExecutionTerminalStatus,
} from './workflow-executions';

/** Workflow executions also need `PATCH`, to cancel a run. */
export interface BotWorkflowHttpAdapter extends BotHttpAdapter {
  patch<T>(
    url: string,
    body: unknown,
    headers?: Record<string, string>,
  ): Promise<T>;
}

export interface BotWorkflowExecutionClientOptions {
  apiKey?: string;
  apiUrl: string;
  http: BotWorkflowHttpAdapter;
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
}

/**
 * Internal workflow-execution transport shared by the channel bot managers.
 */
export class BotWorkflowExecutionClient {
  constructor(private readonly options: BotWorkflowExecutionClientOptions) {}

  private authHeaders(): Record<string, string> | undefined {
    return this.options.apiKey
      ? { Authorization: `Bearer ${this.options.apiKey}` }
      : undefined;
  }

  private executionsUrl(orgId: string): string {
    return `${this.options.apiUrl}/v1/internal/orgs/${orgId}/workflow-executions`;
  }

  async create(
    orgId: string,
    workflowId: string,
    inputValues: Record<string, unknown>,
    metadata?: Record<string, unknown>,
  ): Promise<string> {
    const data = await this.options.http.post<unknown>(
      this.executionsUrl(orgId),
      { inputValues, metadata, workflowId },
      this.authHeaders(),
    );
    const execution = extractWorkflowExecutionSnapshot(data);

    if (!execution.executionId) {
      throw new Error('Workflow execution did not return an execution id');
    }

    return execution.executionId;
  }

  async get(orgId: string, executionId: string) {
    const data = await this.options.http.get<unknown>(
      `${this.executionsUrl(orgId)}/${executionId}`,
      this.authHeaders(),
    );

    return extractWorkflowExecutionSnapshot(data);
  }

  async cancel(orgId: string, executionId: string): Promise<void> {
    await this.options.http.patch(
      `${this.executionsUrl(orgId)}/${executionId}`,
      { status: 'cancelled' },
      this.authHeaders(),
    );
  }

  async waitForTerminal(orgId: string, executionId: string) {
    const { pollIntervalMs = 2000, pollTimeoutMs = 300000 } = this.options;
    const startedAt = Date.now();

    while (Date.now() - startedAt < pollTimeoutMs) {
      const execution = await this.get(orgId, executionId);

      if (isWorkflowExecutionTerminalStatus(execution.status)) {
        return execution;
      }

      await sleep(pollIntervalMs);
    }

    throw new Error('Workflow execution polling timed out');
  }
}
