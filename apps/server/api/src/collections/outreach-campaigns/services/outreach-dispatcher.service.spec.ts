import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { CampaignTargetsService } from '@api/collections/campaign-targets/services/campaign-targets.service';
import { OutreachCampaignsController } from '@api/collections/outreach-campaigns/controllers/outreach-campaigns.controller';
import { OutreachCampaignsService } from '@api/collections/outreach-campaigns/services/outreach-campaigns.service';
import { OutreachDispatcherService } from '@api/collections/outreach-campaigns/services/outreach-dispatcher.service';
import { AutonomousProducerInstallService } from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.service';
import { SYSTEM_WORKFLOW_CATALOG } from '@api/collections/workflows/workflows.tokens';
import type { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { AgentCampaignToolHandler } from '@api/services/agent-orchestrator/tools/agent-campaign-tool-handler.service';
import type { CacheService } from '@api/services/cache/cache.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  CampaignStatus,
  MemberRole,
  WorkflowStatus,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ForbiddenException } from '@nestjs/common';
import type { ModuleRef } from '@nestjs/core';

vi.unmock('@genfeedai/prisma');

const runtime = vi.hoisted(() => ({ cloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  isCloudDeployment: () => runtime.cloud,
}));

const ORG = 'org-1';
const TEMPLATE = 'outreach-campaign-dispatch';
const principal = {
  isApiKey: false,
  organizationId: ORG,
  scopes: [],
  userId: 'user-1',
};
const DISPATCHER = {
  isScheduleEnabled: true,
  organizationId: ORG,
  scheduleInitiatingActor: principal,
  sourceTemplateId: TEMPLATE,
  status: WorkflowStatus.ACTIVE,
};

