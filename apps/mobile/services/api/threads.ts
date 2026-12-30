import {
  AgentRuntimeState,
  type AgentThreadAccessLevel,
  AgentThreadOwnerFilter,
  AgentThreadStatus,
  resolveAgentRuntimeState,
} from '@genfeedai/contracts';
import type {
  AgentTurnAcknowledgement,
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { apiRequest } from '@/services/api/base-http.service';
import { loadRequestScope } from '@/services/api/request-scope';

export const THREADS_PAGE_SIZE = 50;

interface ThreadAttributes {
  accessLevel?: AgentThreadAccessLevel;
  attentionState?: string | null;
  lastActivityAt?: string | null;
  lastAssistantPreview?: string | null;
  lastGeneratedAssetThumbnailUrl?: string | null;
  lastGeneratedAssetUrl?: string | null;
  pendingInputCount?: number | null;
  runStatus?: string | null;
  title?: string | null;
}

export interface AgentThread extends ThreadAttributes {
  id: string;
}

export interface ThreadMessage {
  id: string;
  mine: boolean;
  /** The run that wrote this reply. */
  runId?: string;
  text: string;
}

interface MessageAttributes {
  content?: string | null;
  metadata?: { runId?: string } | null;
  role?: string;
}

/** A question the agent waits on, with the answers it offers. */
export interface ThreadQuestion {
  options: string[];
  prompt: string;
}

/** Where the thread's latest run stands. */
export interface ThreadRun {
  error: string | null;
  isWorking: boolean;
  question: ThreadQuestion | null;
  runId: string | null;
}

interface ThreadSnapshot {
  activeRun?: { error?: string; runId?: string; status?: string } | null;
  pendingInputRequests?: {
    options?: { label: string }[];
    prompt?: string;
    runId?: string;
    title?: string;
  }[];
  timeline?: { detail?: string; kind: string; runId?: string | null }[];
}

export function threadNeedsInput(thread: AgentThread): boolean {
  return (
    thread.attentionState === 'needs-input' ||
    (thread.pendingInputCount ?? 0) > 0 ||
    thread.runStatus === 'waiting_input'
  );
}

export function threadIsWorking(thread: AgentThread): boolean {
  return thread.runStatus === 'queued' || thread.runStatus === 'running';
}

export interface ThreadQuery {
  owner?: AgentThreadOwnerFilter;
  /** How many pages to read. Stops early at the end of the list. */
  pages?: number;
  status?: AgentThreadStatus;
}

/** The brand's threads, newest first. */
export async function fetchThreads(
  token: string,
  {
    owner = AgentThreadOwnerFilter.ALL,
    pages = 1,
    status = AgentThreadStatus.ACTIVE,
  }: ThreadQuery = {},
  signal?: AbortSignal,
): Promise<{ data: AgentThread[] }> {
  const { brandId } = await loadRequestScope(token);
  const threads = new Map<string, AgentThread>();
  for (let page = 1; page <= pages && !signal?.aborted; page += 1) {
    const { data } = await apiRequest<
      JsonApiCollectionResponse<ThreadAttributes>
    >(token, 'agent/threads', {
      params: {
        brand: brandId,
        kind: 'thread',
        limit: THREADS_PAGE_SIZE,
        owner,
        page,
        status,
      },
    });
    // A thread that moved up while reading comes back on the next page.
    for (const { attributes, id } of data) {
      threads.set(id, { ...attributes, id });
    }
    if (data.length < THREADS_PAGE_SIZE) break;
  }

  return { data: [...threads.values()] };
}

/** Resolves a thread, or reopens it. */
export async function setThreadResolved(
  token: string,
  threadId: string,
  isResolved: boolean,
): Promise<void> {
  await apiRequest(token, `agent/threads/${encodeURIComponent(threadId)}`, {
    body: {
      status: isResolved
        ? AgentThreadStatus.ARCHIVED
        : AgentThreadStatus.ACTIVE,
    },
    method: 'PATCH',
  });
}

/** The organization's one Assistant thread. The API creates it on first use. */
export async function fetchAssistantThreadId(token: string): Promise<string> {
  const response = await apiRequest<JsonApiSingleResponse<ThreadAttributes>>(
    token,
    'agent/threads/master',
  );
  if (!response.data?.id) {
    throw new Error('The Assistant could not be opened.');
  }

  return response.data.id;
}

export async function fetchThreadMessages(
  token: string,
  threadId: string,
): Promise<{ data: ThreadMessage[] }> {
  const response = await apiRequest<
    JsonApiCollectionResponse<MessageAttributes>
  >(token, `agent/threads/${encodeURIComponent(threadId)}/messages`);

  return {
    data: response.data.flatMap(({ attributes, id }) =>
      attributes?.content &&
      (attributes.role === 'user' || attributes.role === 'assistant')
        ? [
            {
              id,
              mine: attributes.role === 'user',
              runId: attributes.metadata?.runId,
              text: attributes.content,
            },
          ]
        : [],
    ),
  };
}

export async function fetchThreadRun(
  token: string,
  threadId: string,
): Promise<ThreadRun> {
  const { activeRun, pendingInputRequests, timeline } =
    await apiRequest<ThreadSnapshot>(
      token,
      `agent/threads/${encodeURIComponent(threadId)}/snapshot`,
    );
  const runId = activeRun?.runId ?? null;
  // A question an earlier run left open does not hold up the latest one.
  const pending = pendingInputRequests
    ?.filter((request) => !request.runId || request.runId === runId)
    .at(-1);
  const state = resolveAgentRuntimeState({
    pendingInputCount: pending ? 1 : 0,
    snapshotStatus: activeRun?.status,
  });
  const failure = timeline?.findLast(
    (entry) => entry.kind === 'error' && entry.runId === runId,
  );

  return {
    error:
      state === AgentRuntimeState.FAILED
        ? failure?.detail ||
          activeRun?.error ||
          'The agent could not finish. Try again.'
        : null,
    isWorking: state === AgentRuntimeState.RUNNING,
    question: pending
      ? {
          options: (pending.options ?? []).map(({ label }) => label),
          prompt: pending.prompt || pending.title || 'The agent needs you.',
        }
      : null,
    runId,
  };
}

/** Queues a message. The reply arrives in the thread later, not here. */
export async function startTurn(
  token: string,
  threadId: string | null,
  content: string,
  clientRequestId: string,
): Promise<AgentTurnAcknowledgement> {
  const body = { clientRequestId, content };
  // An existing thread keeps its own brand, so only a new one names it.
  return threadId
    ? apiRequest(token, `agent/threads/${encodeURIComponent(threadId)}/turns`, {
        body,
        method: 'POST',
      })
    : apiRequest(token, 'agent/threads/turns', {
        body: { ...body, brandId: (await loadRequestScope(token)).brandId },
        method: 'POST',
      });
}
