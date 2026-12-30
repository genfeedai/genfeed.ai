import type { PostsService } from '@api/collections/posts/services/posts.service';
import type { DraftCopyChecker } from '@api/services/agent-orchestrator/tools/agent-draft-brand-check.util';
import {
  createAgentTextDraft,
  scheduleAgentPost,
} from '@api/services/agent-orchestrator/tools/agent-publish-post-actions';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import type {
  AutonomousPublishPolicyService,
  ResolvedAutonomousPostPolicy,
} from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import {
  AgentAutonomyMode,
  AgentPublishDecision,
  PostCategory,
  PostVisibility,
} from '@genfeedai/contracts';
import type { ScheduleCanonicalPostInput } from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it } from 'vitest';

const SCHEDULED_AT = '2099-07-18T09:00:00.000Z';

type ScheduledPost = {
  groupId: string;
  isUnderLock: boolean;
  postId: string;
  scheduledAt: string;
};

type BrandWorld = {
  evaluations: number;
  isLocked: boolean;
  lockScopes: unknown[];
  // Simulates another post taking a slot between the preview and the lock.
  onLock?: () => void;
  scheduled: ScheduledPost[];
  slotsUsed: number;
  weeklyCap: number;
};

function policy(
  decision: AgentPublishDecision,
  reason: string,
): ResolvedAutonomousPostPolicy {
  return {
    autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
    result: { decision, reason } as ResolvedAutonomousPostPolicy['result'],
    reviewTimeoutHours: 24,
  };
}

function context(overrides: Partial<ToolExecutionContext>) {
  return {
    organizationId: 'org-1',
    userId: 'user-1',
    ...overrides,
  } as ToolExecutionContext;
}

describe('scheduleAgentPost post caps (#7458)', () => {
  let world: BrandWorld;
  let approvalRule: string | undefined;

  const deps = () => ({
    assertPublishingScope: async () => undefined,
    autonomousPublishPolicyService: {
      resolveForPost: async () => {
        world.evaluations += 1;
        if (approvalRule) {
          return policy(AgentPublishDecision.DENIED, approvalRule);
        }
        return world.slotsUsed < world.weeklyCap
          ? policy(AgentPublishDecision.PERMITTED, 'ok')
          : policy(AgentPublishDecision.DENIED, 'The weekly cap is reached.');
      },
      scheduleWithinPostCaps: async (
        scope: unknown,
        preview: ResolvedAutonomousPostPolicy,
        evaluate: () => Promise<ResolvedAutonomousPostPolicy>,
        schedule: () => Promise<unknown>,
      ) => {
        world.lockScopes.push(scope);
        world.isLocked = true;
        try {
          world.onLock?.();
          const decided = await evaluate();
          if (
            preview.result.decision !== AgentPublishDecision.PERMITTED ||
            decided.result.decision !== AgentPublishDecision.PERMITTED
          ) {
            return { policy: decided };
          }
          return { policy: decided, scheduled: await schedule() };
        } finally {
          world.isLocked = false;
        }
      },
    } as unknown as AutonomousPublishPolicyService,
    logger: createMockLogger(),
    owner: 'test',
    postsService: {
      findOne: async () => ({
        brandId: 'brand-1',
        groupId: 'release-1',
        id: 'post-1',
      }),
    } as unknown as PostsService,
    scheduleCanonicalPost: async (input: ScheduleCanonicalPostInput) => {
      world.slotsUsed += 1;
      world.scheduled.push({
        groupId: input.groupId,
        isUnderLock: world.isLocked,
        postId: input.postId,
        scheduledAt: input.scheduledAt,
      });
      return { creditsUsed: 1, success: true };
    },
  });

  beforeEach(() => {
    approvalRule = undefined;
    world = {
      evaluations: 0,
      isLocked: false,
      lockScopes: [],
      scheduled: [],
      slotsUsed: 0,
      weeklyCap: 1,
    };
  });

  it('counts the Policy post caps and schedules a proactive post under one brand lock', async () => {
    const result = await scheduleAgentPost(
      { postId: 'post-1', scheduledAt: SCHEDULED_AT },
      context({ isProactive: true }),
      deps(),
    );

    expect(result).toEqual({ creditsUsed: 1, success: true });
    expect(world.lockScopes).toEqual([
      { brandId: 'brand-1', organizationId: 'org-1' },
    ]);
    // Once before the lock, once under it.
    expect(world.evaluations).toBe(2);
    expect(world.scheduled).toEqual([
      {
        groupId: 'release-1',
        isUnderLock: true,
        postId: 'post-1',
        scheduledAt: SCHEDULED_AT,
      },
    ]);
  });

  it('does not schedule when the lock shows the last slot is gone', async () => {
    world.onLock = () => {
      world.slotsUsed += 1;
    };

    const result = await scheduleAgentPost(
      { postId: 'post-1', scheduledAt: SCHEDULED_AT },
      context({ strategyId: 'strategy-1' }),
      deps(),
    );

    expect(result).toEqual({
      creditsUsed: 0,
      data: { id: 'post-1', requiredAction: 'approval' },
      error: 'The weekly cap is reached.',
      success: false,
    });
    expect(world.scheduled).toEqual([]);
  });

  it('denies before taking the lock when the first evaluation denies', async () => {
    approvalRule = 'Approval is required.';

    const result = await scheduleAgentPost(
      { postId: 'post-1', scheduledAt: SCHEDULED_AT },
      context({ isProactive: true }),
      deps(),
    );

    expect(result).toMatchObject({
      error: 'Approval is required.',
      success: false,
    });
    expect(world.lockScopes).toEqual([]);
    expect(world.scheduled).toEqual([]);
  });

  it('schedules a member-run post without evaluating or locking', async () => {
    world.weeklyCap = 0;

    const result = await scheduleAgentPost(
      { postId: 'post-1', scheduledAt: SCHEDULED_AT },
      context({}),
      deps(),
    );

    expect(result).toEqual({ creditsUsed: 1, success: true });
    expect(world.evaluations).toBe(0);
    expect(world.lockScopes).toEqual([]);
    expect(world.scheduled).toEqual([
      expect.objectContaining({ isUnderLock: false, postId: 'post-1' }),
    ]);
  });
});

