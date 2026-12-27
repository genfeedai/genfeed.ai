/**
 * The key of a Genfeed Desktop sign-in is issued for one organization while its
 * owner moves between several (#14646). The real guard and the real key
 * organization rules run here against the real thread routes Desktop calls.
 */
import { AgentDevicesController } from '@api/collections/agent-threads/controllers/agent-devices.controller';
import { AgentLocalTurnsController } from '@api/collections/agent-threads/controllers/agent-local-turns.controller';
import { AgentThreadTurnsController } from '@api/collections/agent-threads/controllers/agent-thread-turns.controller';
import { AgentThreadsController } from '@api/collections/agent-threads/controllers/agent-threads.controller';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import {
  type ControllerClass,
  type Handler,
  keyWithScopes,
  routeContext,
} from '@api/helpers/guards/api-key/api-key-route-scope.fixture';
import { AgentToolsController } from '@api/services/agent-orchestrator/agent-tools.controller';
import { AgentThreadRuntimeController } from '@api/services/agent-threading/controllers/agent-thread-runtime.controller';
import {
  DESKTOP_SESSION_API_KEY_KIND,
  MCP_ORGANIZATION_HEADER,
} from '@genfeedai/contracts/constants';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

const HOME = 'org-1';
const CURRENT = 'org-2';
const FOREIGN = 'org-3';
const OWNER = 'user-1';

interface OrganizationWhere {
  agentThreads?: { some: { id: string; isDeleted: boolean; userId: string } };
  id?: string;
  isDeleted: boolean;
  members: { some: { userId: string; isActive: true; isDeleted: false } };
}

function harness({ kind = DESKTOP_SESSION_API_KEY_KIND as string } = {}) {
  const state = {
    currentOrganizationId: CURRENT,
    isRevoked: false,
    memberships: new Set([HOME, CURRENT]),
    threads: [
      { id: 'thread-home', organizationId: HOME, userId: OWNER },
      { id: 'thread-current', organizationId: CURRENT, userId: OWNER },
      { id: 'thread-foreign', organizationId: FOREIGN, userId: OWNER },
      { id: 'thread-colleague', organizationId: CURRENT, userId: 'user-2' },
    ],
  };
  const isMember = (organizationId: string, userId: string) =>
    userId === OWNER && state.memberships.has(organizationId);
  const apiKey: ApiKeyDocument = {
    ...keyWithScopes(['posts:draft']),
    metadata: { kind },
  };
  const service = Object.assign(
    Object.create(ApiKeysService.prototype) as ApiKeysService,
    {
      checkRateLimit: async () => ({
        allowed: true,
        limit: 60,
        retryAfterSeconds: 0,
      }),
      findByKey: async () => (state.isRevoked ? null : apiKey),
      isActiveMember: async (userId: string, organizationId: string) =>
        isMember(organizationId, userId),
      prisma: {
        organization: {
          findFirst: async ({ where }: { where: OrganizationWhere }) => {
            const named = where.agentThreads?.some;
            const id = named
              ? state.threads.find(
                  (thread) =>
                    thread.id === named.id && thread.userId === named.userId,
                )?.organizationId
              : where.id;
            return id && isMember(id, where.members.some.userId)
              ? { id }
              : null;
          },
        },
        user: {
          findFirst: async () => ({
            lastUsedOrganizationId: state.currentOrganizationId,
          }),
        },
      },
      resolveActionOrigin: () => 'api',
      resolveAnyBrandId: async (organizationId: string) =>
        `brand-of-${organizationId}`,
      resolveValidDefaultBrandId: async () => undefined,
      updateLastUsed: async () => undefined,
    },
  );
  const guard = new ApiKeyAuthGuard(service, new Reflector());

  /** The organization a call acts in, as every handler reads it. */
  const actingOrganization = async (
    controller: ControllerClass,
    handler: Handler,
    method: string,
    { organization, threadId }: { organization?: string; threadId?: string },
  ): Promise<string> => {
    const context = routeContext(controller, handler, method);
    const request = context.switchToHttp().getRequest();
    request.params = threadId ? { threadId } : {};
    if (organization) request.headers[MCP_ORGANIZATION_HEADER] = organization;
    await guard.canActivate(context);
    return request.user.organizationId;
  };
  return { actingOrganization, state };
}

