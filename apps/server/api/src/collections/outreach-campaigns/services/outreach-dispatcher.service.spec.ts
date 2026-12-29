import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { OutreachCampaignsService } from '@api/collections/outreach-campaigns/services/outreach-campaigns.service';
import { OutreachDispatcherService } from '@api/collections/outreach-campaigns/services/outreach-dispatcher.service';
import { AutonomousProducerInstallService } from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.service';
import { SYSTEM_WORKFLOW_CATALOG } from '@api/collections/workflows/workflows.tokens';
import type { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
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
