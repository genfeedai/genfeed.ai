import { randomUUID } from 'node:crypto';
import { MemberRole } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { PrismaPg } from '@prisma/adapter-pg';
import { PlatformWorkflowSchedulesService } from '@workers/scheduling/platform-workflow-schedules.service';
import { createFixtureTables } from '@workers/testing/schema-fixture-tables';
import { Pool } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: a disposable loopback database, never production.
const connection = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;

/**
 * Which organizations the platform analytics sweeps reach, against real
 * PostgreSQL rows (#11097): an organization that publishes is measured without
 * a recent browser session, and one that published nothing costs nothing.
 */
describe.skipIf(!connection)('Platform analytics sweeps (PostgreSQL)', () => {
  const schema = `analytics_sweep_${randomUUID().replaceAll('-', '')}`;
  const now = new Date('2026-11-24T10:00:00.000Z');
  const hoursAgo = (hours: number) =>
    new Date(now.getTime() - hours * 60 * 60 * 1000);
  let pool: Pool;
  let prisma: PrismaClient;
  let service: PlatformWorkflowSchedulesService;
  type Dispatch = {
    canonicalId: string;
    metadata?: Record<string, unknown>;
    organizationId: string;
    userId: string;
  };
  const dispatched: Dispatch[] = [];

  const runner = {
    enqueueWorkflow: vi.fn(async (input: Dispatch) => {
      dispatched.push(input);
      return { executionId: randomUUID() };
    }),
  };
  const logger = { error: vi.fn(), log: vi.fn() };
  const moduleAccess = { canStartWork: vi.fn(async () => true) };

  /** A second member, or the recorded owner's own membership. */
  async function seedMember(
    organizationId: string,
    userId: string,
    role: MemberRole,
    row: { createdAt?: Date; isActive?: boolean; isDeleted?: boolean } = {},
  ) {
    await prisma.member.createMany({
      data: [
        {
          currentBrandId: `${organizationId}-brand`,
          id: `${organizationId}-${userId}`,
          organizationId,
          roleId: role,
          userId,
          ...row,
        },
      ],
    });
  }

  async function seedOrganization(input: {
    id: string;
    isOwnerActive?: boolean;
    sessionAgeHours?: number;
  }) {
    const userId = `${input.id}-owner`;
    await prisma.user.createMany({
      data: [{ handle: userId, id: userId }],
    });
    await prisma.organization.createMany({
      data: [{ id: input.id, label: input.id, slug: input.id, userId }],
    });
    await seedMember(input.id, userId, MemberRole.OWNER, {
      isActive: input.isOwnerActive ?? true,
    });
    if (input.sessionAgeHours !== undefined) {
      await prisma.session.createMany({
        data: [
          {
            expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
            id: `${input.id}-session`,
            token: `${input.id}-token`,
            updatedAt: hoursAgo(input.sessionAgeHours),
            userId,
          },
        ],
      });
    }
  }

  async function seedPost(input: {
    id: string;
    organizationId: string;
    externalId?: string | null;
    isDeleted?: boolean;
    nextCollectHoursFromNow?: number;
    state?: string;
  }) {
    await prisma.post.createMany({
      data: [
        {
          analyticsNextCollectAt: new Date(
            now.getTime() +
              (input.nextCollectHoursFromNow ?? -1) * 60 * 60 * 1000,
          ),
          brandId: `${input.organizationId}-brand`,
          description: 'post',
          externalId:
            input.externalId === undefined ? `x-${input.id}` : input.externalId,
          id: input.id,
          isDeleted: input.isDeleted ?? false,
          organizationId: input.organizationId,
          targetExecutionState: input.state ?? 'published',
          userId: `${input.organizationId}-owner`,
        },
      ],
    });
  }

  beforeAll(async () => {
    if (
      !connection ||
      !['localhost', '127.0.0.1', '[::1]'].includes(
        new URL(connection).hostname,
      )
    ) {
      throw new Error('Dedicated loopback PostgreSQL fixture is mandatory');
    }
    pool = new Pool({ connectionString: connection, max: 2 });
    const setup = await pool.connect();
    try {
      await setup.query(`CREATE SCHEMA "${schema}"`);
      await setup.query(`SET search_path TO "${schema}"`);
      await createFixtureTables(
        { query: setup.query.bind(setup) },
        new Set([
          'AgentStrategy',
          'Member',
          'Organization',
          'Post',
          'Role',
          'Session',
          'User',
          'Workflow',
          'WorkflowExecution',
        ]),
      );
    } finally {
      setup.release();
    }
    const url = new URL(connection);
    url.searchParams.set('options', `-c search_path=${schema}`);
    prisma = new PrismaClient({
      adapter: new PrismaPg(
        { connectionString: url.toString(), max: 2 },
        { schema },
      ),
    });
    service = new PlatformWorkflowSchedulesService(
      prisma as never,
      runner as never,
      logger as never,
      {} as never,
      {} as never,
      {} as never,
      moduleAccess as never,
      {} as never,
      {} as never,
    );
  });

  beforeEach(async () => {
    dispatched.length = 0;
    await pool.query(
      `TRUNCATE ${[
        'agent_strategies',
        'posts',
        'sessions',
        'organizations',
        'users',
        'members',
        'roles',
        'workflows',
        'workflow_executions',
      ]
        .map((table) => `"${schema}"."${table}"`)
        .join(', ')}`,
    );
    await prisma.role.createMany({
      data: Object.values(MemberRole).map((key) => ({
        id: key,
        key,
        label: key,
      })),
    });
  });

  afterAll(async () => {
    await pool?.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    await prisma?.$disconnect();
    await pool?.end();
  });

  const reached = (canonicalId: string) =>
    dispatched
      .filter((call) => call.canonicalId === canonicalId)
      .map((call) => call.organizationId)
      .sort();

  async function seedOrganizations() {
    // Published an X post, owner last opened the app 10 days ago.
    await seedOrganization({ id: 'org-away', sessionAgeHours: 240 });
    await seedPost({ id: 'post-away', organizationId: 'org-away' });
    // Published, opened the app an hour ago.
    await seedOrganization({ id: 'org-active', sessionAgeHours: 1 });
    await seedPost({ id: 'post-active', organizationId: 'org-active' });
    // Nothing published: a draft and a scheduled post only.
    await seedOrganization({ id: 'org-idle', sessionAgeHours: 1 });
    await seedPost({
      id: 'post-draft',
      organizationId: 'org-idle',
      externalId: null,
      state: 'draft',
    });
    await seedPost({
      id: 'post-scheduled',
      organizationId: 'org-idle',
      externalId: null,
      state: 'scheduled',
    });
    // Published but not yet due for collection again.
    await seedOrganization({ id: 'org-not-due', sessionAgeHours: 240 });
    await seedPost({
      id: 'post-not-due',
      organizationId: 'org-not-due',
      nextCollectHoursFromNow: 5,
    });
    // Its only published post was deleted, and another has no external id.
    await seedOrganization({ id: 'org-deleted', sessionAgeHours: 240 });
    await seedPost({
      id: 'post-deleted',
      isDeleted: true,
      organizationId: 'org-deleted',
    });
    await seedPost({
      externalId: null,
      id: 'post-no-external-id',
      organizationId: 'org-deleted',
    });
  }

  it('collects for every organization with a due published post, session or not', async () => {
    await seedOrganizations();

    await service.sweep('analytics-collect', now.getTime());

    expect(reached('analytics.organization-refresh')).toEqual([
      'org-active',
      'org-away',
    ]);
  });

  it('syncs content performance for every organization that published, due or not', async () => {
    await seedOrganizations();

    await service.sweep('analytics-sync', now.getTime());

    expect(reached('analytics-sync')).toEqual([
      'org-active',
      'org-away',
      'org-not-due',
    ]);
  });

  it.each([
    ['active', {}],
    ['paused', { isScheduleEnabled: false }],
    ['deleted', { isDeleted: true }],
  ])(
    'measures and learns for an organization with an %s copy (#14875)',
    async (_state, row) => {
      await seedOrganization({ id: 'org-copy' });
      await seedPost({ id: 'post-copy', organizationId: 'org-copy' });
      await prisma.workflow.createMany({
        data: ['analytics-sync', 'content-loop-autopilot'].map((template) => ({
          currentVersionId: `${template}-version`,
          id: `copy-${template}`,
          isScheduleEnabled: true,
          label: template,
          metadata: { sourceTemplateId: template },
          organizationId: 'org-copy',
          sourceTemplateId: template,
          userId: 'org-copy-owner',
          ...row,
        })),
      });

      await service.sweep('analytics-sync', now.getTime());
      await service.sweep('content-loop-autopilot', now.getTime());

      expect(reached('analytics-sync')).toEqual(['org-copy']);
      expect(reached('content-loop-autopilot')).toEqual(['org-copy']);
    },
  );

  it('still gates Discovery enrichment on a recent session', async () => {
    await seedOrganizations();

    await service.sweep('content-learning.reconcile', now.getTime());

    expect(reached('content-learning.reconcile')).toEqual([
      'org-active',
      'org-idle',
    ]);
  });

  describe('who a job runs as (#14652)', () => {
    const ORG = 'org-1';
    const OWNER = 'org-1-owner';
    const measuring = [
      'content-learning.reconcile',
      'content-learning.retention',
      'analytics-collect',
      'analytics-sync',
      'content-loop-autopilot',
    ] as const;

    const seedWorkspace = async (isOwnerActive: boolean) => {
      await seedOrganization({ id: ORG, isOwnerActive, sessionAgeHours: 1 });
      await seedPost({ id: 'post-1', organizationId: ORG });
    };
    const seedPerson = async (
      userId: string,
      role: MemberRole,
      row?: Parameters<typeof seedMember>[3],
      organizationId = ORG,
    ) => {
      await prisma.user.createMany({ data: [{ handle: userId, id: userId }] });
      await seedMember(organizationId, userId, role, row);
    };
    const runsAs = async (template: (typeof measuring)[number]) => {
      dispatched.length = 0;
      await service.sweep(template, now.getTime());
      return dispatched
        .filter(({ organizationId }) => organizationId === ORG)
        .map(({ metadata, userId }) => ({ metadata, userId }));
    };

    describe.each(measuring)('%s', (template) => {
      it('runs as the recorded owner while they are active', async () => {
        await seedWorkspace(true);
        await seedPerson('admin', MemberRole.ADMIN);

        expect(await runsAs(template)).toEqual([
          { metadata: {}, userId: OWNER },
        ]);
      });

      it('runs as an active admin until the owner joins', async () => {
        await seedWorkspace(false);
        await seedPerson('admin', MemberRole.ADMIN);

        expect(await runsAs(template)).toEqual([
          { metadata: { actingForOwnerUserId: OWNER }, userId: 'admin' },
        ]);

        await prisma.member.updateMany({
          data: { isActive: true },
          where: { organizationId: ORG, userId: OWNER },
        });
        expect(await runsAs(template)).toEqual([
          { metadata: {}, userId: OWNER },
        ]);
      });

      it('is not queued without an active owner or admin of the organization', async () => {
        await seedWorkspace(false);
        await seedPerson('creator', MemberRole.CREATOR);
        await seedPerson('left', MemberRole.ADMIN, { isActive: false });
        await seedPerson('removed', MemberRole.ADMIN, { isDeleted: true });
        await seedOrganization({ id: 'org-2' });
        await seedPerson('elsewhere', MemberRole.ADMIN, {}, 'org-2');

        expect(await runsAs(template)).toEqual([]);
      });
    });

    it('prefers an owner to an admin, then whoever joined first', async () => {
      await seedWorkspace(false);
      await seedPerson('admin', MemberRole.ADMIN, { createdAt: hoursAgo(9) });
      await seedPerson('late', MemberRole.OWNER, { createdAt: hoursAgo(1) });
      await seedPerson('early', MemberRole.OWNER, { createdAt: hoursAgo(5) });

      expect(await runsAs('analytics-sync')).toMatchObject([
        { userId: 'early' },
      ]);
    });

    it('finds somebody for every workspace when one has several managers', async () => {
      await seedWorkspace(false);
      await seedPerson('first', MemberRole.OWNER, { createdAt: hoursAgo(9) });
      await seedPerson('second', MemberRole.OWNER, { createdAt: hoursAgo(8) });
      await seedOrganization({ id: 'org-2', isOwnerActive: false });
      await seedPost({ id: 'post-2', organizationId: 'org-2' });
      await seedPerson('other', MemberRole.ADMIN, {}, 'org-2');

      await runsAs('analytics-sync');

      expect(
        dispatched.map(({ organizationId, userId }) => [
          organizationId,
          userId,
        ]),
      ).toEqual(
        expect.arrayContaining([
          [ORG, 'first'],
          ['org-2', 'other'],
        ]),
      );
      expect(dispatched).toHaveLength(2);
    });

    it('stops using an admin who lost the role or whose account is gone', async () => {
      await seedWorkspace(false);
      await seedPerson('admin', MemberRole.ADMIN);
      expect(await runsAs('analytics-sync')).toHaveLength(1);

      await prisma.member.updateMany({
        data: { roleId: MemberRole.CREATOR },
        where: { organizationId: ORG, userId: 'admin' },
      });
      expect(await runsAs('analytics-sync')).toEqual([]);

      await seedPerson('second', MemberRole.ADMIN);
      expect(await runsAs('analytics-sync')).toHaveLength(1);
      await prisma.user.updateMany({
        data: { isDeleted: true },
        where: { id: 'second' },
      });
      expect(await runsAs('analytics-sync')).toEqual([]);
    });

    it('never lets anybody stand in for proactive agents, which can spend', async () => {
      await seedWorkspace(false);
      await seedPerson('admin', MemberRole.ADMIN);
      await prisma.agentStrategy.createMany({
        data: [
          {
            config: {},
            id: 'strategy-1',
            isActive: true,
            organizationId: ORG,
            userId: OWNER,
          },
        ],
      });

      await service.sweep('proactive-agent-strategies', now.getTime());

      expect(dispatched).toMatchObject([{ metadata: {}, userId: OWNER }]);
    });
  });
});
