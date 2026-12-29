import { AgentPermissionRequestsController } from '@api/collections/agent-threads/controllers/agent-permission-requests.controller';
import { AgentRemoteMessagesController } from '@api/collections/agent-threads/controllers/agent-remote-messages.controller';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it } from 'vitest';
import { AgentDevicesService } from './agent-devices.service';
import { AgentPermissionRequestsService } from './agent-permission-requests.service';
import { AgentRemoteMessagesService } from './agent-remote-messages.service';

const actor = {
  userId: 'owner',
  id: 'owner',
  organizationId: 'org',
  brandId: 'brand',
  sessionId: 'current',
};
const device = {
  userId: actor.userId,
  id: 'computer',
  remoteApiKeyId: 'key',
  lastSeenAt: new Date(),
  createdAt: new Date(),
  remoteControlAt: new Date(),
};
const prompt = {
  id: 'row',
  kind: 'execute',
  title: 'Run tests',
  command: 'bun test',
  requestId: 'request',
  turnId: 'running',
  isAllowableRemotely: true,
  decision: null,
};
function fixture(
  overrides:
    | Partial<typeof prompt>
    | { kind: string; command: null; title: string } = {},
) {
  const row = {
    ...prompt,
    ...overrides,
    organizationId: actor.organizationId,
    userId: actor.userId,
    deviceId: device.id,
    threadId: 'thread',
    thread: { turnClaim: { turnId: prompt.turnId } },
  };
  const createdAt = new Date();
  const db = {
    session: {
      findFirst: async ({ where }: { where: { id: string } }) =>
        where.id === 'current' ? { createdAt } : null,
    },
    agentDevice: { findFirst: async () => device },
    agentThread: {
      findFirst: async () => ({
        executionDeviceId: device.id,
        executionDevice: device,
      }),
    },
    agentTurnClaim: { findFirst: async () => ({ turnId: row.turnId }) },
    agentPermissionRequest: {
      findFirst: async () => row,
      findMany: async () => [row],
      updateMany: async ({ data }: { data: object }) => {
        Object.assign(row, data);
        return { count: 1 };
      },
    },
    agentDeviceCommand: { updateManyAndReturn: async () => [] },
  } as never;
  const access = {
    threads: async () => ({}),
    requireSession: async () => undefined,
  } as never;
  const devices = new AgentDevicesService(db, access);
  const permissions = new AgentPermissionRequestsService(db, devices, access);
  const messages = new AgentRemoteMessagesService(db, permissions, access);
  const api = new AgentPermissionRequestsController(
    permissions,
    {} as never,
    createMockLogger(),
    access,
  );
  const reader = new AgentRemoteMessagesController(
    messages,
    {} as never,
    createMockLogger(),
    access,
  );
  const answer = (sessionId: string) =>
    api.answer(
      'thread',
      row.requestId,
      { decision: 'allow-once' },
      { ...actor, sessionId },
    );
  return { devices, row, reader, answer };
}

describe('remote approval', () => {
  it('uses the verified session on the read and answer paths', async () => {
    const { reader, answer } = fixture();
    const current = await reader.getComputer(
      { query: {} } as never,
      'thread',
      actor,
    );
    expect(current.permissionRequests[0]).toMatchObject({
      requiresSignIn: false,
    });
    expect(await answer('current')).toEqual({ isAccepted: true });
  });
  it('requires a new login for a stored command even if labelled read', async () => {
    expect(await fixture({ kind: 'read' }).answer('old')).toEqual({
      isAccepted: false,
      requiresSignIn: true,
    });
  });
  it('allows only a complete read with no command to skip reauthentication', async () => {
    expect(
      await fixture({
        kind: 'read',
        command: null,
        title: 'Read notes.txt',
      }).answer('old'),
    ).toEqual({ isAccepted: true });
    expect(
      await fixture({
        kind: 'read',
        command: null,
        title: 'Read [redacted]',
      }).answer('old'),
    ).toEqual({ isAccepted: false, requiresSignIn: true });
  });
  it.each([
    'Local tool permission',
    'Read a…',
    'Read \uFFFD',
    'Read \u200Bfile',
  ])('asks again for an incomplete read title (%s)', async (title) => {
    const { answer } = fixture({ kind: 'read', command: null, title });
    expect(await answer('old')).toEqual({
      isAccepted: false,
      requiresSignIn: true,
    });
  });
  it('withholds an answer if its approved command changed before delivery', async () => {
    const { answer, devices, row } = fixture();
    await answer('current');
    const collect = async () =>
      (await devices.checkIn({ ...actor, apiKeyId: 'key' }, 'credential'))
        .permissionAnswers;
    expect(await collect()).toMatchObject([{ decision: 'allow-once' }]);
    row.command = 'bun run lint';
    expect(await collect()).toEqual([]);
  });
});
