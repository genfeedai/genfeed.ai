import { AgentThreadTurnsModule } from '@api/collections/agent-threads/agent-thread-turns.module';
import { AgentDevicesController } from '@api/collections/agent-threads/controllers/agent-devices.controller';
import { AgentLocalTurnsController } from '@api/collections/agent-threads/controllers/agent-local-turns.controller';
import { AgentPermissionRequestsController } from '@api/collections/agent-threads/controllers/agent-permission-requests.controller';
import { AgentRemoteMessagesController } from '@api/collections/agent-threads/controllers/agent-remote-messages.controller';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ForbiddenException } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from 'vitest';
import { AgentComputerAccessService } from './agent-computer-access.service';
import { AgentDevicesService } from './agent-devices.service';
import { AgentPermissionRequestsService } from './agent-permission-requests.service';
import { AgentRemoteMessagesService } from './agent-remote-messages.service';
import { AgentTurnClaimsService } from './agent-turn-claims.service';

const member = { organizationId: 'org', userId: 'owner' };
const computer = {
  ...member,
  id: member.userId,
  brandId: 'brand',
  apiKeyId: 'login',
  isApiKey: true,
};
const device = {
  ...member,
  id: 'mac',
  createdAt: new Date(),
  remoteApiKeyId: computer.apiKeyId,
  remoteControlAt: new Date(),
  lastSeenAt: new Date(),
};
const thread = {
  executionDevice: device,
  executionDeviceId: device.id,
  runtimeKey: 'local/claude-cli',
};

interface IssuedKey {
  expiresAt: Date | null;
  issuedOrganizationId: string;
  metadata: { kind: string };
  scopes: string[];
}

const liveKey: IssuedKey = {
  expiresAt: new Date(Date.now() + 60_000),
  issuedOrganizationId: 'org',
  metadata: { kind: 'desktop-session' },
  scopes: ['posts:draft'],
};

/** The live key as it is read through the organization that issued it. */
function issuedKey(key: IssuedKey | null = liveKey) {
  return async () =>
    key && {
      id: key.issuedOrganizationId,
      apiKeys: [
        {
          expiresAt: key.expiresAt,
          metadata: key.metadata,
          scopes: key.scopes,
        },
      ],
    };
}

function signedIn(
  key: IssuedKey | null,
  resolve = async () => ({ role: 'owner', where: {} }),
) {
  return new AgentComputerAccessService(
    {
      agentThread: { findFirst: async () => ({ id: 'thread' }) },
      organization: { findFirst: issuedKey(key) },
      session: { findFirst: async () => ({ id: 'session' }) },
    } as never,
    { resolve } as never,
  );
}

// The credential and hold still match. Only the paired login has ended.
function expiredLogin() {
  const db = {
    session: { findFirst: async () => null },
    organization: { findFirst: issuedKey() },
    agentThread: { findFirst: async () => thread },
    agentDevice: { findFirst: async () => device },
    agentTurnClaim: {
      findFirst: async () => ({ turnId: 'running' }),
      updateManyAndReturn: async () => [{ stopRequestedAt: null }],
    },
    agentDeviceCommand: {
      updateMany: async () => ({ count: 0 }),
      findFirst: async () => null,
      createMany: async () => ({ count: 1 }),
    },
    agentPermissionRequest: {
      findFirst: async () => ({ id: 'request', isAllowableRemotely: true }),
      updateMany: async () => ({ count: 1 }),
    },
  } as never;
  const access = new AgentComputerAccessService(db, {} as never);
  const devices = new AgentDevicesService(db, access);
  const permissions = new AgentPermissionRequestsService(db, devices, access);
  const messages = new AgentRemoteMessagesService(db, permissions, access);
  return {
    access,
    devices,
    permissions,
    messages,
    claims: new AgentTurnClaimsService(db),
  };
}

