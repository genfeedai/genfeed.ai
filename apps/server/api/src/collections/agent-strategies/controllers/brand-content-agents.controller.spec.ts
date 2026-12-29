import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { RolesGuardRequest } from '@api/helpers/guards/roles/roles.guard';
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const helpers = vi.hoisted(() => ({ verifyBrandAccess: vi.fn() }));
vi.mock(
  '@api/collections/brands/controllers/brand-access.helpers',
  () => helpers,
);

import { BrandContentAgentsController } from '@api/collections/agent-strategies/controllers/brand-content-agents.controller';

interface StoredAgent extends Record<string, unknown> {
  brandId: string;
  id: string;
  organizationId: string;
}

const user = {
  isApiKey: true,
  organizationId: 'org-1',
  scopes: ['brand-settings:write'],
  userId: 'user-1',
} as unknown as AuthenticatedUser;
const request = { user } as unknown as Request & RolesGuardRequest;

function storedAgent(extra: Partial<StoredAgent> = {}): StoredAgent {
  return {
    brandId: 'brand-1',
    dailyCreditBudget: 100,
    id: 'agent-1',
    isActive: true,
    label: 'Daily agent',
    organizationId: 'org-1',
    schedulePrincipal: { kind: 'user' },
    ...extra,
  };
}

describe('BrandContentAgentsController', () => {
  let agents: StoredAgent[];
  let controller: BrandContentAgentsController;
  const roles = { assertRoles: vi.fn() };

  beforeEach(() => {
    vi.resetAllMocks();
    agents = [
      storedAgent(),
      storedAgent({ brandId: 'brand-2', id: 'agent-2' }),
      storedAgent({ id: 'agent-3', organizationId: 'org-2' }),
    ];
    roles.assertRoles.mockResolvedValue(true);
    helpers.verifyBrandAccess.mockResolvedValue({ id: 'brand-1' });
    const change = (id: string, patch: Record<string, unknown>) => {
      const agent = agents.find((entry) => entry.id === id);
      return agent ? Object.assign(agent, patch) : null;
    };
    const service = {
      find: async (where: Record<string, unknown>) =>
        agents.filter((agent) =>
          Object.entries(where).every(([key, value]) =>
            key === 'isDeleted' ? true : agent[key] === value,
          ),
        ),
      findOneById: async (id: string, organizationId: string) =>
        agents.find(
          (agent) => agent.id === id && agent.organizationId === organizationId,
        ) ?? null,
      patch: async (id: string, plan: Record<string, unknown>) =>
        change(id, plan),
      setActive: async (
        id: string,
        _organizationId: string,
        isActive: boolean,
      ) => change(id, { isActive }),
    };
    controller = new BrandContentAgentsController(
      service as never,
      {} as never,
      roles as never,
    );
  });

  it("lists only the brand's agents, with every limit and nothing else", async () => {
    Object.assign(agents[0] as StoredAgent, {
      platforms: ['twitter'],
      postsPerWeek: 7,
      publishPolicy: { autoPublishEnabled: false },
      runFrequency: 'daily',
      weeklyCreditBudget: 700,
    });

    const result = await controller.list(request, user, 'brand-1');

    expect(result.data).toEqual([
      {
        autoPublishEnabled: false,
        dailyCreditBudget: 100,
        id: 'agent-1',
        isActive: true,
        label: 'Daily agent',
        platforms: ['twitter'],
        postsPerDay: 1,
        postsPerWeek: 7,
        publishingCeilingPerWeek: null,
        readyDraftReserve: null,
        runFrequency: 'daily',
        videoPreset: null,
        videosPerDay: 0,
        weeklyCreditBudget: 700,
      },
    ]);
  });

  it('changes the plan and keeps the stored schedule actor', async () => {
    const result = await controller.updateDailyVideoPlan(
      request,
      user,
      'brand-1',
      'agent-1',
      { dailyCreditBudget: 500, videoPreset: 'ugc', videosPerDay: 5 },
    );

    expect(result.data).toMatchObject({
      dailyCreditBudget: 500,
      videoPreset: 'ugc',
      videosPerDay: 5,
    });
    expect(agents[0]?.schedulePrincipal).toEqual({ kind: 'user' });
  });

  it('pauses an agent', async () => {
    const result = await controller.pause(request, user, 'brand-1', 'agent-1');

    expect(result.data.isActive).toBe(false);
  });

  it.each([
    ['another brand', 'agent-2'],
    ['another organization', 'agent-3'],
    ['nobody', 'missing'],
  ])('refuses an agent of %s', async (_owner, agentId) => {
    const before = structuredClone(agents);

    await expect(
      controller.updateDailyVideoPlan(request, user, 'brand-1', agentId, {
        videosPerDay: 5,
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      controller.pause(request, user, 'brand-1', agentId),
    ).rejects.toMatchObject({ status: 404 });
    expect(agents).toEqual(before);
  });

  it.each([
    ['is not an owner or admin', () => roles.assertRoles],
    ['cannot see the brand', () => helpers.verifyBrandAccess],
  ])('changes nothing when the caller %s', async (_reason, check) => {
    check().mockRejectedValue(new ForbiddenException());
    const before = structuredClone(agents);

    await expect(
      controller.list(request, user, 'brand-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.updateDailyVideoPlan(request, user, 'brand-1', 'agent-1', {
        dailyCreditBudget: 5000,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      controller.pause(request, user, 'brand-1', 'agent-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(agents).toEqual(before);
  });
});
