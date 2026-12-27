import { randomUUID } from 'node:crypto';
import {
  AGENT_EXTERNAL_RUNTIME_SESSION_ID_PATTERN,
  type AgentExternalRuntimeKey,
  isAgentExternalRuntimeKey,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import { MCP_ORGANIZATION_HEADER } from '@genfeedai/contracts/constants/api-key-presets.constant';
import type { ModelChoices } from '@genfeedai/contracts/constants/generation-choices.constant';
import type {
  IDesktopAgent,
  IDesktopAgentRun,
  IDesktopAgentRunResult,
  IDesktopAnalytics,
  IDesktopCloudAgentThread,
  IDesktopCloudProject,
  IDesktopDataResult,
  IDesktopDataService,
  IDesktopEnvironment,
  IDesktopGeneratedContent,
  IDesktopGenerationOptions,
  IDesktopIngredient,
  IDesktopLocalThreadForkRequest,
  IDesktopPublishResult,
  IDesktopSession,
  IDesktopTrend,
  IDesktopWorkflow,
  IDesktopWorkflowRunResult,
} from '@genfeedai/contracts/desktop';
import type {
  IAgentDeviceCheckIn,
  IAgentPermissionRequestInput,
  IAgentRemoteControlSession,
  IAgentRemoteControlSessionInput,
} from '@genfeedai/contracts/interfaces/ai/agent-device.interface';
import type {
  IAgentExternalTurnInput,
  IAgentLocalTurnHold,
  IAgentLocalTurnLiveBatch,
  IAgentLocalTurnStartInput,
  IAgentLocalTurnState,
  IAgentThreadExternalRuntime,
} from '@genfeedai/contracts/interfaces/ai/agent-external-turn.interface';
import type { AgentUiAction } from '@genfeedai/contracts/interfaces/ai/agent-ui-action.interface';

const AGENT_RUN_STATUSES = new Set<IDesktopAgentRun['status']>([
  'completed',
  'failed',
  'pending',
  'queued',
  'running',
]);

/** What the receipt-backed draft route answers (`POST /posts/draft-generations`). */
interface DraftGenerationResponse {
  brandedReceipt?: { id?: string };
  description?: string;
  postId?: string;
}

const BRAND_REQUIRED_MESSAGE =
  'Link a Genfeed brand to this workspace before generating: cloud generation always runs under one brand.';

function maybeString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function maybeNumber(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value !== 'string' || value.trim().length === 0) {
    return undefined;
  }

  const nextValue = Number(value);
  return Number.isFinite(nextValue) ? nextValue : undefined;
}

function normalizeAgentRunStatus(value: unknown): IDesktopAgentRun['status'] {
  const status = typeof value === 'string' ? value.toLowerCase() : '';
  return AGENT_RUN_STATUSES.has(status as IDesktopAgentRun['status'])
    ? (status as IDesktopAgentRun['status'])
    : 'pending';
}

function runTimestamp(run: IDesktopAgentRun): number {
  const timestamp = new Date(run.completedAt ?? run.startedAt).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function mapAgentRun(
  run: Record<string, unknown>,
  fallbackId: string,
): IDesktopAgentRun {
  const completedAt = maybeString(run.completedAt ?? run.endedAt);
  const contentGenerated = maybeNumber(
    run.contentGenerated ?? run.generatedCount ?? run.outputCount,
  );
  const creditsUsed = maybeNumber(run.creditsUsed ?? run.creditCost);
  const message = maybeString(run.message);
  const outputSummary = maybeString(run.summary ?? run.outputSummary);
  const threadId = maybeString(run.threadId);
  const startedAt =
    maybeString(run.startedAt ?? run.createdAt) ??
    completedAt ??
    new Date(0).toISOString();

  return {
    ...(completedAt ? { completedAt } : {}),
    ...(contentGenerated !== undefined ? { contentGenerated } : {}),
    ...(creditsUsed !== undefined ? { creditsUsed } : {}),
    id: maybeString(run.id) ?? fallbackId,
    ...(message ? { message } : {}),
    ...(outputSummary ? { outputSummary } : {}),
    startedAt,
    status: normalizeAgentRunStatus(
      run.status ?? (completedAt ? 'completed' : undefined),
    ),
    ...(threadId ? { threadId } : {}),
  };
}

function readExternalRuntime(
  value: unknown,
): IAgentThreadExternalRuntime | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const record = value as Record<string, unknown>;
  if (!isAgentExternalRuntimeKey(record.runtimeKey)) {
    return null;
  }

  return {
    ...(typeof record.deviceId === 'string'
      ? { deviceId: record.deviceId }
      : {}),
    runtimeKey: record.runtimeKey,
    sessionId:
      typeof record.sessionId === 'string' &&
      AGENT_EXTERNAL_RUNTIME_SESSION_ID_PATTERN.test(record.sessionId)
        ? record.sessionId
        : null,
    updatedAt: maybeString(record.updatedAt) ?? new Date(0).toISOString(),
  };
}

