import {
  FIRST_ORDER_TARGETS,
  SECOND_ORDER_TARGETS,
} from '@api/collections/brands/constants/brand-org-cascade.constants';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { BrandRelocationStatus } from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BRAND,
  createRelocationWorld,
  DEST,
  operator,
  SOURCE,
  SPARE_BRAND,
  USER,
} from './brand-relocation.world.testing';

vi.unmock('@genfeedai/prisma');
// The real scheduler drags in the whole workflow module graph.
vi.mock(
  '@api/collections/workflows/services/workflow-scheduler.service',
  () => ({
    WorkflowSchedulerService: class WorkflowSchedulerService {},
  }),
);

const UNMOVED_SUMMARY = {
  membersSevered: 0,
  personaGrantsRevoked: 0,
  personasSharingReset: 0,
  schedulesHeld: 0,
  schedulingPending: 0,
  workflowsMoved: 0,
};

let h: ReturnType<typeof createRelocationWorld>;
beforeEach(() => {
  h = createRelocationWorld();
});

const orgOf = (name: string, id: string) => h.row(name, id).organizationId;
/** The move failed and the brand is where it was, with its caches. */
const expectNothingMoved = () => {
  expect(orgOf('brand', BRAND)).toBe(SOURCE);
  expect(h.invalidated).toEqual([]);
  expect(h.events).toEqual([]);
};

