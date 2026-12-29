vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { DefaultRecurringContentService } from '@api/collections/brands/services/default-recurring-content.service';
import type { AutonomousProducerInstallService } from '@api/collections/workflows/autonomous-producers/autonomous-producer-install.service';
import type { WorkflowSchedulerService } from '@api/collections/workflows/services/workflow-scheduler.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ModuleRef } from '@nestjs/core';

const ORGANIZATION_ID = 'org_1';
const BRAND_ID = 'brand_1';
const USER_ID = 'user_1';
const CONTENT_TYPES = ['post', 'newsletter', 'image'] as const;

type StoredWorkflow = {
  brandId: string;
  defaultRecurringBrandId: string | null;
  id: string;
  isDeleted: boolean;
  metadata: Record<string, unknown>;
  organizationId: string;
  schedule?: string;
  scheduleInitiatingActor?: unknown;
};

function buildStoredWorkflow(contentType: string): StoredWorkflow {
  return {
    brandId: BRAND_ID,
    defaultRecurringBrandId: BRAND_ID,
    id: `seed_${contentType}`,
    isDeleted: false,
    metadata: { defaultRecurringContent: { contentType } },
    organizationId: ORGANIZATION_ID,
  };
}

/** Keeps its rows, so a test reads back what the service saved. */
function createPrisma(workflows: StoredWorkflow[]) {
  const prisma = asPrismaService({
    workflow: {
      findMany: async ({ where }: { where: Partial<StoredWorkflow> }) =>
        workflows.filter((row) =>
          Object.entries(where).every(
            ([key, value]) => row[key as keyof StoredWorkflow] === value,
          ),
        ),
      update: async ({
        data,
        where,
      }: {
        data: Partial<StoredWorkflow>;
        where: { id: string };
      }) => {
        const row = workflows.find(({ id }) => id === where.id);
        if (!row) throw new Error(`No workflow ${where.id}`);
        return Object.assign(row, data);
      },
    },
  });
  return { prisma, workflows };
}

function createWorkflowScheduler(
  updateSchedule: ReturnType<typeof vi.fn> = vi
    .fn()
    .mockResolvedValue(undefined),
): WorkflowSchedulerService {
  return { updateSchedule } as unknown as WorkflowSchedulerService;
}

function createProducerInstall(): AutonomousProducerInstallService {
  return {
    installOnOptIn: vi.fn().mockResolvedValue({}),
  } as unknown as AutonomousProducerInstallService;
}

function createService(
  prisma: PrismaService,
  workflowSchedulerService: WorkflowSchedulerService = createWorkflowScheduler(),
  producerInstall: AutonomousProducerInstallService = createProducerInstall(),
): DefaultRecurringContentService {
  return new DefaultRecurringContentService(
    prisma,
    createMockLogger(),
    { get: () => workflowSchedulerService } as unknown as ModuleRef,
    producerInstall,
  );
}

function createServiceWithoutScheduler(
  prisma: PrismaService,
  logger = createMockLogger(),
): DefaultRecurringContentService {
  return new DefaultRecurringContentService(
    prisma,
    logger,
    {
      get: () => {
        throw new Error('WorkflowSchedulerService is not registered');
      },
    } as unknown as ModuleRef,
    createProducerInstall(),
  );
}

