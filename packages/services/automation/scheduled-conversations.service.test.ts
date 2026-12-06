import {
  axiosResponse,
  collectionDocument,
  installMockHttp,
  type MockHttpInstance,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import {
  ScheduledConversation,
  ScheduledConversationsService,
} from '@services/automation/scheduled-conversations.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ScheduledConversationsService', () => {
  const conversationId = 'conversation_1';
  let service: ScheduledConversationsService;
  let http: MockHttpInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new ScheduledConversationsService('conversations-token');
    http = installMockHttp(service);
  });

  it('getInstance caches per token', () => {
    const first = ScheduledConversationsService.getInstance('tok');
    expect(ScheduledConversationsService.getInstance('tok')).toBe(first);
  });

  it('lists the conversations of a brand as ScheduledConversation rows', async () => {
    http.get.mockResolvedValue(
      axiosResponse(
        collectionDocument([
          { id: conversationId, label: 'Weekly content plan' },
        ]),
      ),
    );

    const rows = await service.list({ brandId: 'brand-1' });

    expect(rows).toHaveLength(1);
    expect(rows[0]).toBeInstanceOf(ScheduledConversation);
    expect(rows[0]).toMatchObject({
      id: conversationId,
      label: 'Weekly content plan',
    });
    expect(http.get.mock.calls[0]?.[1]?.params).toMatchObject({
      brandId: 'brand-1',
    });
  });

  it('creates a conversation and returns the saved row', async () => {
    http.post.mockResolvedValue(
      axiosResponse(
        resourceDocument({ isEnabled: true, label: 'Plan' }, { id: 'new_1' }),
      ),
    );

    const saved = await service.create({
      label: 'Plan',
      prompt: "Plan this week's content",
      schedule: '0 18 * * 0',
      timezone: 'Europe/Paris',
    });

    expect(saved).toMatchObject({ id: 'new_1', isEnabled: true });
    expect(http.post.mock.calls[0]?.[1]).toEqual({
      label: 'Plan',
      prompt: "Plan this week's content",
      schedule: '0 18 * * 0',
      timezone: 'Europe/Paris',
    });
  });

  it('pauses a conversation by patching isEnabled', async () => {
    http.patch.mockResolvedValue(
      axiosResponse(
        resourceDocument({ isEnabled: false }, { id: conversationId }),
      ),
    );

    const paused = await service.update(conversationId, { isEnabled: false });

    expect(paused.isEnabled).toBe(false);
    expect(http.patch).toHaveBeenCalledWith(`/${conversationId}`, {
      isEnabled: false,
    });
  });

  it('run now returns the updated row with its thread', async () => {
    http.post.mockResolvedValue(
      axiosResponse(
        resourceDocument(
          { lastStatus: 'running', threadId: 'thread_9' },
          { id: conversationId },
        ),
      ),
    );

    const row = await service.runNow(conversationId);

    expect(row).toMatchObject({ lastStatus: 'running', threadId: 'thread_9' });
  });

  it('removes a conversation', async () => {
    http.delete.mockResolvedValue(
      axiosResponse(
        resourceDocument({ label: 'Plan' }, { id: conversationId }),
      ),
    );

    const removed = await service.remove(conversationId);

    expect(removed.id).toBe(conversationId);
  });
});
