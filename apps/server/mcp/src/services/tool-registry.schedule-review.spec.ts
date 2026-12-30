import {
  McpApprovalStatus,
  YOUTUBE_APP_ONLY_ERROR_CODE,
  YOUTUBE_APP_ONLY_MESSAGE,
} from '@genfeedai/contracts';
import {
  type IScheduledReleaseBatchPost,
  MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT,
} from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ClientService } from '@mcp/services/client.service';
import {
  type CardApprovalProofs,
  createCardApprovalProofs,
} from '@mcp/services/mcp-card-approval-proof.util';
import { createEndpointRegistries } from '@mcp/services/tool-registry.endpoints.testing';
import type { McpApprovalResource } from '@mcp/shared/interfaces/approval.interface';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import { SCHEDULE_REVIEW_DIGEST_META_KEY } from '@mcp/ui/card-approval-proof';

/**
 * The review card shown before posts are scheduled (#13003): nothing is
 * scheduled until the person approves the exact posts on the card, a reject or
 * a change request schedules nothing, a stale approve is refused, and one
 * approval schedules once however often it is clicked.
 */
const MOCK_TOOLS: Record<
  string,
  {
    mutationPolicy?: 'approval-required' | 'direct';
    name: string;
    requiredRole?: string;
    surfaces: { mcp: boolean };
  }
> = {
  answer_approval: {
    name: 'answer_approval',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  create_scheduled_release: {
    mutationPolicy: 'approval-required',
    name: 'create_scheduled_release',
    surfaces: { mcp: true },
  },
};

vi.mock('@genfeedai/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/actions')>();
  return {
    ...actual,
    getToolByName: vi.fn(
      (name: string) =>
        MOCK_TOOLS[name] ??
        (actual.isMcpCatalogToolName(name)
          ? actual.getToolByName(name)
          : undefined),
    ),
    getToolsForSurface: vi.fn(
      (surface: Parameters<typeof actual.getToolsForSurface>[0]) =>
        surface === 'mcp'
          ? Object.values(MOCK_TOOLS)
          : actual.getToolsForSurface(surface),
    ),
    toMcpTools: vi.fn((tools) => tools),
  };
});

vi.mock('@mcp/guards/mcp-auth.guard', () => ({
  McpAuthGuard: { checkToolRole: vi.fn() },
}));

const TOOL = 'create_scheduled_release';
const PROOF_KEY = 'genfeed/cardApprovalProof';

const linkedinRelease = {
  baseContent: 'Our launch is live.',
  scheduledDate: '2026-12-20T10:00:00.000Z',
  targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
  timezone: 'Europe/Malta',
  title: 'Launch',
};
const videoRelease = {
  baseContent: 'Watch the launch.',
  mediaUrls: ['https://cdn.example/launch.mp4'],
  scheduledDate: '2026-12-20T12:00:00.000Z',
  targets: [{ credentialId: 'credential-2', platform: 'instagram' }],
  timezone: 'Europe/Malta',
  title: 'Launch video',
};

type ReviewResult = {
  _meta?: Record<string, string>;
  content: { text: string }[];
  isError?: boolean;
  structuredContent?: {
    canApproveInCard?: boolean;
    code?: string;
    scheduleReview?: {
      details: { channels: string[]; index: number }[];
      isBatch: boolean;
      policyHolds?: { rule: string }[];
    };
  };
};

/** What Genfeed shows of each release, read from the releases themselves. */
function previewPosts(
  releases: readonly unknown[],
): IScheduledReleaseBatchPost[] {
  return releases.map((release, index) => {
    const value = release as typeof videoRelease;
    return {
      accountHandle: `@account-${index}`,
      accountLabel: null,
      error: null,
      index,
      isRemoved: false,
      media: (value.mediaUrls ?? []).map((url, order) => ({
        kind: 'video',
        order,
        url,
      })),
      platform: value.targets[0].platform,
      releaseId: null,
      scheduledAt: value.scheduledDate,
      text: value.baseContent,
      timezone: value.timezone,
      title: value.title,
    } as IScheduledReleaseBatchPost;
  });
}