/** The real services behind Start; only the catalog and the plan are fake. */
function createWorld(role: MemberRole = MemberRole.OWNER) {
  const tables = createInMemoryTables({
    relations: {
      member: {
        brands: { from: 'id', isMany: true, table: 'brand', to: 'assignedTo' },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
      outreachCampaign: {
        brand: { from: 'brandId', table: 'brand', to: 'id' },
      },
      workflow: {
        currentVersion: {
          from: 'currentVersionId',
          table: 'workflowVersion',
          to: 'id',
        },
      },
    },
  });
  tables.insert('organization', { id: ORG });
  tables.insert('role', { id: role, key: role });
  tables.insert('member', {
    id: 'member-1',
    isActive: true,
    organizationId: ORG,
    roleId: role,
    userId: 'user-1',
  });
  for (const id of ['brand-1', 'brand-2'])
    tables.insert('brand', {
      assignedTo: id === 'brand-1' ? 'member-1' : null,
      id,
      label: id,
      organizationId: ORG,
    });
  const [campaign] = ['campaign-1', 'draft'].map((id) =>
    tables.insert('outreachCampaign', {
      brandId: 'brand-1',
      campaignType: 'manual',
      config: {},
      id,
      organizationId: ORG,
      platform: 'twitter',
      status: CampaignStatus.DRAFT,
    }),
  );

  const prisma = asPrismaService(createInMemoryPrisma(tables) as object);
  const logger = createMockLogger();
  const plan = { hasAutomation: true };
  const catalog = {
    isBroken: false,
    install: async (input: Row) => {
      if (catalog.isBroken) throw new Error('scheduler down');
      return tables.insert('workflow', {
        ...DISPATCHER,
        organizationId: input.organizationId,
        scheduleInitiatingActor: input.schedulePrincipal,
        sourceTemplateId: input.canonicalId,
      });
    },
  };
  const service = new OutreachCampaignsService(
    prisma,
    logger,
    new OutreachDispatcherService(
      prisma,
      {
        assertAccess: async () => {
          if (!plan.hasAutomation) throw new ForbiddenException('No plan');
        },
      } as unknown as OrganizationModuleAccessService,
      new BrandAccessService(prisma),
      new AutonomousProducerInstallService(prisma, logger, {
        get: (token: unknown) => {
          if (token === SYSTEM_WORKFLOW_CATALOG) return catalog;
          throw new Error('not found');
        },
      } as unknown as ModuleRef),
    ),
  );
  return {
    campaign,
    catalog,
    plan,
    service,
    start: (actor: typeof principal | undefined = principal) =>
      service.start('campaign-1', ORG, 'brand-1', actor),
    startWithoutActor: () => service.start('campaign-1', ORG, 'brand-1'),
    tables,
    workflows: () => tables.table('workflow'),
  };
}

describe('starting an outreach campaign', () => {
  beforeEach(() => {
    runtime.cloud = true;
  });

  it('turns on what sends it, and sends only what was started', async () => {
    const { service, start, workflows } = createWorld();
    await expect(start()).resolves.toMatchObject({
      status: CampaignStatus.ACTIVE,
    });
    expect(workflows()).toMatchObject([DISPATCHER]);
    const sending = await service.findActiveForDispatch(ORG);
    expect(sending.map(({ id }) => id)).toEqual(['campaign-1']);

    // Once per organization, not once per campaign.
    await service.start('draft', ORG, 'brand-1', principal);
    expect(workflows()).toHaveLength(1);
  });

  it('also when the campaign was marked as active before', async () => {
    const { campaign, start, workflows } = createWorld();
    campaign.status = CampaignStatus.ACTIVE;
    await start();
    expect(workflows()).toHaveLength(1);
  });

  it.each([
    ['paused', { status: WorkflowStatus.PAUSED }],
    ['switched off', { isScheduleEnabled: false }],
    ['deleted', { isDeleted: true }],
  ])(
    'refuses when somebody %s the sending, and leaves it so',
    async (_name, row) => {
      const { campaign, start, tables, workflows } = createWorld();
      const dispatcher = tables.insert('workflow', { ...DISPATCHER, ...row });
      await expect(start()).rejects.toMatchObject({
        message: expect.stringContaining('Sending is turned off'),
        status: 409,
      });
      expect(workflows()).toEqual([dispatcher]);
      expect(dispatcher).toMatchObject(row);
      expect(campaign.status).toBe(CampaignStatus.DRAFT);
    },
  );

  it('refuses when nobody who may set up sending asks', async () => {
    const member = createWorld(MemberRole.USER);
    await expect(member.start()).rejects.toMatchObject({ status: 403 });
    const unattended = createWorld();
    await expect(unattended.startWithoutActor()).rejects.toMatchObject({
      status: 403,
    });
    for (const { campaign, workflows } of [member, unattended]) {
      expect(workflows()).toEqual([]);
      expect(campaign.status).toBe(CampaignStatus.DRAFT);
    }
  });

  it('refuses when the plan has no automation, or the install fails', async () => {
    const noPlan = createWorld();
    noPlan.plan.hasAutomation = false;
    await expect(noPlan.start()).rejects.toThrow('No plan');
    const broken = createWorld();
    broken.catalog.isBroken = true;
    await expect(broken.start()).rejects.toMatchObject({ status: 503 });
    expect(noPlan.campaign.status).toBe(CampaignStatus.DRAFT);
    expect(broken.campaign.status).toBe(CampaignStatus.DRAFT);
  });

  it('refuses when the sending runs for somebody without this brand', async () => {
    const { campaign, start, tables } = createWorld();
    tables.insert('role', { id: 'plain', key: MemberRole.USER });
    const other = tables.insert('member', {
      isActive: true,
      organizationId: ORG,
      roleId: 'plain',
      userId: 'user-2',
    });
    tables.insert('workflow', {
      ...DISPATCHER,
      scheduleInitiatingActor: { ...principal, userId: 'user-2' },
    });
    await expect(start()).rejects.toMatchObject({
      message: expect.stringContaining('no access to this brand'),
      status: 409,
    });
    expect(campaign.status).toBe(CampaignStatus.DRAFT);

    other.roleId = MemberRole.OWNER;
    await expect(start()).resolves.toMatchObject({
      status: CampaignStatus.ACTIVE,
    });
  });

  it('needs no person behind the sending on a self-hosted server', async () => {
    runtime.cloud = false;
    const { start, tables } = createWorld();
    tables.insert('workflow', { ...DISPATCHER, scheduleInitiatingActor: null });
    await expect(start()).resolves.toMatchObject({
      status: CampaignStatus.ACTIVE,
    });
  });
});

describe('the first start of an organization with other active campaigns', () => {
  type World = ReturnType<typeof createWorld>;

  const startInApp = ({ service }: World) =>
    new OutreachCampaignsController(
      service,
      createMockLogger(),
      {} as CampaignTargetsService,
    ).patchCampaign(
      {} as never,
      'campaign-1',
      { brandId: 'brand-1', organizationId: ORG, userId: 'user-1' } as never,
      { status: CampaignStatus.ACTIVE },
    );

  const startByAgent = async ({ service }: World) => {
    const stored = new Map<string, unknown>();
    const handler = new AgentCampaignToolHandler(service, {
      acquireLock: async () => true,
      get: async (key: string) => stored.get(key) ?? null,
      releaseLock: async () => {},
      set: async (key: string, value: unknown) => {
        stored.set(key, structuredClone(value));
        return true;
      },
    } as unknown as CacheService);
    const ctx = {
      brandId: 'brand-1',
      organizationId: ORG,
      threadId: 'thread-1',
      userId: 'user-1',
    };
    const { data } = await handler.startCampaign(
      { campaignId: 'campaign-1' },
      ctx,
    );
    const sourceActionId = String(data?.sourceActionId);
    return handler.startCampaign(
      { campaignId: 'campaign-1', confirmed: true, sourceActionId },
      {
        ...ctx,
        confirmationOrigin: 'thread-ui-action',
        initiatingPrincipal: principal,
        sourceActionId,
      },
    );
  };

  const addCampaign = ({ tables }: World, id: string, row: Row = {}) =>
    tables.insert('outreachCampaign', {
      brandId: 'brand-1',
      campaignType: 'dm_outreach',
      config: { label: id },
      id,
      organizationId: ORG,
      platform: 'twitter',
      status: CampaignStatus.ACTIVE,
      ...row,
    });

  it.each([
    ['the app', startInApp],
    ['the agent', startByAgent],
  ])('is refused in %s, and names them', async (_name, start) => {
    const world = createWorld();
    addCampaign(world, 'Spring');
    addCampaign(world, 'Autumn', { brandId: 'brand-2' });
    const waiting = world.tables.insert('campaignTarget', {
      campaignId: 'Spring',
      organizationId: ORG,
      status: 'PENDING',
    });
    await expect(start(world)).rejects.toMatchObject({
      message:
        'These would start sending too: Spring, Autumn (brand-2). Pause them first, or start them again afterwards.',
      status: 409,
    });
    expect(world.workflows()).toEqual([]);
    expect(world.campaign.status).toBe(CampaignStatus.DRAFT);

    // What the message asks for: nothing that waits is lost.
    await world.service.pause('Spring', ORG);
    await world.service.pause('Autumn', ORG);
    await start(world);
    expect(world.campaign.status).toBe(CampaignStatus.ACTIVE);
    expect(world.workflows()).toHaveLength(1);
    expect(waiting.status).toBe('PENDING');

    // With the sending set up, others that are active refuse nothing.
    await world.service.start('Spring', ORG, undefined, principal);
    await world.service.start('Autumn', ORG, undefined, principal);
    expect(await world.service.findActiveForDispatch(ORG)).toHaveLength(3);
  });

  it.each([
    ['is paused', { status: CampaignStatus.PAUSED }],
    ['is deleted', { isDeleted: true }],
    ['belongs to another organization', { organizationId: 'org-2' }],
    ['is on a platform nothing is sent to', { platform: 'reddit' }],
  ])('goes on when the other one %s', async (_name, row) => {
    const world = createWorld();
    addCampaign(world, 'Spring', row);
    await expect(world.start()).resolves.toMatchObject({
      status: CampaignStatus.ACTIVE,
    });
  });

  it('gives the reason that cannot be solved by pausing first', async () => {
    const member = createWorld(MemberRole.USER);
    addCampaign(member, 'Spring');
    await expect(member.start()).rejects.toMatchObject({ status: 403 });
    const stopped = createWorld();
    addCampaign(stopped, 'Spring');
    stopped.tables.insert('workflow', { ...DISPATCHER, isDeleted: true });
    await expect(stopped.start()).rejects.toThrow('Sending is turned off');
  });

  it('names 10 at most', async () => {
    const world = createWorld();
    for (let index = 0; index < 12; index += 1)
      addCampaign(world, `Sequence ${index}`);
    await expect(world.start()).rejects.toThrow(
      'Sequence 9 and 2 more. Pause them first',
    );
  });
});

describe('editing the limits of a running campaign', () => {
  it('keeps the slots it used and its totals', async () => {
    const { campaign, service } = createWorld();
    campaign.config = {
      rateLimits: { currentHourCount: 4, maxPerHour: 5 },
      totalReplies: 4,
    };
    await service.patch(
      'campaign-1',
      { rateLimits: { maxPerHour: 9 } } as never,
      ORG,
      'brand-1',
    );
    expect(campaign.config).toMatchObject({
      rateLimits: { currentHourCount: 4, maxPerHour: 9 },
      totalReplies: 4,
    });
  });
});
