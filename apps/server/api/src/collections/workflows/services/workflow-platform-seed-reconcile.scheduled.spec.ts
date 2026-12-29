import { reconcileSeededWorkflowBeforeScheduledRun } from '@api/collections/workflows/services/workflow-platform-seed-reconcile.util';
import { ANALYTICS_SYNC_WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/analytics-sync-workflows.template';
import { CONTENT_LEARNING_WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/content-learning-workflows.template';
import {
  getPlatformSeedContentHash,
  isPlatformScheduledTemplate,
} from '@api/collections/workflows/utils/workflow-platform-seed.util';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

// What the cron path does with the outcome is in workflow-scheduler.service.spec.ts.

const template = ANALYTICS_SYNC_WORKFLOW_TEMPLATES[0];
const canonicalHash = getPlatformSeedContentHash(template);

function createWorld(values: Row = {}) {
  const tables = createInMemoryTables({
    relations: {
      workflow: {
        currentVersion: {
          from: 'currentVersionId',
          table: 'workflowVersion',
          to: 'id',
        },
      },
    },
    unique: { workflow: ['organizationId', 'platformSeedKey'] },
  });
  /** What another writer or the database does just before a query. */
  const events = new Map<string, () => void>();
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement) => events.get(statement)?.(),
    }) as object,
  );
  const logger = createMockLogger();
  const warnings: unknown[] = [];
  logger.warn = vi.fn((message: unknown) => {
    warnings.push(message);
  });

  const organization = tables.insert('organization', {
    id: 'org-1',
    userId: 'owner-1',
  });
  const member = tables.insert('member', {
    isActive: true,
    organizationId: 'org-1',
    userId: 'owner-1',
  });
  const version = tables.insert('workflowVersion', {
    contentHash: canonicalHash,
    id: 'version-1',
  });
  const seeded = {
    brandId: null,
    currentVersionId: 'version-1',
    isScheduleEnabled: true,
    metadata: { sourceTemplateId: template.id, sourceType: 'seeded-template' },
    organizationId: 'org-1',
    platformSeedKey: null,
    scheduleInitiatingActor: null,
    sourceTemplateId: template.id,
    templateInstantiationKey: null,
    userId: 'owner-1',
  };
  const workflow = tables.insert('workflow', {
    ...seeded,
    id: 'wf-1',
    ...values,
  });
  /** Reconciles the row as the scheduler read it. */
  const reconcile = () =>
    reconcileSeededWorkflowBeforeScheduledRun({ logger, prisma }, {
      ...structuredClone(workflow),
      currentVersion: { contentHash: version.contentHash },
    } as unknown as Parameters<
      typeof reconcileSeededWorkflowBeforeScheduledRun
    >[1]);

  return {
    events,
    insert: tables.insert,
    member,
    organization,
    reconcile,
    seeded,
    version,
    warnings,
    workflow,
  };
}

const ownerActor = {
  isApiKey: false,
  organizationId: 'org-1',
  scopes: [],
  userId: 'owner-1',
};