describe('computer access at the API boundary', () => {
  it('provides the access check to the controllers serving local turns', () => {
    expect(
      Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AgentThreadTurnsModule),
    ).toContain(AgentComputerAccessService);
  });

  it('uses the verified login when opening remote control from the current Desktop client', async () => {
    const controller = new AgentDevicesController(
      {
        openRemoteControl: async (actor: typeof computer) => ({
          isOn: actor.apiKeyId === computer.apiKeyId,
        }),
      } as never,
      {} as never,
      createMockLogger(),
    );
    expect(
      await controller.openRemoteControl(
        { deviceName: 'Mac', installKey: 'key', isTurningOn: true },
        computer,
      ),
    ).toMatchObject({ isOn: true });
  });

  it('lets the login run a thread in another organization of its owner', async () => {
    const elsewhere = { ...liveKey, issuedOrganizationId: 'org-home' };
    await expect(
      signedIn(elsewhere).requireThread(computer, 'thread'),
    ).resolves.toBe(computer.apiKeyId);
  });

  it.each([
    ['revoked', null],
    ['without an expiry', { ...liveKey, expiresAt: null }],
    ['of another kind', { ...liveKey, metadata: { kind: 'custom' } }],
    ['that can only read', { ...liveKey, scopes: ['posts:read'] }],
  ])('refuses a login %s', async (_name, key) => {
    await expect(
      signedIn(key).requireThread(computer, 'thread'),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('refuses the login where its owner is not a member', async () => {
    const access = signedIn(
      { ...liveKey, issuedOrganizationId: 'org-home' },
      async () => {
        throw new ForbiddenException('Brand access denied');
      },
    );
    await expect(
      access.requireThread(computer, 'thread'),
    ).rejects.toMatchObject({ status: 403 });
  });

  it('returns a lost hold that already shipped Desktop versions understand', async () => {
    const { claims, access } = expiredLogin();
    const controller = new AgentLocalTurnsController(
      claims,
      {} as never,
      {} as never,
      createMockLogger(),
      access,
    );
    expect(
      await controller.renew('thread', 'running', { fence: 1 }, computer),
    ).toMatchObject({ isHeld: false });
  });

  it('reports the same lost hold on a live update without publishing it', async () => {
    const { claims, access } = expiredLogin();
    const controller = new AgentLocalTurnsController(
      claims,
      {} as never,
      {} as never,
      createMockLogger(),
      access,
    );
    expect(
      await controller.recordLive(
        'thread',
        'running',
        { fence: 1, sequence: 1, events: [] },
        computer,
      ),
    ).toMatchObject({ isHeld: false });
  });

  it('does not renew the remote connection of an expired login', async () => {
    const { devices } = expiredLogin();
    await expect(
      devices.openRemoteControl(computer, {
        deviceName: 'Mac',
        installKey: 'key',
        isTurningOn: true,
      }),
    ).rejects.toThrow('Desktop sign-in required');
  });

  it('does not accept an answer while a claim outlives the login', async () => {
    const { permissions } = expiredLogin();
    expect(
      await permissions.answer(member, 'thread', 'request', 'allow-once'),
    ).toEqual({ isAccepted: false });
  });

  it('refuses a new message even if the computer still appears online', async () => {
    const { messages } = expiredLogin();
    expect(
      await messages.send(member, 'thread', {
        message: 'Hello',
        turnId: 'next',
      }),
    ).toEqual({ status: 'refused', refusal: 'off' });
  });

  it('rejects both web actions after browser session revocation', async () => {
    const { access } = expiredLogin();
    const web = {
      ...member,
      id: member.userId,
      brandId: 'brand',
      sessionId: 'revoked',
    };
    const messages = new AgentRemoteMessagesController(
      { send: async () => ({ status: 'waiting' }) } as never,
      {} as never,
      createMockLogger(),
      access,
    );
    const permissions = new AgentPermissionRequestsController(
      { answer: async () => ({ isAccepted: true }) } as never,
      {} as never,
      createMockLogger(),
      access,
    );
    await expect(
      messages.send('thread', { message: 'Hello', turnId: 'next' }, web),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      permissions.answer('thread', 'request', { decision: 'deny' }, web),
    ).rejects.toMatchObject({ status: 403 });
  });
});
