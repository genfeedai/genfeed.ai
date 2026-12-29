import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  archiveThread,
  getThread,
  getThreadEvents,
  getThreadSnapshot,
  listThreads,
  respondToInputRequest,
  startAgentChatStream,
  updateThreadContext,
} from '../../src/api/threads';
import { type ApiRequest, reply, resource, serveApi } from '../support/fake-api';

interface StoredThread {
  brandId?: string | null;
  contextVersion: number;
  id: string;
  status: string;
}

const snapshot = {
  lastSequence: 4,
  pendingInputRequests: [],
  threadId: 'thread-1',
  timeline: [],
};

let threads: StoredThread[];
let requests: ApiRequest[];

function answer({ body, method, path, query }: ApiRequest) {
  const [, , collection, id, action, requestId, responses] = path.split('/');
  if (collection !== 'threads') return undefined;
  const changes = (body ?? {}) as Record<string, unknown>;

  if (path.endsWith('/turns/stream') && method === 'POST') {
    const threadId = id === 'turns' ? 'thread-new' : id;
    return reply({ contextVersion: 1, runId: 'run-1', threadId });
  }
  if (!id) {
    const found = threads.filter((thread) => !query.status || thread.status === query.status);
    return reply({ data: found.map((thread) => resource('agent-thread', thread)) });
  }

  const thread = threads.find((stored) => stored.id === id);
  if (!thread) return undefined;
  const single = () => reply({ data: resource('agent-thread', thread) });

  if (!action && method === 'GET') return single();
  if (!action && method === 'PATCH') {
    Object.assign(thread, changes);
    return single();
  }
  if (action === 'context' && method === 'PATCH') {
    if (changes.expectedContextVersion !== thread.contextVersion) {
      return reply({ message: 'The thread changed' }, { status: 409 });
    }
    thread.brandId = changes.brandId as string | null;
    thread.contextVersion += 1;
    return single();
  }
  if (action === 'snapshot') return reply(snapshot);
  if (action === 'events') {
    // Never answers: only aborting ends the request.
    return new Promise<Response>(() => {});
  }
  if (action === 'input-requests' && responses === 'responses' && method === 'POST') {
    return reply({ ...changes, requestId, status: 'resolved', threadId: id });
  }
  return undefined;
}

describe('api/threads', () => {
  beforeEach(() => {
    threads = [
      { contextVersion: 2, id: 'thread-1', status: 'active' },
      { contextVersion: 1, id: 'thread-2', status: 'archived' },
    ];
    ({ requests } = serveApi(answer));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('continues the given thread with everything the message carries', async () => {
    const attachments = [{ kind: 'image', url: 'https://cdn.genfeed.ai/example.png' }];

    const started = await startAgentChatStream({
      attachments,
      brandId: 'brand-1',
      clientRequestId: 'request-1',
      content: 'hello',
      expectedContextVersion: 2,
      hostSupportsApproval: true,
      model: 'claude-3-7-sonnet',
      source: 'proactive',
      threadId: 'thread-1',
    });

    expect(started.threadId).toBe('thread-1');
    expect(requests[0].body).toEqual({
      attachments,
      brandId: 'brand-1',
      clientRequestId: 'request-1',
      content: 'hello',
      expectedContextVersion: 2,
      hostSupportsApproval: true,
      model: 'claude-3-7-sonnet',
      source: 'proactive',
    });
  });

  it('starts a new thread, and gives each message its own request id', async () => {
    const started = await startAgentChatStream({ content: 'hello' });
    await startAgentChatStream({ content: 'hello' });

    expect(started.threadId).toBe('thread-new');
    expect(requests[0].body).toEqual({
      clientRequestId: expect.any(String),
      content: 'hello',
      hostSupportsApproval: false,
      source: 'agent',
    });
    const ids = requests.map(({ body }) => (body as { clientRequestId: string }).clientRequestId);
    expect(new Set(ids).size).toBe(2);
  });

  it('lists every thread, or only those with a status', async () => {
    expect((await listThreads()).map((thread) => thread.id)).toEqual(['thread-1', 'thread-2']);
    expect((await listThreads('archived')).map((thread) => thread.id)).toEqual(['thread-2']);
  });

  it('gets a single thread', async () => {
    expect(await getThread('thread-1')).toMatchObject({ contextVersion: 2, id: 'thread-1' });
  });

  it('archives a thread', async () => {
    expect(await archiveThread('thread-1')).toMatchObject({ id: 'thread-1', status: 'archived' });
    expect(await listThreads('active')).toEqual([]);
  });

  it('changes the brand of the thread version the caller has seen', async () => {
    const result = await updateThreadContext('thread-1', {
      brandId: 'brand-1',
      expectedContextVersion: 2,
    });

    expect(result).toMatchObject({ brandId: 'brand-1', contextVersion: 3 });
    await expect(
      updateThreadContext('thread-1', { brandId: 'brand-2', expectedContextVersion: 2 })
    ).rejects.toThrow('The thread changed');
    expect(threads[0].brandId).toBe('brand-1');
  });

  it('returns the snapshot as sent', async () => {
    expect(await getThreadSnapshot('thread-1')).toEqual(snapshot);
  });

  it('stops reading events when the caller aborts', async () => {
    const controller = new AbortController();
    const reading = getThreadEvents('thread-1', 0, controller.signal);
    controller.abort();

    await expect(reading).rejects.toThrow(/abort/i);
  });

  it('answers an input request, with the thread version when known', async () => {
    const scoped = await respondToInputRequest('thread-1', 'req-1', 'yes', {
      brandId: null,
      expectedContextVersion: 2,
    });
    await respondToInputRequest('thread-1', 'req-2', 'no');

    expect(scoped).toMatchObject({ requestId: 'req-1', status: 'resolved' });
    expect(requests.map((request) => request.body)).toEqual([
      { answer: 'yes', brandId: null, expectedContextVersion: 2 },
      { answer: 'no' },
    ]);
  });
});