describe('what moves with a brand', () => {
  it('rewrites the organization of the brand and of everything it owns', async () => {
    h.seed('post', { id: 'post' });
    h.seed('post', { brandId: SPARE_BRAND, id: 'post-that-stays' });
    h.seed('engagementRule', { id: 'rule' });
    h.seed('rssSource', { id: 'source' });
    h.seed('rssFeedItem', { id: 'item' });
    h.seed('lead', {
      id: 'lead',
      organizationId: 'org-lead-gen',
      proactiveBrandId: BRAND,
      proactiveOrganizationId: SOURCE,
    });
    h.seed('asset', { id: 'asset', parentBrandId: BRAND, parentOrgId: SOURCE });
    h.seed('brandOsPublication', {
      id: 'publication',
      publishedRevisionIds: ['revision'],
      revokedAt: null,
    });
    h.seed('task', { id: 'task' });
    h.seed('taskComment', { brandId: null, id: 'comment', taskId: 'task' });
    h.seed('socialReplyCampaign', { id: 'campaign' });
    h.seed('socialReplyCampaignRecipient', {
      brandId: null,
      campaignId: 'campaign',
      id: 'recipient',
    });

    const result = await h.move();

    for (const [name, id] of [
      ['brand', BRAND],
      ['post', 'post'],
      ['engagementRule', 'rule'],
      ['rssSource', 'source'],
      ['rssFeedItem', 'item'],
      ['task', 'task'],
      ['taskComment', 'comment'],
      ['socialReplyCampaign', 'campaign'],
      ['socialReplyCampaignRecipient', 'recipient'],
    ] as const)
      expect([id, orgOf(name, id)]).toEqual([id, DEST]);
    expect(orgOf('post', 'post-that-stays')).toBe(SOURCE);
    expect(h.row('lead', 'lead')).toMatchObject({
      organizationId: 'org-lead-gen',
      proactiveOrganizationId: DEST,
    });
    expect(h.row('asset', 'asset').parentOrgId).toBe(DEST);
    expect(h.row('brandOsPublication', 'publication')).toMatchObject({
      organizationId: DEST,
      publishedRevisionIds: [],
      revokedAt: expect.any(Date),
    });
    expect(result).toMatchObject({
      brand: { id: BRAND, organizationId: DEST },
      summary: UNMOVED_SUMMARY,
    });
  });

  it('moves the children that have no brand of their own with their parent', async () => {
    h.seed('workflow', { id: 'workflow' });
    h.seed('workflow', { brandId: SPARE_BRAND, id: 'other-workflow' });
    h.seed('agentThread', { id: 'thread' });
    h.seed('post', { id: 'post' });
    for (const [id, workflowId] of [
      ['execution', 'workflow'],
      ['other-execution', 'other-workflow'],
    ])
      h.seed('workflowExecution', { brandId: null, id, workflowId });
    const children: Array<[string, Row]> = [
      ['workflowVersion', { workflowId: 'workflow' }],
      ['workflowExecutionNodeResult', { executionId: 'execution' }],
      ['workflowArtifact', { executionId: 'execution' }],
      ['workflowNodeClaim', { executionId: 'execution' }],
      ['workflowNodeContinuation', { executionId: 'execution' }],
      ['agentThreadEvent', { threadId: 'thread' }],
      ['agentThreadSnapshot', { threadId: 'thread' }],
      ['threadContextState', { threadId: 'thread' }],
      ['postProviderPublishReceipt', { postId: 'post' }],
      ['postPublishFinalization', { postId: 'post' }],
    ];
    for (const [name, parent] of children)
      h.seed(name, {
        brandId: null,
        id: `child-of-${name}`,
        // A continuation that has finished no longer holds the move back.
        status: 'COMPLETED',
        ...parent,
      });

    await h.move();

    for (const [name] of children)
      expect([name, orgOf(name, `child-of-${name}`)]).toEqual([name, DEST]);
    expect(orgOf('workflowExecution', 'execution')).toBe(DEST);
    expect(orgOf('workflowExecution', 'other-execution')).toBe(SOURCE);
  });

  it('moves a workflow of the brand with its history, without copying it', async () => {
    h.seed('workflow', { defaultRecurringBrandId: BRAND, id: 'workflow' });
    h.seed('workflow', {
      brandId: SPARE_BRAND,
      defaultRecurringBrandId: BRAND,
      id: 'marked-elsewhere',
    });
    h.seed('workflowExecution', { id: 'execution', workflowId: 'workflow' });

    const { summary } = await h.move();

    expect(h.rows('workflow')).toHaveLength(2);
    expect(h.row('workflow', 'workflow')).toMatchObject({
      brandId: BRAND,
      defaultRecurringBrandId: BRAND,
      organizationId: DEST,
    });
    expect(h.row('workflow', 'marked-elsewhere')).toMatchObject({
      defaultRecurringBrandId: null,
      organizationId: SOURCE,
    });
    expect(orgOf('workflowExecution', 'execution')).toBe(DEST);
    expect(summary).toEqual({ ...UNMOVED_SUMMARY, workflowsMoved: 1 });
  });

  it('leaves members behind, pointing at a brand they keep', async () => {
    h.row('member', 'member-source').currentBrandId = BRAND;
    h.row('brand', BRAND).assignedMemberId = 'member-source';
    h.seed('referralCode', { id: 'code' });

    const { summary } = await h.move();

    expect(h.row('member', 'member-source')).toMatchObject({
      currentBrandId: SPARE_BRAND,
      organizationId: SOURCE,
    });
    expect(h.row('brand', BRAND).assignedMemberId).toBeNull();
    // The affiliate code stays with its owner and drops the brand label.
    expect(h.row('referralCode', 'code')).toMatchObject({
      brandId: null,
      organizationId: SOURCE,
    });
    expect(summary.membersSevered).toBe(1);
  });

  it('applies the other edits sent with the move, but never a deletion', async () => {
    await h.service.relocateToOrganization(
      BRAND,
      { isDeleted: true, label: 'Renamed', organizationId: DEST } as never,
      operator,
    );

    expect(h.row('brand', BRAND)).toMatchObject({
      isDeleted: false,
      label: 'Renamed',
      organizationId: DEST,
    });
  });

  it('drops what both organizations had cached', async () => {
    await h.move();

    expect(h.invalidated).toEqual(
      expect.arrayContaining([
        `brands:list:${SOURCE}`,
        `brands:list:${DEST}`,
        `brand-ctx:${SOURCE}`,
        `brand-ctx:${DEST}`,
        `access:${SOURCE}`,
        `access:${DEST}`,
        'brands',
      ]),
    );
  });

  it('stands even when the caches cannot be dropped', async () => {
    h.cache.error = new Error('redis down');

    await expect(h.move()).resolves.toMatchObject({
      brand: { organizationId: DEST },
    });
    expect(h.logger.warn.mock.calls.map(([message]) => message)).toContain(
      'Brand relocation cache invalidation failed',
    );
  });

  it('keeps a configured list of tables to move', () => {
    expect(FIRST_ORDER_TARGETS.length).toBeGreaterThan(40);
    expect(SECOND_ORDER_TARGETS.length).toBeGreaterThan(0);
  });
});