const THREAD_ROUTES: Array<[string, ControllerClass, Handler, string]> = [
  [
    'reading the thread',
    AgentThreadsController,
    AgentThreadsController.prototype.getThread,
    'GET',
  ],
  [
    'reading its messages',
    AgentThreadsController,
    AgentThreadsController.prototype.getMessages,
    'GET',
  ],
  [
    'starting a local turn',
    AgentLocalTurnsController,
    AgentLocalTurnsController.prototype.start,
    'POST',
  ],
  [
    'renewing it',
    AgentLocalTurnsController,
    AgentLocalTurnsController.prototype.renew,
    'POST',
  ],
  [
    'showing it live',
    AgentLocalTurnsController,
    AgentLocalTurnsController.prototype.recordLive,
    'POST',
  ],
  [
    'releasing it',
    AgentLocalTurnsController,
    AgentLocalTurnsController.prototype.release,
    'POST',
  ],
  [
    'saving the turn',
    AgentThreadTurnsController,
    AgentThreadTurnsController.prototype.appendExternalTurn,
    'POST',
  ],
  [
    'reading its cards',
    AgentToolsController,
    AgentToolsController.prototype.localTurnCards,
    'GET',
  ],
  [
    'forking the thread',
    AgentThreadRuntimeController,
    AgentThreadRuntimeController.prototype.branchThread,
    'POST',
  ],
];

describe('the organization a Desktop key acts in', () => {
  it.each(THREAD_ROUTES)(
    'is the one of the thread when %s after a switch',
    async (_name, controller, handler, method) => {
      const { actingOrganization } = harness();
      await expect(
        actingOrganization(controller, handler, method, {
          threadId: 'thread-current',
        }),
      ).resolves.toBe(CURRENT);
    },
  );

  it('stays with a running turn when the owner switches away meanwhile', async () => {
    const { actingOrganization, state } = harness();
    const renew = () =>
      actingOrganization(
        AgentLocalTurnsController,
        AgentLocalTurnsController.prototype.renew,
        'POST',
        { threadId: 'thread-current' },
      );
    expect(await renew()).toBe(CURRENT);
    state.currentOrganizationId = HOME;
    expect(await renew()).toBe(CURRENT);
  });

  it.each([
    ['of an organization its owner is not in', 'thread-foreign'],
    ['of a colleague', 'thread-colleague'],
    ['that does not exist', 'thread-nowhere'],
  ])('never moves for a thread %s', async (_name, threadId) => {
    const { actingOrganization } = harness();
    await expect(
      actingOrganization(
        AgentThreadsController,
        AgentThreadsController.prototype.getThread,
        'GET',
        { threadId },
      ),
    ).resolves.toBe(HOME);
  });

  it('leaves the thread as soon as the owner leaves its organization', async () => {
    const { actingOrganization, state } = harness();
    state.memberships.delete(CURRENT);
    await expect(
      actingOrganization(
        AgentLocalTurnsController,
        AgentLocalTurnsController.prototype.renew,
        'POST',
        { threadId: 'thread-current' },
      ),
    ).resolves.toBe(HOME);
  });

  it('creates a thread where the owner works now, if they still belong there', async () => {
    const { actingOrganization, state } = harness();
    const create = () =>
      actingOrganization(
        AgentThreadsController,
        AgentThreadsController.prototype.createThread,
        'POST',
        {},
      );
    expect(await create()).toBe(CURRENT);
    state.currentOrganizationId = FOREIGN;
    expect(await create()).toBe(HOME);
  });

  it('keeps its own organization on a route that names no thread', async () => {
    const { actingOrganization } = harness();
    await expect(
      actingOrganization(
        AgentDevicesController,
        AgentDevicesController.prototype.checkIn,
        'POST',
        {},
      ),
    ).resolves.toBe(HOME);
  });

  it('may be named by a call, and is refused where the owner is no member', async () => {
    const { actingOrganization } = harness();
    const read = (organization: string) =>
      actingOrganization(
        AgentThreadsController,
        AgentThreadsController.prototype.listThreads,
        'GET',
        { organization },
      );
    expect(await read(CURRENT)).toBe(CURRENT);
    await expect(read(FOREIGN)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a revoked key everywhere, whatever thread it names', async () => {
    const { actingOrganization, state } = harness();
    state.isRevoked = true;
    await expect(
      actingOrganization(
        AgentThreadsController,
        AgentThreadsController.prototype.getThread,
        'GET',
        { threadId: 'thread-current' },
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('is no way for any other key to leave its organization', async () => {
    const { actingOrganization } = harness({ kind: 'custom' });
    await expect(
      actingOrganization(
        AgentThreadsController,
        AgentThreadsController.prototype.getThread,
        'GET',
        { threadId: 'thread-current' },
      ),
    ).resolves.toBe(HOME);
    await expect(
      actingOrganization(
        AgentThreadsController,
        AgentThreadsController.prototype.getThread,
        'GET',
        { organization: CURRENT, threadId: 'thread-current' },
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