function mapAgentThread(response: {
  data?: { attributes?: Record<string, unknown>; id?: string };
}): IDesktopCloudAgentThread {
  const id = maybeString(response.data?.id);
  if (!id) {
    throw new Error('Genfeed returned an agent thread without an id.');
  }

  const attributes = response.data?.attributes ?? {};
  return {
    brandId: maybeString(attributes.brandId) ?? null,
    externalRuntime: readExternalRuntime(attributes.externalRuntime),
    id,
    organizationId: maybeString(attributes.organizationId) ?? null,
    runtimeKey: maybeString(attributes.runtimeKey) ?? null,
  };
}

type AgentThreadResponse = {
  data?: { attributes?: Record<string, unknown>; id?: string };
};

const CLOUD_REQUEST_TIMEOUT_MS = 30_000;
const THREAD_HISTORY_LIMIT = 50;
export const DESKTOP_SESSION_REQUIRED_MESSAGE = 'Desktop session is required';

/** The API answered with an error status. */
async function readErrorCode(response: Response): Promise<string | null> {
  const body: { errors?: Array<{ code?: unknown }> } | null = await response
    .json()
    .catch(() => null);
  return maybeString(body?.errors?.[0]?.code) ?? null;
}

/** A saved message of a thread, as far as a local session needs it. */
export interface DesktopCloudThreadMessage {
  content: string;
  role: 'assistant' | 'user';
  /** The CLI session that wrote it. Null for the cloud's and the member's own. */
  sessionId: string | null;
}

export class DesktopCloudResponseError extends Error {
  constructor(
    readonly status: number,
    statusText: string,
    /** The API's own code for the refusal, when it sent one. */
    readonly code: string | null = null,
  ) {
    super(`Desktop cloud request failed: ${status} ${statusText}`);
  }
}

export class DesktopCloudService implements IDesktopDataService {
  constructor(
    private readonly environment: IDesktopEnvironment,
    private readonly getSession: () => IDesktopSession | null,
  ) {}

  private requireSession(session: IDesktopSession | null): IDesktopSession {
    if (!session) {
      throw new Error(DESKTOP_SESSION_REQUIRED_MESSAGE);
    }

    return session;
  }

  private async fetchJson<T>(pathname: string, init?: RequestInit): Promise<T> {
    const activeSession = this.requireSession(this.getSession());
    const timeoutSignal = AbortSignal.timeout(CLOUD_REQUEST_TIMEOUT_MS);
    const signal = init?.signal
      ? AbortSignal.any([init.signal, timeoutSignal])
      : timeoutSignal;
    const response = await fetch(`${this.environment.apiEndpoint}${pathname}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${activeSession.token}`,
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
      signal,
    });

    if (!response.ok) {
      throw new DesktopCloudResponseError(
        response.status,
        response.statusText,
        await readErrorCode(response),
      );
    }

