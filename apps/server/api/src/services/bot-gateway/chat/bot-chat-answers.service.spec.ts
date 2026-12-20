import type { AgentScopeContextService } from '@api/agent-context/agent-scope-context.service';
import type { AgentThreadEngineService } from '@api/services/agent-threading/services/agent-thread-engine.service';
import { BotChatAnswersService } from '@api/services/bot-gateway/chat/bot-chat-answers.service';
import { describe, expect, it, vi } from 'vitest';

const owner = { organizationId: 'org-1', userId: 'user-1' };
const answer = {
  answer: 'Reel',
  contextVersion: 3,
  requestId: 'request-1',
  threadId: 'thread-1',
};

function setup() {
  const scopes = {
    assertConsequentialBoundary: vi.fn(),
    prepareForTurn: vi.fn().mockResolvedValue({
      existingScope: { brandId: 'brand-1', contextVersion: 3 },
    }),
  };
  const threadEngine = {
    getSnapshot: vi.fn(),
    resolveInputRequest: vi.fn().mockResolvedValue({
      options: [{ id: 'option-1', label: 'Reel' }],
      prompt: 'Which format?',
      requestId: 'request-1',
      title: 'Format',
    }),
  };
  const service = new BotChatAnswersService(
    scopes as unknown as AgentScopeContextService,
    threadEngine as unknown as AgentThreadEngineService,
  );
  return { scopes, service, threadEngine };
}

describe('BotChatAnswersService', () => {
  it('finds the newest question the thread waits on', async () => {
    const { service, threadEngine } = setup();
    threadEngine.getSnapshot
      .mockResolvedValueOnce({
        pendingInputRequests: [
          { requestId: 'request-1' },
          { requestId: 'request-2' },
        ],
      })
      .mockResolvedValueOnce({ pendingInputRequests: [] });

    expect(await service.findOpenQuestion(owner, 'thread-1')).toBe('request-2');
    expect(await service.findOpenQuestion(owner, 'thread-1')).toBeUndefined();
  });

  it('records a pressed option and repeats the question to the agent', async () => {
    const { service, threadEngine } = setup();

    const content = await service.answer(owner, {
      ...answer,
      optionId: 'option-1',
    });

    expect(threadEngine.resolveInputRequest).toHaveBeenCalledWith({
      answer: 'Reel',
      brandId: 'brand-1',
      contextVersion: 3,
      optionIds: ['option-1'],
      organizationId: 'org-1',
      requestId: 'request-1',
      threadId: 'thread-1',
      userId: 'user-1',
    });
    expect(content).toContain('Which format?');
    expect(content).toContain('Selected answer: Reel');
  });

  it('passes a written answer on as it is', async () => {
    const { service } = setup();

    expect(await service.answer(owner, answer)).toBe('Reel');
  });

  it('records nothing when the person may not act in the thread', async () => {
    const { scopes, service, threadEngine } = setup();
    scopes.assertConsequentialBoundary.mockRejectedValueOnce(
      new Error('The scope changed'),
    );
    await expect(service.answer(owner, answer)).rejects.toThrow(
      'The scope changed',
    );

    scopes.prepareForTurn.mockResolvedValueOnce({});
    await expect(service.answer(owner, answer)).rejects.toMatchObject({
      status: 404,
    });
    expect(threadEngine.resolveInputRequest).not.toHaveBeenCalled();
  });
});
