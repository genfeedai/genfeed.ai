import type {
  AgentChatMessage,
  AgentChatPayload,
  AgentChatResponse,
  AgentChatStreamResponse,
  AgentThread,
  AgentThreadShare,
  AgentThreadSnapshot,
  AgentUiActionAckResponse,
  CreateAgentHandoffPayload,
  CreateAgentThreadSharePayload,
  CreateThreadPayload,
  SendMessagePayload,
  UpdateAgentThreadContextPayload,
} from '@genfeedai/agent/models/agent-chat.model';
import { AgentApiRequestError } from '@genfeedai/agent/services/agent-api-error';
import type { AgentBaseApiService } from '@genfeedai/agent/services/agent-base-api.service';
import {
  AgentThreadStatus,
  AgentTransferDeliveryMode,
} from '@genfeedai/contracts';
import type { AgentPermissionDecision } from '@genfeedai/contracts/constants';
import type { ModelChoices } from '@genfeedai/contracts/constants/generation-choices.constant';
import type {
  AgentScopePayload,
  AgentTransferPresentation,
  IAgentPermissionAnswerResult,
  IAgentRemoteMessageState,
  IAgentThreadComputer,
  IAgentTransfer,
} from '@genfeedai/contracts/interfaces';

export const AGENT_THREADS_ENDPOINT = '/agent/threads';

export interface AgentMessagesPage {
  hasMore: boolean;
  messages: AgentChatMessage[];
  nextCursor: string | null;
}

type GetMessagesParams = {
  cursor?: string;
  limit?: number;
};

function buildMessagesUrl(
  api: AgentBaseApiService,
  threadId: string,
  params?: GetMessagesParams,
): string {
  const qs = new URLSearchParams();
  if (params?.cursor) {
    qs.set('cursor', params.cursor);
  }
  if (params?.limit) {
    qs.set('limit', String(params.limit));
  }
  const queryString = qs.toString();

  return `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/messages${
    queryString ? `?${queryString}` : ''
  }`;
}

function mapMessagesToThread(
  messages: AgentChatMessage[],
  threadId: string,
): AgentChatMessage[] {
  return messages.map((message) => ({
    ...message,
    threadId,
  }));
}

function hydrateTransferCards(
  messages: AgentChatMessage[],
  transfers: IAgentTransfer[],
  threadId: string,
): AgentChatMessage[] {
  const byId = new Map(transfers.map((transfer) => [transfer.id, transfer]));
  const byIdempotencyKey = new Map(
    transfers.map((transfer) => [transfer.idempotencyKey, transfer]),
  );
  return mapMessagesToThread(messages, threadId).map((message) => {
    const marker = message.metadata?.agentTransfer;
    const markedTransfer = marker ? byId.get(marker.transferId) : undefined;
    const presentation = markedTransfer
      ? ({
          ...markedTransfer,
          direction:
            marker?.direction ??
            (markedTransfer.sourceThreadId === threadId
              ? 'outbound'
              : 'inbound'),
        } satisfies AgentTransferPresentation)
      : undefined;
    const uiActions = message.metadata?.uiActions?.map((action) => {
      if (action.type !== 'agent_transfer_card') {
        return action;
      }
      const idempotencyKey =
        typeof action.data?.idempotencyKey === 'string'
          ? action.data.idempotencyKey
          : undefined;
      const transfer = idempotencyKey
        ? byIdempotencyKey.get(idempotencyKey)
        : undefined;
      return transfer
        ? {
            ...action,
            data: {
              ...(action.data ?? {}),
              transfer: {
                ...transfer,
                direction:
                  transfer.sourceThreadId === threadId ? 'outbound' : 'inbound',
              },
            },
          }
        : action;
    });
    return {
      ...message,
      metadata: {
        ...(message.metadata ?? {}),
        ...(marker
          ? {
              agentTransfer: {
                ...marker,
                ...(presentation ? { transfer: presentation } : {}),
              },
            }
          : {}),
        ...(uiActions ? { uiActions } : {}),
      },
    };
  });
}