describe('the receipt of a queued move', () => {
  const addReceipt = (columns: Row = {}) =>
    h.seed('brandRelocation', {
      destinationOrganizationId: DEST,
      id: 'receipt',
      status: BrandRelocationStatus.PROCESSING,
      ...columns,
    });
  const moveWithReceipt = () =>
    h.service.relocateToOrganization(
      BRAND,
      { organizationId: DEST },
      operator,
      undefined,
      'receipt',
    );

  it('is marked done, with the summary of the move', async () => {
    addReceipt();
    h.seed('workflow', { id: 'workflow' });

    await moveWithReceipt();

    expect(h.row('brandRelocation', 'receipt')).toMatchObject({
      status: BrandRelocationStatus.DONE,
      summary: { ...UNMOVED_SUMMARY, workflowsMoved: 1 },
    });
  });

  it.each<[string, Row]>([
    ['has already finished', { status: BrandRelocationStatus.DONE }],
    ['names another destination', { destinationOrganizationId: 'org-other' }],
    ['was deleted', { isDeleted: true }],
  ])('moves nothing when the receipt %s', async (_case, columns) => {
    addReceipt(columns);

    await expect(moveWithReceipt()).rejects.toThrow('already finished');

    expectNothingMoved();
  });
});

describe('schedules and actors (#6689)', () => {
  const actor = { organizationId: SOURCE, userId: 'saved-by' };
  const daily = {
    isScheduleEnabled: true,
    label: 'Daily post',
    schedule: '0 9 * * *',
    scheduleInitiatingActor: actor,
    timezone: 'Europe/Berlin',
  };

  beforeEach(() => {
    h.seed('workflow', { ...daily, id: 'running' });
    // Paused earlier but still carrying its old binding.
    h.seed('workflow', { ...daily, id: 'paused', isScheduleEnabled: false });
    h.seed('workflow', {
      ...daily,
      id: 'never-bound',
      isScheduleEnabled: false,
      scheduleInitiatingActor: null,
    });
    h.seed('agentStrategy', {
      id: 'strategy',
      scheduleInitiatingActor: actor,
    });
  });

  it('pauses them and forgets who started them, keeping cron and timezone', async () => {
    await h.move();

    for (const id of ['running', 'paused']) {
      expect(h.row('workflow', id)).toMatchObject({
        isScheduleEnabled: false,
        schedule: '0 9 * * *',
        timezone: 'Europe/Berlin',
      });
      expect(h.row('workflow', id).scheduleInitiatingActor).not.toEqual(actor);
    }
    expect(
      h.row('agentStrategy', 'strategy').scheduleInitiatingActor,
    ).not.toEqual(actor);
    // The actor belongs to the source, so it goes before the cascade.
    expect(h.statements.indexOf('workflow.updateMany')).toBeLessThan(
      h.statements.indexOf('brand.updateMany'),
    );
  });

  it('lists in the preview exactly what the move pauses, and pauses nothing', async () => {
    const before = h.snapshot('workflow', 'agentStrategy');

    const preview = await h.preview();

    expect(h.snapshot('workflow', 'agentStrategy')).toEqual(before);
    expect(h.events).toEqual([]);
    expect(preview.schedulesToHold).toEqual([
      {
        id: 'running',
        label: 'Daily post',
        schedule: '0 9 * * *',
        timezone: 'Europe/Berlin',
      },
    ]);
    const { summary } = await h.move();
    expect(summary.schedulesHeld).toBe(preview.counts.schedulesToHold);
    expect(summary).toEqual({
      ...UNMOVED_SUMMARY,
      schedulesHeld: 1,
      workflowsMoved: 3,
    });
  });

  it('removes the queued jobs only after the move is committed', async () => {
    await h.move();

    expect(h.events).toEqual([
      'committed',
      'unschedule running',
      'unschedule paused',
    ]);
  });

  it.each<[string, () => void]>([
    [
      'the queue refuses',
      () => {
        h.scheduler.error = new Error('redis down');
      },
    ],
    [
      'no scheduler is registered',
      () => {
        h.scheduler.isRegistered = false;
      },
    ],
  ])(
    'counts the jobs as pending, without failing the move, when %s',
    async (_case, fail) => {
      fail();

      const { summary } = await h.move();

      expect(summary).toMatchObject({
        schedulesHeld: 1,
        schedulingPending: 2,
      });
      expect(orgOf('brand', BRAND)).toBe(DEST);
    },
  );
});

