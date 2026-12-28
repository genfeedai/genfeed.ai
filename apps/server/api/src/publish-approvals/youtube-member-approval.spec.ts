import { PublishApprovalsService } from '@api/collections/publish-approvals/services/publish-approvals.service';
import {
  type AgentArtifactReferenceService,
  runWithActionOrigin,
} from '@api/index';
import {
  assertYoutubeMemberApproval,
  YoutubeMemberApprovalRequiredException,
} from '@api/publish-approvals/youtube-member-approval';
import { createMemberTables } from '@api/shared/testing/member-tables.fixture';
import {
  ActionOrigin,
  CredentialPlatform,
  PublishApprovalPolicyId,
  PublishApprovalStatus,
} from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

// This code waits behind the app-only rule. These tests lift the rule, so the
// member approval stays covered until YouTube opens to outside callers again.
// `youtube-app-only.policy.spec.ts` covers the rule itself.
vi.mock(
  '@api/action-origin/youtube-app-only.policy',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/action-origin/youtube-app-only.policy')
    >()),
    assertPlatformAvailable: vi.fn(),
    assertYoutubeAvailable: vi.fn(),
    isYoutubeHiddenFrom: vi.fn(() => false),
  }),
);

const NOW = new Date('2026-12-09T10:00:00.000Z');

function makePost(platform: CredentialPlatform) {
  return {
    agentContextVersion: 4,
    brandId: 'brand-1',
    credentialId: 'credential-1',
    id: 'post-1',
    ingredients: [],
    isDeleted: false,
    organizationId: 'org-1',
    platform,
    publishApprovalId: null,
    scheduledDate: new Date('2026-12-10T10:00:00.000Z'),
    status: 'scheduled',
    targetExecutionState: 'scheduled',
    timezone: 'UTC',
  };
}

describe('assertYoutubeMemberApproval', () => {
  it('lets a request the member made in the app through', () => {
    expect(() =>
      assertYoutubeMemberApproval('upload', { origin: ActionOrigin.UI }),
    ).not.toThrow();
  });

  it.each([
    ActionOrigin.MCP,
    ActionOrigin.API,
    ActionOrigin.CLI,
    ActionOrigin.AGENT,
    ActionOrigin.WORKFLOW,
    ActionOrigin.UNKNOWN,
  ])('refuses a %s call that carries no member answer', (origin) => {
    expect(() => assertYoutubeMemberApproval('upload', { origin })).toThrow(
      YoutubeMemberApprovalRequiredException,
    );
  });

  it('lets an MCP call through once the member answered Approve on its approval', () => {
    expect(() =>
      assertYoutubeMemberApproval('reply', {
        origin: ActionOrigin.MCP,
        youtubeApprovalId: 'approval-1',
      }),
    ).not.toThrow();
  });

  it.each([ActionOrigin.API, ActionOrigin.AGENT, ActionOrigin.WORKFLOW])(
    'does not take an approval id from a %s call',
    (origin) => {
      expect(() =>
        assertYoutubeMemberApproval('upload', {
          origin,
          youtubeApprovalId: 'approval-1',
        }),
      ).toThrow(YoutubeMemberApprovalRequiredException);
    },
  );

  it('lets the in-app agent through once the member pressed Approve on its card', () => {
    expect(() =>
      assertYoutubeMemberApproval('upload', {
        isMemberConfirmedInThread: true,
        origin: ActionOrigin.AGENT,
      }),
    ).not.toThrow();
  });

  it.each([ActionOrigin.MCP, ActionOrigin.API, ActionOrigin.WORKFLOW])(
    'does not take a thread confirmation from a %s call',
    (origin) => {
      expect(() =>
        assertYoutubeMemberApproval('upload', {
          isMemberConfirmedInThread: true,
          origin,
        }),
      ).toThrow(YoutubeMemberApprovalRequiredException);
    },
  );

  it('names the live chat message a member has to approve', () => {
    expect(() =>
      assertYoutubeMemberApproval('chat', { origin: ActionOrigin.WORKFLOW }),
    ).toThrow('A member must approve this YouTube live chat message');
  });

  it('answers with the code the MCP adapter queues an approval from', () => {
    const error = new YoutubeMemberApprovalRequiredException('edit');
    expect(error.getResponse()).toMatchObject({
      action: 'edit',
      code: 'youtube_member_approval_required',
    });
  });
});

function createService(platform: CredentialPlatform) {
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
  };
  const post = {
    findFirst: vi.fn().mockResolvedValue(makePost(platform)),
    update: vi.fn().mockResolvedValue(makePost(platform)),
  };
  const prisma = {
    ...createMemberTables({
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    }).delegates,
    $transaction: vi.fn(async (callback) =>
      callback({ post, publishApproval }),
    ),
    post,
    publishApproval,
  };
  const service = new PublishApprovalsService(
    prisma as never,
    {
      createOrReuseVersionPin: vi.fn().mockResolvedValue({ id: 'pin-1' }),
    } as unknown as AgentArtifactReferenceService,
    { log: vi.fn() } as never,
  );
  return { publishApproval, service };
}

const approve = (service: PublishApprovalsService) =>
  service.createForCurrentPost({
    actorUserId: 'user-1',
    mode: 'scheduled',
    organizationId: 'org-1',
    postId: 'post-1',
    provenance: { surface: 'test' },
  });