async function getTransfers(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<IAgentTransfer[]> {
  try {
    return await api.fetchCollection<IAgentTransfer>(
      `${api.config.baseUrl}/agent/transfers?threadId=${encodeURIComponent(threadId)}`,
      { signal },
      'Failed to fetch conversation transfers',
      'Failed to deserialize conversation transfers',
    );
  } catch {
    return [];
  }
}

export async function retryAgentTransfer(
  api: AgentBaseApiService,
  transferId: string,
  signal?: AbortSignal,
): Promise<IAgentTransfer> {
  return api.fetchResource<IAgentTransfer>(
    `${api.config.baseUrl}/agent/transfers/${encodeURIComponent(transferId)}/retry`,
    { method: 'POST', signal },
    'Failed to retry conversation transfer',
    'Failed to deserialize conversation transfer',
  );
}

/** The teammate says yes to a hand-off: their agent runs it with their own permissions. */
export async function acceptAgentTransfer(
  api: AgentBaseApiService,
  transferId: string,
  signal?: AbortSignal,
): Promise<IAgentTransfer> {
  return api.fetchResource<IAgentTransfer>(
    `${api.config.baseUrl}/agent/transfers/${encodeURIComponent(transferId)}/accept`,
    { method: 'POST', signal },
    'Failed to accept hand-off',
    'Failed to deserialize conversation transfer',
  );
}

export async function declineAgentTransfer(
  api: AgentBaseApiService,
  transferId: string,
  signal?: AbortSignal,
): Promise<IAgentTransfer> {
  return api.fetchResource<IAgentTransfer>(
    `${api.config.baseUrl}/agent/transfers/${encodeURIComponent(transferId)}/decline`,
    { method: 'POST', signal },
    'Failed to decline hand-off',
    'Failed to deserialize conversation transfer',
  );
}

/**
 * Hands a task to a teammate's agent. The viewer's own click is the explicit
 * intent a SEND_AND_RUN needs; the run starts only once the teammate accepts.
 */
export async function createAgentHandoff(
  api: AgentBaseApiService,
  payload: CreateAgentHandoffPayload,
  signal?: AbortSignal,
): Promise<IAgentTransfer> {
  return api.fetchResource<IAgentTransfer>(
    `${api.config.baseUrl}/agent/transfers`,
    {
      body: JSON.stringify({
        content: payload.content,
        deliveryMode: AgentTransferDeliveryMode.SEND_AND_RUN,
        destinationTitle: payload.destinationTitle,
        destinationUserId: payload.destinationUserId,
        explicitUserIntent: true,
        idempotencyKey: payload.idempotencyKey,
        sourceThreadId: payload.sourceThreadId,
      }),
      method: 'POST',
      signal,
    },
    'Failed to hand off to teammate',
    'Failed to deserialize conversation transfer',
  );
}

export async function createThread(
  api: AgentBaseApiService,
  payload: CreateThreadPayload,
  signal?: AbortSignal,
): Promise<AgentThread> {
  return api.fetchResource<AgentThread>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}`,
    { body: JSON.stringify(payload), method: 'POST', signal },
    'Failed to create thread',
    'Failed to deserialize thread',
  );
}

export async function sendMessage(
  api: AgentBaseApiService,
  payload: SendMessagePayload,
  signal?: AbortSignal,
): Promise<AgentChatMessage> {
  const { threadId, ...body } = payload;
  const message = await api.fetchResource<AgentChatMessage>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/messages`,
    { body: JSON.stringify(body), method: 'POST', signal },
    'Failed to send message',
    'Failed to deserialize thread message',
  );

  return { ...message, threadId };
}

export async function chat(
  api: AgentBaseApiService,
  payload: AgentChatPayload,
  signal?: AbortSignal,
): Promise<AgentChatResponse> {
  const { threadId, ...body } = payload;
  const endpoint = threadId
    ? `${AGENT_THREADS_ENDPOINT}/${threadId}/turns`
    : `${AGENT_THREADS_ENDPOINT}/turns`;

  return api.fetchJson<AgentChatResponse>(
    `${api.config.baseUrl}${endpoint}`,
    { body: JSON.stringify(body), method: 'POST', signal },
    'Agent chat failed',
  );
}

export async function chatStream(
  api: AgentBaseApiService,
  payload: AgentChatPayload,
  signal?: AbortSignal,
): Promise<AgentChatStreamResponse> {
  const { threadId, ...body } = payload;
  const endpoint = threadId
    ? `${AGENT_THREADS_ENDPOINT}/${threadId}/turns/stream`
    : `${AGENT_THREADS_ENDPOINT}/turns/stream`;

  try {
    return await api.fetchJson<AgentChatStreamResponse>(
      `${api.config.baseUrl}${endpoint}`,
      { body: JSON.stringify(body), method: 'POST', signal },
      'Agent chat stream failed',
    );
  } catch (error) {
    if (error instanceof AgentApiRequestError) {
      throw new AgentApiRequestError({
        detail: error.detail,
        message: error.message,
        source:
          error.status === 408 || error.status === 504
            ? 'acknowledgement'
            : error.source,
        status: error.status,
      });
    }
    throw error;
  }
}

