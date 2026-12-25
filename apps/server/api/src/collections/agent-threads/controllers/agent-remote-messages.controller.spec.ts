import { AgentDevicesController } from '@api/collections/agent-threads/controllers/agent-devices.controller';
import { AgentPermissionRequestsController } from '@api/collections/agent-threads/controllers/agent-permission-requests.controller';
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
      {} as never,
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

  it('refuses an answer from an API key, which the agent may hold', async () => {
    const permissionRequests = { answer: vi.fn() };
    const controller = new AgentPermissionRequestsController(
      permissionRequests as never,
      {} as never,
      createMockLogger(),
      {} as never,
    );

    await expect(
      controller.answer('thread-1', 'perm_1', { decision: 'allow-once' }, {
        isApiKey: true,
      } as never),
    ).rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
    expect(permissionRequests.answer).not.toHaveBeenCalled();
  });

  it.each([
    ['lets a superadmin read in the organization they name', true, 'org-b'],
    ['refuses anybody else another organization', false, null],
  ])('%s', async (_who, isSuperAdmin, organizationId) => {
    const user = {
      isSuperAdmin,
      organizationId: 'org-a',
      userId: 'user-1',
    } as never;
    const req = { query: { organizationId: 'org-b' }, user } as never;
    const reader = vi.fn().mockResolvedValue([]);
    const devices = new AgentDevicesController(
      { list: reader } as never,
      {} as never,
      createMockLogger(),
    );
    const messages = new AgentRemoteMessagesController(
      { getComputer: reader, getState: reader } as never,
      {} as never,
      createMockLogger(),
      {} as never,
    );

    for (const read of [
      () => devices.list(req, user),
      () => messages.getComputer(req, 'thread-1', user),
      () => messages.getState(req, 'thread-1', 'turn-1', user),
    ]) {
      reader.mockClear();
      await read().catch(() => undefined);
      expect(reader.mock.calls.map(([member]) => member)).toEqual(
        organizationId ? [{ organizationId, userId: 'user-1' }] : [],
      );
    }
  });
});