describe('characters and their sharing (#6689)', () => {
  const seedPersonas = () => {
    h.seed('persona', {
      availabilityMode: 'ALL_BRANDS',
      availableBrandIds: [],
      handle: 'mira',
      id: 'persona-all',
      label: 'Mira',
    });
    h.seed('persona', {
      availabilityMode: 'SELECTED_BRANDS',
      availableBrandIds: ['brand-x', 'brand-y'],
      handle: null,
      id: 'persona-list',
      label: 'Kai',
    });
    h.seed('persona', {
      availabilityMode: 'OWNING_BRAND',
      availableBrandIds: [],
      id: 'persona-own',
    });
  };
  const audit = () => h.rows('personaAvailabilityAudit');

  it('revokes the grants the previous owner made, and audits it', async () => {
    h.seed('persona', {
      availabilityMode: 'OWNING_BRAND',
      availableBrandIds: [],
      id: 'persona',
    });
    h.seed('personaGrant', {
      availabilityMode: 'ALL_BRANDS',
      availableBrandIds: [],
      id: 'grant',
      ownerOrganizationId: SOURCE,
      personaId: 'persona',
      recipientOrganizationId: 'org-recipient',
    });
    h.seed('personaGrant', {
      id: 'grant-of-another-owner',
      ownerOrganizationId: 'org-other',
      personaId: 'persona',
    });

    const { summary } = await h.move();

    expect(h.row('personaGrant', 'grant')).toMatchObject({
      revokedAt: expect.any(Date),
      revokedByUserId: USER,
    });
    expect(
      h.row('personaGrant', 'grant-of-another-owner').revokedAt,
    ).toBeNull();
    expect(h.rows('personaGrantAudit')).toMatchObject([
      {
        action: 'revoked',
        actorUserId: USER,
        grantId: 'grant',
        ownerOrganizationId: SOURCE,
        personaId: 'persona',
        recipientOrganizationId: 'org-recipient',
      },
    ]);
    expect(summary.personaGrantsRevoked).toBe(1);
  });

  it('resets wider sharing to the owning brand, audited under the old organization', async () => {
    seedPersonas();
    h.seed('libraryElement', {
      availabilityMode: 'ALL_BRANDS',
      availableBrandIds: [],
      id: 'element',
    });

    const { summary } = await h.move();

    for (const id of ['persona-all', 'persona-list'])
      expect(h.row('persona', id)).toMatchObject({
        availabilityMode: 'OWNING_BRAND',
        availableBrandIds: [],
        organizationId: DEST,
      });
    expect(h.row('libraryElement', 'element')).toMatchObject({
      availabilityMode: 'OWNING_BRAND',
      organizationId: DEST,
    });
    expect(audit()).toMatchObject([
      {
        actorUserId: USER,
        organizationId: SOURCE,
        personaId: 'persona-all',
        previousBrandIds: [],
        previousMode: 'ALL_BRANDS',
      },
      {
        organizationId: SOURCE,
        personaId: 'persona-list',
        previousBrandIds: ['brand-x', 'brand-y'],
        previousMode: 'SELECTED_BRANDS',
      },
    ]);
    expect(summary.personasSharingReset).toBe(2);
  });

  it('lists in the preview exactly the characters the move resets', async () => {
    seedPersonas();
    const before = h.snapshot('persona', 'personaAvailabilityAudit');

    const preview = await h.preview();

    expect(h.snapshot('persona', 'personaAvailabilityAudit')).toEqual(before);
    expect(preview.personasToReset).toEqual([
      {
        availabilityMode: 'ALL_BRANDS',
        availableBrandCount: 0,
        handle: 'mira',
        id: 'persona-all',
        label: 'Mira',
      },
      {
        availabilityMode: 'SELECTED_BRANDS',
        availableBrandCount: 2,
        handle: null,
        id: 'persona-list',
        label: 'Kai',
      },
    ]);
    const { summary } = await h.move();
    expect(summary.personasSharingReset).toBe(preview.counts.personasToReset);
  });

  it('records the system as the actor of a move without a user', async () => {
    seedPersonas();

    await h.move({ isSuperAdmin: true, userId: '' });

    expect(audit()[0]).toMatchObject({
      actorUserId: 'system:brand-relocation',
    });
  });

  it('moves nothing when the reset fails', async () => {
    seedPersonas();
    h.database.onQuery = (statement) => {
      if (statement === 'personaAvailabilityAudit.createMany')
        throw new Error('write failed');
    };

    await expect(h.move()).rejects.toThrow('write failed');

    expect(h.row('persona', 'persona-all').availabilityMode).toBe('ALL_BRANDS');
    expectNothingMoved();
  });
});