describe('DefaultRecurringContentService', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('installContentEngineOnOptIn', () => {
    const principal = { organizationId: ORGANIZATION_ID, userId: USER_ID };
    const optedOut = { strategy: { contentTypes: ['post'] } };
    const optedIn = {
      autoPublish: { enabled: true },
      strategy: { contentTypes: ['post'] },
    };

    function createInstallService() {
      const installOnOptIn = vi.fn().mockResolvedValue({});
      const service = createService(
        {} as PrismaService,
        createWorkflowScheduler(),
        { installOnOptIn } as unknown as AutonomousProducerInstallService,
      );
      return { installOnOptIn, service };
    }

    it('installs the content engine when an authenticated caller opts the brand in', async () => {
      const { installOnOptIn, service } = createInstallService();

      await service.installContentEngineOnOptIn({
        organizationId: ORGANIZATION_ID,
        previousAgentConfig: optedOut,
        principal,
        updatedAgentConfig: optedIn,
      });

      expect(installOnOptIn).toHaveBeenCalledWith({
        organizationId: ORGANIZATION_ID,
        principal,
        producer: 'contentEngine',
      });
    });

    it('never installs on a system write or a brand that was already opted in', async () => {
      const { installOnOptIn, service } = createInstallService();

      await service.installContentEngineOnOptIn({
        organizationId: ORGANIZATION_ID,
        previousAgentConfig: optedOut,
        updatedAgentConfig: optedIn,
      });
      await service.installContentEngineOnOptIn({
        organizationId: ORGANIZATION_ID,
        previousAgentConfig: optedIn,
        principal,
        updatedAgentConfig: { ...optedIn, persona: 'Rewritten' },
      });
      await service.installContentEngineOnOptIn({
        organizationId: ORGANIZATION_ID,
        previousAgentConfig: optedOut,
        principal,
        updatedAgentConfig: optedOut,
      });

      expect(installOnOptIn).not.toHaveBeenCalled();
    });
  });

  describe('updateScheduleFromAgentConfig', () => {
    const principal = {
      isApiKey: false,
      organizationId: ORGANIZATION_ID,
      scopes: [],
      userId: USER_ID,
    };
    const config = {
      schedule: {
        cronExpression: '0 12 * * *',
        enabled: true,
        timezone: 'UTC',
      },
    };

    it.each([
      {
        expected: ['0 12 * * *', 'America/New_York', false],
        name: 'moves every default workflow onto the saved schedule',
        schedule: {
          cronExpression: '0 12 * * *',
          enabled: false,
          timezone: 'America/New_York',
        },
      },
      {
        expected: ['0 8 * * *', 'UTC', true],
        name: 'falls back to the default cron when the saved one is invalid',
        schedule: {
          cronExpression: 'not-a-cron',
          enabled: true,
          timezone: 'UTC',
        },
      },
      {
        // The scheduler throws on an unknown IANA zone, which would take every
        // default workflow of the brand down with it.
        expected: ['0 18 * * *', 'UTC', true],
        name: 'falls back to UTC when the saved timezone is unknown',
        schedule: {
          cronExpression: '0 18 * * *',
          enabled: true,
          timezone: 'Mars/Olympus_Mons',
        },
      },
      {
        expected: ['0 8 * * *', 'UTC', false],
        name: 'keeps the workflows paused when the brand never enabled them',
        schedule: { timezone: 'UTC' },
      },
    ])('$name', async ({ expected, schedule }) => {
      const { prisma } = createPrisma(CONTENT_TYPES.map(buildStoredWorkflow));
      const updateSchedule = vi.fn().mockResolvedValue(undefined);

      await createService(
        prisma,
        createWorkflowScheduler(updateSchedule),
      ).updateScheduleFromAgentConfig(ORGANIZATION_ID, BRAND_ID, { schedule });

      expect(updateSchedule.mock.calls).toEqual(
        CONTENT_TYPES.map((contentType) => [
          `seed_${contentType}`,
          ORGANIZATION_ID,
          ...expected,
          undefined,
        ]),
      );
    });

    it('ignores workflows without the system defaultRecurringBrandId marker', async () => {
      const { prisma } = createPrisma([
        buildStoredWorkflow('post'),
        {
          ...buildStoredWorkflow('post'),
          defaultRecurringBrandId: null,
          id: 'user_workflow',
        },
      ]);
      const updateSchedule = vi.fn().mockResolvedValue(undefined);

      await createService(
        prisma,
        createWorkflowScheduler(updateSchedule),
      ).updateScheduleFromAgentConfig(ORGANIZATION_ID, BRAND_ID, config);

      expect(updateSchedule.mock.calls.map(([id]) => id)).toEqual([
        'seed_post',
      ]);
    });

    it('passes the caller to the shared schedule contract', async () => {
      const { prisma } = createPrisma([buildStoredWorkflow('post')]);
      const updateSchedule = vi.fn().mockResolvedValue(undefined);

      await createService(
        prisma,
        createWorkflowScheduler(updateSchedule),
      ).updateScheduleFromAgentConfig(ORGANIZATION_ID, BRAND_ID, config, {
        principal,
      });

      expect(updateSchedule).toHaveBeenCalledWith(
        'seed_post',
        ORGANIZATION_ID,
        '0 12 * * *',
        'UTC',
        true,
        principal,
      );
    });

    it('writes the rows directly and warns when the scheduler is unavailable', async () => {
      const { prisma, workflows } = createPrisma([buildStoredWorkflow('post')]);
      const warn = vi.fn();

      await createServiceWithoutScheduler(
        prisma,
        createMockLogger({ warn }),
      ).updateScheduleFromAgentConfig(ORGANIZATION_ID, BRAND_ID, config, {
        isSchedulerRequired: false,
      });

      expect(workflows).toEqual([
        {
          ...buildStoredWorkflow('post'),
          isScheduleEnabled: true,
          schedule: '0 12 * * *',
          scheduleInitiatingActor: Prisma.DbNull,
          timezone: 'UTC',
        },
      ]);
      expect(warn).toHaveBeenCalled();
    });

    it('writes the binding on the direct path', async () => {
      const { prisma, workflows } = createPrisma([buildStoredWorkflow('post')]);

      await createServiceWithoutScheduler(prisma).updateScheduleFromAgentConfig(
        ORGANIZATION_ID,
        BRAND_ID,
        config,
        { isSchedulerRequired: false, principal },
      );

      expect(workflows[0]?.scheduleInitiatingActor).toEqual(principal);
    });

    it('refuses a caller from another organization on the direct path', async () => {
      const { prisma, workflows } = createPrisma([buildStoredWorkflow('post')]);

      await expect(
        createServiceWithoutScheduler(prisma).updateScheduleFromAgentConfig(
          ORGANIZATION_ID,
          BRAND_ID,
          config,
          {
            isSchedulerRequired: false,
            principal: { ...principal, organizationId: 'org_other' },
          },
        ),
      ).rejects.toThrow();
      expect(workflows).toEqual([buildStoredWorkflow('post')]);
    });

    it('fails when the scheduler is required and unavailable', async () => {
      const { prisma, workflows } = createPrisma([buildStoredWorkflow('post')]);

      await expect(
        createServiceWithoutScheduler(prisma).updateScheduleFromAgentConfig(
          ORGANIZATION_ID,
          BRAND_ID,
          config,
        ),
      ).rejects.toThrow('Workflow scheduler service is unavailable');
      expect(workflows).toEqual([buildStoredWorkflow('post')]);
    });
  });
});