describe('reconcileSeededWorkflowBeforeScheduledRun', () => {
  it.each([
    ['tied to nobody', null],
    ['tied to its owner', ownerActor],
  ])(
    'marks the seeded row of the owner and leaves the schedule switch alone, %s',
    async (_how, scheduleInitiatingActor) => {
      const world = createWorld({ scheduleInitiatingActor });

      await expect(world.reconcile()).resolves.toEqual({
        platformSeedKey: template.id,
        status: 'marked',
      });

      expect(world.workflow).toMatchObject({
        isScheduleEnabled: true,
        platformSeedKey: template.id,
      });
      expect(world.workflow.scheduleInitiatingActor).toBeNull();
    },
  );

  it.each<[string, Row]>([
    ['already marked', { platformSeedKey: template.id }],
    ['moved to a brand', { brandId: 'brand-1' }],
    ['without seeded metadata', { metadata: {} }],
    [
      'naming a template the catalog lacks',
      {
        metadata: {
          sourceTemplateId: 'forged-template',
          sourceType: 'seeded-template',
        },
      },
    ],
    [
      'installed by hand',
      {
        metadata: {
          createdFrom: 'templates',
          sourceTemplateId: template.id,
          sourceType: 'seeded-template',
        },
      },
    ],
    ['installed by an attempt', { templateInstantiationKey: 'attempt-1' }],
    [
      'scheduled by another member',
      { scheduleInitiatingActor: { ...ownerActor, userId: 'member-2' } },
    ],
    [
      'scheduled by an API key',
      { scheduleInitiatingActor: { ...ownerActor, isApiKey: true } },
    ],
  ])('leaves a row %s as it is', async (_why, values) => {
    const world = createWorld(values);
    const before = structuredClone(world.workflow);

    await expect(world.reconcile()).resolves.toEqual({
      status: 'not-candidate',
    });

    expect(world.workflow).toEqual(before);
  });

  it('leaves a row whose graph was edited', async () => {
    const world = createWorld();
    world.version.contentHash = 'sha256:v1:edited';

    await expect(world.reconcile()).resolves.toEqual({
      status: 'not-candidate',
    });
    expect(world.workflow.platformSeedKey).toBeNull();
  });

  it('never marks a template that only runs by hand', async () => {
    const manual = CONTENT_LEARNING_WORKFLOW_TEMPLATES.find(
      (candidate) => !isPlatformScheduledTemplate(candidate),
    ) as typeof template;
    const world = createWorld({
      metadata: { sourceTemplateId: manual.id, sourceType: 'seeded-template' },
      sourceTemplateId: manual.id,
    });
    world.version.contentHash = getPlatformSeedContentHash(manual);

    await expect(world.reconcile()).resolves.toEqual({
      status: 'not-candidate',
    });
    expect(world.workflow.platformSeedKey).toBeNull();
  });

  it.each<[string, (world: ReturnType<typeof createWorld>) => void]>([
    [
      'the row is not the organization owner’s',
      (world) => {
        world.organization.userId = 'someone-else';
      },
    ],
    [
      'the organization is deleted',
      (world) => {
        world.organization.isDeleted = true;
      },
    ],
    [
      'the owner is no longer an active member',
      (world) => {
        world.member.isActive = false;
      },
    ],
    [
      'the owner is a member of another organization only',
      (world) => {
        world.member.organizationId = 'org-2';
      },
    ],
  ])('does not mark while %s', async (_why, arrange) => {
    const world = createWorld();
    arrange(world);

    await expect(world.reconcile()).resolves.toEqual({ status: 'unmarked' });

    expect(world.workflow.platformSeedKey).toBeNull();
  });

  it.each<[string, (world: ReturnType<typeof createWorld>) => void]>([
    [
      'moved to a brand',
      (world) => {
        world.workflow.brandId = 'brand-1';
      },
    ],
    [
      'had its graph edited',
      (world) => {
        world.version.contentHash = 'sha256:v1:edited';
      },
    ],
  ])(
    'does not mark a row that %s since the scheduler read it',
    async (_why, change) => {
      const world = createWorld();
      world.events.set('workflow.findMany', () => change(world));

      await expect(world.reconcile()).resolves.toEqual({ status: 'unmarked' });

      expect(world.workflow.platformSeedKey).toBeNull();
    },
  );

  it('marks neither copy when an older one should be marked first, and says nothing', async () => {
    const world = createWorld();
    const older = world.insert('workflow', {
      ...world.seeded,
      createdAt: new Date('2020-01-01T00:00:00.000Z'),
      id: 'older',
    });

    await expect(world.reconcile()).resolves.toEqual({ status: 'unmarked' });

    expect(older.platformSeedKey).toBeNull();
    expect(world.workflow.platformSeedKey).toBeNull();
    expect(world.warnings).toEqual([]);
  });

  it('gives way when another row takes the marker first', async () => {
    const world = createWorld();
    world.events.set('workflow.updateMany', () => {
      world.insert('workflow', {
        ...world.seeded,
        id: 'winner',
        platformSeedKey: template.id,
      });
    });

    await expect(world.reconcile()).resolves.toEqual({ status: 'unmarked' });

    expect(world.workflow.platformSeedKey).toBeNull();
    expect(world.warnings).toEqual([]);
  });

  it('keeps the row unmarked and logs it when the database fails', async () => {
    const world = createWorld();
    world.events.set('workflow.findMany', () => {
      throw new Error('connection lost');
    });

    await expect(world.reconcile()).resolves.toEqual({ status: 'unmarked' });

    expect(world.workflow.platformSeedKey).toBeNull();
    expect(world.warnings).toEqual([
      expect.stringContaining('Could not reconcile'),
    ]);
  });
});