describe('PublishApprovalsService YouTube uploads', () => {
  it.each([
    ActionOrigin.MCP,
    ActionOrigin.API,
    ActionOrigin.AGENT,
    ActionOrigin.WORKFLOW,
    ActionOrigin.UNKNOWN,
  ])(
    'mints no approval for a YouTube upload a %s call asked for',
    async (origin) => {
      const { publishApproval, service } = createService(
        CredentialPlatform.YOUTUBE,
      );

      await expect(
        runWithActionOrigin({ origin }, () => approve(service)),
      ).rejects.toBeInstanceOf(YoutubeMemberApprovalRequiredException);
      expect(publishApproval.create).not.toHaveBeenCalled();
    },
  );

  it('mints the approval for a member who scheduled it in the app', async () => {
    const { publishApproval, service } = createService(
      CredentialPlatform.YOUTUBE,
    );

    await runWithActionOrigin({ origin: ActionOrigin.UI }, () =>
      approve(service),
    );

    expect(publishApproval.create).toHaveBeenCalledOnce();
  });

  it('mints the approval for an MCP call whose card the member approved, and records it', async () => {
    const { publishApproval, service } = createService(
      CredentialPlatform.YOUTUBE,
    );

    await runWithActionOrigin(
      { origin: ActionOrigin.MCP, youtubeApprovalId: 'mcp-approval-1' },
      () => approve(service),
    );

    expect(publishApproval.create.mock.calls[0]?.[0].data.provenance).toEqual(
      expect.objectContaining({
        origin: ActionOrigin.MCP,
        youtubeApprovalId: 'mcp-approval-1',
      }),
    );
  });

  it('does not take the card approval from the caller-supplied provenance', async () => {
    const { publishApproval, service } = createService(
      CredentialPlatform.YOUTUBE,
    );

    await expect(
      runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
        service.createForCurrentPost({
          actorUserId: 'user-1',
          mode: 'scheduled',
          organizationId: 'org-1',
          postId: 'post-1',
          provenance: { youtubeApprovalId: 'forged' },
        }),
      ),
    ).rejects.toBeInstanceOf(YoutubeMemberApprovalRequiredException);
    expect(publishApproval.create).not.toHaveBeenCalled();
  });

  it('leaves other platforms to the existing hold', async () => {
    const { publishApproval, service } = createService(
      CredentialPlatform.TWITTER,
    );

    await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      approve(service),
    );

    expect(publishApproval.create).toHaveBeenCalledOnce();
  });
});

describe('PublishApprovalsService YouTube claim', () => {
  function claimFixture(provenance: Record<string, unknown>) {
    const approval = {
      actorUserId: 'user-1',
      artifactVersionPinId: 'pin-1',
      brandId: 'brand-1',
      contextVersion: 4,
      createdAt: NOW,
      destinations: [
        {
          credentialId: 'credential-1',
          platform: CredentialPlatform.YOUTUBE,
        },
      ],
      executedAt: null,
      id: 'approval-1',
      invalidatedAt: null,
      invalidationReason: null,
      lastError: null,
      operationId: 'operation-1',
      organizationId: 'org-1',
      policy: { id: PublishApprovalPolicyId.VERSION_BOUND_V1, version: 1 },
      postId: 'post-1',
      provenance,
      scheduleIntent: {
        kind: 'scheduled',
        scheduledAt: '2026-12-10T10:00:00.000Z',
        timezone: 'UTC',
      },
      scopeDigest: 'scope-digest',
      status: PublishApprovalStatus.QUEUED,
      statusTransitions: [],
      updatedAt: NOW,
    };
    const publishApproval = {
      findFirst: vi.fn().mockResolvedValue(approval),
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    };
    const service = new PublishApprovalsService(
      {
        credential: {
          findFirst: vi.fn().mockResolvedValue({ id: 'credential-1' }),
        },
        ...createMemberTables({
          brandId: 'brand-1',
          organizationId: 'org-1',
          userId: 'user-1',
        }).delegates,
        post: {
          findFirst: vi
            .fn()
            .mockResolvedValue(makePost(CredentialPlatform.YOUTUBE)),
        },
        publishApproval,
      } as never,
      {
        assertVersionPinCurrent: vi.fn(),
      } as unknown as AgentArtifactReferenceService,
    );
    return { publishApproval, service };
  }
  const claim = (service: PublishApprovalsService) =>
    service.claimForExecution({
      approvalId: 'approval-1',
      operationId: 'operation-1',
      organizationId: 'org-1',
      postId: 'post-1',
      versionPinId: 'pin-1',
    });

  it.each([
    ['an MCP approval with no member answer', { origin: 'mcp' }],
    ['an API approval', { origin: 'api' }],
    ['a workflow approval', { origin: 'workflow' }],
    [
      'an approval that carries an id but is not MCP',
      {
        origin: 'api',
        youtubeApprovalId: 'x',
      },
    ],
  ])('never claims the lease for %s', async (_label, provenance) => {
    const { publishApproval, service } = claimFixture(provenance);

    await expect(claim(service)).rejects.toBeInstanceOf(
      YoutubeMemberApprovalRequiredException,
    );
    expect(publishApproval.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['a member approval in the app', { origin: 'ui' }],
    [
      'an MCP approval the member answered on the card',
      { origin: 'mcp', youtubeApprovalId: 'mcp-approval-1' },
    ],
  ])('lets %s past the YouTube check', async (_label, provenance) => {
    const { service } = claimFixture(provenance);

    const error = await claim(service).catch((caught: unknown) => caught);

    expect(error).not.toBeInstanceOf(YoutubeMemberApprovalRequiredException);
  });
});
