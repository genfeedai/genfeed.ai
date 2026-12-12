import { McpApprovalStatus } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { ClientService } from '@mcp/services/client.service';
import {
  type CardApprovalProofs,
  createCardApprovalProofs,
} from '@mcp/services/mcp-card-approval-proof.util';
import { createEndpointRegistries } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import type { McpApprovalResource } from '@mcp/shared/interfaces/approval.interface';
import type { McpCardView } from '@mcp/shared/interfaces/mcp-app.interface';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import {
  readReleaseReviewReplay,
  releaseReviewCall,
} from '@mcp/ui/card-release-review';

/**
 * Covers the write-action approval queue: mutating tools persist a pending
 * approval instead of executing, and `resolve_approval` declines or executes the
 * deferred action. The auth guard is mocked here (role enforcement is covered in
 * tool-registry.role.integration.spec.ts); these tests focus on the queue flow.
 */
const MOCK_TOOLS: Record<
  string,
  {
    mutationPolicy?: 'approval-required' | 'direct';
    creditCost?: number;
    name: string;
    requiredRole?: string;
    surfaces: { mcp: boolean };
  }
> = {
  create_brand_from_url: {
    creditCost: 1,
    mutationPolicy: 'direct',
    name: 'create_brand_from_url',
    requiredRole: 'admin',
    surfaces: { mcp: true },
  },
  create_ad_remix_workflow: {
    mutationPolicy: 'approval-required',
    name: 'create_ad_remix_workflow',
    surfaces: { mcp: true },
  },
  create_instagram_remix_workflow: {
    mutationPolicy: 'approval-required',
    name: 'create_instagram_remix_workflow',
    surfaces: { mcp: true },
  },
  import_source_post: {
    mutationPolicy: 'approval-required',
    name: 'import_source_post',
    surfaces: { mcp: true },
  },
  start_remix_generation: {
    mutationPolicy: 'approval-required',
    name: 'start_remix_generation',
    surfaces: { mcp: true },
  },
  control_remix_generation: {
    mutationPolicy: 'approval-required',
    name: 'control_remix_generation',
    surfaces: { mcp: true },
  },
  create_post: {
    creditCost: 1,
    mutationPolicy: 'approval-required',
    name: 'create_post',
    surfaces: { mcp: true },
  },
  generate_turbo_content: {
    mutationPolicy: 'approval-required',
    name: 'generate_turbo_content',
    surfaces: { mcp: true },
  },
  create_scheduled_release: {
    mutationPolicy: 'approval-required',
    name: 'create_scheduled_release',
    surfaces: { mcp: true },
  },
  control_scheduled_release: {
    mutationPolicy: 'approval-required',
    name: 'control_scheduled_release',
    surfaces: { mcp: true },
  },
  repurpose_post: {
    creditCost: 1,
    mutationPolicy: 'direct',
    name: 'repurpose_post',
    surfaces: { mcp: true },
  },
  get_job_status: {
    name: 'get_job_status',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  resolve_approval: {
    name: 'resolve_approval',
    requiredRole: 'admin',
    surfaces: { mcp: true },
  },
  answer_approval: {
    name: 'answer_approval',
    requiredRole: 'user',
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

function build(cardApprovalProofs?: CardApprovalProofs) {
  const client = {
    importSourcePost: vi.fn().mockResolvedValue({ post: { id: 'source-1' } }),
    startRemixGeneration: vi
      .fn()
      .mockResolvedValue({ id: 'run-1', revision: 2 }),
    controlRemixGeneration: vi
      .fn()
      .mockResolvedValue({ id: 'run-1', revision: 2 }),
    attachApprovalResult: vi
      .fn()
      .mockResolvedValue({ id: 'apr-1', status: 'APPROVED' }),
    claimApprovalExecution: vi.fn().mockResolvedValue(true),
    isApprovalRequired: vi.fn().mockResolvedValue(true),
    runConfirmed: vi.fn(async (work: () => Promise<unknown>) => work()),
    runYoutubeApproved: vi.fn(
      async (_approvalId: string, work: () => Promise<unknown>) => work(),
    ),
    createApproval: vi.fn().mockResolvedValue({
      id: 'apr-1',
      status: 'PENDING',
      toolName: 'generate_turbo_content',
    }),
    executeAgentTool: vi
      .fn()
      .mockResolvedValue({ data: { id: 'post-1' }, success: true }),
    createScheduledRelease: vi
      .fn()
      .mockResolvedValue({ id: 'release-1', status: 'scheduled' }),
    controlScheduledRelease: vi
      .fn()
      .mockResolvedValue({ id: 'release-1', status: 'scheduled' }),
    scheduler: {
      createScheduledReleaseBatch: vi.fn(
        async (releases: unknown[], _key: string) => ({
          created: releases.map((_, index) => ({
            id: `release-${index + 1}`,
            index,
          })),
          failed: [],
        }),
      ),
      previewReleasePolicyHolds: vi
        .fn<(input: unknown) => Promise<unknown[]>>()
        .mockResolvedValue([]),
      // One post per channel, as the scheduler would publish it.
      validateScheduledReleaseBatch: vi.fn(async () => []),
      previewScheduledReleaseBatch: vi.fn(
        async (releases: readonly unknown[]) =>
          releases.map((value, index) => {
            const release = value as {
              baseContent?: string;
              scheduledDate?: string;
              targets?: { platform?: string }[];
              timezone?: string;
              title?: string;
            };
            return {
              accountHandle: 'genfeed',
              accountLabel: 'Genfeed',
              error: null,
              index,
              isRemoved: false,
              media: [],
              platform: release.targets?.[0]?.platform ?? 'linkedin',
              releaseId: null,
              scheduledAt: release.scheduledDate ?? null,
              text: release.baseContent ?? '',
              timezone: release.timezone ?? null,
              title: release.title ?? '',
            };
          }),
      ),
    },
    // resolve_approval only redeems an approval a reviewer already approved in
    // the review inbox, so by default the approval reads back APPROVED.
    getApproval: vi
      .fn<() => Promise<McpApprovalResource | null>>()
      .mockResolvedValue({
        arguments: { content: 'hello' },
        id: 'apr-1',
        status: McpApprovalStatus.APPROVED,
        toolName: 'generate_turbo_content',
      }),
    resolveApproval: vi
      .fn<() => Promise<McpApprovalResource>>()
      .mockResolvedValue({
        arguments: { content: 'hello' },
        id: 'apr-1',
        status: McpApprovalStatus.APPROVED,
        toolName: 'generate_turbo_content',
      }),
    getJobStatus: vi
      .fn()
      .mockResolvedValue({ progress: 100, status: 'completed' }),
    confirmApproval: vi.fn<() => Promise<McpApprovalResource>>(),
  };
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const registry = createEndpointRegistries(
    client as unknown as ClientService,
    logger as unknown as LoggerService,
    'admin',
    cardApprovalProofs,
  );
  return { client, registry };
}

describe('ToolRegistryService — approval queue', () => {
  it('runs repurposing without an approval, whatever the mode', async () => {
    const { client, registry } = build();
    const args = { postId: 'post-1', platform: 'linkedin', mode: 'agent' };
    await registry.handleToolCall({ name: 'repurpose_post', arguments: args });
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.executeAgentTool).toHaveBeenCalledWith(
      'repurpose_post',
      args,
      undefined,
    );
  });

  it('creates a brand from a URL without an approval', async () => {
    const { client, registry } = build();
    const args = {
      url: 'https://example.com',
      label: 'Example',
      approve: false,
    };
    await registry.handleToolCall({
      name: 'onboard_brand',
      arguments: {
        ...args,
        action: 'create_from_url',
        brandId: 'unrelated-brand',
        goals: ['do not forward'],
      },
    });
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.executeAgentTool).toHaveBeenCalledOnce();
    expect(client.executeAgentTool.mock.calls[0]?.slice(0, 2)).toEqual([
      'create_brand_from_url',
      args,
    ]);
  });

  it('still redeems a brand creation queued before approvals narrowed', async () => {
    const { client, registry } = build();
    const args = { url: 'https://example.com', label: 'Example' };
    client.getApproval.mockResolvedValue({
      arguments: args,
      id: 'apr-1',
      status: McpApprovalStatus.APPROVED,
      toolName: 'create_brand_from_url',
    });
    await registry.handleToolCall({
      name: 'resolve_approval',
      arguments: { approvalId: 'apr-1', decision: 'approve' },
    });
    expect(client.executeAgentTool).toHaveBeenCalledExactlyOnceWith(
      'create_brand_from_url',
      args,
      { approvedApprovalId: 'apr-1' },
    );
  });

  it.each([
    [
      'start_remix_generation',
      'startRemixGeneration',
      { runId: 'run-1', expectedRevision: 2, quoteId: 'quote-1' },
    ],
    [
      'control_remix_generation',
      'controlRemixGeneration',
      { runId: 'run-1', expectedRevision: 2, action: 'cancel' },
    ],
  ] as const)(
    'requires approval and preserves exact %s arguments during execution',
    async (name, method, args) => {
      const { client, registry } = build();
      await registry.handleToolCall({ name, arguments: args });
      expect(client.createApproval).toHaveBeenCalledWith(name, args);
      expect(client[method]).not.toHaveBeenCalled();
      client.getApproval.mockResolvedValue({
        id: 'apr-1',
        status: 'APPROVED',
        toolName: name,
        arguments: args,
      } as never);
      await registry.handleToolCall({
        name: 'resolve_approval',
        arguments: { approvalId: 'apr-1', decision: 'approve' },
      });
      expect(client[method]).toHaveBeenCalledExactlyOnceWith(args);
      expect(client.attachApprovalResult).toHaveBeenCalled();
    },
  );

  it('declining a paid remix quote does not dispatch it', async () => {
    const { client, registry } = build();
    client.getApproval.mockResolvedValue({
      id: 'apr-1',
      status: 'DECLINED',
      toolName: 'start_remix_generation',
      arguments: { runId: 'run-1', expectedRevision: 2, quoteId: 'quote-1' },
    } as never);
    await registry.handleToolCall({
      name: 'resolve_approval',
      arguments: { approvalId: 'apr-1', decision: 'decline' },
    });
    expect(client.startRemixGeneration).not.toHaveBeenCalled();
  });

  it('executes an MCP post draft without queueing paid consent', async () => {
    const { client, registry } = build();
    const args = { content: 'A draft' };
    await registry.handleToolCall({ name: 'create_post', arguments: args });
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.executeAgentTool).toHaveBeenCalledWith(
      'create_post',
      args,
      undefined,
    );
  });

  it('queues a pending approval for a write tool instead of executing it', async () => {
    const { client, registry } = build();

    const result = (await registry.handleToolCall({
      arguments: { brandId: 'brand-1', text: 'hello' },
      name: 'generate_turbo_content',
    })) as { isError?: boolean; content: { text: string }[] };

    expect(client.createApproval).toHaveBeenCalledWith(
      'generate_turbo_content',
      {
        brandId: 'brand-1',
        text: 'hello',
      },
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('requires approval');
    expect(result).toMatchObject({
      structuredContent: { approvalId: 'apr-1', code: 'approval_pending' },
    });
    expect(result.content[0].text).not.toContain('apr-1');
    // The link opens this exact approval in the review inbox.
    expect(result).toMatchObject({
      structuredContent: {
        nextStepUrl: expect.stringContaining(
          '/publishing/approvals?approval=mcp_approval%3Aapr-1',
        ),
      },
    });
  });

  it('runs Instagram remix creation without an approval', async () => {
    const { client, registry } = build();

    await registry.handleToolCall({
      arguments: { shortcode: 'abc123', username: 'peer' },
      name: 'create_instagram_remix_workflow',
    });

    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.executeAgentTool).toHaveBeenCalledOnce();
  });

  it.each([
    { status: 'scheduled' },
    { scheduledDate: '2026-10-11T12:00:00Z' },
    {
      targets: [
        {
          credentialId: 'credential-1',
          platform: 'linkedin',
          scheduledDate: '2026-10-11T12:00:00Z',
        },
      ],
    },
    { status: 'unknown' },
  ])(
    'asks for confirmation instead of dispatching a release with %j',
    async (effects) => {
      const { client, registry } = build();

      await registry.handleToolCall({
        arguments: {
          release: {
            baseContent: 'Hello',
            targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
            timezone: 'Europe/Malta',
            title: 'Launch',
            ...effects,
          },
        },
        name: 'create_scheduled_release',
      });

      expect(client.createApproval).not.toHaveBeenCalled();
      expect(client.createScheduledRelease).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, 'draft'])(
    'creates a release draft with status %s without an approval',
    async (status) => {
      const { client, registry } = build();
      const release = {
        baseContent: 'Hello',
        targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
        timezone: 'Europe/Malta',
        title: 'Launch',
        ...(status ? { status } : {}),
      };
      await registry.handleToolCall({
        name: 'create_scheduled_release',
        arguments: { release },
      });
      expect(client.createApproval).not.toHaveBeenCalled();
      expect(client.createScheduledRelease.mock.calls).toEqual([
        [release, expect.stringMatching(/^mcp-release:content:[0-9a-f]{64}$/)],
      ]);
    },
  );

  it('asks the agent to confirm a scheduled release and queues nothing on the web', async () => {
    const { client, registry } = build();
    client.isApprovalRequired.mockResolvedValue(true);
    const extra = {};

    const result = (await registry.handleToolCall({
      arguments: {
        release: {
          baseContent: 'Hello',
          scheduledDate: '2026-12-01T10:00:00.000Z',
          targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
          timezone: 'Europe/Malta',
          title: 'Launch',
        },
        ...extra,
      },
      name: 'create_scheduled_release',
    })) as { structuredContent?: { code?: string } };

    expect(result.structuredContent?.code).toBe('confirmation_required');
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.createScheduledRelease).not.toHaveBeenCalled();
  });

  describe('the brand Policy hold, stated before the person confirms', () => {
    const release = {
      baseContent: 'Hello',
      scheduledDate: '2026-12-01T10:00:00.000Z',
      targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
      timezone: 'Europe/Malta',
      title: 'Launch',
    };
    const reviewHold = {
      detail: 'Video is always reviewed by a member before it publishes.',
      index: 0,
      isClearedByConfirmation: true,
      platform: 'linkedin',
      rule: 'video_always_reviewed',
    };
    const hardHold = {
      detail: 'Contains the banned phrase "guaranteed".',
      index: 0,
      isClearedByConfirmation: false,
      platform: 'linkedin',
      rule: 'banned_phrase',
    };

    it('names a review hold, and that the yes clears it, on the first call', async () => {
      const { client, registry } = build();
      client.scheduler.previewReleasePolicyHolds.mockResolvedValue([
        reviewHold,
      ]);

      const result = (await registry.handleToolCall({
        arguments: { release },
        name: 'create_scheduled_release',
      })) as {
        content: { text: string }[];
        structuredContent?: { code?: string; policyHolds?: unknown[] };
      };

      expect(client.scheduler.previewReleasePolicyHolds).toHaveBeenCalledWith({
        releases: [release],
      });
      expect(result.structuredContent?.code).toBe('confirmation_required');
      expect(result.structuredContent?.policyHolds).toEqual([reviewHold]);
      const text = result.content[0].text;
      expect(text).toContain(
        '"Launch" on linkedin: Video is always reviewed by a member before it publishes.',
      );
      expect(text).toContain('counts as that review');
      expect(text).not.toContain('keep this held');
      expect(client.createScheduledRelease).not.toHaveBeenCalled();
    });

    it('says a hard rule keeps the post held even after the person confirms', async () => {
      const { client, registry } = build();
      client.scheduler.previewReleasePolicyHolds.mockResolvedValue([
        reviewHold,
        hardHold,
      ]);

      const result = (await registry.handleToolCall({
        arguments: { release },
        name: 'create_scheduled_release',
      })) as { content: { text: string }[] };

      const text = result.content[0].text;
      expect(text).toContain('Contains the banned phrase "guaranteed".');
      expect(text).toContain('keep this held even after they confirm');
      // The review hold is listed apart, before the hard one.
      expect(text.indexOf('Video is always reviewed')).toBeLessThan(
        text.indexOf('banned phrase'),
      );
    });

    it('adds nothing to the message when no rule would hold the post', async () => {
      const { registry } = build();

      const result = (await registry.handleToolCall({
        arguments: { release },
        name: 'create_scheduled_release',
      })) as {
        content: { text: string }[];
        structuredContent?: Record<string, unknown>;
      };

      expect(result.content[0].text).not.toContain('brand Policy');
      expect(result.structuredContent).not.toHaveProperty('policyHolds');
      expect(result.structuredContent).not.toHaveProperty(
        'isPolicyCheckUnavailable',
      );
    });

    it('tells the agent when the Policy could not be checked, instead of saying nothing', async () => {
      const { client, registry } = build();
      client.scheduler.previewReleasePolicyHolds.mockRejectedValue(
        new Error('policy preview is down'),
      );

      const result = (await registry.handleToolCall({
        arguments: { release },
        name: 'create_scheduled_release',
      })) as {
        content: { text: string }[];
        structuredContent?: { code?: string; isPolicyCheckUnavailable?: true };
      };

      expect(result.structuredContent?.code).toBe('confirmation_required');
      expect(result.structuredContent?.isPolicyCheckUnavailable).toBe(true);
      expect(result.content[0].text).toContain(
        'could not be checked just now, so this may still be held',
      );
    });

    it('previews publish-now of an existing release with its action', async () => {
      const { client, registry } = build();
      client.scheduler.previewReleasePolicyHolds.mockResolvedValue([
        { ...reviewHold, index: undefined },
      ]);

      const result = (await registry.handleToolCall({
        arguments: { action: 'publish-now', releaseId: 'release-9' },
        name: 'control_scheduled_release',
      })) as { content: { text: string }[] };

      expect(client.scheduler.previewReleasePolicyHolds).toHaveBeenCalledWith({
        action: 'publish-now',
        releaseId: 'release-9',
      });
      expect(result.content[0].text).toContain(
        '- linkedin: Video is always reviewed',
      );
      expect(client.controlScheduledRelease).not.toHaveBeenCalled();
    });

    it('asks for confirmation of a resume instead of failing on the preview context', async () => {
      const { client, registry } = build();

      const result = (await registry.handleToolCall({
        arguments: { action: 'resume', releaseId: 'release-7' },
        name: 'control_scheduled_release',
      })) as { structuredContent?: { code?: string } };

      expect(result.structuredContent?.code).toBe('confirmation_required');
      expect(client.scheduler.previewReleasePolicyHolds).toHaveBeenCalledWith({
        action: 'resume',
        releaseId: 'release-7',
      });
      expect(client.controlScheduledRelease).not.toHaveBeenCalled();
    });

    it('does not preview a call that publishes nothing, or one already confirmed', async () => {
      const { client, registry } = build();

      await registry.handleToolCall({
        arguments: { action: 'pause', releaseId: 'release-9' },
        name: 'control_scheduled_release',
      });
      await registry.handleToolCall({
        arguments: { confirmed: true, release },
        name: 'create_scheduled_release',
      });

      expect(client.scheduler.previewReleasePolicyHolds).not.toHaveBeenCalled();
      expect(client.createScheduledRelease).toHaveBeenCalledOnce();
    });
  });

  describe('the release review card (#13003)', () => {
    const release = {
      baseContent: 'Hello',
      scheduledDate: '2026-12-01T10:00:00.000Z',
      targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
      timezone: 'Europe/Malta',
      title: 'Launch',
    };
    const videoHold = {
      detail: 'Video is always reviewed by a member before it publishes.',
      index: 0,
      isClearedByConfirmation: true,
      platform: 'linkedin',
      rule: 'video_always_reviewed',
    };
    type ReviewResult = {
      _meta?: Record<string, unknown>;
      content: { text: string }[];
      isError?: boolean;
      structuredContent?: {
        code?: string;
        genfeedCards?: McpCardView;
      };
    };

    async function call(
      registry: ReturnType<typeof build>['registry'],
      args: Record<string, unknown>,
      name = 'create_scheduled_release',
    ) {
      return (await registry.handleToolCall({
        arguments: args,
        name,
      })) as ReviewResult;
    }

    /** The call the card's Approve & schedule makes for these releases. */
    function approval(result: ReviewResult, indexes = [0]) {
      const replay = readReleaseReviewReplay(result._meta);
      if (!replay) throw new Error('The result carries no review to approve');
      return releaseReviewCall(replay, indexes);
    }

    function summary(result: ReviewResult) {
      return result.structuredContent?.genfeedCards?.cards.find(
        (card) => card.id === 'review:summary',
      );
    }

    it('shows a post in full on a card and schedules nothing before the person approves', async () => {
      const { client, registry } = build();

      const result = await call(registry, { release });

      expect(result.structuredContent?.code).toBe('confirmation_required');
      const cards = result.structuredContent?.genfeedCards?.cards ?? [];
      expect(cards[0]).toMatchObject({
        description: 'Hello',
        platform: 'linkedin',
        releaseIndex: 0,
        status: 'review_pending',
      });
      expect(cards[0].facts).toEqual(
        expect.arrayContaining([
          { label: 'Account', value: 'Genfeed @genfeed' },
          expect.objectContaining({
            label: 'Goes out',
            value: expect.stringContaining('(Europe/Malta)'),
          }),
        ]),
      );
      expect(summary(result)).toMatchObject({
        description: 'Nothing is scheduled until you approve.',
        status: 'review_pending',
      });
      expect(summary(result)?.actions?.map((action) => action.label)).toEqual([
        'Approve & schedule',
        'Request changes',
        'Reject',
      ]);
      expect(result.content[0].text).toContain(
        'do not repeat this call: the card schedules what they approved, once',
      );
      expect(client.createScheduledRelease).not.toHaveBeenCalled();
      expect(
        client.scheduler.createScheduledReleaseBatch,
      ).not.toHaveBeenCalled();
      expect(client.createApproval).not.toHaveBeenCalled();
    });

    it('states the mandatory video review on the post, which approving on the card counts as', async () => {
      const { client, registry } = build();
      client.scheduler.previewReleasePolicyHolds.mockResolvedValue([videoHold]);

      const result = await call(registry, { release });

      expect(result.structuredContent?.genfeedCards?.cards[0].issues).toEqual([
        {
          message:
            'Video is always reviewed by a member before it publishes. Approving here counts as that review.',
          severity: 'warning',
        },
      ]);
      expect(client.createScheduledRelease).not.toHaveBeenCalled();
    });

    it('schedules exactly the reviewed post, once, when the person approves on the card', async () => {
      const { client, registry } = build();
      const reviewed = await call(registry, { release });

      const answer = await registry.handleToolCall(approval(reviewed));

      expect(answer).not.toHaveProperty('isError', true);
      expect(client.createScheduledRelease.mock.calls).toEqual([
        [release, expect.stringMatching(/^mcp-release:content:[0-9a-f]{64}$/)],
      ]);
      expect(client.createApproval).not.toHaveBeenCalled();
    });

    it('keys a repeated approval on the same content, so a second click makes no second post', async () => {
      const { client, registry } = build();
      const reviewed = await call(registry, { release });

      await registry.handleToolCall(approval(reviewed));
      await registry.handleToolCall(approval(reviewed));

      const [first, second] = client.createScheduledRelease.mock.calls;
      expect(second?.[1]).toBe(first?.[1]);
    });

    it('refuses an approval when what the card showed changed, and shows the card again', async () => {
      const { client, registry } = build();
      const reviewed = await call(registry, { release });
      // A Policy rule now holds the post: the person never saw that.
      client.scheduler.previewReleasePolicyHolds.mockResolvedValue([
        { ...videoHold, isClearedByConfirmation: false, rule: 'banned_phrase' },
      ]);

      const answer = (await registry.handleToolCall(
        approval(reviewed),
      )) as ReviewResult;

      expect(answer.structuredContent?.code).toBe('confirmation_required');
      expect(answer.content[0].text).toContain(
        'changed before it ran, so nothing was scheduled',
      );
      expect(summary(answer)?.issues?.[0]?.message).toContain(
        'Something changed since you reviewed it',
      );
      expect(client.createScheduledRelease).not.toHaveBeenCalled();
    });

    it('never runs an approval on content other than what was reviewed', async () => {
      const { client, registry } = build();
      const reviewed = await call(registry, { release });
      const tampered = approval(reviewed);
      const input = tampered.arguments as { release: typeof release };
      input.release = { ...input.release, baseContent: 'Something else' };

      await registry.handleToolCall(tampered);
      await registry.handleToolCall({
        arguments: { confirmed: true, release, reviewDigests: 'not-a-list' },
        name: 'create_scheduled_release',
      });

      expect(client.createScheduledRelease).not.toHaveBeenCalled();
    });

    it('lets each post of a batch be answered on its own, and schedules only the approved ones', async () => {
      const { client, registry } = build();
      const releases = ['One', 'Two', 'Three'].map((title) => ({
        ...release,
        baseContent: `${title} body`,
        title,
      }));
      const reviewed = await call(registry, { releases });

      const cards = reviewed.structuredContent?.genfeedCards?.cards ?? [];
      expect(
        cards
          .filter((card) => card.releaseIndex !== undefined)
          .map((card) => card.actions?.map((action) => action.label)),
      ).toEqual([
        ['Approve & schedule', 'Request changes', 'Reject'],
        ['Approve & schedule', 'Request changes', 'Reject'],
        ['Approve & schedule', 'Request changes', 'Reject'],
      ]);
      expect(summary(reviewed)?.actions?.[0]?.label).toBe(
        'Approve & schedule all 3',
      );

      await registry.handleToolCall(approval(reviewed, [0, 2]));
      await registry.handleToolCall(approval(reviewed, [1]));

      expect(
        client.scheduler.createScheduledReleaseBatch,
      ).toHaveBeenCalledOnce();
      expect(
        client.scheduler.createScheduledReleaseBatch.mock.calls[0]?.[0],
      ).toEqual([releases[0], releases[2]]);
      expect(
        client.createScheduledRelease.mock.calls.map(([sent]) => sent),
      ).toEqual([releases[1]]);
    });

    it('offers no approve on the card when the posts could not be shown, and leaves the chat confirmation', async () => {
      const { client, registry } = build();
      client.scheduler.previewScheduledReleaseBatch.mockRejectedValue(
        new Error('preview is down'),
      );

      const result = await call(registry, { release });

      expect(result._meta).toBeUndefined();
      expect(summary(result)?.actions?.map((action) => action.label)).toEqual([
        'Request changes',
        'Reject',
      ]);
      await registry.handleToolCall({
        arguments: { confirmed: true, release },
        name: 'create_scheduled_release',
      });
      expect(client.createScheduledRelease).toHaveBeenCalledOnce();
    });
  });

  it('schedules a release once the agent passes confirmed, with no approval row', async () => {
    const { client, registry } = build();
    client.isApprovalRequired.mockResolvedValue(true);
    const extra = { confirmed: true };

    await registry.handleToolCall({
      arguments: {
        release: {
          baseContent: 'Hello',
          scheduledDate: '2026-12-01T10:00:00.000Z',
          targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
          timezone: 'Europe/Malta',
          title: 'Launch',
        },
        ...extra,
      },
      name: 'create_scheduled_release',
    });

    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.createScheduledRelease).toHaveBeenCalledOnce();
    expect(client.createScheduledRelease.mock.calls[0][0]).not.toHaveProperty(
      'confirmed',
    );
  });

  it('sends a confirmed release inside the confirmation scope, and a draft outside it', async () => {
    const { client, registry } = build();
    const release = {
      baseContent: 'Hello',
      targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
      timezone: 'Europe/Malta',
      title: 'Launch',
    };
    let isConfirmedScope = false;
    const seen: boolean[] = [];
    client.runConfirmed.mockImplementation(
      async (work: () => Promise<unknown>) => {
        isConfirmedScope = true;
        try {
          return await work();
        } finally {
          isConfirmedScope = false;
        }
      },
    );
    client.createScheduledRelease.mockImplementation(async () => {
      seen.push(isConfirmedScope);
      return {};
    });

    await registry.handleToolCall({
      arguments: {
        confirmed: true,
        release: { ...release, scheduledDate: '2026-12-01T10:00:00.000Z' },
      },
      name: 'create_scheduled_release',
    });
    await registry.handleToolCall({
      arguments: { release },
      name: 'create_scheduled_release',
    });

    expect(seen).toEqual([true, false]);
  });

  describe('YouTube needs the member to answer Approve (YouTube API policy III.I.15)', () => {
    const youtubeRelease = {
      baseContent: 'Hello',
      scheduledDate: '2026-12-01T10:00:00.000Z',
      targets: [{ credentialId: 'credential-yt', platform: 'youtube' }],
      timezone: 'Europe/Malta',
      title: 'Launch',
    };

    it('queues a YouTube release for the member even when the agent passes confirmed', async () => {
      const { client, registry } = build();
      client.createApproval.mockResolvedValue({
        arguments: { release: youtubeRelease },
        id: 'apr-yt',
        status: McpApprovalStatus.PENDING,
        toolName: 'create_scheduled_release',
      });

      const result = (await registry.handleToolCall({
        arguments: { confirmed: true, release: youtubeRelease },
        name: 'create_scheduled_release',
      })) as { structuredContent?: { code?: string; approvalId?: string } };

      expect(result.structuredContent?.code).toBe('approval_pending');
      expect(result.structuredContent?.approvalId).toBe('apr-yt');
      expect(client.createApproval).toHaveBeenCalledWith(
        'create_scheduled_release',
        { release: youtubeRelease },
      );
      expect(client.createScheduledRelease).not.toHaveBeenCalled();
    });

    it('queues a YouTube release even when the organization waived approvals', async () => {
      const { client, registry } = build();
      client.isApprovalRequired.mockResolvedValue(false);

      await registry.handleToolCall({
        arguments: { release: youtubeRelease },
        name: 'create_scheduled_release',
      });

      expect(client.createApproval).toHaveBeenCalledOnce();
      expect(client.createScheduledRelease).not.toHaveBeenCalled();
    });

    it('runs the approved release with the proof of that approval', async () => {
      const { client, registry } = build();
      const proofScopes: string[] = [];
      let activeApprovalId: string | undefined;
      client.runYoutubeApproved.mockImplementation(
        async (approvalId: string, work: () => Promise<unknown>) => {
          activeApprovalId = approvalId;
          try {
            return await work();
          } finally {
            activeApprovalId = undefined;
          }
        },
      );
      client.createScheduledRelease.mockImplementation(async () => {
        proofScopes.push(activeApprovalId ?? 'none');
        return {};
      });
      client.getApproval.mockResolvedValue({
        arguments: { release: youtubeRelease },
        id: 'apr-yt',
        status: McpApprovalStatus.APPROVED,
        toolName: 'create_scheduled_release',
      });

      await registry.handleToolCall({
        arguments: { approvalId: 'apr-yt', decision: 'approve' },
        name: 'resolve_approval',
      });

      expect(proofScopes).toEqual(['apr-yt']);
    });

    it('queues a call the API refused for YouTube, when the call did not name it', async () => {
      const { client, registry } = build();
      client.controlScheduledRelease.mockRejectedValue(
        new McpUpstreamError('A member must approve this YouTube upload', {
          body: { code: 'youtube_member_approval_required' },
          status: 409,
        }),
      );
      client.createApproval.mockResolvedValue({
        arguments: { action: 'publish-now', releaseId: 'release-1' },
        id: 'apr-late',
        status: McpApprovalStatus.PENDING,
        toolName: 'control_scheduled_release',
      });

      const result = (await registry.handleToolCall({
        arguments: {
          action: 'publish-now',
          confirmed: true,
          releaseId: 'release-1',
        },
        name: 'control_scheduled_release',
      })) as { structuredContent?: { code?: string } };

      expect(result.structuredContent?.code).toBe('approval_pending');
      expect(client.createApproval).toHaveBeenCalledWith(
        'control_scheduled_release',
        { action: 'publish-now', releaseId: 'release-1' },
      );
    });

    it('still schedules a release for another platform on the agent confirmation', async () => {
      const { client, registry } = build();

      await registry.handleToolCall({
        arguments: {
          confirmed: true,
          release: {
            ...youtubeRelease,
            targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
          },
        },
        name: 'create_scheduled_release',
      });

      expect(client.createApproval).not.toHaveBeenCalled();
      expect(client.createScheduledRelease).toHaveBeenCalledOnce();
    });
  });

  it('saves an undated draft without asking for confirmation', async () => {
    const { client, registry } = build();

    await registry.handleToolCall({
      arguments: {
        release: {
          baseContent: 'Hello',
          targets: [{ credentialId: 'credential-1', platform: 'linkedin' }],
          timezone: 'Europe/Malta',
          title: 'Launch',
        },
      },
      name: 'create_scheduled_release',
    });

    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.createScheduledRelease).toHaveBeenCalledOnce();
  });

  it('declines an approval without executing the deferred tool', async () => {
    const { client, registry } = build();

    const result = (await registry.handleToolCall({
      arguments: { approvalId: 'apr-1', decision: 'decline' },
      name: 'resolve_approval',
    })) as { content: { text: string }[] };

    expect(client.resolveApproval).toHaveBeenCalledWith('apr-1', 'decline');
    expect(result.content[0].text).toContain('declined');
  });

  it('runs an approval a reviewer approved in the inbox, then persists the result', async () => {
    const { client, registry } = build();
    client.getApproval.mockResolvedValue({
      arguments: { content: 'hello' },
      id: 'apr-1',
      status: 'APPROVED',
      toolName: 'generate_turbo_content',
    });

    await registry.handleToolCall({
      arguments: { approvalId: 'apr-1', decision: 'approve' },
      name: 'resolve_approval',
    });

    // MCP never approves; it only redeems the inbox approval.
    expect(client.resolveApproval).not.toHaveBeenCalled();
    // The deferred tool actually ran...
    expect(client.executeAgentTool).toHaveBeenCalledWith(
      'generate_turbo_content',
      { content: 'hello' },
      { approvedApprovalId: 'apr-1' },
    );
    // ...and the execution result was persisted via the dedicated result path.
    expect(client.attachApprovalResult).toHaveBeenCalledWith(
      'apr-1',
      expect.objectContaining({ content: expect.any(Array) }),
    );
    // The API fences agent-executor runs itself; the MCP claim is not taken.
    expect(client.claimApprovalExecution).not.toHaveBeenCalled();
  });

  it('refuses to approve a pending approval through MCP and runs nothing', async () => {
    const { client, registry } = build();
    client.getApproval.mockResolvedValue({
      arguments: { content: 'hello' },
      id: 'apr-1',
      status: McpApprovalStatus.PENDING,
      toolName: 'generate_turbo_content',
    });

    const result = (await registry.handleToolCall({
      arguments: { approvalId: 'apr-1', decision: 'approve' },
      name: 'resolve_approval',
    })) as { isError?: boolean; content: { text: string }[] };

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('review inbox');
    expect(client.resolveApproval).not.toHaveBeenCalled();
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });

  describe('answering the approval prompt in the conversation (#9647)', () => {
    const call = {
      arguments: { brandId: 'brand-1', content: 'hello' },
      name: 'generate_turbo_content',
    };
    const approval = (
      status: McpApprovalResource['status'],
      extra: Partial<McpApprovalResource> = {},
    ): McpApprovalResource => ({
      arguments: { brandId: 'brand-1', content: 'hello' },
      id: 'apr-1',
      result: null,
      status,
      toolName: 'generate_turbo_content',
      ...extra,
    });
    type CallResult = {
      isError?: boolean;
      content: { text: string }[];
      structuredContent?: { code?: string };
    };
    const answer = (decision: 'approve' | 'cancel' | 'decline') => ({
      ...call,
      approvalAnswer: { approvalId: 'apr-1', decision },
    });

    it('runs the action once the requester approves it', async () => {
      const { client, registry } = build();
      client.getApproval.mockResolvedValue(approval(McpApprovalStatus.PENDING));
      client.confirmApproval.mockResolvedValue(
        approval(McpApprovalStatus.APPROVED),
      );

      const result = (await registry.handleToolCall(
        answer('approve'),
      )) as CallResult;

      expect(result.isError).toBeFalsy();
      expect(result.structuredContent?.code).not.toBe('approval_pending');
      expect(client.executeAgentTool).toHaveBeenCalledTimes(1);
    });

    it.each([
      [
        'a decline',
        McpApprovalStatus.PENDING,
        McpApprovalStatus.DECLINED,
        'decline',
        'Declined. The action was not run.',
      ],
      [
        'a retried decline whose first response was lost',
        McpApprovalStatus.DECLINED,
        undefined,
        'decline',
        'Declined. The action was not run.',
      ],
      [
        'a decline after a reviewer approved it in the inbox',
        McpApprovalStatus.APPROVED,
        undefined,
        'decline',
        'This action was already approved in the Genfeed review inbox, so your decline could not cancel it. It was not run now.',
      ],
      [
        'an approval a reviewer declined in the inbox meanwhile',
        McpApprovalStatus.DECLINED,
        undefined,
        'approve',
        'Declined. The action was not run.',
      ],
      [
        'a dismissed prompt after a reviewer approved it in the inbox',
        McpApprovalStatus.APPROVED,
        undefined,
        'cancel',
        'This action was approved in the Genfeed review inbox. It was not run from the dismissed prompt; call it again to run it.',
      ],
    ] as const)(
      'runs nothing for %s',
      async (_label, stored, confirmed, decision, text) => {
        const { client, registry } = build();
        client.getApproval.mockResolvedValue(approval(stored));
        if (confirmed)
          client.confirmApproval.mockResolvedValue(approval(confirmed));

        const result = (await registry.handleToolCall(
          answer(decision),
        )) as CallResult;

        expect(result.content[0].text).toBe(text);
        expect(client.executeAgentTool).not.toHaveBeenCalled();
        expect(client.createApproval).not.toHaveBeenCalled();
      },
    );

    it('does not run an approved action again when its answer is replayed', async () => {
      const { client, registry } = build();
      client.getApproval.mockResolvedValue(
        approval(McpApprovalStatus.APPROVED, { result: { postId: 'post-1' } }),
      );

      const result = (await registry.handleToolCall(
        answer('approve'),
      )) as CallResult;

      expect(result.content[0].text).toBe('This action has already run.');
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });

    it('holds a decline after the member waived approvals', async () => {
      const { client, registry } = build();
      client.isApprovalRequired.mockResolvedValue(false);
      client.getApproval.mockResolvedValue(approval(McpApprovalStatus.PENDING));
      client.confirmApproval.mockResolvedValue(
        approval(McpApprovalStatus.DECLINED),
      );

      const result = (await registry.handleToolCall(
        answer('decline'),
      )) as CallResult;

      expect(result.content[0].text).toBe('Declined. The action was not run.');
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });

    it('keeps a dismissed prompt pending after the member waived approvals', async () => {
      const { client, registry } = build();
      client.isApprovalRequired.mockResolvedValue(false);
      client.getApproval.mockResolvedValue(approval(McpApprovalStatus.PENDING));

      const result = (await registry.handleToolCall(
        answer('cancel'),
      )) as CallResult;

      expect(result.structuredContent?.code).toBe('approval_pending');
      expect(client.executeAgentTool).not.toHaveBeenCalled();
      expect(client.confirmApproval).not.toHaveBeenCalled();
    });

    it('keeps the approval pending when the API refuses the answer', async () => {
      const { client, registry } = build();
      client.getApproval.mockResolvedValue(approval(McpApprovalStatus.PENDING));
      client.confirmApproval.mockRejectedValue(new Error('Forbidden'));

      const result = (await registry.handleToolCall(
        answer('approve'),
      )) as CallResult;

      expect(result.structuredContent?.code).toBe('approval_pending');
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });

    it.each([
      [
        'an approval for another tool',
        approval(McpApprovalStatus.PENDING, { toolName: 'create_post' }),
      ],
      ['a missing approval', null],
    ])('runs nothing for an answer naming %s', async (_label, stored) => {
      const { client, registry } = build();
      client.getApproval.mockResolvedValue(stored);

      const result = (await registry.handleToolCall(
        answer('approve'),
      )) as CallResult;

      expect(result.content[0].text).toContain('Nothing was run');
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });
  });

  describe('the Approve button on the approval card (#9754)', () => {
    const args = { brandId: 'brand-1', content: 'hello' };
    const pending = (
      status: McpApprovalResource['status'],
      extra: Partial<McpApprovalResource> = {},
    ): McpApprovalResource => ({
      arguments: args,
      id: 'apr-1',
      result: null,
      status,
      toolName: 'generate_turbo_content',
      ...extra,
    });
    type CardResult = {
      _meta?: Record<string, string>;
      content: { text: string }[];
      isError?: boolean;
      structuredContent?: { canApproveInCard?: boolean; code?: string };
    };
    const proofs = () =>
      createCardApprovalProofs('service-key', { userId: 'user-1' });

    async function queuedCall(registry: ReturnType<typeof build>['registry']) {
      return (await registry.handleToolCall({
        arguments: args,
        name: 'generate_turbo_content',
      })) as CardResult;
    }

    it('hands the card a proof for the approval it queued, and offers Approve', async () => {
      const { client, registry } = build(proofs() ?? undefined);
      client.createApproval.mockResolvedValue(
        pending(McpApprovalStatus.PENDING),
      );

      const result = await queuedCall(registry);

      expect(result.structuredContent).toMatchObject({
        canApproveInCard: true,
        code: 'approval_pending',
      });
      expect(typeof result._meta?.['genfeed/cardApprovalProof']).toBe('string');
      // The proof stays out of the text and data a model reads.
      expect(JSON.stringify(result.content)).not.toContain(
        result._meta?.['genfeed/cardApprovalProof'],
      );
      expect(JSON.stringify(result.structuredContent)).not.toContain(
        result._meta?.['genfeed/cardApprovalProof'],
      );
    });

    it('offers no Approve and no proof when the connection cannot mint one', async () => {
      const { client, registry } = build();
      client.createApproval.mockResolvedValue(
        pending(McpApprovalStatus.PENDING),
      );

      const result = await queuedCall(registry);

      expect(result.structuredContent?.canApproveInCard).toBeUndefined();
      expect(result._meta).toBeUndefined();
    });

    it('approves with the card proof and runs the action once', async () => {
      const { client, registry } = build(proofs() ?? undefined);
      client.createApproval.mockResolvedValue(
        pending(McpApprovalStatus.PENDING),
      );
      const queued = await queuedCall(registry);
      client.getApproval.mockResolvedValue(pending(McpApprovalStatus.PENDING));
      client.confirmApproval.mockResolvedValue(
        pending(McpApprovalStatus.APPROVED),
      );

      const result = (await registry.handleToolCall({
        arguments: {
          approvalId: 'apr-1',
          cardProof: queued._meta?.['genfeed/cardApprovalProof'],
          decision: 'approve',
        },
        name: 'answer_approval',
      })) as CardResult;

      expect(result.isError).toBeFalsy();
      expect(client.confirmApproval).toHaveBeenCalledWith('apr-1', 'approve');
      expect(client.executeAgentTool).toHaveBeenCalledTimes(1);
    });

    it('does not run the action twice when the card clicks again', async () => {
      const { client, registry } = build(proofs() ?? undefined);
      client.createApproval.mockResolvedValue(
        pending(McpApprovalStatus.PENDING),
      );
      const queued = await queuedCall(registry);
      client.getApproval.mockResolvedValue(
        pending(McpApprovalStatus.APPROVED, { result: { postId: 'post-1' } }),
      );

      const result = (await registry.handleToolCall({
        arguments: {
          approvalId: 'apr-1',
          cardProof: queued._meta?.['genfeed/cardApprovalProof'],
          decision: 'approve',
        },
        name: 'answer_approval',
      })) as CardResult;

      expect(result.content[0].text).toBe('This action has already run.');
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });

    it('keeps the approval pending when the API refuses the click', async () => {
      const { client, registry } = build(proofs() ?? undefined);
      client.createApproval.mockResolvedValue(
        pending(McpApprovalStatus.PENDING),
      );
      const queued = await queuedCall(registry);
      client.getApproval.mockResolvedValue(pending(McpApprovalStatus.PENDING));
      client.confirmApproval.mockRejectedValue(new Error('Forbidden'));

      const result = (await registry.handleToolCall({
        arguments: {
          approvalId: 'apr-1',
          cardProof: queued._meta?.['genfeed/cardApprovalProof'],
          decision: 'approve',
        },
        name: 'answer_approval',
      })) as CardResult;

      expect(result.isError).toBe(true);
      expect(result.structuredContent?.code).toBe('approval_pending');
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });

    it.each([
      ['no proof', undefined],
      ['a made-up proof', 'not-a-proof'],
      ['a proof for another approval', 'other'],
    ])('refuses an answer carrying %s', async (_label, cardProof) => {
      const { client, registry } = build(proofs() ?? undefined);
      client.getApproval.mockResolvedValue(pending(McpApprovalStatus.PENDING));
      const given =
        cardProof === 'other' ? proofs()?.mint('apr-other') : cardProof;

      await expect(
        registry.handleToolCall({
          arguments: {
            approvalId: 'apr-1',
            decision: 'approve',
            ...(given === undefined ? {} : { cardProof: given }),
          },
          name: 'answer_approval',
        }),
      ).resolves.toMatchObject({ isError: true });
      expect(client.confirmApproval).not.toHaveBeenCalled();
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });

    it('declines with the card proof and runs nothing', async () => {
      const { client, registry } = build(proofs() ?? undefined);
      client.createApproval.mockResolvedValue(
        pending(McpApprovalStatus.PENDING),
      );
      const queued = await queuedCall(registry);
      client.getApproval.mockResolvedValue(pending(McpApprovalStatus.PENDING));
      client.confirmApproval.mockResolvedValue(
        pending(McpApprovalStatus.DECLINED),
      );

      const result = (await registry.handleToolCall({
        arguments: {
          approvalId: 'apr-1',
          cardProof: queued._meta?.['genfeed/cardApprovalProof'],
          decision: 'decline',
        },
        name: 'answer_approval',
      })) as CardResult;

      expect(result.content[0].text).toBe('Declined. The action was not run.');
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });

    it('keeps refusing a model that approves through resolve_approval with the card proof', async () => {
      const { client, registry } = build(proofs() ?? undefined);
      client.createApproval.mockResolvedValue(
        pending(McpApprovalStatus.PENDING),
      );
      const queued = await queuedCall(registry);
      client.getApproval.mockResolvedValue(pending(McpApprovalStatus.PENDING));

      const result = (await registry.handleToolCall({
        arguments: {
          approvalId: 'apr-1',
          cardProof: queued._meta?.['genfeed/cardApprovalProof'],
          decision: 'approve',
        },
        name: 'resolve_approval',
      })) as CardResult;

      expect(result.isError).toBe(true);
      expect(client.confirmApproval).not.toHaveBeenCalled();
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });
  });

  describe('repeating a call a reviewer approved in the review inbox', () => {
    it('runs the approved agent-executor action once instead of re-queueing', async () => {
      const { client, registry } = build();
      client.createApproval.mockResolvedValue({
        arguments: {
          brandId: 'brand-1',
          content: 'hello',
          scheduledAt: '2030-01-01',
        },
        id: 'apr-1',
        result: null,
        status: McpApprovalStatus.APPROVED,
        toolName: 'generate_turbo_content',
      });

      const result = (await registry.handleToolCall({
        arguments: {
          brandId: 'brand-1',
          content: 'hello',
          scheduledAt: '2030-01-01',
        },
        name: 'generate_turbo_content',
      })) as { isError?: boolean };

      expect(result.isError).toBeFalsy();
      expect(client.executeAgentTool).toHaveBeenCalledWith(
        'generate_turbo_content',
        { brandId: 'brand-1', content: 'hello', scheduledAt: '2030-01-01' },
        { approvedApprovalId: 'apr-1' },
      );
      expect(client.attachApprovalResult).toHaveBeenCalledWith(
        'apr-1',
        expect.any(Object),
      );
    });

    it('keeps reporting a pending approval until a reviewer approves it', async () => {
      const { client, registry } = build();

      const result = (await registry.handleToolCall({
        arguments: {
          brandId: 'brand-1',
          content: 'hello',
          scheduledAt: '2030-01-01',
        },
        name: 'generate_turbo_content',
      })) as {
        isError?: boolean;
        structuredContent?: {
          code?: string;
          genfeedCards?: { isApproval?: boolean };
        };
      };

      expect(result.structuredContent?.code).toBe('approval_pending');
      expect(result.structuredContent?.genfeedCards?.isApproval).toBe(true);
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });

    it('does not run a direct-dispatch action another caller already claimed', async () => {
      const { client, registry } = build();
      const args = { runId: 'run-1', expectedRevision: 2, action: 'cancel' };
      client.createApproval.mockResolvedValue({
        arguments: args,
        id: 'apr-1',
        result: null,
        status: McpApprovalStatus.APPROVED,
        toolName: 'control_remix_generation',
      });
      client.claimApprovalExecution.mockResolvedValue(false);

      const result = (await registry.handleToolCall({
        arguments: args,
        name: 'control_remix_generation',
      })) as { isError?: boolean };

      expect(result.isError).toBe(true);
      expect(client.controlRemixGeneration).not.toHaveBeenCalled();
    });
  });

  it('approving a queued gated tool executes it directly without re-queuing another approval', async () => {
    // Regression guard: generate_turbo_content is BOTH an approval-required tool and an
    // agent-executor tool. Approving its queued action must run it through
    // executeTool (which bypasses the approval gate) — NOT re-enter the gate
    // and queue a second approval, which would be an infinite loop.
    const { client, registry } = build();
    client.getApproval.mockResolvedValue({
      arguments: { content: 'hello' },
      id: 'apr-1',
      status: 'APPROVED',
      toolName: 'generate_turbo_content',
    });

    const result = (await registry.handleToolCall({
      arguments: { approvalId: 'apr-1', decision: 'approve' },
      name: 'resolve_approval',
    })) as { isError?: boolean; content: { text: string }[] };

    expect(client.executeAgentTool).toHaveBeenCalledWith(
      'generate_turbo_content',
      { content: 'hello' },
      { approvedApprovalId: 'apr-1' },
    );
    // The approval gate was NOT re-applied on execution.
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(result.isError).toBeFalsy();
  });

  it('refuses to run an approval that was declined', async () => {
    const { client, registry } = build();
    client.getApproval.mockResolvedValue({
      arguments: { content: 'hello' },
      id: 'apr-1',
      status: McpApprovalStatus.DECLINED,
      toolName: 'generate_turbo_content',
    });

    const result = (await registry.handleToolCall({
      arguments: { approvalId: 'apr-1', decision: 'approve' },
      name: 'resolve_approval',
    })) as { isError?: boolean; content: { text: string }[] };

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('already resolved');
    expect(client.executeAgentTool).not.toHaveBeenCalled();
    expect(client.getJobStatus).not.toHaveBeenCalled();
  });

  it('refuses to execute a read-only tool tool referenced by an approval', async () => {
    // Defense-in-depth: a claimed approval whose toolName is not in the
    // approval-required set must not run via the admin resolve path.
    const { client, registry } = build();
    client.getApproval.mockResolvedValue({
      arguments: { jobId: 'v1' },
      id: 'apr-1',
      status: 'APPROVED',
      toolName: 'get_job_status',
    });

    const result = (await registry.handleToolCall({
      arguments: { approvalId: 'apr-1', decision: 'approve' },
      name: 'resolve_approval',
    })) as { isError?: boolean; content: { text: string }[] };

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('read-only tool');
    expect(client.getJobStatus).not.toHaveBeenCalled();
    expect(client.executeAgentTool).not.toHaveBeenCalled();
    expect(client.attachApprovalResult).toHaveBeenCalledWith(
      'apr-1',
      expect.objectContaining({ error: expect.any(String) }),
    );
  });

  it('records the error on a direct-dispatch approval when execution fails after claiming', async () => {
    const { client, registry } = build();
    const args = { runId: 'run-1', expectedRevision: 2, action: 'cancel' };
    client.getApproval.mockResolvedValue({
      arguments: args,
      id: 'apr-1',
      status: 'APPROVED',
      toolName: 'control_remix_generation',
    });
    client.controlRemixGeneration.mockRejectedValue(new Error('boom'));

    const result = (await registry.handleToolCall({
      arguments: { approvalId: 'apr-1', decision: 'approve' },
      name: 'resolve_approval',
    })) as { isError?: boolean; content: { text: string }[] };

    expect(result.isError).toBe(true);
    expect(client.claimApprovalExecution).toHaveBeenCalledWith('apr-1');
    expect(client.attachApprovalResult).toHaveBeenCalledWith(
      'apr-1',
      expect.objectContaining({ error: expect.stringContaining('boom') }),
    );
  });

  describe('approval redemption failures', () => {
    const queued: McpApprovalResource = {
      arguments: { content: 'hello' },
      id: 'apr-1',
      status: 'APPROVED',
      toolName: 'generate_turbo_content',
    };

    it('does not write a failed redemption onto an agent-executor approval', async () => {
      const { client, registry } = build();
      client.getApproval.mockResolvedValue(queued);
      client.executeAgentTool.mockResolvedValue({
        error: 'Approval does not authorize this exact tool invocation',
        success: false,
      });

      const result = (await registry.handleToolCall({
        arguments: { approvalId: 'apr-1', decision: 'approve' },
        name: 'resolve_approval',
      })) as { isError?: boolean };

      expect(result.isError).toBe(true);
      expect(client.attachApprovalResult).not.toHaveBeenCalled();
    });

    it('does not write a thrown agent-executor failure onto the approval', async () => {
      const { client, registry } = build();
      client.getApproval.mockResolvedValue(queued);
      client.executeAgentTool.mockRejectedValue(new Error('403 Forbidden'));

      const result = (await registry.handleToolCall({
        arguments: { approvalId: 'apr-1', decision: 'approve' },
        name: 'resolve_approval',
      })) as { isError?: boolean; content: { text: string }[] };

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('403 Forbidden');
      expect(client.attachApprovalResult).not.toHaveBeenCalled();
    });

    it('retries an APPROVED approval that has no recorded outcome, executing it once', async () => {
      const { client, registry } = build();
      client.resolveApproval.mockRejectedValue(
        new Error('Approval already resolved'),
      );
      client.getApproval.mockResolvedValue({ ...queued, result: null });
      client.executeAgentTool
        .mockResolvedValueOnce({ error: 'denied', success: false })
        .mockResolvedValueOnce({ data: { id: 'post-1' }, success: true });
      const call = () =>
        registry.handleToolCall({
          arguments: { approvalId: 'apr-1', decision: 'approve' },
          name: 'resolve_approval',
        }) as Promise<{ isError?: boolean }>;

      expect((await call()).isError).toBe(true);
      expect((await call()).isError).toBeFalsy();

      expect(client.executeAgentTool).toHaveBeenCalledTimes(2);
      expect(client.executeAgentTool).toHaveBeenLastCalledWith(
        'generate_turbo_content',
        { content: 'hello' },
        { approvedApprovalId: 'apr-1' },
      );
    });

    it('runs a direct-dispatch approval approved in the review inbox once', async () => {
      const { client, registry } = build();
      const args = { runId: 'run-1', expectedRevision: 2, action: 'cancel' };
      client.resolveApproval.mockRejectedValue(
        new Error('Approval already resolved'),
      );
      client.getApproval.mockResolvedValue({
        arguments: args,
        id: 'apr-1',
        result: null,
        status: 'APPROVED',
        toolName: 'control_remix_generation',
      });

      const result = (await registry.handleToolCall({
        arguments: { approvalId: 'apr-1', decision: 'approve' },
        name: 'resolve_approval',
      })) as { isError?: boolean };

      expect(result.isError).toBeFalsy();
      expect(client.claimApprovalExecution).toHaveBeenCalledWith('apr-1');
      expect(client.controlRemixGeneration).toHaveBeenCalledTimes(1);
    });

    it('never runs a direct-dispatch approval whose execution claim was lost', async () => {
      const { client, registry } = build();
      client.resolveApproval.mockRejectedValue(
        new Error('Approval already resolved'),
      );
      client.getApproval.mockResolvedValue({
        arguments: { runId: 'run-1', expectedRevision: 2, action: 'cancel' },
        id: 'apr-1',
        result: null,
        status: 'APPROVED',
        toolName: 'control_remix_generation',
      });
      client.claimApprovalExecution.mockResolvedValue(false);

      const result = (await registry.handleToolCall({
        arguments: { approvalId: 'apr-1', decision: 'approve' },
        name: 'resolve_approval',
      })) as { isError?: boolean; content: { text: string }[] };

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('already run');
      expect(client.controlRemixGeneration).not.toHaveBeenCalled();
      expect(client.attachApprovalResult).not.toHaveBeenCalled();
    });

    it('does not re-run an approval whose outcome was already recorded', async () => {
      const { client, registry } = build();
      client.getApproval.mockResolvedValue({
        ...queued,
        result: { success: true },
      });
      client.resolveApproval.mockRejectedValue(
        new Error('Approval already resolved'),
      );

      const result = (await registry.handleToolCall({
        arguments: { approvalId: 'apr-1', decision: 'approve' },
        name: 'resolve_approval',
      })) as { isError?: boolean };

      expect(result.isError).toBe(true);
      expect(client.executeAgentTool).not.toHaveBeenCalled();
    });
  });

  it('errors when resolve_approval is missing arguments', async () => {
    const { registry } = build();

    const result = (await registry.handleToolCall({
      arguments: { decision: 'approve' },
      name: 'resolve_approval',
    })) as { isError?: boolean; content: { text: string }[] };

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('approvalId and decision');
  });
});