describe('the preview', () => {
  it('counts every kind of record that would move, and the links left behind', async () => {
    h.seed('workflow', { id: 'workflow' });
    for (const id of ['a', 'b', 'c', 'd']) h.seed('post', { id });
    for (const id of ['first', 'second'])
      h.seed('workflowExecution', {
        brandId: null,
        id,
        status: 'COMPLETED',
        workflowId: 'workflow',
      });
    h.row('brand', BRAND).assignedMemberId = 'member-source';

    await expect(h.preview()).resolves.toEqual({
      counts: {
        personasToReset: 0,
        schedulesToHold: 0,
        soleBrandWorkflows: 1,
        staleMembers: 1,
      },
      movingResources: [
        { count: 1, label: 'workflow', resource: 'workflow' },
        { count: 4, label: 'posts', resource: 'post' },
        {
          count: 2,
          label: 'workflow executions',
          resource: 'workflowExecution',
        },
      ],
      personasToReset: [],
      schedulesToHold: [],
    });
    expect(orgOf('post', 'a')).toBe(SOURCE);
  });
});

describe('a move that would split the brand is rolled back', () => {
  /** Another writer adds a row just before the move checks for it. */
  const meanwhile = (at: string, write: () => void) => {
    let isDone = false;
    h.database.onQuery = (statement) => {
      if (statement !== at || isDone) return;
      isDone = true;
      write();
    };
  };

  it.each<[string, () => void, RegExp]>([
    [
      'a brand record kept the old organization',
      () => meanwhile('post.count', () => h.seed('post', { id: 'late' })),
      /left stale organization id on post \(1\)/,
    ],
    [
      'a child of a moved record kept it',
      () => {
        h.seed('workflow', { id: 'workflow' });
        h.seed('workflowExecution', { id: 'run', workflowId: 'workflow' });
        meanwhile('workflowNodeClaim.count', () =>
          h.seed('workflowNodeClaim', { executionId: 'run', id: 'late' }),
        );
      },
      /left stale organization id on workflowNodeClaim \(1\)/,
    ],
    [
      'a workflow was left in the old organization',
      () =>
        meanwhile('workflow.count', () => h.seed('workflow', { id: 'late' })),
      /cross-org association\(s\) survived.*workflows stranded in source org: 1/,
    ],
    [
      'a member still reaches the brand from the old organization',
      () =>
        meanwhile('member.count', () => {
          h.row('brand', BRAND).assignedMemberId = 'member-source';
        }),
      /cross-org association\(s\) survived.*members: 1/,
    ],
    [
      'a moved workflow went back to the old organization',
      () => {
        h.seed('workflow', { id: 'workflow' });
        meanwhile('member.count', () => {
          h.row('workflow', 'workflow').organizationId = SOURCE;
        });
      },
      /moved workflows still linked to a source-org brand: 1/,
    ],
    [
      'the database has a brand table the move does not know',
      () => {
        h.database.dualKeyedTables = [
          {
            brand_col: 'brandId',
            org_col: 'organizationId',
            table_name: 'future_table',
          },
        ];
        h.database.orphans = 5;
      },
      /unhandled dual-keyed table.*future_table.*\(5\)/,
    ],
    [
      'the database has a child table the move does not know',
      () => {
        h.database.orgOnlyChildren = [
          {
            child_table: 'future_children',
            fk_column: 'postId',
            org_column: 'organizationId',
            parent_table: 'posts',
          },
        ];
        h.database.orphans = 3;
      },
      /unhandled org-only child table\(s\).*future_children\.postId -> posts \(3\)/,
    ],
  ])('when %s', async (_case, arrange, message) => {
    arrange();

    await expect(h.move()).rejects.toThrow(message);

    expectNothingMoved();
  });
});