describe('createAgentTextDraft', () => {
  function draftWorld() {
    const saved: Array<{ description: string; label: string }> = [];
    const postsService = {
      create: async (dto: { description: string; label: string }) => {
        saved.push({ description: dto.description, label: dto.label });
        return { id: 'post-1' };
      },
    } as unknown as PostsService;
    return { postsService, saved };
  }

  it.each([['content'], ['textContent'], ['caption']])(
    'saves the post text sent as %s',
    async (field) => {
      const world = draftWorld();

      const result = await createAgentTextDraft(
        world.postsService,
        { [field]: '  Launch day is here.  ' },
        context({}),
        PostVisibility.PRIVATE,
      );

      expect(result).toMatchObject({
        creditsUsed: 0,
        data: { executionState: 'draft', id: 'post-1', visibility: 'private' },
        success: true,
      });
      expect(world.saved).toEqual([
        { description: 'Launch day is here.', label: 'Launch day is here.' },
      ]);
    },
  );

  it('preserves the separate title and returns the saved draft identity and brand context', async () => {
    const world = draftWorld();
    const result = await createAgentTextDraft(
      world.postsService,
      {
        content: 'Review a draft before publishing.',
        title: 'QA 0.3.2 — draft review',
      },
      context({
        validatedScope: {
          brandId: 'brand-1',
          contextVersion: 2,
          isLegacyFallback: false,
          isVersionExplicit: true,
          organizationId: 'org-1',
          source: 'explicit',
          threadId: 'thread-1',
          userId: 'user-1',
        },
      }),
      PostVisibility.PRIVATE,
    );
    expect(world.saved).toEqual([
      {
        description: 'Review a draft before publishing.',
        label: 'QA 0.3.2 — draft review',
      },
    ]);
    expect(result.data).toMatchObject({
      id: 'post-1',
      title: 'QA 0.3.2 — draft review',
      href: '/publishing/posts/post-1',
      brandId: 'brand-1',
      agentContextSource: 'explicit',
      agentContextVersion: 2,
      executionState: 'draft',
    });
    expect(result.nextActions?.[0]).toMatchObject({
      type: 'content_preview_card',
      ctas: [{ href: '/publishing/posts/post-1', label: 'Open draft' }],
    });
  });

  describe('brand check on agent-written copy', () => {
    function checkedWorld(broken: boolean) {
      const recorded: Array<{ postId: string; status: string }> = [];
      const checker: DraftCopyChecker = {
        check: async () => ({
          checkedRules: ['banned_wording'],
          receipt: { appliedPacks: ['core-content'], brandOs: 'none' },
          ruleSetVersion: 'copy-check-1',
          status: broken ? ('needs_review' as const) : ('passed' as const),
          violations: broken
            ? [
                {
                  detail: 'Contains "game changer".',
                  offendingText: 'game changer',
                  rule: 'banned_phrase' as const,
                  ruleText: 'Never write: game changer',
                },
              ]
            : [],
        }),
        recordOnPost: async (
          _organizationId: string,
          postId: string,
          check: { status: string },
        ) => {
          recorded.push({ postId, status: check.status });
        },
      };
      const postsService = {
        create: async () => ({ id: 'post-1' }),
      } as unknown as PostsService;
      return { checker, postsService, recorded };
    }

    it('saves the draft and returns the rules the copy breaks, shown on its review item', async () => {
      const world = checkedWorld(true);

      const result = await createAgentTextDraft(
        world.postsService,
        { brandId: 'brand-1', content: 'A real game changer.' },
        context({}),
        PostVisibility.PRIVATE,
        undefined,
        world.checker,
      );

      expect(result).toMatchObject({
        data: {
          brandCheck: {
            status: 'needs_review',
            violations: [
              {
                offendingText: 'game changer',
                ruleText: 'Never write: game changer',
              },
            ],
          },
          id: 'post-1',
        },
        success: true,
      });
      expect(world.recorded).toEqual([
        { postId: 'post-1', status: 'needs_review' },
      ]);
    });

    it('reports a check that cannot run without failing the save', async () => {
      const world = checkedWorld(false);
      world.checker.check = async () => {
        throw new Error('brief unavailable');
      };

      const result = await createAgentTextDraft(
        world.postsService,
        { brandId: 'brand-1', content: 'Monday, again.' },
        context({}),
        PostVisibility.PRIVATE,
        undefined,
        world.checker,
      );

      expect(result).toMatchObject({
        data: { brandCheck: { status: 'unavailable' }, id: 'post-1' },
        success: true,
      });
    });
  });

  describe('firstComment', () => {
    function commentWorld() {
      const saved: Array<{
        description: string;
        label: string;
        parentId?: string;
        platform?: string;
      }> = [];
      const postsService = {
        create: async (dto: {
          description: string;
          label: string;
          parentId?: string;
          platform?: string;
        }) => {
          saved.push({
            description: dto.description,
            label: dto.label,
            parentId: dto.parentId,
            platform: dto.platform,
          });
          return { id: dto.parentId ? 'comment-1' : 'post-1' };
        },
        getChildren: async () => [],
      } as unknown as PostsService;
      return { postsService, saved };
    }

    it('saves hashtags as a first comment under the draft, not in the caption', async () => {
      const world = commentWorld();

      const result = await createAgentTextDraft(
        world.postsService,
        {
          content: 'Monday, again.',
          firstComment: { platform: 'Instagram', text: ' #coffee #monday ' },
        },
        context({}),
        PostVisibility.PRIVATE,
      );

      expect(result).toMatchObject({
        data: {
          firstComment: { id: 'comment-1', text: '#coffee #monday' },
          id: 'post-1',
        },
        success: true,
      });
      expect(world.saved).toEqual([
        { description: 'Monday, again.', label: 'Monday, again.' },
        {
          description: '#coffee #monday',
          label: 'First comment',
          parentId: 'post-1',
          platform: 'instagram',
        },
      ]);
    });

    it('refuses a first comment for a channel that has none, before saving anything', async () => {
      const world = commentWorld();

      const result = await createAgentTextDraft(
        world.postsService,
        {
          content: 'A post.',
          firstComment: { platform: 'twitter', text: '#tag' },
        },
        context({}),
        PostVisibility.PRIVATE,
      );

      expect(result).toMatchObject({ creditsUsed: 0, success: false });
      expect(result.error).toContain('First comments are only available');
      expect(world.saved).toEqual([]);
    });
  });

  it('refuses a draft with no text and no media instead of failing in the database', async () => {
    const world = draftWorld();

    const result = await createAgentTextDraft(
      world.postsService,
      { platform: 'twitter' },
      context({}),
      PostVisibility.PRIVATE,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'A post draft needs text in content, or media to attach.',
      success: false,
    });
    expect(world.saved).toEqual([]);
  });
});