export async function getThreads(
  api: AgentBaseApiService,
  params?: {
    page?: number;
    limit?: number;
    status?: AgentThreadStatus;
    /** When set, list is single-brand only. Omit for full org. */
    brandId?: string | null;
    /**
     * When set, list is narrowed server-side to threads opened from that entry
     * point (`agent`, `proactive`).
     */
    source?: string | null;
  },
  signal?: AbortSignal,
): Promise<AgentThread[]> {
  const qs = new URLSearchParams();
  if (params?.page) {
    qs.set('page', String(params.page));
  }
  if (params?.limit) {
    qs.set('limit', String(params.limit));
  }
  if (params?.status) {
    qs.set('status', params.status);
  }
  if (params?.brandId) {
    qs.set('brand', params.brandId);
  }
  if (params?.source) {
    qs.set('source', params.source);
  }
  const queryString = qs.toString();
  return api.fetchCollection<AgentThread>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}${
      queryString ? `?${queryString}` : ''
    }`,
    { signal },
    'Failed to fetch threads',
    'Failed to deserialize thread collection',
  );
}

export async function archiveAllThreads(
  api: AgentBaseApiService,
  brandId?: string | null,
  signal?: AbortSignal,
): Promise<{ archivedCount: number }> {
  return api.fetchJson<{ archivedCount: number }>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}`,
    {
      body: JSON.stringify({
        status: AgentThreadStatus.ARCHIVED,
        ...(brandId ? { brandId } : {}),
      }),
      method: 'PATCH',
      signal,
    },
    'Failed to archive all threads',
  );
}

export async function archiveThread(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<AgentThread> {
  return updateThread(
    api,
    threadId,
    { status: AgentThreadStatus.ARCHIVED },
    signal,
  );
}

export async function unarchiveThread(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<AgentThread> {
  return updateThread(
    api,
    threadId,
    { status: AgentThreadStatus.ACTIVE },
    signal,
  );
}

export async function getThread(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<AgentThread> {
  return api.fetchResource<AgentThread>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}`,
    { signal },
    'Failed to fetch thread',
    'Failed to deserialize thread',
  );
}

/** The caller's master thread; the server creates it on first read. */
export async function getMasterThread(
  api: AgentBaseApiService,
  signal?: AbortSignal,
): Promise<AgentThread> {
  return api.fetchResource<AgentThread>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/master`,
    { signal },
    'Failed to fetch master thread',
    'Failed to deserialize master thread',
  );
}

/** Asks the computer running a local turn to stop it. */
export async function stopLocalTurn(
  api: AgentBaseApiService,
  threadId: string,
  turnId: string,
  signal?: AbortSignal,
): Promise<{ isStopping: boolean }> {
  return api.fetchJson<{ isStopping: boolean }>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/local-turns/${encodeURIComponent(turnId)}/stops`,
    { method: 'POST', signal },
    'Failed to stop the turn',
  );
}

/** The computer the caller's own thread runs on. */
export async function getThreadComputer(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<IAgentThreadComputer> {
  return api.fetchJson<IAgentThreadComputer>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/computer`,
    { signal },
    'Failed to check the computer',
  );
}

/** Sends a message to the computer the thread runs on. */
export async function sendRemoteMessage(
  api: AgentBaseApiService,
  threadId: string,
  body: { message: string; turnId: string },
): Promise<IAgentRemoteMessageState> {
  return api.fetchJson<IAgentRemoteMessageState>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/remote-messages`,
    { body: JSON.stringify(body), method: 'POST' },
    'Failed to send the message',
  );
}

/** Allows or declines, once, what the agent on the computer asks. */
export async function answerPermissionRequest(
  api: AgentBaseApiService,
  threadId: string,
  requestId: string,
  decision: AgentPermissionDecision,
): Promise<IAgentPermissionAnswerResult> {
  return api.fetchJson<IAgentPermissionAnswerResult>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/permission-requests/${requestId}/answers`,
    { body: JSON.stringify({ decision }), method: 'POST' },
    'Failed to answer the permission request',
  );
}

export async function getRemoteMessage(
  api: AgentBaseApiService,
  threadId: string,
  turnId: string,
): Promise<IAgentRemoteMessageState> {
  return api.fetchJson<IAgentRemoteMessageState>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/remote-messages/${encodeURIComponent(turnId)}`,
    {},
    'Failed to check the message',
  );
}

export async function getThreadSnapshot(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<AgentThreadSnapshot> {
  return api.fetchJson<AgentThreadSnapshot>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/snapshot`,
    { signal },
    'Failed to fetch thread snapshot',
  );
}

export async function updateThread(
  api: AgentBaseApiService,
  threadId: string,
  payload: {
    isPinned?: boolean;
    modelChoices?: ModelChoices;
    requestedModel?: string;
    runtimeKey?: string;
    title?: string;
    systemPrompt?: string;
    memoryEntryIds?: string[];
    status?: AgentThreadStatus;
  },
  signal?: AbortSignal,
): Promise<AgentThread> {
  return api.fetchResource<AgentThread>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}`,
    { body: JSON.stringify(payload), method: 'PATCH', signal },
    'Failed to update thread',
    'Failed to deserialize thread',
  );
}

export async function updateThreadContext(
  api: AgentBaseApiService,
  threadId: string,
  payload: UpdateAgentThreadContextPayload,
  signal?: AbortSignal,
): Promise<AgentThread> {
  return api.fetchResource<AgentThread>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/context`,
    { body: JSON.stringify(payload), method: 'PATCH', signal },
    'Failed to update thread context',
    'Failed to deserialize thread context',
  );
}

