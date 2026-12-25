import { createHash } from 'node:crypto';
import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import {
  type AgentArtifactReferenceService,
  runWithActionOrigin,
} from '@api/index';
import {
  ActionOrigin,
  CredentialPlatform,
  PublishApprovalPolicyId,
  PublishApprovalStatus,
} from '@genfeedai/contracts';

const NOW = new Date('2026-07-13T22:00:00.000Z');

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function scopeDigest(
  platform: CredentialPlatform = CredentialPlatform.TWITTER,
): string {
  const value = {
    actorUserId: 'user-1',
    artifactVersionPinId: 'pin-1',
    brandId: 'brand-1',
    contextVersion: 4,
    destinations: [
      {
        credentialId: 'credential-1',
        platform,
      },
    ],
    organizationId: 'org-1',
    policy: {
      id: PublishApprovalPolicyId.VERSION_BOUND_V1,
      version: 1,
    },
    postId: 'post-1',
    scheduleIntent: {
      kind: 'scheduled',
      scheduledAt: '2026-07-14T10:00:00.000Z',
      timezone: 'UTC',
    },
  };
  return `sha256:v1:${createHash('sha256')
    .update(stableStringify(value))
    .digest('hex')}`;
}

function makePost(overrides: Record<string, unknown> = {}) {
  return {
    agentContextVersion: 4,
    brandId: 'brand-1',
    credentialId: 'credential-1',
    id: 'post-1',
    ingredients: [],
    isDeleted: false,
    organizationId: 'org-1',
    platform: CredentialPlatform.TWITTER,
    publishApprovalId: null,
    scheduledDate: new Date('2026-07-14T10:00:00.000Z'),
    status: 'scheduled',
    targetExecutionState: 'scheduled',
    timezone: 'UTC',
    ...overrides,
  };
}

function makeApproval(overrides: Record<string, unknown> = {}) {
  return {
    actorUserId: 'user-1',
    artifactVersionPinId: 'pin-1',
    brandId: 'brand-1',
    contextVersion: 4,
    createdAt: NOW,
    destinations: [
      {
        credentialId: 'credential-1',
        platform: CredentialPlatform.TWITTER,
      },
    ],
    executedAt: null,
    id: 'approval-1',
    invalidatedAt: null,
    invalidationReason: null,
    lastError: null,
    operationId: 'operation-1',
    organizationId: 'org-1',
    policy: {
      id: PublishApprovalPolicyId.VERSION_BOUND_V1,
      version: 1,
    },
    postId: 'post-1',
    provenance: { source: 'typed-publish-approval' },
    scheduleIntent: {
      kind: 'scheduled',
      scheduledAt: '2026-07-14T10:00:00.000Z',
      timezone: 'UTC',
    },
    scopeDigest: 'scope-digest',
    status: PublishApprovalStatus.QUEUED,
    statusTransitions: [
      {
        at: NOW.toISOString(),
        from: PublishApprovalStatus.APPROVED,
        to: PublishApprovalStatus.QUEUED,
      },
    ],
    updatedAt: NOW,
    ...overrides,
  };
}