describe('createAgentTextDraft with a platform', () => {
  function networkWorld() {
    const written: Array<Record<string, unknown>> = [];
    const write = async (dto: Record<string, unknown>) => {
      written.push(dto);
      return { id: 'post-1', label: 'Launch', visibility: 'private' };
    };
    const postsService = {
      create: write,
      patch: async (_id: string, dto: Record<string, unknown>) => write(dto),
    } as unknown as PostsService;
    return { postsService, written };
  }

  it.each([
    ['a new draft', { content: 'Launch day.' }],
    ['a saved draft', { brandId: 'brand-1', postId: 'post-1' }],
  ])('sets the network of %s with no connected account', async (_, params) => {
    const world = networkWorld();

    const result = await createAgentTextDraft(
      world.postsService,
      { ...params, platform: 'LinkedIn' },
      context({}),
      PostVisibility.PRIVATE,
    );

    expect(result.success).toBe(true);
    expect(world.written).toEqual([
      expect.objectContaining({ platform: 'linkedin' }),
    ]);
  });

  it.each([
    ['a new draft', { content: 'Launch day.' }],
    ['a saved draft', { brandId: 'brand-1', postId: 'post-1' }],
  ])(
    'refuses an unknown network on %s and saves nothing',
    async (_, params) => {
      const world = networkWorld();

      const result = await createAgentTextDraft(
        world.postsService,
        { ...params, platform: 'myspace-ish' },
        context({}),
        PostVisibility.PRIVATE,
      );

      expect(result).toMatchObject({
        error: expect.stringContaining('Unknown platform'),
        success: false,
      });
      expect(world.written).toEqual([]);
    },
  );
});