function build(cardApprovalProofs?: CardApprovalProofs) {
  const approvals = new Map<string, McpApprovalResource>();
  // Approvals that ran: like the API, an executed approval is no longer the
  // pending call it was, and is returned only to a recent-run lookup.
  const executed = new Set<string>();
  const client = {
    attachApprovalResult: vi.fn(
      async (id: string, result: Record<string, unknown>) => {
        const approval = approvals.get(id);
        if (approval) approvals.set(id, { ...approval, result });
      },
    ),
    claimApprovalExecution: vi.fn(async (id: string) => {
      if (executed.has(id)) return false;
      executed.add(id);
      return true;
    }),
    confirmApproval: vi.fn(
      async (
        id: string,
        decision: 'approve' | 'decline',
        excludedIndexes: readonly number[] = [],
      ) => {
        const approval = approvals.get(id);
        if (!approval) throw new Error('missing approval');
        if (approval.status !== McpApprovalStatus.PENDING) {
          throw new Error('already resolved');
        }
        // Like the API, the posts left out are recorded with the approve.
        const resolved = {
          ...approval,
          ...(excludedIndexes.length > 0 && {
            arguments: {
              ...approval.arguments,
              [MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT]: [...excludedIndexes],
            },
          }),
          status:
            decision === 'approve'
              ? McpApprovalStatus.APPROVED
              : McpApprovalStatus.DECLINED,
        };
        approvals.set(id, resolved);
        return resolved;
      },
    ),
    createApproval: vi.fn(
      async (
        toolName: string,
        args: Record<string, unknown>,
        options: { isRecentRunIncluded?: boolean } = {},
      ) => {
        const sameCall = [...approvals.values()].filter(
          (approval) =>
            JSON.stringify(approval.arguments) === JSON.stringify(args),
        );
        const recentRun = sameCall.find((approval) =>
          executed.has(approval.id),
        );
        if (options.isRecentRunIncluded && recentRun) return recentRun;
        const existing = sameCall.find(
          (approval) =>
            !executed.has(approval.id) &&
            approval.status !== McpApprovalStatus.DECLINED,
        );
        if (existing) return existing;
        const approval: McpApprovalResource = {
          arguments: args,
          id: `apr-${approvals.size + 1}`,
          result: null,
          status: McpApprovalStatus.PENDING,
          toolName,
        };
        approvals.set(approval.id, approval);
        return approval;
      },
    ),
    createScheduledRelease: vi
      .fn()
      .mockResolvedValue({ id: 'release-1', status: 'scheduled' }),
    getApproval: vi.fn(async (id: string) => approvals.get(id) ?? null),
    getScheduledRelease: vi.fn().mockResolvedValue({
      id: 'release-1',
      scheduledDate: '2026-12-20T10:00:00.000Z',
      status: 'scheduled',
    }),
    isApprovalRequired: vi.fn().mockResolvedValue(true),
    runConfirmed: vi.fn(async (work: () => Promise<unknown>) => work()),
    runYoutubeApproved: vi.fn(
      async (_approvalId: string, work: () => Promise<unknown>) => work(),
    ),
    scheduler: {
      createScheduledReleaseBatch: vi.fn().mockResolvedValue({
        created: [{ id: 'release-1' }, { id: 'release-3' }],
        errors: [],
      }),
      previewReleasePolicyHolds: vi
        .fn<(input: unknown) => Promise<unknown[]>>()
        .mockResolvedValue([]),
      previewScheduledReleaseBatch: vi.fn(async (releases: unknown[]) =>
        previewPosts(releases),
      ),
      validateScheduledRelease: vi
        .fn<(release: unknown) => Promise<string | null>>()
        .mockResolvedValue(null),
      validateScheduledReleaseBatch: vi.fn().mockResolvedValue([]),
    },
  };
  const logger = createMockLogger();
  const registry = createEndpointRegistries(
    client as unknown as ClientService,
    logger,
    'admin',
    cardApprovalProofs,
  );
  return { approvals, client, registry };
}

const proofs = () =>
  createCardApprovalProofs('service-key', { userId: 'user-1' }) ?? undefined;

async function schedule(
  registry: ReturnType<typeof build>['registry'],
  args: Record<string, unknown>,
) {
  return (await registry.handleToolCall({
    arguments: args,
    name: TOOL,
  })) as ReviewResult;
}