describe('PublishApprovalsService', () => {
  it('preserves public projection through the service facade', () => {
    const service = new PublishApprovalsService(
      {} as never,
      {} as AgentArtifactReferenceService,
    );

    expect(service.toPublicInterface(makeApproval())).toEqual(
      expect.objectContaining({
        actorUserId: 'user-1',
        artifactVersionPinId: 'pin-1',
        destinations: [
          {
            credentialId: 'credential-1',
            platform: CredentialPlatform.TWITTER,
          },
        ],
        policy: {
          id: PublishApprovalPolicyId.VERSION_BOUND_V1,
          version: 1,
        },
        provenance: expect.objectContaining({
          actorUserId: 'user-1',
          origin: ActionOrigin.UNKNOWN,
          source: 'typed-publish-approval',
        }),
        scheduleIntent: {
          kind: 'scheduled',
          scheduledAt: '2026-07-14T10:00:00.000Z',
          timezone: 'UTC',
        },
        status: PublishApprovalStatus.QUEUED,
      }),
    );
  });

  it('binds a typed approval to the canonical version, scope, actor, target, schedule, and policy', async () => {
    const post = makePost();
    const publishApproval = {
      create: vi.fn().mockImplementation(({ data }) => ({
        ...data,
        createdAt: NOW,
        executedAt: null,
        invalidatedAt: null,
        invalidationReason: null,
        lastError: null,
        updatedAt: NOW,
      })),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn(),
    };
    const prisma = {
      $transaction: vi.fn(async (callback) =>
        callback({ post: prisma.post, publishApproval }),
      ),
      post: {
        findFirst: vi.fn().mockResolvedValue(post),
        update: vi.fn().mockResolvedValue(post),
      },
      publishApproval,
    };
    const artifactReferenceService = {
      createOrReuseVersionPin: vi.fn().mockResolvedValue({ id: 'pin-1' }),
    };
    const logger = { log: vi.fn() };
    const transaction = { post: prisma.post, publishApproval };
    const service = new PublishApprovalsService(
      prisma as never,
      artifactReferenceService as unknown as AgentArtifactReferenceService,
      logger as never,
    );

    const approval = await runWithActionOrigin(
      {
        actorUserId: 'user-1',
        apiKeyId: 'key-1',
        origin: ActionOrigin.MCP,
      },
      () =>
        service.createForCurrentPost({
          actorUserId: 'user-1',
          mode: 'scheduled',
          organizationId: 'org-1',
          postId: 'post-1',
          provenance: {
            origin: ActionOrigin.UI,
            surface: 'review-queue',
          },
          transaction: transaction as never,
        }),
    );

    expect(approval).toEqual(
      expect.objectContaining({
        actorUserId: 'user-1',
        artifactVersionPinId: 'pin-1',
        brandId: 'brand-1',
        contextVersion: 4,
        destinations: [
          {
            credentialId: 'credential-1',
            platform: CredentialPlatform.TWITTER,
          },
        ],
        organizationId: 'org-1',
        policy: {
          id: PublishApprovalPolicyId.VERSION_BOUND_V1,
          version: 1,
        },
        postId: 'post-1',
        provenance: expect.objectContaining({
          actorUserId: 'user-1',
          apiKeyId: 'key-1',
          origin: ActionOrigin.MCP,
          surface: 'review-queue',
        }),
        scheduleIntent: {
          kind: 'scheduled',
          scheduledAt: '2026-07-14T10:00:00.000Z',
          timezone: 'UTC',
        },
        status: PublishApprovalStatus.APPROVED,
      }),
    );
    expect(prisma.post.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          publishApprovalId: approval.id,
          reviewVersionPinId: 'pin-1',
        }),
      }),
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(
      artifactReferenceService.createOrReuseVersionPin,
    ).toHaveBeenCalledWith(expect.objectContaining({ transaction }));
    expect(logger.log).toHaveBeenCalledWith('conversation_shell_approval', {
      action: 'approve',
      integrity: 'matched',
      organizationId: 'org-1',
      origin: ActionOrigin.MCP,
      outcome: 'success',
      telemetryQueryVersion: 1,
    });
  });

  it('reuses the exact scheduled approval scope without creating duplicate approval or operation identities', async () => {
    const post = makePost({ publishApprovalId: 'approval-1' });
    const existing = makeApproval({
      scopeDigest: scopeDigest(),
      status: PublishApprovalStatus.APPROVED,
    });
    const publishApproval = {
      create: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(existing),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    };
    const prisma = {
      post: {
        findFirst: vi.fn().mockResolvedValue(post),
        update: vi.fn().mockResolvedValue(post),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      publishApproval,
    };
    const artifactReferenceService = {
      createOrReuseVersionPin: vi.fn().mockResolvedValue({ id: 'pin-1' }),
    };
    const service = new PublishApprovalsService(
      prisma as never,
      artifactReferenceService as unknown as AgentArtifactReferenceService,
    );
    const transaction = { post: prisma.post, publishApproval };

    const first = await service.createForCurrentPost({
      actorUserId: 'user-1',
      contextVersion: 4,
      mode: 'scheduled',
      organizationId: 'org-1',
      postId: 'post-1',
      transaction: transaction as never,
    });
    const replay = await service.createForCurrentPost({
      actorUserId: 'user-1',
      contextVersion: 4,
      mode: 'scheduled',
      organizationId: 'org-1',
      postId: 'post-1',
      transaction: transaction as never,
    });

    expect(first.id).toBe('approval-1');
    expect(replay.id).toBe(first.id);
    expect(replay.operationId).toBe(first.operationId);
    expect(publishApproval.create).not.toHaveBeenCalled();
    expect(publishApproval.update).not.toHaveBeenCalled();
    expect(prisma.post.updateMany).toHaveBeenCalledTimes(2);
    expect(prisma.post.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: {
          publishApprovalId: 'approval-1',
          reviewDecision: 'APPROVED',
          reviewVersionPinId: 'pin-1',
        },
        where: expect.objectContaining({
          id: 'post-1',
          organizationId: 'org-1',
          publishApprovals: {
            some: expect.objectContaining({ id: 'approval-1' }),
          },
        }),
      }),
    );
  });

  it('fails an idempotent replay when approval eligibility changes before attach', async () => {
    const existing = makeApproval({
      scopeDigest: scopeDigest(),
      status: PublishApprovalStatus.APPROVED,
    });
    const publishApproval = {
      findFirst: vi.fn().mockResolvedValue(existing),
    };
    const post = {
      findFirst: vi.fn().mockResolvedValue(makePost()),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    const service = new PublishApprovalsService(
      { post, publishApproval } as never,
      {
        createOrReuseVersionPin: vi.fn().mockResolvedValue({ id: 'pin-1' }),
      } as unknown as AgentArtifactReferenceService,
    );

    await expect(
      service.createForCurrentPost({
        actorUserId: 'user-1',
        contextVersion: 4,
        mode: 'scheduled',
        organizationId: 'org-1',
        postId: 'post-1',
        transaction: { post, publishApproval } as never,
      }),
    ).rejects.toThrow('no longer eligible for activation');

    expect(post.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          publishApprovals: {
            some: expect.objectContaining({
              id: 'approval-1',
              status: {
                in: expect.arrayContaining([
                  PublishApprovalStatus.APPROVED,
                  PublishApprovalStatus.PUBLISHED,
                ]),
              },
            }),
          },
        }),
      }),
    );
  });

  it('fails closed and invalidates when the canonical brand drifts', async () => {
    const approval = makeApproval();
    const publishApproval = {
      findFirst: vi.fn().mockResolvedValue(approval),
      findMany: vi.fn().mockResolvedValue([approval]),
      update: vi.fn().mockResolvedValue(approval),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    const prisma = {
      $transaction: vi.fn(async (callback) =>
        callback({
          post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
          publishApproval,
        }),
      ),
      member: { findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }) },
      organization: {
        findFirst: vi.fn().mockResolvedValue({ userId: 'user-1' }),
      },
      post: {
        findFirst: vi
          .fn()
          .mockResolvedValue(
            makePost({ brandId: 'brand-2', publishApprovalId: 'approval-1' }),
          ),
      },
      publishApproval,
    };
    const service = new PublishApprovalsService(
      prisma as never,
      {
        assertVersionPinCurrent: vi.fn(),
      } as unknown as AgentArtifactReferenceService,
    );

    await expect(
      service.claimForExecution({
        approvalId: 'approval-1',
        operationId: 'operation-1',
        organizationId: 'org-1',
        postId: 'post-1',
        versionPinId: 'pin-1',
      }),
    ).rejects.toThrow('scope no longer matches');

    expect(publishApproval.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PublishApprovalStatus.INVALIDATED,
        }),
      }),
    );
    expect(publishApproval.updateMany).not.toHaveBeenCalled();
  });

  it('treats a repeated published operation as complete without another execution claim', async () => {
    const approval = makeApproval({ status: PublishApprovalStatus.PUBLISHED });
    const prisma = {
      publishApproval: {
        findFirst: vi.fn().mockResolvedValue(approval),
        updateMany: vi.fn(),
      },
    };
    const artifactReferenceService = {
      assertVersionPinCurrent: vi.fn(),
    };
    const service = new PublishApprovalsService(
      prisma as never,
      artifactReferenceService as unknown as AgentArtifactReferenceService,
    );

    const claim = await service.claimForExecution({
      approvalId: 'approval-1',
      operationId: 'operation-1',
      organizationId: 'org-1',
      postId: 'post-1',
      versionPinId: 'pin-1',
    });

    expect(claim.isAlreadyPublished).toBe(true);
    expect(claim.executionStartedAt).toBeNull();
    expect(prisma.publishApproval.updateMany).not.toHaveBeenCalled();
    expect(
      artifactReferenceService.assertVersionPinCurrent,
    ).not.toHaveBeenCalled();
  });

  it.each([
    [true, PublishApprovalStatus.PUBLISHED, 'success'],
    [false, PublishApprovalStatus.FAILED, 'failure'],
  ] as const)(
    'records provider completion telemetry for success=%s',
    async (isSuccess, completedStatus, outcome) => {
      const executionStartedAt = new Date();
      const executing = makeApproval({
        status: PublishApprovalStatus.EXECUTING,
        updatedAt: executionStartedAt,
      });
      const completed = makeApproval({ status: completedStatus });
      const publishApproval = {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(executing)
          .mockResolvedValueOnce(completed),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      };
      const logger = { log: vi.fn() };
      const service = new PublishApprovalsService(
        { publishApproval } as never,
        {} as AgentArtifactReferenceService,
        logger as never,
      );

      await service.completeExecution({
        approvalId: 'approval-1',
        ...(!isSuccess ? { error: 'provider failed' } : {}),
        executionStartedAt: executionStartedAt.toISOString(),
        isSuccessful: isSuccess,
        operationId: 'operation-1',
        organizationId: 'org-1',
        versionPinId: 'pin-1',
      });

      expect(publishApproval.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: completedStatus }),
        }),
      );
      expect(logger.log).toHaveBeenCalledWith('conversation_shell_approval', {
        action: 'execute',
        integrity: 'matched',
        organizationId: 'org-1',
        origin: ActionOrigin.UNKNOWN,
        outcome,
        telemetryQueryVersion: 1,
      });
    },
  );

  it.each([
    [
      PublishApprovalStatus.EXECUTING,
      'Publish approval is already claimed by another run.',
    ],
    [
      PublishApprovalStatus.PUBLISHED,
      'Publish approval is already claimed by another run.',
    ],
    [PublishApprovalStatus.QUEUED, 'Publish approval is not queued.'],
    [PublishApprovalStatus.FAILED, 'Publish approval is not queued.'],
  ])(
    'allows only one queued execution claimant, and names an approval now %s',
    async (currentStatus, message) => {
      const approval = makeApproval({ scopeDigest: scopeDigest() });
      const publishApproval = {
        findFirst: vi
          .fn()
          .mockResolvedValueOnce(approval)
          .mockResolvedValue({
            ...approval,
            status: currentStatus,
            updatedAt: new Date(NOW.getTime() + 1_000),
          }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      };
      const service = new PublishApprovalsService(
        {
          credential: {
            findFirst: vi.fn().mockResolvedValue({ id: 'credential-1' }),
          },
          member: { findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }) },
          organization: {
            findFirst: vi.fn().mockResolvedValue({ userId: 'user-1' }),
          },
          post: {
            findFirst: vi
              .fn()
              .mockResolvedValue(makePost({ publishApprovalId: 'approval-1' })),
          },
          publishApproval,
        } as never,
        {
          assertVersionPinCurrent: vi.fn(),
        } as unknown as AgentArtifactReferenceService,
      );

      await expect(
        service.claimForExecution({
          approvalId: 'approval-1',
          operationId: 'operation-1',
          organizationId: 'org-1',
          postId: 'post-1',
          versionPinId: 'pin-1',
        }),
      ).rejects.toThrow(message);

      expect(publishApproval.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: PublishApprovalStatus.QUEUED,
            updatedAt: NOW,
          }),
        }),
      );
    },
  );

  it('names the other run when a claim arrives while its lease is active', async () => {
    const executing = makeApproval({
      scopeDigest: scopeDigest(),
      status: PublishApprovalStatus.EXECUTING,
      updatedAt: new Date(),
    });
    const service = new PublishApprovalsService(
      {
        publishApproval: {
          findFirst: vi.fn().mockResolvedValue(executing),
        },
      } as never,
      {} as AgentArtifactReferenceService,
    );

    // The worker reads this exact message as a lost claim and leaves the post
    // to the run that holds it, instead of marking the post failed.
    await expect(
      service.claimForExecution({
        approvalId: 'approval-1',
        operationId: 'operation-1',
        organizationId: 'org-1',
        postId: 'post-1',
        versionPinId: 'pin-1',
      }),
    ).rejects.toThrow('Publish approval is already claimed by another run.');
  });

  it('resets an expired execution lease before claiming a retry', async () => {
    const expiredAt = new Date('2026-07-13T20:00:00.000Z');
    const executing = makeApproval({
      scopeDigest: scopeDigest(),
      status: PublishApprovalStatus.EXECUTING,
      updatedAt: expiredAt,
    });
    const queued = makeApproval({
      lastError: 'Expired publish execution lease was reset for retry.',
      scopeDigest: scopeDigest(),
      status: PublishApprovalStatus.QUEUED,
      updatedAt: NOW,
    });
    const reclaimed = makeApproval({
      scopeDigest: scopeDigest(),
      status: PublishApprovalStatus.EXECUTING,
      updatedAt: new Date('2026-07-18T15:00:00.000Z'),
    });
    const publishApproval = {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce(executing)
        .mockResolvedValueOnce(queued)
        .mockResolvedValueOnce(reclaimed),
      updateMany: vi
        .fn()
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 1 }),
    };
    const service = new PublishApprovalsService(
      {
        credential: {
          findFirst: vi.fn().mockResolvedValue({ id: 'credential-1' }),
        },
        member: { findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }) },
        organization: {
          findFirst: vi.fn().mockResolvedValue({ userId: 'user-1' }),
        },
        post: {
          findFirst: vi
            .fn()
            .mockResolvedValue(makePost({ publishApprovalId: 'approval-1' })),
        },
        publishApproval,
      } as never,
      {
        assertVersionPinCurrent: vi.fn(),
      } as unknown as AgentArtifactReferenceService,
    );

    const claim = await service.claimForExecution({
      approvalId: 'approval-1',
      operationId: 'operation-1',
      organizationId: 'org-1',
      postId: 'post-1',
      versionPinId: 'pin-1',
    });

    expect(claim.isAlreadyPublished).toBe(false);
    expect(claim.executionStartedAt).toBe(reclaimed.updatedAt.toISOString());
    expect(publishApproval.updateMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          lastError: 'Expired publish execution lease was reset for retry.',
          status: PublishApprovalStatus.QUEUED,
        }),
        where: expect.objectContaining({
          status: PublishApprovalStatus.EXECUTING,
          updatedAt: expiredAt,
        }),
      }),
    );
    expect(publishApproval.updateMany).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          status: PublishApprovalStatus.EXECUTING,
        }),
        where: expect.objectContaining({
          status: PublishApprovalStatus.QUEUED,
          updatedAt: NOW,
        }),
      }),
    );
  });

  it('releases post mutability after an execution lease expires', async () => {
    const expired = makeApproval({
      status: PublishApprovalStatus.EXECUTING,
      updatedAt: new Date('2026-07-13T20:00:00.000Z'),
    });
    const publishApproval = {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce(expired)
        .mockResolvedValueOnce(
          makeApproval({ status: PublishApprovalStatus.QUEUED }),
        ),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const service = new PublishApprovalsService(
      { publishApproval } as never,
      {} as AgentArtifactReferenceService,
    );

    await expect(
      service.assertPostMutable('org-1', 'post-1'),
    ).resolves.toBeUndefined();

    expect(publishApproval.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PublishApprovalStatus.QUEUED,
        }),
        where: expect.objectContaining({
          status: PublishApprovalStatus.EXECUTING,
          updatedAt: expired.updatedAt,
        }),
      }),
    );
  });

  it('rejects completion from a stale execution lease', async () => {
    const publishApproval = {
      findFirst: vi.fn().mockResolvedValue(
        makeApproval({
          status: PublishApprovalStatus.EXECUTING,
          updatedAt: NOW,
        }),
      ),
      updateMany: vi.fn(),
    };
    const service = new PublishApprovalsService(
      { publishApproval } as never,
      {} as AgentArtifactReferenceService,
    );

    await expect(
      service.completeExecution({
        approvalId: 'approval-1',
        executionStartedAt: '2026-07-13T21:59:00.000Z',
        isSuccessful: true,
        operationId: 'operation-1',
        organizationId: 'org-1',
        versionPinId: 'pin-1',
      }),
    ).rejects.toThrow('lease is stale or has been reclaimed');

    expect(publishApproval.updateMany).not.toHaveBeenCalled();
  });

  it('rejects completion after the execution lease expires', async () => {
    const expiredAt = new Date(Date.now() - 16 * 60 * 1000);
    const executing = makeApproval({
      status: PublishApprovalStatus.EXECUTING,
      updatedAt: expiredAt,
    });
    const publishApproval = {
      findFirst: vi.fn().mockResolvedValue(executing),
      updateMany: vi.fn(),
    };
    const service = new PublishApprovalsService(
      { publishApproval } as never,
      {} as AgentArtifactReferenceService,
    );

    await expect(
      service.completeExecution({
        approvalId: 'approval-1',
        executionStartedAt: expiredAt.toISOString(),
        isSuccessful: true,
        operationId: 'operation-1',
        organizationId: 'org-1',
        versionPinId: 'pin-1',
      }),
    ).rejects.toThrow('lease has expired');

    expect(publishApproval.updateMany).not.toHaveBeenCalled();
  });

  it('rejects a status transition that loses its optimistic-lock race', async () => {
    const publishApproval = {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          makeApproval({ status: PublishApprovalStatus.APPROVED }),
        ),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    const service = new PublishApprovalsService(
      { publishApproval } as never,
      {} as AgentArtifactReferenceService,
    );

    await expect(service.markQueued('approval-1', 'org-1')).rejects.toThrow(
      `changed concurrently; expected status ${PublishApprovalStatus.APPROVED}`,
    );

    expect(publishApproval.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'approval-1',
          organizationId: 'org-1',
          status: PublishApprovalStatus.APPROVED,
        },
      }),
    );
  });

  it.each([
    [
      PublishApprovalStatus.EXECUTING,
      'Publish approval is already claimed by another run.',
    ],
    [
      PublishApprovalStatus.PUBLISHED,
      'Publish approval is already claimed by another run.',
    ],
    [PublishApprovalStatus.INVALIDATED, 'Publish approval is not queued.'],
  ])(
    'queueing an approval that is already %s reads as a lost claim, not a bad transition',
    async (status, message) => {
      const publishApproval = {
        findFirst: vi.fn().mockResolvedValue(makeApproval({ status })),
        updateMany: vi.fn(),
      };
      const service = new PublishApprovalsService(
        { publishApproval } as never,
        {} as AgentArtifactReferenceService,
      );

      await expect(service.markQueued('approval-1', 'org-1')).rejects.toThrow(
        message,
      );
      expect(publishApproval.updateMany).not.toHaveBeenCalled();
    },
  );

  it('queueing treats a duplicate run that queued it first as done', async () => {
    const publishApproval = {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce(
          makeApproval({ status: PublishApprovalStatus.APPROVED }),
        )
        .mockResolvedValue(
          makeApproval({ status: PublishApprovalStatus.QUEUED }),
        ),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    const service = new PublishApprovalsService(
      { publishApproval } as never,
      {} as AgentArtifactReferenceService,
    );

    await expect(
      service.markQueued('approval-1', 'org-1'),
    ).resolves.toMatchObject({ status: PublishApprovalStatus.QUEUED });
  });

  it('queueing reports a lost claim when a duplicate run claimed it between read and write', async () => {
    const publishApproval = {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce(
          makeApproval({ status: PublishApprovalStatus.APPROVED }),
        )
        .mockResolvedValue(
          makeApproval({ status: PublishApprovalStatus.EXECUTING }),
        ),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    const service = new PublishApprovalsService(
      { publishApproval } as never,
      {} as AgentArtifactReferenceService,
    );

    await expect(service.markQueued('approval-1', 'org-1')).rejects.toThrow(
      'Publish approval is already claimed by another run.',
    );
  });

  it('records queue insertion failure as retryable approval failure', async () => {
    const queued = makeApproval({ status: PublishApprovalStatus.QUEUED });
    const failed = makeApproval({
      lastError: 'queue unavailable',
      status: PublishApprovalStatus.FAILED,
    });
    const publishApproval = {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce(queued)
        .mockResolvedValueOnce(failed),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const service = new PublishApprovalsService(
      { publishApproval } as never,
      {} as AgentArtifactReferenceService,
    );

    await expect(
      service.markEnqueueFailed('approval-1', 'org-1', 'queue unavailable'),
    ).resolves.toEqual(
      expect.objectContaining({
        status: PublishApprovalStatus.FAILED,
      }),
    );
    expect(publishApproval.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lastError: 'queue unavailable',
          status: PublishApprovalStatus.FAILED,
        }),
        where: {
          id: 'approval-1',
          organizationId: 'org-1',
          status: PublishApprovalStatus.QUEUED,
        },
      }),
    );
  });

  it('clears every post approval marker when invalidating queued approval state', async () => {
    const approval = makeApproval();
    const post = { updateMany: vi.fn().mockResolvedValue({ count: 1 }) };
    const publishApproval = {
      findMany: vi.fn().mockResolvedValue([approval]),
      update: vi.fn().mockResolvedValue(approval),
    };
    const prisma = {
      $transaction: vi.fn(async (callback) =>
        callback({ post, publishApproval }),
      ),
      publishApproval,
    };
    const service = new PublishApprovalsService(
      prisma as never,
      {} as AgentArtifactReferenceService,
    );

    await service.invalidatePost(
      'org-1',
      'post-1',
      'Canonical publish scope changed.',
      'user-1',
    );

    expect(post.updateMany).toHaveBeenCalledWith({
      data: {
        publishApprovalId: null,
        reviewDecision: null,
        reviewVersionPinId: null,
      },
      where: { id: 'post-1', isDeleted: false, organizationId: 'org-1' },
    });
  });

  it('leaves an approval alone when an execution claim lands after invalidation read it', async () => {
    const stored = makeApproval();
    const post = { updateMany: vi.fn().mockResolvedValue({ count: 1 }) };
    const publishApproval = {
      // The read sees QUEUED; the claim then commits before the write.
      findMany: vi.fn(async () => {
        const seen = [{ ...stored }];
        stored.status = PublishApprovalStatus.EXECUTING;
        return seen;
      }),
      update: vi.fn(
        async ({
          data,
          where,
        }: {
          data: Record<string, unknown>;
          where: { id: string; status?: string };
        }) => {
          if (where.status && where.status !== stored.status) {
            throw Object.assign(new Error('Record not found'), {
              code: 'P2025',
            });
          }
          Object.assign(stored, data);
          return stored;
        },
      ),
    };
    const prisma = {
      $transaction: vi.fn(async (callback) =>
        callback({ post, publishApproval }),
      ),
      publishApproval,
    };
    const service = new PublishApprovalsService(
      prisma as never,
      {} as AgentArtifactReferenceService,
    );

    await expect(
      service.invalidatePost(
        'org-1',
        'post-1',
        'Canonical publish scope changed.',
        'user-1',
      ),
    ).rejects.toThrow('changed while it was being invalidated');

    expect(stored.status).toBe(PublishApprovalStatus.EXECUTING);
    expect(post.updateMany).not.toHaveBeenCalled();
  });

  it('blocks version drift before claiming execution', async () => {
    const approval = makeApproval({ scopeDigest: scopeDigest() });
    const publishApproval = {
      findFirst: vi.fn().mockResolvedValue(approval),
      findMany: vi.fn().mockResolvedValue([approval]),
      update: vi.fn().mockResolvedValue(approval),
      updateMany: vi.fn(),
    };
    const prisma = {
      $transaction: vi.fn(async (callback) =>
        callback({
          post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
          publishApproval,
        }),
      ),
      credential: {
        findFirst: vi.fn().mockResolvedValue({ id: 'credential-1' }),
      },
      member: { findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }) },
      organization: {
        findFirst: vi.fn().mockResolvedValue({ userId: 'user-1' }),
      },
      post: {
        findFirst: vi
          .fn()
          .mockResolvedValue(makePost({ publishApprovalId: 'approval-1' })),
      },
      publishApproval,
    };
    const artifactReferenceService = {
      assertVersionPinCurrent: vi
        .fn()
        .mockRejectedValue(new Error('Approved content version is stale')),
    };
    const service = new PublishApprovalsService(
      prisma as never,
      artifactReferenceService as unknown as AgentArtifactReferenceService,
    );

    await expect(
      service.claimForExecution({
        approvalId: 'approval-1',
        operationId: 'operation-1',
        organizationId: 'org-1',
        postId: 'post-1',
        versionPinId: 'pin-1',
      }),
    ).rejects.toThrow('Approved content version is stale');

    expect(prisma.publishApproval.updateMany).not.toHaveBeenCalled();
    expect(prisma.publishApproval.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PublishApprovalStatus.INVALIDATED,
        }),
      }),
    );
  });

  it('blocks a disconnected or cross-scope destination before execution', async () => {
    const approval = makeApproval({ scopeDigest: scopeDigest() });
    const publishApproval = {
      findFirst: vi.fn().mockResolvedValue(approval),
      findMany: vi.fn().mockResolvedValue([approval]),
      update: vi.fn().mockResolvedValue(approval),
      updateMany: vi.fn(),
    };
    const prisma = {
      $transaction: vi.fn(async (callback) =>
        callback({
          post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
          publishApproval,
        }),
      ),
      credential: { findFirst: vi.fn().mockResolvedValue(null) },
      member: { findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }) },
      organization: {
        findFirst: vi.fn().mockResolvedValue({ userId: 'user-1' }),
      },
      post: {
        findFirst: vi
          .fn()
          .mockResolvedValue(makePost({ publishApprovalId: 'approval-1' })),
      },
      publishApproval,
    };
    const artifactReferenceService = { assertVersionPinCurrent: vi.fn() };
    const service = new PublishApprovalsService(
      prisma as never,
      artifactReferenceService as unknown as AgentArtifactReferenceService,
    );

    await expect(
      service.claimForExecution({
        approvalId: 'approval-1',
        operationId: 'operation-1',
        organizationId: 'org-1',
        postId: 'post-1',
        versionPinId: 'pin-1',
      }),
    ).rejects.toThrow('Reconnect it');

    expect(
      artifactReferenceService.assertVersionPinCurrent,
    ).not.toHaveBeenCalled();
    expect(publishApproval.updateMany).not.toHaveBeenCalled();
  });

  it('fails closed when the approved destination platform has no credential platform', async () => {
    // `product_hunt` is a valid domain CredentialPlatform but has no Prisma
    // credential enum member, so `toPrismaCredentialPlatform` returns
    // undefined. Spreading the predicate only when the mapper succeeds left
    // the lookup as "any connected credential on this post", approving a
    // destination the approval never covered. The credential query must not
    // run at all.
    const approval = makeApproval({
      destinations: [
        {
          credentialId: 'credential-1',
          platform: CredentialPlatform.PRODUCT_HUNT,
        },
      ],
      scopeDigest: scopeDigest(CredentialPlatform.PRODUCT_HUNT),
    });
    const publishApproval = {
      findFirst: vi.fn().mockResolvedValue(approval),
      findMany: vi.fn().mockResolvedValue([approval]),
      update: vi.fn().mockResolvedValue(approval),
      updateMany: vi.fn(),
    };
    const prisma = {
      $transaction: vi.fn(async (callback) =>
        callback({
          post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
          publishApproval,
        }),
      ),
      credential: {
        findFirst: vi.fn().mockResolvedValue({ id: 'credential-other' }),
      },
      member: { findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }) },
      organization: {
        findFirst: vi.fn().mockResolvedValue({ userId: 'user-1' }),
      },
      post: {
        findFirst: vi.fn().mockResolvedValue(
          makePost({
            platform: CredentialPlatform.PRODUCT_HUNT,
            publishApprovalId: 'approval-1',
          }),
        ),
      },
      publishApproval,
    };
    const artifactReferenceService = { assertVersionPinCurrent: vi.fn() };
    const service = new PublishApprovalsService(
      prisma as never,
      artifactReferenceService as unknown as AgentArtifactReferenceService,
    );

    await expect(
      service.claimForExecution({
        approvalId: 'approval-1',
        operationId: 'operation-1',
        organizationId: 'org-1',
        postId: 'post-1',
        versionPinId: 'pin-1',
      }),
    ).rejects.toThrow('destination is no longer authorized');

    expect(prisma.credential.findFirst).not.toHaveBeenCalled();
    expect(
      artifactReferenceService.assertVersionPinCurrent,
    ).not.toHaveBeenCalled();
    expect(publishApproval.updateMany).not.toHaveBeenCalled();
    expect(publishApproval.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: PublishApprovalStatus.INVALIDATED,
        }),
      }),
    );
  });

  it('blocks the approval on an error-severity media diagnostic before it is created', async () => {
    const post = makePost({ ingredients: [{ id: 'asset-1' }] });
    const publishApproval = {
      create: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn(),
    };
    const prisma = {
      $transaction: vi.fn(),
      post: {
        findFirst: vi.fn().mockResolvedValue(post),
        update: vi.fn().mockResolvedValue(post),
      },
      publishApproval,
    };
    const mediaReadinessGate = {
      evaluatePublishReadiness: vi.fn().mockResolvedValue({
        checkedAt: '2026-09-19T10:00:00.000Z',
        diagnostics: [
          {
            actual: '1200s',
            assetId: 'asset-1',
            code: 'media_duration_above_maximum',
            kind: 'video',
            limit: 'maximum 140s',
            message: 'twitter: Duration 1200s exceeds the maximum of 140s.',
            platform: CredentialPlatform.TWITTER,
            property: 'duration',
            severity: 'error',
          },
        ],
        isBlocked: true,
      }),
    };
    const service = new PublishApprovalsService(
      prisma as never,
      {
        createOrReuseVersionPin: vi.fn().mockResolvedValue({ id: 'pin-1' }),
      } as unknown as AgentArtifactReferenceService,
      { log: vi.fn(), warn: vi.fn() } as never,
      mediaReadinessGate,
    );

    await expect(
      service.createForCurrentPost({
        actorUserId: 'user-1',
        mode: 'scheduled',
        organizationId: 'org-1',
        postId: 'post-1',
      }),
    ).rejects.toThrow('1200s');

    expect(mediaReadinessGate.evaluatePublishReadiness).toHaveBeenCalledWith({
      assetIds: ['asset-1'],
      organizationId: 'org-1',
      platforms: [CredentialPlatform.TWITTER],
    });
    expect(publishApproval.create).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('records warning-severity media diagnostics on the approval provenance', async () => {
    const post = makePost({ ingredients: [{ id: 'asset-1' }] });
    const publishApproval = {
      create: vi.fn().mockImplementation(({ data }) => ({
        ...data,
        createdAt: NOW,
        executedAt: null,
        invalidatedAt: null,
        invalidationReason: null,
        lastError: null,
        updatedAt: NOW,
      })),
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn(),
    };
    const prisma = {
      $transaction: vi.fn(async (callback) =>
        callback({ post: prisma.post, publishApproval }),
      ),
      post: {
        findFirst: vi.fn().mockResolvedValue(post),
        update: vi.fn().mockResolvedValue(post),
      },
      publishApproval,
    };
    const warning = {
      actual: '4:1',
      assetId: 'asset-1',
      code: 'media_aspect_ratio_out_of_tolerance',
      kind: 'image',
      limit: '16:9 (±10%)',
      message: 'twitter: Aspect ratio 4:1 is outside the accepted ratios.',
      platform: CredentialPlatform.TWITTER,
      property: 'aspectRatio',
      severity: 'warning',
    };
    const service = new PublishApprovalsService(
      prisma as never,
      {
        createOrReuseVersionPin: vi.fn().mockResolvedValue({ id: 'pin-1' }),
      } as unknown as AgentArtifactReferenceService,
      { log: vi.fn(), warn: vi.fn() } as never,
      {
        evaluatePublishReadiness: vi.fn().mockResolvedValue({
          checkedAt: '2026-09-19T10:00:00.000Z',
          diagnostics: [warning],
          isBlocked: false,
        }),
      },
    );

    const approval = await service.createForCurrentPost({
      actorUserId: 'user-1',
      mode: 'scheduled',
      organizationId: 'org-1',
      postId: 'post-1',
    });

    expect(approval.provenance).toEqual(
      expect.objectContaining({ mediaReadinessWarnings: [warning] }),
    );
  });

  it("returns this attempt's media warnings when an identical approval is reused", async () => {
    const post = makePost({
      ingredients: [{ id: 'asset-1' }],
      publishApprovalId: 'approval-1',
    });
    const existing = makeApproval({
      provenance: {
        mediaReadinessWarnings: [{ code: 'stale_from_first_approval' }],
        source: 'typed-publish-approval',
      },
      scopeDigest: scopeDigest(),
      status: PublishApprovalStatus.APPROVED,
    });
    const publishApproval = {
      create: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(existing),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn(),
    };
    const prisma = {
      $transaction: vi.fn(),
      post: {
        findFirst: vi.fn().mockResolvedValue(post),
        update: vi.fn().mockResolvedValue(post),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      publishApproval,
    };
    const warning = {
      actual: '4:1',
      assetId: 'asset-1',
      code: 'media_aspect_ratio_out_of_tolerance',
      kind: 'image',
      limit: '16:9 (±10%)',
      message: 'twitter: Aspect ratio 4:1 is outside the accepted ratios.',
      platform: CredentialPlatform.TWITTER,
      property: 'aspectRatio',
      severity: 'warning',
    };
    const service = new PublishApprovalsService(
      prisma as never,
      {
        createOrReuseVersionPin: vi.fn().mockResolvedValue({ id: 'pin-1' }),
      } as unknown as AgentArtifactReferenceService,
      { log: vi.fn(), warn: vi.fn() } as never,
      {
        evaluatePublishReadiness: vi.fn().mockResolvedValue({
          checkedAt: '2026-09-19T10:00:00.000Z',
          diagnostics: [warning],
          isBlocked: false,
        }),
      },
    );

    const approval = await service.createForCurrentPost({
      actorUserId: 'user-1',
      mode: 'scheduled',
      organizationId: 'org-1',
      postId: 'post-1',
    });

    expect(publishApproval.create).not.toHaveBeenCalled();
    expect(approval.provenance.mediaReadinessWarnings).toEqual([warning]);
  });

  it('drops stored media warnings from a reused approval when this attempt is clean', async () => {
    const post = makePost({
      ingredients: [{ id: 'asset-1' }],
      publishApprovalId: 'approval-1',
    });
    const existing = makeApproval({
      provenance: {
        mediaReadinessWarnings: [{ code: 'stale_from_first_approval' }],
        source: 'typed-publish-approval',
      },
      scopeDigest: scopeDigest(),
      status: PublishApprovalStatus.APPROVED,
    });
    const publishApproval = {
      create: vi.fn(),
      findFirst: vi.fn().mockResolvedValue(existing),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      updateMany: vi.fn(),
    };
    const prisma = {
      $transaction: vi.fn(),
      post: {
        findFirst: vi.fn().mockResolvedValue(post),
        update: vi.fn().mockResolvedValue(post),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      publishApproval,
    };
    const service = new PublishApprovalsService(
      prisma as never,
      {
        createOrReuseVersionPin: vi.fn().mockResolvedValue({ id: 'pin-1' }),
      } as unknown as AgentArtifactReferenceService,
      { log: vi.fn(), warn: vi.fn() } as never,
      {
        evaluatePublishReadiness: vi.fn().mockResolvedValue({
          checkedAt: '2026-09-19T10:00:00.000Z',
          diagnostics: [],
          isBlocked: false,
        }),
      },
    );

    const approval = await service.createForCurrentPost({
      actorUserId: 'user-1',
      mode: 'scheduled',
      organizationId: 'org-1',
      postId: 'post-1',
    });

    expect(approval.provenance.mediaReadinessWarnings).toBeUndefined();
  });
});

describe('post owner transaction lease and telemetry', () => {
  it('routes expired lease read, CAS and reread exclusively through the supplied transaction', async () => {
    const expired = makeApproval({
      status: PublishApprovalStatus.EXECUTING,
      updatedAt: new Date(0),
    });
    const publishApproval = {
      findFirst: vi
        .fn()
        .mockResolvedValueOnce(expired)
        .mockResolvedValueOnce(
          makeApproval({ status: PublishApprovalStatus.QUEUED }),
        ),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    };
    const root = {
      publishApproval: { findFirst: vi.fn(), updateMany: vi.fn() },
    };
    const service = new PublishApprovalsService(
      root as never,
      {} as AgentArtifactReferenceService,
    );
    const tx = { publishApproval };
    await service.assertPostMutable('org-1', 'post-1', tx as never);
    expect(publishApproval.findFirst).toHaveBeenCalledTimes(2);
    expect(publishApproval.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: expired.id,
          organizationId: expired.organizationId,
          status: PublishApprovalStatus.EXECUTING,
          updatedAt: expired.updatedAt,
        },
      }),
    );
    expect(root.publishApproval.findFirst).not.toHaveBeenCalled();
    expect(root.publishApproval.updateMany).not.toHaveBeenCalled();
  });
  it('retains expired reset CAS conflict in the outer transaction', async () => {
    const publishApproval = {
      findFirst: vi.fn().mockResolvedValue(
        makeApproval({
          status: PublishApprovalStatus.EXECUTING,
          updatedAt: new Date(0),
        }),
      ),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    const service = new PublishApprovalsService(
      { publishApproval: { findFirst: vi.fn() } } as never,
      {} as AgentArtifactReferenceService,
    );
    await expect(
      service.assertPostMutable('org-1', 'post-1', {
        publishApproval,
      } as never),
    ).rejects.toThrow(/changed before it could be reset/);
    expect(publishApproval.findFirst).toHaveBeenCalledTimes(1);
  });
  it('defers successful invalidation telemetry until the post owner commits', async () => {
    const log = vi.fn(),
      callbacks: (() => void)[] = [];
    const tx = {
      publishApproval: { findMany: vi.fn().mockResolvedValue([]) },
      post: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    const transaction = vi.fn();
    const service = new PublishApprovalsService(
      { $transaction: transaction } as never,
      {} as AgentArtifactReferenceService,
      { log } as never,
    );
    await service.invalidatePost(
      'org-1',
      'post-1',
      'changed',
      undefined,
      tx as never,
      (emit) => callbacks.push(emit),
    );
    expect(log).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
    expect(callbacks).toHaveLength(1);
    callbacks[0]();
    expect(log).toHaveBeenCalledWith(
      'conversation_shell_approval',
      expect.objectContaining({
        action: 'revoke',
        outcome: 'success',
        organizationId: 'org-1',
      }),
    );
  });
});

describe('enhancement failure publish boundary', () => {
  const reason = {
    assetId: 'asset-1',
    code: 'generation:enhancement_failed',
    source: 'generation' as const,
    message:
      'Brand enhancement failed; review and approve in the app before publishing.',
  };
  function setup(origin: ActionOrigin, isEnhancementFailed = true) {
    const post = makePost({
      ingredients: [{ id: 'asset-1' }],
      publishApprovalId: 'approval-1',
    });
    let approval = makeApproval({
      provenance: { origin },
      scopeDigest: scopeDigest(),
    });
    const publishApproval = {
      create: vi
        .fn()
        .mockImplementation(({ data }) => ({ ...makeApproval(), ...data })),
      findFirst: vi.fn().mockResolvedValue(approval),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockImplementation(({ data }) => {
        approval = { ...approval, ...data };
        return { count: 1 };
      }),
    };
    const prisma = {
      post: {
        findFirst: vi.fn().mockResolvedValue(post),
        update: vi.fn().mockResolvedValue(post),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      publishApproval,
      member: { findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }) },
      organization: {
        findFirst: vi.fn().mockResolvedValue({ userId: 'user-1' }),
      },
      credential: {
        findFirst: vi.fn().mockResolvedValue({ id: 'credential-1' }),
      },
    };
    const gate = {
      evaluatePublishReadiness: vi.fn().mockResolvedValue({
        checkedAt: NOW.toISOString(),
        diagnostics: [],
        isBlocked: false,
      }),
      assessPublishMedia: vi.fn().mockResolvedValue({
        isBlocking: isEnhancementFailed,
        isPerceptionPending: false,
        reasons: isEnhancementFailed ? [reason] : [],
        warnings: [],
      }),
    };
    const service = new PublishApprovalsService(
      prisma as never,
      {
        createOrReuseVersionPin: vi.fn().mockResolvedValue({ id: 'pin-1' }),
        assertVersionPinCurrent: vi.fn(),
      } as unknown as AgentArtifactReferenceService,
      undefined,
      gate,
    );
    return { service, prisma, gate };
  }
  const claim = {
    approvalId: 'approval-1',
    operationId: 'operation-1',
    organizationId: 'org-1',
    postId: 'post-1',
    versionPinId: 'pin-1',
  };

  it.each([
    ActionOrigin.WORKFLOW,
    ActionOrigin.MCP,
    ActionOrigin.AGENT,
    ActionOrigin.API,
    ActionOrigin.UNKNOWN,
  ])(
    'refuses unattended approval creation and queued dispatch from %s',
    async (origin) => {
      const { service, prisma, gate } = setup(origin);
      await expect(
        runWithActionOrigin({ origin }, () =>
          service.createForCurrentPost({
            actorUserId: 'user-1',
            mode: 'scheduled',
            organizationId: 'org-1',
            postId: 'post-1',
          }),
        ),
      ).rejects.toThrow('Brand enhancement failed');
      expect(prisma.publishApproval.create).not.toHaveBeenCalled();
      // An old queued approval is checked again, regardless of the worker's current origin.
      await expect(
        runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
          service.claimForExecution(claim),
        ),
      ).rejects.toThrow('Brand enhancement failed');
      expect(prisma.publishApproval.updateMany).not.toHaveBeenCalled();
      expect(gate.assessPublishMedia).toHaveBeenCalledWith({
        assetIds: ['asset-1'],
        organizationId: 'org-1',
        platforms: [],
      });
    },
  );

  it('lets a human approve and dispatch flagged media, retaining the review reason', async () => {
    const { service, prisma } = setup(ActionOrigin.UI);
    prisma.publishApproval.findFirst.mockResolvedValueOnce(null);
    const approval = await runWithActionOrigin(
      { origin: ActionOrigin.UI },
      () =>
        service.createForCurrentPost({
          actorUserId: 'user-1',
          mode: 'scheduled',
          organizationId: 'org-1',
          postId: 'post-1',
          transaction: prisma as never,
        }),
    );
    expect(approval.provenance.mediaAssessmentReasons).toEqual([reason]);
    await expect(service.claimForExecution(claim)).resolves.toMatchObject({
      isAlreadyPublished: false,
    });
  });

  it('leaves successful enhancement publishable through the scheduled workflow claim', async () => {
    const { service } = setup(ActionOrigin.WORKFLOW, false);
    await expect(service.claimForExecution(claim)).resolves.toMatchObject({
      isAlreadyPublished: false,
    });
  });
});