describe('createAgentTextDraft with a postId', () => {
  function editWorld() {
    const patches: Array<{ id: string; dto: Record<string, unknown> }> = [];
    const created: unknown[] = [];
    const postsService = {
      create: async (dto: unknown) => {
        created.push(dto);
        return { id: 'copy' };
      },
      patch: async (id: string, dto: Record<string, unknown>) => {
        patches.push({ dto, id });
        return {
          description: dto.description ?? 'Old text.',
          id,
          label: dto.label ?? 'Agent post',
          visibility: 'private',
        };
      },
    } as unknown as PostsService;
    return { created, patches, postsService };
  }

  it.each([['content'], ['textContent'], ['caption']])(
    'rewrites the text sent as %s and leaves title and media alone',
    async (field) => {
      const world = editWorld();

      const result = await createAgentTextDraft(
        world.postsService,
        { brandId: 'brand-1', postId: 'post-1', [field]: '  New wording.  ' },
        context({}),
        PostVisibility.PRIVATE,
      );

      expect(result).toMatchObject({
        data: { executionState: 'draft', id: 'post-1' },
        nextActions: [
          { textContent: 'New wording.', type: 'content_preview_card' },
        ],
        success: true,
      });
      expect(world.patches).toEqual([
        { dto: { description: 'New wording.' }, id: 'post-1' },
      ]);
      expect(world.created).toEqual([]);
    },
  );

  it('changes only the title when only a title is sent', async () => {
    const world = editWorld();

    const result = await createAgentTextDraft(
      world.postsService,
      { brandId: 'brand-1', postId: 'post-1', title: 'Launch post' },
      context({}),
      PostVisibility.PRIVATE,
    );

    expect(result).toMatchObject({
      data: { title: 'Launch post' },
      success: true,
    });
    expect(world.patches).toEqual([
      { dto: { label: 'Launch post' }, id: 'post-1' },
    ]);
  });

  it('removes the media and edits the text when both are sent', async () => {
    const world = editWorld();

    const result = await createAgentTextDraft(
      world.postsService,
      {
        brandId: 'brand-1',
        content: 'Text only now.',
        mediaUrls: [],
        postId: 'post-1',
      },
      context({}),
      PostVisibility.PRIVATE,
    );

    expect(result).toMatchObject({ data: { media: [] }, success: true });
    expect(world.patches).toEqual([
      {
        dto: {
          category: PostCategory.TEXT,
          description: 'Text only now.',
          ingredients: [],
        },
        id: 'post-1',
      },
    ]);
  });

  it('refuses a call that changes nothing instead of saving a copy', async () => {
    const world = editWorld();

    const result = await createAgentTextDraft(
      world.postsService,
      { brandId: 'brand-1', postId: 'post-1' },
      context({}),
      PostVisibility.PRIVATE,
    );

    expect(result).toMatchObject({ creditsUsed: 0, success: false });
    expect(world.patches).toEqual([]);
    expect(world.created).toEqual([]);
  });

  it('refuses a postId without the brandId of the draft', async () => {
    const world = editWorld();

    const result = await createAgentTextDraft(
      world.postsService,
      { content: 'New wording.', postId: 'post-1' },
      context({}),
      PostVisibility.PRIVATE,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Use the postId and brandId of the saved draft.',
      success: false,
    });
    expect(world.patches).toEqual([]);
  });
});