async function answer(
  registry: ReturnType<typeof build>['registry'],
  card: ReviewResult,
  decision: 'approve' | 'decline' | 'request_changes',
  extra: Record<string, unknown> = {},
) {
  return (await registry.handleToolCall({
    arguments: {
      approvalId: 'apr-1',
      cardProof: card._meta?.[PROOF_KEY],
      decision,
      ...extra,
    },
    name: 'answer_approval',
  })) as ReviewResult;
}

describe('ToolRegistryService — scheduling review card (#13003)', () => {
  it('shows a review card for a post and schedules nothing before approval', async () => {
    const { client, registry } = build(proofs());

    const card = await schedule(registry, { release: linkedinRelease });

    expect(card.structuredContent).toMatchObject({
      canApproveInCard: true,
      code: 'approval_pending',
      scheduleReview: {
        details: [{ channels: ['linkedin'], index: 0 }],
        isBatch: false,
      },
    });
    expect(typeof card._meta?.[PROOF_KEY]).toBe('string');
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
    expect(client.confirmApproval).not.toHaveBeenCalled();
  });

  it.each([undefined, true])(
    'gives a release the API refuses the same answer with confirmed %s',
    async (confirmed) => {
      const { approvals, client, registry } = build();
      const reason = 'instagram requires at least 1 media item';
      client.scheduler.validateScheduledRelease.mockResolvedValue(reason);
      client.createScheduledRelease.mockRejectedValue(
        new McpUpstreamError(reason, { status: 400 }),
      );

      const result = await schedule(registry, {
        ...(confirmed ? { confirmed } : {}),
        release: linkedinRelease,
      });

      expect(result.isError).toBe(true);
      expect(result.structuredContent?.code).not.toBe('confirmation_required');
      expect(JSON.stringify(result.content)).toContain(reason);
      if (!confirmed) expect(approvals.size).toBe(0);
    },
  );

  it('shows the mandatory video review hold on the card and holds the post until approved', async () => {
    const { client, registry } = build(proofs());
    client.scheduler.previewReleasePolicyHolds.mockResolvedValue([
      {
        detail: 'Video is always reviewed by a member before it publishes.',
        index: 0,
        isClearedByConfirmation: true,
        platform: 'instagram',
        rule: 'video_always_reviewed',
      },
    ]);

    const card = await schedule(registry, { release: videoRelease });

    expect(card.structuredContent?.scheduleReview?.policyHolds).toEqual([
      expect.objectContaining({ rule: 'video_always_reviewed' }),
    ]);
    expect(client.createScheduledRelease).not.toHaveBeenCalled();

    const approved = await answer(registry, card, 'approve');

    expect(approved.isError).toBeFalsy();
    // The Approve counts as the person's yes, which clears a review hold.
    expect(client.runConfirmed).toHaveBeenCalledTimes(1);
    expect(client.createScheduledRelease).toHaveBeenCalledTimes(1);
  });

  it('schedules exactly the reviewed post once on Approve, under the approval key', async () => {
    const { client, registry } = build(proofs());
    const card = await schedule(registry, { release: linkedinRelease });

    const approved = await answer(registry, card, 'approve');

    expect(approved.isError).toBeFalsy();
    expect(client.confirmApproval).toHaveBeenCalledWith('apr-1', 'approve', []);
    expect(client.createScheduledRelease).toHaveBeenCalledTimes(1);
    expect(client.createScheduledRelease.mock.calls[0][0]).toMatchObject(
      linkedinRelease,
    );
    expect(
      JSON.stringify(client.createScheduledRelease.mock.calls[0]),
    ).toContain('mcp-release:apr-1');
  });

  it('schedules once when Approve is clicked twice', async () => {
    const { client, registry } = build(proofs());
    const card = await schedule(registry, { release: linkedinRelease });

    await answer(registry, card, 'approve');
    const again = await answer(registry, card, 'approve');

    expect(again.isError).toBeFalsy();
    expect(again.content[0].text).toBe('This action has already run.');
    expect(client.createScheduledRelease).toHaveBeenCalledTimes(1);
  });

  it('schedules once when two Approve clicks race for the run', async () => {
    const { client, registry } = build(proofs());
    const card = await schedule(registry, { release: linkedinRelease });
    client.claimApprovalExecution
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);

    const [first, second] = await Promise.all([
      answer(registry, card, 'approve'),
      answer(registry, card, 'approve'),
    ]);

    expect(client.createScheduledRelease).toHaveBeenCalledTimes(1);
    expect([first, second].every((result) => !result.isError)).toBe(true);
  });

  it.each([
    ['decline', 'Rejected. Nothing was scheduled.'],
    ['request_changes', 'Changes requested'],
  ] as const)('schedules nothing on %s', async (decision, text) => {
    const { client, registry } = build(proofs());
    const card = await schedule(registry, { release: linkedinRelease });

    const result = await answer(registry, card, decision);

    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain(
      decision === 'decline' ? text : 'Nothing was scheduled',
    );
    expect(client.confirmApproval).toHaveBeenCalledWith('apr-1', 'decline', []);
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
  });

  it('refuses a stale Approve when the posts changed after the card was drawn', async () => {
    const { client, registry } = build(proofs());
    const card = await schedule(registry, { release: linkedinRelease });
    client.scheduler.previewScheduledReleaseBatch.mockImplementation(
      async (releases: unknown[]) =>
        previewPosts(releases).map((post) => ({
          ...post,
          text: 'A caption edited after the review.',
        })),
    );

    const result = await answer(registry, card, 'approve');

    expect(result.isError).toBe(true);
    expect(result.structuredContent?.code).toBe('approval_stale');
    expect(client.confirmApproval).not.toHaveBeenCalled();
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
  });

  it('refuses an Approve whose proof was minted for other posts', async () => {
    const { client, registry } = build(proofs());
    await schedule(registry, { release: linkedinRelease });
    const forged = proofs()?.mint('apr-1', 'another-digest');

    const result = (await registry.handleToolCall({
      arguments: {
        approvalId: 'apr-1',
        cardProof: forged,
        decision: 'approve',
      },
      name: 'answer_approval',
    })) as ReviewResult;

    expect(result.structuredContent?.code).toBe('approval_stale');
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
  });

  it('offers no Approve when the posts to review cannot be read', async () => {
    const { client, registry } = build(proofs());
    client.scheduler.previewScheduledReleaseBatch.mockRejectedValue(
      new Error('network down'),
    );

    const card = await schedule(registry, { release: linkedinRelease });

    // An Approve would sign no posts and always fail as stale: the review
    // inbox answers this one instead.
    expect(card.structuredContent?.code).toBe('approval_pending');
    expect(card.structuredContent?.canApproveInCard).toBeUndefined();
    expect(card._meta?.[PROOF_KEY]).toBeUndefined();
  });

  it('tells an expired card apart from a refused one', async () => {
    let now = 1_000_000;
    const clocked = createCardApprovalProofs(
      'service-key',
      { userId: 'user-1' },
      () => now,
    );
    const { client, registry } = build(clocked ?? undefined);
    const card = await schedule(registry, { release: linkedinRelease });
    now += 10 * 60 * 1000 + 1;

    const result = await answer(registry, card, 'approve');

    expect(result.isError).toBe(true);
    expect(result.structuredContent?.code).toBe('approval_card_expired');
    expect(result.content[0].text).toContain('expired');
    expect(client.confirmApproval).not.toHaveBeenCalled();
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
  });

  it('reports an answer it could not read as an error, not as done', async () => {
    const { client, registry } = build(proofs());
    const card = await schedule(registry, { release: linkedinRelease });
    client.getApproval.mockRejectedValueOnce(new Error('network down'));

    const result = await answer(registry, card, 'approve');

    expect(result.isError).toBe(true);
    expect(result.structuredContent?.code).toBe('approval_not_run');
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
  });

  describe('a batch', () => {
    const releases = [linkedinRelease, videoRelease, linkedinRelease];
    const batch = {
      releases: [
        linkedinRelease,
        videoRelease,
        { ...linkedinRelease, title: 'Follow-up' },
      ],
    };

    it('lets each post be reviewed and schedules only the posts kept', async () => {
      const { client, registry } = build(proofs());
      const card = await schedule(registry, batch);
      expect(card.structuredContent?.scheduleReview?.isBatch).toBe(true);
      expect(card.structuredContent?.scheduleReview?.details).toHaveLength(
        releases.length,
      );

      const result = await answer(registry, card, 'approve', {
        excludedIndexes: [1],
      });

      expect(result.isError).toBeFalsy();
      expect(
        client.scheduler.createScheduledReleaseBatch,
      ).toHaveBeenCalledTimes(1);
      expect(
        client.scheduler.createScheduledReleaseBatch.mock.calls[0],
      ).toEqual([batch.releases, 'apr-1', [0, 2]]);
    });

    it('leaves out the posts recorded with the approve when a cut-off run is retried', async () => {
      const { client, registry } = build(proofs());
      client.claimApprovalExecution.mockRejectedValueOnce(
        new Error('connection reset'),
      );
      const card = await schedule(registry, batch);

      await answer(registry, card, 'approve', { excludedIndexes: [1] });
      expect(
        client.scheduler.createScheduledReleaseBatch,
      ).not.toHaveBeenCalled();
      const retry = await answer(registry, card, 'approve');

      expect(retry.isError).toBeFalsy();
      expect(client.confirmApproval).toHaveBeenCalledWith(
        'apr-1',
        'approve',
        [1],
      );
      expect(client.scheduler.createScheduledReleaseBatch.mock.calls).toEqual([
        [batch.releases, 'apr-1', [0, 2]],
      ]);
    });

    it('reports a batch that scheduled nothing as an error, also on a second click', async () => {
      const { client, registry } = build(proofs());
      client.scheduler.createScheduledReleaseBatch.mockResolvedValue({
        created: [],
        errors: [
          { index: 0, message: 'Channel disconnected' },
          { index: 1, message: 'Channel disconnected' },
          { index: 2, message: 'Channel disconnected' },
        ],
      });
      const card = await schedule(registry, batch);

      const result = await answer(registry, card, 'approve');
      const again = await answer(registry, card, 'approve');

      expect(result.isError).toBe(true);
      expect(result.structuredContent?.code).toBe('scheduling_failed');
      expect(result.content[0].text).toContain('Nothing was scheduled');
      expect(again.isError).toBe(true);
      expect(again.structuredContent?.code).toBe('scheduling_failed');
      expect(
        client.scheduler.createScheduledReleaseBatch,
      ).toHaveBeenCalledTimes(1);
    });

    it('refuses an Approve that leaves every post out', async () => {
      const { client, registry } = build(proofs());
      const card = await schedule(registry, batch);

      const result = await answer(registry, card, 'approve', {
        excludedIndexes: [0, 1, 2],
      });

      expect(result.content[0].text).toContain('Nothing was scheduled');
      expect(result.structuredContent?.code).toBe('validation_failed');
      expect(client.confirmApproval).not.toHaveBeenCalled();
      expect(
        client.scheduler.createScheduledReleaseBatch,
      ).not.toHaveBeenCalled();
    });
  });

  it('retires an open card when the person confirms in the conversation, then schedules once', async () => {
    const { approvals, client, registry } = build(proofs());
    await schedule(registry, { release: linkedinRelease });

    await schedule(registry, { confirmed: true, release: linkedinRelease });

    expect(approvals.get('apr-1')?.status).toBe(McpApprovalStatus.DECLINED);
    expect(client.createScheduledRelease).toHaveBeenCalledTimes(1);
  });

  it('reports a card approved first, instead of scheduling again on a later confirmation', async () => {
    const { client, registry } = build(proofs());
    const card = await schedule(registry, { release: linkedinRelease });
    await answer(registry, card, 'approve');

    const result = await schedule(registry, {
      confirmed: true,
      release: linkedinRelease,
    });

    expect(result.content[0].text).toContain('nothing was scheduled again');
    expect(client.createScheduledRelease).toHaveBeenCalledTimes(1);
  });

  it('schedules nothing on a confirmation while the review card cannot be checked', async () => {
    const { client, registry } = build(proofs());
    const card = await schedule(registry, { release: linkedinRelease });
    await answer(registry, card, 'approve');
    client.createApproval.mockRejectedValueOnce(new Error('API down'));

    const result = await schedule(registry, {
      confirmed: true,
      release: linkedinRelease,
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('nothing was scheduled');
    expect(client.createScheduledRelease).toHaveBeenCalledTimes(1);
  });

  it('carries the digest of the reviewed posts for an approval prompt', async () => {
    const { registry } = build(proofs());

    const card = await schedule(registry, { release: linkedinRelease });

    expect(card._meta?.[SCHEDULE_REVIEW_DIGEST_META_KEY]).toEqual(
      expect.any(String),
    );
  });

  it('keeps the in-conversation confirmation for a client without cards', async () => {
    const { client, registry } = build();

    const result = await schedule(registry, { release: linkedinRelease });

    expect(result.structuredContent?.code).toBe('confirmation_required');
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
  });

  it('falls back to the in-conversation confirmation when the card cannot be queued', async () => {
    const { client, registry } = build(proofs());
    client.createApproval.mockRejectedValueOnce(new Error('API down'));

    const result = await schedule(registry, { release: linkedinRelease });

    expect(result.structuredContent?.code).toBe('confirmation_required');
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
  });

  it('still needs the member Approve for YouTube, whatever the conversation says', async () => {
    const { client, registry } = build(proofs());
    const youtube = {
      ...videoRelease,
      targets: [{ credentialId: 'credential-yt', platform: 'youtube' }],
    };

    const result = await schedule(registry, {
      confirmed: true,
      release: youtube,
    });

    expect(result.structuredContent?.code).toBe('approval_pending');
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
    expect(client.runYoutubeApproved).not.toHaveBeenCalled();
  });

  it('keeps naming the held release when an approved call is repeated (#15179)', async () => {
    const { client, registry } = build(proofs());
    client.createScheduledRelease.mockRejectedValue(
      new McpUpstreamError('Held', {
        body: {
          errors: [
            {
              code: 'brand_policy_check_unavailable',
              meta: {
                heldRelease: {
                  brandSlug: 'main',
                  organizationSlug: 'acme',
                  releaseId: 'release-held',
                  targets: [
                    {
                      credentialId: 'credential-1',
                      platform: 'linkedin',
                      reason: 'Too long for the check to read.',
                      targetId: 'post-held',
                    },
                  ],
                },
              },
            },
          ],
        },
        status: 409,
      }),
    );
    const held = [
      { releaseId: 'release-held', targets: [{ targetId: 'post-held' }] },
    ];

    const card = await schedule(registry, { release: linkedinRelease });
    const approved = await answer(registry, card, 'approve');
    expect(approved.structuredContent).toMatchObject({
      code: 'policy_check_unavailable',
      heldReleases: held,
    });

    for (const repeated of [
      await answer(registry, card, 'approve'),
      await schedule(registry, { confirmed: true, release: linkedinRelease }),
    ]) {
      expect(repeated).toMatchObject({
        isError: true,
        structuredContent: { code: 'publishing_held', heldReleases: held },
      });
      expect(JSON.stringify(repeated.content)).not.toContain(
        'nothing was scheduled again',
      );
    }
    expect(client.createScheduledRelease).toHaveBeenCalledTimes(1);
  });

  describe('a brand that requires a person to approve every post', () => {
    const memberHold = {
      detail: 'The Policy requires a person to approve every post.',
      index: 0,
      isClearedByConfirmation: false,
      platform: 'linkedin',
      rule: 'member_approval_required',
    };

    it.each([
      ['with a card', proofs],
      ['without one', () => undefined],
    ])(
      'queues a yes the agent reported and creates no release, for a client %s',
      async (_name, cardProofs) => {
        const { approvals, client, registry } = build(cardProofs());
        client.scheduler.previewReleasePolicyHolds.mockResolvedValue([
          memberHold,
        ]);

        const result = await schedule(registry, {
          confirmed: true,
          release: linkedinRelease,
        });

        expect(result.structuredContent?.code).toBe('approval_pending');
        expect(approvals.get('apr-1')?.status).toBe(McpApprovalStatus.PENDING);
        expect(client.createScheduledRelease).not.toHaveBeenCalled();
      },
    );

    it('tells the person that approving on the card releases the post', async () => {
      const { client, registry } = build(proofs());
      client.scheduler.previewReleasePolicyHolds.mockResolvedValue([
        memberHold,
      ]);

      const card = await schedule(registry, { release: linkedinRelease });

      expect(JSON.stringify(card.content)).toContain(
        'Approving on the card counts as that review',
      );
      const approved = await answer(registry, card, 'approve');
      expect(approved.isError).toBeFalsy();
      expect(client.createScheduledRelease).toHaveBeenCalledTimes(1);
    });

    it('does not queue a create the API refused, since it left a paused release', async () => {
      const { approvals, client, registry } = build();
      client.createScheduledRelease.mockRejectedValue(
        new McpUpstreamError('A person must approve this post', {
          body: { code: 'member_approval_required' },
          status: 409,
        }),
      );

      const result = await schedule(registry, {
        confirmed: true,
        release: linkedinRelease,
      });

      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).toContain('publishing_held');
      expect(JSON.stringify(result)).toContain('Do not create another release');
      expect(approvals.size).toBe(0);
    });
  });
});

