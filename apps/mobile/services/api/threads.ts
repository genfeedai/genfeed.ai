import type {
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { apiRequest } from '@/services/api/base-http.service';
import { loadRequestScope } from '@/services/api/request-scope';

export const THREADS_PAGE_SIZE = 50;

interface ThreadAttributes {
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
  text: string;
}

interface MessageAttributes {
  content?: string | null;
  role?: string;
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

export async function fetchThreads(
  token: string,
): Promise<{ data: AgentThread[] }> {
  const { brandId } = await loadRequestScope(token);
  const response = await apiRequest<
    JsonApiCollectionResponse<ThreadAttributes>
  >(token, 'agent/threads', {
    params: {
      brand: brandId,
      kind: 'thread',
      limit: THREADS_PAGE_SIZE,
      status: 'active',
    },
  });

  return {
    data: response.data.map((resource) => ({
      ...resource.attributes,
      id: resource.id,
    })),
  };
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
        ? [{ id, mine: attributes.role === 'user', text: attributes.content }]
        : [],
    ),
  };
}
