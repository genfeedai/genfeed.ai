import { AgentRemoteMessagesController } from '@api/collections/agent-threads/controllers/agent-remote-messages.controller';
import { createMockLogger } from '@libs/logger/logger.mock';
import { HttpStatus } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

describe('AgentRemoteMessagesController', () => {
  it('refuses to send for an API key', async () => {
    const remoteMessages = { send: vi.fn() };
    const controller = new AgentRemoteMessagesController(
      remoteMessages as never,
      {} as never,
      createMockLogger(),
    );

    await expect(
      controller.send(
        'thread-1',
        { message: 'Plan my week', turnId: 'turn-1' },
        { isApiKey: true } as never,
      ),
    ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    expect(remoteMessages.send).not.toHaveBeenCalled();
  });
});
