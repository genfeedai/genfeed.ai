import { InvitationService } from '@api/collections/members/services/invitation.service';
import {
  AdminWarmupAccountsService,
  createSlugSeed,
} from '@api/endpoints/admin/warmup-accounts/warmup-accounts.service';
import {
  lockWarmup,
  reconcileWarmupWorkspace,
  warmupReadiness,
  warmupReadinessBatch,
} from '@api/endpoints/admin/warmup-accounts/warmup-workspace';
import type { CacheService } from '@api/services/cache/cache.service';
import { WarmupAccountStatus } from '@genfeedai/prisma';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ConflictException, GoneException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/endpoints/admin/warmup-accounts/warmup-workspace',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/endpoints/admin/warmup-accounts/warmup-workspace')
    >()),
    lockWarmup: vi.fn(),
    reconcileWarmupWorkspace: vi.fn(),
    warmupReadiness: vi.fn(),
    warmupReadinessBatch: vi.fn(),
  }),
);

const createdAt = new Date('2026-06-29T10:00:00.000Z');
const updatedAt = new Date('2026-06-29T10:01:00.000Z');

describe('createSlugSeed', () => {
  it('collapses invalid runs and trims separators', () => {
    expect(createSlugSeed('  --Warmup   Account--  ')).toBe('warmup-account');
  });

  it('preserves the existing fallback and length cap', () => {
    expect(createSlugSeed('---')).toBe('warmup');
    expect(createSlugSeed('a'.repeat(80))).toHaveLength(48);
  });

  it('handles long separator runs without ambiguous matching', () => {
    expect(createSlugSeed(`lead${'-'.repeat(50_000)}account`)).toBe(
      'lead-account',
    );
  });
});

function makeInvitationView(overrides: Record<string, unknown> = {}) {
  return {
    acceptedAt: null,
    createdAt,
    email: 'lead@example.com',
    expiresAt: new Date('2026-07-06T10:00:00.000Z'),
    id: 'invite_1',
    invitedByUserId: 'operator_1',
    organizationId: 'org_1',
    revokedAt: null,
    roleId: 'role_member',
    roleKey: 'member',
    status: 'pending' as const,
    tokenHash: 'should-never-leak',
    updatedAt,
    ...overrides,
  };
}

function makeWarmupAccount(overrides: Record<string, unknown> = {}) {
  return {
    auditEvents: [],
    brandId: 'brand_1',
    brandName: 'Acme',
    createdAt,
    customerUserId: 'customer_1',
    diagnostics: { steps: [] },
    guidance: null,
    id: 'warmup_1',
    invitationId: null,
    isDeleted: false,
    leadEmail: 'lead@example.com',
    leadFirstName: 'Ada',
    leadLastName: 'Lovelace',
    operatorUserId: 'operator_1',
    organizationId: 'org_1',
    organizationName: 'Acme Growth',
    status: WarmupAccountStatus.PROVISIONED,
    updatedAt,
    websiteUrl: 'https://example.com',
    ...overrides,
  };
}