describe('ToolRegistryService — YouTube is available only in the Genfeed app', () => {
  const youtubeRelease = {
    ...videoRelease,
    targets: [{ credentialId: 'credential-yt', platform: 'youtube' }],
    title: 'Launch on YouTube',
  };
  const appOnlyRefusal = () =>
    new McpUpstreamError(YOUTUBE_APP_ONLY_MESSAGE, {
      body: {
        code: YOUTUBE_APP_ONLY_ERROR_CODE,
        detail: YOUTUBE_APP_ONLY_MESSAGE,
      },
      status: 403,
    });

  it('refuses a YouTube release clearly, points to the app and queues nothing', async () => {
    const { approvals, client, registry } = build(proofs());
    client.createApproval.mockRejectedValue(appOnlyRefusal());

    const result = await schedule(registry, {
      confirmed: true,
      release: youtubeRelease,
    });

    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: 'unavailable_in_connector',
      message: YOUTUBE_APP_ONLY_MESSAGE,
    });
    expect(JSON.stringify(result.content)).toContain(
      'YouTube is available only in the Genfeed app',
    );
    expect(approvals.size).toBe(0);
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
    expect(client.runYoutubeApproved).not.toHaveBeenCalled();
  });

  it('does not queue a release-id call the API refused for YouTube', async () => {
    const { approvals, client, registry } = build();
    client.createScheduledRelease.mockRejectedValue(appOnlyRefusal());

    const result = await schedule(registry, {
      confirmed: true,
      release: linkedinRelease,
    });

    expect(result.structuredContent?.code).toBe('unavailable_in_connector');
    expect(approvals.size).toBe(0);
  });

  it('keeps the review card and Approve & schedule for every other network in a mixed batch', async () => {
    const { client, registry } = build(proofs());
    client.scheduler.validateScheduledReleaseBatch.mockResolvedValue([
      { index: 1, message: YOUTUBE_APP_ONLY_MESSAGE },
    ]);
    const batch = {
      releases: [linkedinRelease, youtubeRelease, videoRelease],
    };

    const card = await schedule(registry, batch);

    expect(card.structuredContent).toMatchObject({
      canApproveInCard: true,
      code: 'approval_pending',
      invalidReleases: [{ index: 1, message: YOUTUBE_APP_ONLY_MESSAGE }],
      scheduleReview: { isBatch: true },
    });
    expect(
      card.structuredContent?.scheduleReview?.details.flatMap(
        (detail) => detail.channels,
      ),
    ).toEqual(['linkedin', 'instagram']);
    expect(client.createApproval.mock.calls[0][1]).toMatchObject({
      releases: [linkedinRelease, videoRelease],
    });

    const approved = await answer(registry, card, 'approve');

    expect(approved.isError).toBeFalsy();
    expect(client.scheduler.createScheduledReleaseBatch).toHaveBeenCalledTimes(
      1,
    );
    expect(
      client.scheduler.createScheduledReleaseBatch.mock.calls[0][0],
    ).toEqual([linkedinRelease, videoRelease]);
  });

  it('refuses a batch whose only release goes to YouTube, with the app-only reason', async () => {
    const { approvals, client, registry } = build(proofs());
    client.scheduler.validateScheduledReleaseBatch.mockResolvedValue([
      { index: 0, message: YOUTUBE_APP_ONLY_MESSAGE },
    ]);

    const result = await schedule(registry, { releases: [youtubeRelease] });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.structuredContent)).toContain(
      YOUTUBE_APP_ONLY_MESSAGE,
    );
    expect(approvals.size).toBe(0);
    expect(client.scheduler.createScheduledReleaseBatch).not.toHaveBeenCalled();
  });
});