describe('the transaction (#6689)', () => {
  const prismaError = (code: string) =>
    new Prisma.PrismaClientKnownRequestError(code, {
      clientVersion: 'test',
      code,
    });

  it('is serializable, has time for a large brand and defers the key checks first', async () => {
    await h.move();

    expect(h.transactionOptions[0]).toMatchObject({
      isolationLevel: 'Serializable',
    });
    expect(h.transactionOptions[0]?.timeout).toBeGreaterThanOrEqual(60_000);
    expect(h.transactionOptions[0]?.maxWait).toBeGreaterThan(0);
    const deferred = h.statements.indexOf('SET CONSTRAINTS ALL DEFERRED');
    expect(deferred).toBeGreaterThan(-1);
    expect(deferred).toBeLessThan(
      h.statements.findIndex((statement) => statement.includes('pg_advisory')),
    );
  });

  it('is run again after a write conflict', async () => {
    let attempts = 0;
    h.database.onQuery = (statement) => {
      if (statement === 'brand.updateMany' && ++attempts === 1)
        throw prismaError('P2034');
    };

    await h.move();

    expect(h.transactionOptions).toHaveLength(2);
    expect(orgOf('brand', BRAND)).toBe(DEST);
  });

  it('gives up after three write conflicts', async () => {
    h.database.commitError = prismaError('P2034');

    await expect(h.move()).rejects.toMatchObject({ code: 'P2034' });

    expect(h.transactionOptions).toHaveLength(3);
    expectNothingMoved();
  });

  it('answers a conflict when the destination already holds the same record', async () => {
    const conversation = { externalConversationId: 'thread-1', platform: 'x' };
    h.seed('socialConversation', { ...conversation, id: 'moving' });
    h.seed('socialConversation', {
      ...conversation,
      brandId: 'brand-there',
      id: 'there',
      organizationId: DEST,
    });

    await expect(h.move()).rejects.toThrow(ConflictException);

    expect(orgOf('socialConversation', 'moving')).toBe(SOURCE);
    expectNothingMoved();
  });

  it.each<[string, Error, RegExp, typeof ConflictException]>([
    [
      'a record still names the old organization at commit',
      prismaError('P2003'),
      /still references the previous organization/,
      ConflictException,
    ],
    [
      'it runs out of time',
      prismaError('P2028'),
      /took too long and was rolled back/,
      ServiceUnavailableException,
    ],
    ...[
      'content version pins are immutable',
      'Execution read scope cannot be rebound or widened',
      'Execution read dependencies and lineage are append-only',
    ].map((refusal): [string, Error, RegExp, typeof ConflictException] => [
      `a trigger says "${refusal}"`,
      new Error(refusal),
      /immutable or append-only/,
      ConflictException,
    ]),
  ])(
    'moves nothing and explains itself when %s',
    async (_case, error, message, type) => {
      h.database.commitError = error;

      const failure = await h.move().catch((caught: unknown) => caught);

      expect(failure).toBeInstanceOf(type);
      expect((failure as Error).message).toMatch(message);
      expect(h.transactionOptions).toHaveLength(1);
      expectNothingMoved();
    },
  );
});