describe('AdminWarmupAccountsService', () => {
  let service: AdminWarmupAccountsService;
  let prisma: {
    $transaction: ReturnType<typeof vi.fn>;
    warmupAccount: {
      count: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
  };
  let tx: {
    brand: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
    };
    member: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    organization: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
    };
    role: {
      findFirst: ReturnType<typeof vi.fn>;
    };
    user: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
    };
    warmupAccount: {
      findFirst: ReturnType<typeof vi.fn>;
      create: ReturnType<typeof vi.fn>;
      findFirstOrThrow?: ReturnType<typeof vi.fn>;
      update: ReturnType<typeof vi.fn>;
    };
    workflowExecution: {
      findFirst: ReturnType<typeof vi.fn>;
    };
  };
  let invitationService: {
    createInvitation: ReturnType<typeof vi.fn>;
    getInvitation: ReturnType<typeof vi.fn>;
    resendInvitation: ReturnType<typeof vi.fn>;
    revokeInvitation: ReturnType<typeof vi.fn>;
  };
  let logger: MockLogger;
  let openTransactions: number;
  let cacheService: { withLock: ReturnType<typeof vi.fn> };

  const dto = {
    brandName: 'Acme',
    leadEmail: 'LEAD@example.com',
    leadFirstName: 'Ada',
    leadLastName: 'Lovelace',
    organizationName: 'Acme Growth',
    websiteUrl: 'https://example.com',
  };

  beforeEach(() => {
    vi.mocked(reconcileWarmupWorkspace).mockResolvedValue({} as never);
    vi.mocked(warmupReadiness).mockResolvedValue({
      ready: true,
      blockers: [],
      availableCredits: 500,
    });
    tx = {
      brand: {
        create: vi.fn().mockResolvedValue({ id: 'brand_1' }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      member: {
        create: vi.fn().mockResolvedValue({ id: 'member_1' }),
        findFirst: vi.fn().mockResolvedValue(null),
        update: vi.fn(),
      },
      organization: {
        create: vi.fn().mockResolvedValue({ id: 'org_1' }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      role: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ id: 'role_admin', key: 'admin' }),
      },
      user: {
        create: vi.fn().mockResolvedValue({ id: 'customer_1' }),
        findFirst: vi
          .fn()
          .mockResolvedValueOnce({ id: 'operator_1' })
          .mockResolvedValueOnce(null),
      },
      warmupAccount: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi
          .fn()
          .mockResolvedValue(makeWarmupAccount({ status: 'PROVISIONED' })),
        update: vi.fn(),
      },
      workflowExecution: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };

    openTransactions = 0;
    prisma = {
      $transaction: vi.fn(
        async (callback: (client: typeof tx) => Promise<unknown>) => {
          openTransactions += 1;
          try {
            return await callback(tx);
          } finally {
            openTransactions -= 1;
          }
        },
      ),
      warmupAccount: {
        count: vi.fn().mockResolvedValue(0),
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([]),
        update: vi.fn().mockResolvedValue(
          makeWarmupAccount({
            invitationId: 'invite_1',
            status: WarmupAccountStatus.INVITED,
          }),
        ),
      },
    };

    invitationService = {
      createInvitation: vi.fn().mockResolvedValue(makeInvitationView()),
      getInvitation: vi.fn().mockResolvedValue(makeInvitationView()),
      resendInvitation: vi
        .fn()
        .mockResolvedValue(makeInvitationView({ status: 'delivered' })),
      revokeInvitation: vi.fn().mockResolvedValue(
        makeInvitationView({
          revokedAt: updatedAt,
          status: 'revoked',
        }),
      ),
    };

    logger = createMockLogger();
    cacheService = {
      withLock: vi.fn((_key: string, operation: () => Promise<unknown>) =>
        operation(),
      ),
    };
    // Writes made inside a short transaction land on the same account rows.
    tx.warmupAccount.findFirstOrThrow = prisma.warmupAccount.findFirst;
    tx.warmupAccount.update = prisma.warmupAccount.update;

    prisma.warmupAccount.findFirst.mockResolvedValue(makeWarmupAccount());
    service = new AdminWarmupAccountsService(
      asPrismaService(prisma),
      invitationService as unknown as InvitationService,
      logger,
      cacheService as unknown as CacheService,
    );
  });

  it.each(['sendInvitation', 'resendInvitation'] as const)(
    '%s invites the lead to the prepared brand',
    async (action) => {
      prisma.warmupAccount.findFirst.mockResolvedValue(
        makeWarmupAccount({
          invitationId: 'invite_1',
          status: WarmupAccountStatus.INVITED,
        }),
      );

      let grantedBrandIds: string[] | undefined;
      invitationService.resendInvitation.mockImplementation(
        async (input: { brandIds?: string[] }) => {
          grantedBrandIds = input.brandIds;
          return makeInvitationView({ status: 'delivered' });
        },
      );

      await service[action]('warmup_1', 'operator_1');

      expect(grantedBrandIds).toEqual(['brand_1']);
    },
  );

  it.each(['sendInvitation', 'resendInvitation'] as const)(
    '%s dispatches the email with no database transaction open',
    async (action) => {
      prisma.warmupAccount.findFirst.mockResolvedValue(
        makeWarmupAccount({
          invitationId: 'invite_1',
          status: WarmupAccountStatus.INVITED,
        }),
      );
      let transactionsOpenAtDispatch: number | undefined;
      invitationService.resendInvitation.mockImplementation(async () => {
        transactionsOpenAtDispatch = openTransactions;
        return makeInvitationView({ status: 'delivered' });
      });

      await service[action]('warmup_1', 'operator_1');

      expect(transactionsOpenAtDispatch).toBe(0);
    },
  );

  it.each(['sendInvitation', 'resendInvitation', 'revokeInvitation'] as const)(
    '%s is refused while another invitation action holds the warm-up',
    async (action) => {
      prisma.warmupAccount.findFirst.mockResolvedValue(
        makeWarmupAccount({
          invitationId: 'invite_1',
          status: WarmupAccountStatus.INVITED,
        }),
      );
      cacheService.withLock.mockResolvedValue(null);

      await expect(service[action]('warmup_1', 'operator_1')).rejects.toThrow(
        'Try again in a moment',
      );

      expect(invitationService.resendInvitation).not.toHaveBeenCalled();
      expect(invitationService.revokeInvitation).not.toHaveBeenCalled();
    },
  );

  it('returns an existing active warm-up account for duplicate lead email', async () => {
    tx.warmupAccount.findFirst.mockResolvedValue(
      makeWarmupAccount({ status: WarmupAccountStatus.INVITED }),
    );

    await service.create('operator_1', dto);

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(reconcileWarmupWorkspace).toHaveBeenCalled();
    expect(invitationService.createInvitation).not.toHaveBeenCalled();
  });

  it('provisions resources without sending or creating an invitation', async () => {
    const result = await service.create('operator_1', dto);

    expect(tx.organization.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          label: 'Acme Growth',
          userId: 'customer_1',
        }),
      }),
    );
    expect(tx.brand.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          label: 'Acme',
          organizationId: 'org_1',
          userId: 'customer_1',
        }),
      }),
    );
    expect(tx.member.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: 'org_1',
          roleKey: 'admin',
          userId: 'operator_1',
        }),
      }),
    );
    expect(invitationService.createInvitation).not.toHaveBeenCalled();
    expect(reconcileWarmupWorkspace).toHaveBeenCalled();
    expect(result.status).toBe('PROVISIONED');
    expect(tx.warmupAccount.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          auditEvents: [
            {
              actorUserId: 'operator_1',
              message: 'Provisioned warm-up organization and first brand.',
              timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
            },
          ],
          diagnostics: {
            steps: [
              'Created or reused lead user.',
              'Created warm-up organization.',
              'Created first brand workspace.',
              'Granted operator member access.',
            ].map((message) => ({
              message,
              status: 'done',
              timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
            })),
          },
        }),
      }),
    );
  });

  it('blocks sending when readiness has missing prerequisites', async () => {
    vi.mocked(warmupReadiness).mockResolvedValue({
      ready: false,
      availableCredits: 0,
      blockers: ['Configure the promotional handoff grant'],
    });
    await expect(
      service.sendInvitation('warmup_1', 'operator_1'),
    ).rejects.toThrow('Warm-up account is not ready to invite');
    expect(invitationService.createInvitation).not.toHaveBeenCalled();
    expect(invitationService.resendInvitation).not.toHaveBeenCalled();
  });

  it('inspects invitation lifecycle state without token material', async () => {
    prisma.warmupAccount.findFirst.mockResolvedValue(
      makeWarmupAccount({
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );

    const result = await service.inspectInvitation('warmup_1');

    expect(invitationService.getInvitation).toHaveBeenCalledWith(
      'invite_1',
      'org_1',
    );
    expect(result.invitation).toMatchObject({
      email: 'lead@example.com',
      id: 'invite_1',
      status: 'pending',
    });
    expect(result.invitation).not.toHaveProperty('tokenHash');
    expect(JSON.stringify(result)).not.toContain('should-never-leak');
  });

  describe('stuck starter generation', () => {
    const runningDiagnostics = {
      preparation: {
        generation: {
          key: 'warmup:warmup_1:starter-article',
          startedAt: '2026-11-01T18:47:00.000Z',
          status: 'running',
        },
      },
      steps: [],
    };

    function arrange(execution: unknown) {
      const account = makeWarmupAccount({ diagnostics: runningDiagnostics });
      prisma.warmupAccount.findFirst.mockResolvedValue(account);
      tx.warmupAccount.findFirst.mockResolvedValue(account);
      tx.warmupAccount.update.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({ ...account, ...data }),
      );
      tx.workflowExecution.findFirst.mockResolvedValue(execution);
      return tx.warmupAccount.update;
    }

    it('marks a running generation failed and shows the workflow error', async () => {
      const update = arrange({
        error: null,
        failedNodeId: 'load-context',
        id: 'exec_1',
        nodeResults: [
          {
            error:
              "Template with identifier 'prompt.article.generate' not found",
            nodeId: 'load-context',
          },
        ],
        status: 'FAILED',
      });

      const result = await service.inspectInvitation('warmup_1');

      expect(update).toHaveBeenCalledOnce();
      expect(tx.workflowExecution.findFirst.mock.calls[0][0].where).toEqual({
        idempotencyKey: 'warmup:warmup_1:starter-article',
        isDeleted: false,
        organizationId: 'org_1',
        status: { in: ['FAILED', 'CANCELLED'] },
      });
      expect(result.diagnostics.preparation?.generation).toMatchObject({
        error: "Template with identifier 'prompt.article.generate' not found",
        status: 'failed',
        workflowExecutionId: 'exec_1',
      });
      expect(result.diagnostics.error).toContain(
        'Starter article generation failed',
      );
    });

    it('leaves a generation running while its workflow has not failed', async () => {
      const update = arrange(null);

      const result = await service.inspectInvitation('warmup_1');

      expect(update).not.toHaveBeenCalled();
      expect(result.diagnostics.preparation?.generation?.status).toBe(
        'running',
      );
    });
  });

  it('sends a pending invitation and records the dispatch', async () => {
    const account = makeWarmupAccount({
      invitationId: 'invite_1',
      status: WarmupAccountStatus.INVITED,
    });
    prisma.warmupAccount.findFirst.mockResolvedValue(account);
    prisma.warmupAccount.update.mockResolvedValue(
      makeWarmupAccount({
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );

    const result = await service.sendInvitation('warmup_1', 'operator_1');

    expect(invitationService.resendInvitation).toHaveBeenCalledWith({
      brandIds: ['brand_1'],
      invitationId: 'invite_1',
      invitedByUserId: 'operator_1',
      organizationId: 'org_1',
    });
    expect(prisma.warmupAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: WarmupAccountStatus.INVITED,
        }),
        where: {
          id: 'warmup_1',
          isDeleted: false,
          organizationId: 'org_1',
        },
      }),
    );
    expect(result.invitation?.status).toBe('delivered');
  });

  it('does not re-dispatch when send is requested for an already delivered invitation', async () => {
    prisma.warmupAccount.findFirst.mockResolvedValue(
      makeWarmupAccount({
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );
    invitationService.getInvitation.mockResolvedValue(
      makeInvitationView({ status: 'delivered' }),
    );
    prisma.warmupAccount.update.mockResolvedValue(
      makeWarmupAccount({
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );

    const result = await service.sendInvitation('warmup_1', 'operator_1');

    expect(invitationService.resendInvitation).not.toHaveBeenCalled();
    expect(invitationService.createInvitation).not.toHaveBeenCalled();
    expect(result.invitation?.status).toBe('delivered');
  });

  it('creates and dispatches a missing invitation on send', async () => {
    prisma.warmupAccount.findFirst.mockResolvedValue(
      makeWarmupAccount({
        invitationId: null,
        status: WarmupAccountStatus.FAILED,
      }),
    );
    invitationService.getInvitation.mockRejectedValue(
      new Error('should not be called'),
    );
    invitationService.createInvitation.mockResolvedValue(
      makeInvitationView({ status: 'delivered' }),
    );
    prisma.warmupAccount.update.mockResolvedValue(
      makeWarmupAccount({
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );

    invitationService.resendInvitation.mockImplementation(async () => {
      expect(prisma.warmupAccount.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ invitationId: 'invite_1' }),
        }),
      );
      return makeInvitationView({ status: 'delivered' });
    });
    const result = await service.sendInvitation('warmup_1', 'operator_1');

    expect(lockWarmup).toHaveBeenCalledWith(expect.anything(), 'warmup_1');
    expect(invitationService.createInvitation).toHaveBeenCalledWith(
      expect.objectContaining({
        brandIds: ['brand_1'],
        email: 'lead@example.com',
        sendEmail: false,
      }),
    );
    expect(result.status).toBe('INVITED');
    expect(result.invitation?.status).toBe('delivered');
  });

  it('retries a failed delivery without leaving a non-retryable status', async () => {
    prisma.warmupAccount.findFirst.mockResolvedValue(
      makeWarmupAccount({
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );
    invitationService.getInvitation.mockResolvedValue(
      makeInvitationView({ status: 'delivery-failed' }),
    );
    invitationService.resendInvitation.mockResolvedValue(
      makeInvitationView({ status: 'delivery-failed' }),
    );
    prisma.warmupAccount.update.mockResolvedValue(
      makeWarmupAccount({
        diagnostics: {
          error:
            'Invitation email could not be delivered. Retry send when email delivery is available.',
          steps: [
            {
              message:
                'Invitation email dispatch failed. The invitation remains retryable.',
              status: 'failed',
              timestamp: '2026-06-29T10:02:00.000Z',
            },
          ],
        },
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );

    const result = await service.resendInvitation('warmup_1', 'operator_1');

    expect(invitationService.resendInvitation).toHaveBeenCalledWith({
      brandIds: ['brand_1'],
      invitationId: 'invite_1',
      invitedByUserId: 'operator_1',
      organizationId: 'org_1',
    });
    expect(result.status).toBe('INVITED');
    expect(result.invitation?.status).toBe('delivery-failed');
    expect(result.diagnostics.error).toContain('Retry send');
    expect(logger.error).toHaveBeenCalled();
  });

  it('revokes an invitation and records the actor transition', async () => {
    prisma.warmupAccount.findFirst.mockResolvedValue(
      makeWarmupAccount({
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );
    prisma.warmupAccount.update.mockResolvedValue(
      makeWarmupAccount({
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );

    const result = await service.revokeInvitation('warmup_1', 'operator_1');

    expect(invitationService.revokeInvitation).toHaveBeenCalledWith(
      'invite_1',
      'org_1',
    );
    expect(prisma.warmupAccount.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          auditEvents: expect.arrayContaining([
            expect.objectContaining({
              actorUserId: 'operator_1',
              message: 'Revoked invitation invite_1.',
            }),
          ]),
        }),
      }),
    );
    expect(result.invitation?.status).toBe('revoked');
  });

  it('does not send or resend after the invitation has been accepted or revoked', async () => {
    prisma.warmupAccount.findFirst.mockResolvedValue(
      makeWarmupAccount({
        invitationId: 'invite_1',
        status: WarmupAccountStatus.INVITED,
      }),
    );
    invitationService.getInvitation.mockResolvedValue(
      makeInvitationView({ acceptedAt: updatedAt, status: 'accepted' }),
    );
    invitationService.resendInvitation.mockRejectedValue(
      new ConflictException('Invitation has already been accepted'),
    );

    await expect(
      service.sendInvitation('warmup_1', 'operator_1'),
    ).rejects.toBeInstanceOf(ConflictException);

    invitationService.getInvitation.mockResolvedValue(
      makeInvitationView({ revokedAt: updatedAt, status: 'revoked' }),
    );
    invitationService.resendInvitation.mockRejectedValue(
      new GoneException('Invitation has already been revoked'),
    );

    await expect(
      service.resendInvitation('warmup_1', 'operator_1'),
    ).rejects.toBeInstanceOf(GoneException);
    expect(prisma.warmupAccount.update).not.toHaveBeenCalled();
  });

  describe('list', () => {
    it('pages in the database and batches readiness for the page only', async () => {
      const rows = [
        makeWarmupAccount({ id: 'warmup_3' }),
        makeWarmupAccount({ id: 'warmup_2' }),
      ];
      prisma.warmupAccount.findMany.mockResolvedValue(rows);
      prisma.warmupAccount.count.mockResolvedValue(7);
      vi.mocked(warmupReadinessBatch).mockResolvedValue([
        { availableCredits: 5, blockers: [], ready: true },
        { availableCredits: 0, blockers: ['Archived'], ready: false },
      ]);

      const result = await service.list({ limit: 2, page: 2, skip: 2 });

      expect(prisma.warmupAccount.findMany).toHaveBeenCalledWith({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 2,
        take: 2,
        where: { isDeleted: false },
      });
      expect(prisma.warmupAccount.count).toHaveBeenCalledWith({
        where: { isDeleted: false },
      });
      expect(warmupReadinessBatch).toHaveBeenCalledTimes(1);
      expect(warmupReadinessBatch).toHaveBeenCalledWith(prisma, rows);
      expect(warmupReadiness).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        hasNextPage: true,
        hasPrevPage: true,
        limit: 2,
        page: 2,
        totalDocs: 7,
        totalPages: 4,
      });
      expect(result.docs.map((doc) => doc.id)).toEqual([
        'warmup_3',
        'warmup_2',
      ]);
      expect(result.docs[1]?.readiness).toEqual({
        availableCredits: 0,
        blockers: ['Archived'],
        ready: false,
      });
    });

    it('returns an empty page with zero totals', async () => {
      vi.mocked(warmupReadinessBatch).mockResolvedValue([]);

      const result = await service.list({ limit: 20, page: 1, skip: 0 });

      expect(result.docs).toEqual([]);
      expect(result.totalDocs).toBe(0);
      expect(result.hasNextPage).toBe(false);
    });
  });
});