export async function branchThread(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<AgentThread> {
  return api.fetchResource<AgentThread>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/branches`,
    { method: 'POST', signal },
    'Failed to branch thread',
    'Failed to deserialize thread branch',
  );
}

export async function respondToInputRequest(
  api: AgentBaseApiService,
  threadId: string,
  requestId: string,
  answer: string,
  signal?: AbortSignal,
  scope?: AgentScopePayload,
  optionIds?: string[],
): Promise<{
  answer: string | null;
  /** Execution that continues the turn with this answer, when one started. */
  executionId?: string | null;
  queuedAt?: string | null;
  requestId: string;
  resolvedAt: string | null;
  status: string;
  threadId: string;
}> {
  return api.fetchJson<{
    answer: string | null;
    executionId?: string | null;
    queuedAt?: string | null;
    requestId: string;
    resolvedAt: string | null;
    status: string;
    threadId: string;
  }>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/input-requests/${requestId}/responses`,
    {
      body: JSON.stringify({
        answer,
        ...(scope ?? {}),
        ...(optionIds ? { optionIds } : {}),
      }),
      method: 'POST',
      signal,
    },
    'Failed to respond to input request',
  );
}

export async function respondToUiAction(
  api: AgentBaseApiService,
  threadId: string,
  action: string,
  payload?: Record<string, unknown>,
  signal?: AbortSignal,
  scope?: AgentScopePayload,
): Promise<AgentUiActionAckResponse> {
  return api.fetchJson<AgentUiActionAckResponse>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/ui-actions`,
    {
      body: JSON.stringify({ action, payload, ...(scope ?? {}) }),
      method: 'POST',
      signal,
    },
    'Failed to respond to UI action',
  );
}

export async function pinThread(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<AgentThread> {
  return updateThread(api, threadId, { isPinned: true }, signal);
}

export async function unpinThread(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<AgentThread> {
  return updateThread(api, threadId, { isPinned: false }, signal);
}

export async function getMessages(
  api: AgentBaseApiService,
  threadId: string,
  params?: GetMessagesParams,
  signal?: AbortSignal,
): Promise<AgentChatMessage[]> {
  const messages = await api.fetchCollection<AgentChatMessage>(
    buildMessagesUrl(api, threadId, params),
    { signal },
    'Failed to fetch messages',
    'Failed to deserialize thread messages',
  );
  const transfers = await getTransfers(api, threadId, signal);

  return hydrateTransferCards(messages, transfers, threadId);
}

export async function getMessagesPage(
  api: AgentBaseApiService,
  threadId: string,
  params?: GetMessagesParams,
  signal?: AbortSignal,
): Promise<AgentMessagesPage> {
  const page = await api.fetchCollectionPage<AgentChatMessage>(
    buildMessagesUrl(api, threadId, params),
    { signal },
    'Failed to fetch messages',
    'Failed to deserialize thread messages',
  );
  const transfers = await getTransfers(api, threadId, signal);

  return {
    hasMore: page.hasMore,
    messages: hydrateTransferCards(page.docs, transfers, threadId),
    nextCursor: page.nextCursor,
  };
}

/** Who a thread is shared with. Only its owner or an organization admin reads this. */
export async function getThreadShares(
  api: AgentBaseApiService,
  threadId: string,
  signal?: AbortSignal,
): Promise<AgentThreadShare[]> {
  return api.fetchCollection<AgentThreadShare>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/shares`,
    { signal },
    'Failed to fetch thread shares',
    'Failed to deserialize thread shares',
  );
}

/** Shares a thread with one target, or changes the level of a live share. */
export async function createThreadShare(
  api: AgentBaseApiService,
  threadId: string,
  payload: CreateAgentThreadSharePayload,
  signal?: AbortSignal,
): Promise<AgentThreadShare> {
  return api.fetchResource<AgentThreadShare>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/shares`,
    { body: JSON.stringify(payload), method: 'POST', signal },
    'Failed to share thread',
    'Failed to deserialize thread share',
  );
}

export async function deleteThreadShare(
  api: AgentBaseApiService,
  threadId: string,
  shareId: string,
  signal?: AbortSignal,
): Promise<void> {
  await api.fetchJson<unknown>(
    `${api.config.baseUrl}${AGENT_THREADS_ENDPOINT}/${threadId}/shares/${shareId}`,
    { method: 'DELETE', signal },
    'Failed to stop sharing thread',
  );
}