    return (response.status === 204 ? undefined : await response.json()) as T;
  }

  async getAgentThread(threadId: string): Promise<IDesktopCloudAgentThread> {
    return mapAgentThread(
      await this.fetchJson<AgentThreadResponse>(
        `/agent/threads/${encodeURIComponent(threadId)}`,
      ),
    );
  }

  /** The thread's latest messages with text, oldest first. */
  async getAgentThreadMessages(
    threadId: string,
  ): Promise<DesktopCloudThreadMessage[]> {
    const response = await this.fetchJson<{
      data?: Array<{ attributes?: Record<string, unknown> }>;
    }>(
      `/agent/threads/${encodeURIComponent(threadId)}/messages?limit=${THREAD_HISTORY_LIMIT}`,
    );
    return (response.data ?? []).flatMap(({ attributes = {} }) => {
      const { content, metadata, role } = attributes;
      if (
        typeof content !== 'string' ||
        !content.trim() ||
        (role !== 'assistant' && role !== 'user')
      ) {
        return [];
      }
      const runtime = (
        metadata as { externalRuntime?: unknown } | null | undefined
      )?.externalRuntime;
      return [
        {
          content,
          role,
          sessionId: readExternalRuntime(runtime)?.sessionId ?? null,
        },
      ];
    });
  }

  /**
   * The cards the server kept for the tools a local CLI turn has run so far,
   * in the order they ran.
   */
  async getLocalTurnCards(
    threadId: string,
    turnId: string,
  ): Promise<AgentUiAction[]> {
    const response = await this.fetchJson<{ uiActions?: AgentUiAction[] }>(
      `/agent-tools/local-turns/${encodeURIComponent(threadId)}/${encodeURIComponent(turnId)}/cards`,
    );
    return Array.isArray(response.uiActions) ? response.uiActions : [];
  }

  async branchAgentThread(
    input: IDesktopLocalThreadForkRequest,
  ): Promise<string> {
    const response = await this.fetchJson<AgentThreadResponse>(
      `/agent/threads/${encodeURIComponent(input.parentThreadId)}/branches`,
      {
        body: JSON.stringify({
          sourceTurnId: input.sourceTurnId,
          title: input.title,
        }),
        method: 'POST',
      },
    );
    return mapAgentThread(response).id;
  }

  async createAgentThread(input: {
    brandId: string | null;
    modelChoices?: ModelChoices;
    /** Where to create it; omitted, the organization the member works in. */
    organizationId?: string | null;
    runtimeKey: AgentExternalRuntimeKey;
    source: string;
    title: string;
  }): Promise<IDesktopCloudAgentThread> {
    return mapAgentThread(
      await this.fetchJson<AgentThreadResponse>('/agent/threads', {
        body: JSON.stringify({
          ...(input.brandId ? { brandId: input.brandId } : {}),
          ...(input.modelChoices ? { modelChoices: input.modelChoices } : {}),
          runtimeKey: input.runtimeKey,
          source: input.source,
          title: input.title,
        }),
        ...(input.organizationId
          ? { headers: { [MCP_ORGANIZATION_HEADER]: input.organizationId } }
          : {}),
        method: 'POST',
      }),
    );
  }

  /**
   * Records a turn that ran on the user's own CLI subscription. The API
   * stores it without reserving Genfeed credits. A lost response is sent once
   * more: the API stores a turn id once, so that never adds the turn twice. A
   * request the API refused is not repeated.
   */
  async appendExternalAgentTurn(
    threadId: string,
    input: IAgentExternalTurnInput,
  ): Promise<IDesktopCloudAgentThread> {
    const send = () =>
      this.fetchJson<AgentThreadResponse>(
        `/agent/threads/${encodeURIComponent(threadId)}/external-turns`,
        {
          body: JSON.stringify(input),
          method: 'POST',
        },
      );
    const response = await send().catch((error: unknown) => {
      const isRefused =
        error instanceof DesktopCloudResponseError && error.status < 500;
      if (!input.turnId || isRefused) throw error;
      return send();
    });
    return mapAgentThread(response);
  }

  startLocalTurn(
    threadId: string,
    input: IAgentLocalTurnStartInput,
  ): Promise<IAgentLocalTurnHold> {
    return this.fetchJson<IAgentLocalTurnHold>(
      `/agent/threads/${encodeURIComponent(threadId)}/local-turns`,
      { body: JSON.stringify(input), method: 'POST' },
    );
  }

  async renewLocalTurn(
    threadId: string,
    turnId: string,
    fence: number,
  ): Promise<IAgentLocalTurnState> {
    return this.fetchJson<IAgentLocalTurnState>(
      `/agent/threads/${encodeURIComponent(threadId)}/local-turns/${encodeURIComponent(turnId)}/renewals`,
      { body: JSON.stringify({ fence }), method: 'POST' },
    );
  }

  /** Shows what a running local turn just did to everyone reading its thread. */
  async sendLocalTurnBatch(
    threadId: string,
    turnId: string,
    batch: IAgentLocalTurnLiveBatch,
  ): Promise<IAgentLocalTurnState> {
    return this.fetchJson<IAgentLocalTurnState>(
      `/agent/threads/${encodeURIComponent(threadId)}/local-turns/${encodeURIComponent(turnId)}/live-batches`,
      { body: JSON.stringify(batch), method: 'POST' },
    );
  }

  async releaseLocalTurn(
    threadId: string,
    turnId: string,
    fence: number,
  ): Promise<void> {
    await this.fetchJson(
      `/agent/threads/${encodeURIComponent(threadId)}/local-turns/${encodeURIComponent(turnId)}/releases`,
      { body: JSON.stringify({ fence }), method: 'POST' },
    );
  }

  /** Gets a credential to collect messages from the member's other clients. */
  async openRemoteControl(
    input: IAgentRemoteControlSessionInput,
  ): Promise<IAgentRemoteControlSession> {
    return this.fetchJson<IAgentRemoteControlSession>(
      '/agent/devices/remote-control-sessions',
      { body: JSON.stringify(input), method: 'POST' },
    );
  }

  async checkInDevice(credential: string): Promise<IAgentDeviceCheckIn> {
    return this.fetchJson<IAgentDeviceCheckIn>('/agent/devices/check-ins', {
      body: JSON.stringify({ credential }),
      method: 'POST',
    });
  }

  async openPermissionRequest(
    credential: string,
    input: IAgentPermissionRequestInput,
  ): Promise<void> {
    await this.fetchJson<void>('/agent/devices/permission-requests', {
      body: JSON.stringify({ ...input, credential }),
      method: 'POST',
    });
  }

  async closePermissionRequest(
    credential: string,
    requestId: string,
  ): Promise<void> {
    await this.fetchJson<void>(
      `/agent/devices/permission-requests/${encodeURIComponent(requestId)}/closures`,
      { body: JSON.stringify({ credential }), method: 'POST' },
    );
  }

  async turnOffRemoteControl(deviceId: string): Promise<void> {
    await this.fetchJson<void>(
      `/agent/devices/${encodeURIComponent(deviceId)}/remote-control`,
      { method: 'DELETE' },
    );
  }

  /** Gives a message back to the member when its turn could not start here. */
  async refuseRemoteMessage(threadId: string, turnId: string): Promise<void> {
    await this.fetchJson<void>(
      `/agent/threads/${encodeURIComponent(threadId)}/remote-messages/${encodeURIComponent(turnId)}/refusals`,
      { method: 'POST' },
    );
  }

  async listProjects(): Promise<IDesktopDataResult<IDesktopCloudProject[]>> {
    const response = await this.fetchJson<{
      data?: Array<{
        attributes?: Record<string, unknown>;
        id?: string;
      }>;
    }>('/editor-projects');

    return {
      data: (response.data ?? []).map((project) => ({
        id: project.id ?? '',
        name: String(project.attributes?.name ?? 'Untitled Project'),
        status: project.attributes?.status
          ? String(project.attributes.status)
          : undefined,
      })),
      status: 'success',
    };
  }

  /**
   * One receipt-backed draft: the server resolves the brand kit, makes one
   * provider call, saves the exact text as a DRAFT post and answers with its
   * receipt. A fresh request key per call, so a retry never replays another
   * generation's draft.
   */
  private async generateDraft(input: {
    brandId?: string;
    platform: string;
    prompt: string;
  }): Promise<{ description: string; postId?: string }> {
    if (!input.brandId) {
      throw new Error(BRAND_REQUIRED_MESSAGE);
    }

    const response = await this.fetchJson<DraftGenerationResponse>(
      '/posts/draft-generations',
      {
        body: JSON.stringify({
          brandId: input.brandId,
          platform: input.platform,
          prompt: input.prompt,
          requestKey: randomUUID(),
        }),
        method: 'POST',
      },
    );
    const description = maybeString(response.description);

    if (!description) {
      throw new Error('Genfeed server returned no generated content.');
    }

    return { description, postId: maybeString(response.postId) };
  }

  async generateHooks(
    topic: string,
    brandId?: string,
  ): Promise<IDesktopDataResult<string[]>> {
    const draft = await this.generateDraft({
      brandId,
      platform: 'twitter',
      prompt: `Write one scroll-stopping opening hook about: ${topic}`,
    });

    return {
      data: [draft.description],
      status: 'success',
    };
  }

  async generateContent(
    params: IDesktopGenerationOptions,
  ): Promise<IDesktopDataResult<IDesktopGeneratedContent>> {
    const draft = await this.generateDraft({
      brandId: params.brandId,
      platform: params.platform,
      prompt:
        params.brief !== undefined
          ? params.prompt
          : (params.sourceTrendTopic ?? params.prompt),
    });

    return {
      data: {
        content: draft.description,
        hooks: [draft.description],
        id: params.sourceDraftId ?? draft.postId ?? '',
        platform: params.platform,
        type: params.type,
      },
      status: 'success',
    };
  }

  async getTrends(
    platform: string,
  ): Promise<IDesktopDataResult<IDesktopTrend[]>> {
    const response = await this.fetchJson<{
      data?: Array<{
        attributes?: Record<string, unknown>;
        id?: string;
      }>;
    }>(`/trends?platform=${encodeURIComponent(platform)}`);

    return {
      data: (response.data ?? []).map((item) => ({
        engagementScore: Number(item.attributes?.engagementScore ?? 0),
        id: String(item.id ?? ''),
        platform: String(item.attributes?.platform ?? platform),
        summary: item.attributes?.summary
          ? String(item.attributes.summary)
          : undefined,
        topic: String(item.attributes?.topic ?? ''),
        viralityScore: Number(item.attributes?.viralityScore ?? 0),
      })),
      status: 'success',
    };
  }

  async getIngredients(filter?: {
    limit?: number;
    platform?: string;
  }): Promise<IDesktopDataResult<IDesktopIngredient[]>> {
    const params = new URLSearchParams();
    if (filter?.platform) {
      params.set('platform', filter.platform);
    }
    if (filter?.limit) {
      params.set('limit', String(filter.limit));
    }
    const query = params.toString();
    const pathname = query ? `/ingredients?${query}` : '/ingredients';

    const response = await this.fetchJson<{
      data?: Array<{
        attributes?: Record<string, unknown>;
        id?: string;
      }>;
    }>(pathname);

    return {
      data: (response.data ?? []).map((item) => ({
        content: String(item.attributes?.content ?? ''),
        id: String(item.id ?? ''),
        platform: item.attributes?.platform
          ? String(item.attributes.platform)
          : undefined,
        title: String(item.attributes?.title ?? 'Untitled'),
        totalVotes: Number(item.attributes?.totalVotes ?? 0),
      })),
      status: 'success',
    };
  }

  async publishPost(params: {
    content: string;
    draftId?: string;
    platform: string;
  }): Promise<IDesktopDataResult<IDesktopPublishResult>> {
    const publishedAt = new Date().toISOString();

    if (params.draftId) {
      const response = await this.fetchJson<{
        data?: { id?: string };
      }>(`/posts/${params.draftId}/publish`, {
        body: JSON.stringify({
          content: params.content,
          platform: params.platform,
        }),
        method: 'POST',
      });
      return {
        data: {
          platform: params.platform,
          postId: String(response.data?.id ?? params.draftId),
          publishedAt,
          status: 'published',
        },
        status: 'success',
      };
    }

    const response = await this.fetchJson<{
      data?: { id?: string };
    }>('/posts', {
      body: JSON.stringify({
        content: params.content,
        platform: params.platform,
        status: 'published',
      }),
      method: 'POST',
    });

    return {
      data: {
        platform: params.platform,
        postId: String(response.data?.id ?? ''),
        publishedAt,
        status: 'published',
      },
      status: 'success',
    };
  }

  async getAnalytics(params: {
    days: number;
  }): Promise<IDesktopDataResult<IDesktopAnalytics>> {
    const response = await this.fetchJson<{
      recentPosts?: Array<{
        content?: string;
        id?: string;
        platform?: string;
        views?: number;
      }>;
      topPlatform?: string;
      totalEngagements?: number;
      totalPosts?: number;
      totalViews?: number;
    }>(`/analytics/overview?days=${params.days}`);

    return {
      data: {
        recentPosts: (response.recentPosts ?? []).map((post) => ({
          content: String(post.content ?? ''),
          id: String(post.id ?? ''),
          platform: String(post.platform ?? ''),
          views: Number(post.views ?? 0),
        })),
        topPlatform: String(response.topPlatform ?? 'unknown'),
        totalEngagements: Number(response.totalEngagements ?? 0),
        totalPosts: Number(response.totalPosts ?? 0),
        totalViews: Number(response.totalViews ?? 0),
      },
      status: 'success',
    };
  }

  async listAgents(): Promise<IDesktopDataResult<IDesktopAgent[]>> {
    const response = await this.fetchJson<{
      data?: Array<{
        attributes?: Record<string, unknown>;
        id?: string;
      }>;
    }>('/agent-strategies');

    return {
      data: (response.data ?? []).map((item) => {
        const attrs = item.attributes ?? {};
        const runHistory = Array.isArray(attrs.runHistory)
          ? (attrs.runHistory as Array<Record<string, unknown>>)
          : [];
        const agentId = String(item.id ?? '');
        const recentRuns = runHistory
          .map((run, index) => mapAgentRun(run, `${agentId}-run-${index}`))
          .sort((left, right) => runTimestamp(right) - runTimestamp(left))
          .slice(0, 5);

        const isActive = Boolean(attrs.isActive ?? attrs.enabled ?? false);
        return {
          avatar: attrs.avatar ? String(attrs.avatar) : undefined,
          id: agentId,
          isActive,
          lastRunAt:
            (attrs.lastRunAt ? String(attrs.lastRunAt) : undefined) ??
            recentRuns[0]?.completedAt ??
            recentRuns[0]?.startedAt,
          latestRun: recentRuns[0],
          name: String(attrs.label ?? attrs.name ?? 'Unnamed Agent'),
          platforms: Array.isArray(attrs.platforms)
            ? (attrs.platforms as string[])
            : [],
          recentRuns,
          status: isActive ? ('active' as const) : ('paused' as const),
        };
      }),
      status: 'success',
    };
  }

  async runAgent(
    agentId: string,
  ): Promise<IDesktopDataResult<IDesktopAgentRunResult>> {
    const response = await this.fetchJson<{
      data?: { id?: string; attributes?: Record<string, unknown> };
      message?: string;
      runId?: string;
      status?: string;
    }>(`/agent-strategies/${agentId}/run-now`, {
      method: 'POST',
    });
    const attributes = response.data?.attributes ?? {};

    return {
      data: {
        ...(response.message ? { message: response.message } : {}),
        runId: String(response.data?.id ?? response.runId ?? ''),
        status: normalizeAgentRunStatus(attributes.status ?? response.status),
      },
      status: 'success',
    };
  }

  async listWorkflows(): Promise<IDesktopDataResult<IDesktopWorkflow[]>> {
    const response = await this.fetchJson<{
      data?: Array<{
        attributes?: Record<string, unknown>;
        id?: string;
      }>;
    }>('/workflows');

    return {
      data: (response.data ?? []).map((item) => {
        const attrs = item.attributes ?? {};
        const nodes = Array.isArray(attrs.nodes) ? attrs.nodes : [];
        const runHistory = Array.isArray(attrs.runHistory)
          ? (attrs.runHistory as Array<Record<string, unknown>>)
          : [];
        const latestRun = runHistory[0];

        return {
          description: attrs.description
            ? String(attrs.description)
            : undefined,
          id: String(item.id ?? ''),
          lastExecutedAt: attrs.lastExecutedAt
            ? String(attrs.lastExecutedAt)
            : undefined,
          latestRun: latestRun
            ? {
                completedAt: latestRun.endedAt
                  ? String(latestRun.endedAt)
                  : undefined,
                id: String(latestRun.id ?? ''),
                mode: latestRun.mode === 'batch' ? 'batch' : 'single',
                startedAt: String(latestRun.startedAt ?? ''),
                status: String(latestRun.status ?? 'completed') as
                  | 'completed'
                  | 'failed'
                  | 'pending'
                  | 'running',
              }
            : undefined,
          lifecycle:
            attrs.lifecycle === 'archived'
              ? 'archived'
              : attrs.lifecycle === 'published'
                ? 'published'
                : 'draft',
          name: String(attrs.name ?? 'Unnamed Workflow'),
          nodeCount: nodes.length,
          supportsBatch: Boolean(attrs.supportsBatch ?? false),
        };
      }),
      status: 'success',
    };
  }

  async runWorkflow(params: {
    batch?: boolean;
    workflowId: string;
  }): Promise<IDesktopDataResult<IDesktopWorkflowRunResult>> {
    const response = await this.fetchJson<{
      data?: { id?: string; attributes?: Record<string, unknown> };
    }>(`/workflows/${params.workflowId}/run`, {
      body: JSON.stringify({
        mode: params.batch ? 'batch' : 'single',
      }),
      method: 'POST',
    });

    return {
      data: {
        runId: String(response.data?.id ?? ''),
        status: String(response.data?.attributes?.status ?? 'pending') as
          | 'pending'
          | 'running',
      },
      status: 'success',
    };
  }
}