describe('ToolRegistryService — approval on a connection covering several organizations', () => {
  function buildSwitchable() {
    const { client } = build();
    const seen: { activeOrganization: string | null }[] = [];
    let activeOrganization: string | null = null;
    const switchable = Object.assign(client, {
      canSwitchOrganizations: vi.fn().mockResolvedValue(true),
      createApproval: vi.fn(async () => {
        seen.push({ activeOrganization });
        return {
          arguments: {
            expectedRevision: 2,
            quoteId: 'quote-1',
            runId: 'run-1',
          },
          id: 'apr-1',
          status: McpApprovalStatus.PENDING,
          toolName: 'start_remix_generation',
        };
      }),
      listOrganizations: vi.fn().mockResolvedValue([
        { id: 'org-a', isActive: true, label: 'Acme', slug: 'acme' },
        { id: 'org-b', isActive: false, label: 'Beta', slug: 'beta' },
      ]),
      resolveApproval: vi.fn(async () => {
        seen.push({ activeOrganization });
        return { id: 'apr-1', status: McpApprovalStatus.DECLINED };
      }),
      runInOrganization: vi.fn(
        async (organizationId: string, work: () => Promise<unknown>) => {
          activeOrganization = organizationId;
          try {
            return await work();
          } finally {
            activeOrganization = null;
          }
        },
      ),
    });
    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    };
    const registryFor = (accessMode: 'admin' | 'standard') =>
      new ToolRegistryService(
        switchable as unknown as ClientService,
        logger as unknown as LoggerService,
        'admin',
        undefined,
        accessMode,
        true,
      );
    // Writes queue on the standard connection; resolve_approval is served by
    // the admin connection.
    return {
      adminRegistry: registryFor('admin'),
      client: switchable,
      registry: registryFor('standard'),
      seen,
    };
  }

  it('hands the card the organization the approval was queued in, and declines there', async () => {
    const { adminRegistry, client, registry, seen } = buildSwitchable();

    const queued = (await registry.handleToolCall({
      arguments: {
        action: 'start',
        input: { expectedRevision: 2, quoteId: 'quote-1', runId: 'run-1' },
        organization: 'beta',
      },
      name: 'run_remix',
    })) as {
      structuredContent?: {
        genfeedCards?: {
          cards?: { id?: string; organization?: string }[];
        };
      };
    };
    const card = queued.structuredContent?.genfeedCards?.cards?.[0];

    expect(card?.organization).toBe('org-b');
    expect(card?.id).toBe('apr-1');
    expect(seen).toEqual([{ activeOrganization: 'org-b' }]);

    // The card's action carries that organization, so the decision runs in it.
    await adminRegistry.handleToolCall({
      arguments: {
        approvalId: 'apr-1',
        decision: 'decline',
        organization: card?.organization,
      },
      name: 'resolve_approval',
    });

    expect(client.resolveApproval).toHaveBeenCalledWith('apr-1', 'decline');
    expect(seen.at(-1)).toEqual({ activeOrganization: 'org-b' });
  });

  it('refuses a decision that names an organization the user cannot reach, without touching the approval', async () => {
    const { adminRegistry, client } = buildSwitchable();

    const result = (await adminRegistry.handleToolCall({
      arguments: {
        approvalId: 'apr-1',
        decision: 'decline',
        organization: 'someone-elses-org',
      },
      name: 'resolve_approval',
    })) as { isError?: boolean };

    expect(result.isError).toBe(true);
    expect(client.resolveApproval).not.toHaveBeenCalled();
  });
});
