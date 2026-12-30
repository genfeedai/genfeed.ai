import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { PostGroupsService } from '@api/collections/post-groups/services/post-groups.service';
import { reportScheduleRefusals } from '@api/collections/posts/services/post-schedule-refusal.util';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { SourcePostMediaPendingError } from '@api/collections/source-posts/services/source-post-library.service';
import { runWithActionOrigin, SERVER_TOKENS } from '@api/index';
import { AgentPublishToolHandler } from '@api/services/agent-orchestrator/tools/agent-publish-tool-handler.service';
import { AgentRepurposeToolHandler } from '@api/services/agent-orchestrator/tools/agent-repurpose-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { requireUiAction } from '@api-test/helpers/agent-ui-action';
import {
  ActionOrigin,
  AgentAutonomyMode,
  AgentPublishDecision,
  CredentialPlatform,
  IngredientCategory,
  PostRepurposeMode,
  PostVisibility,
  ReleaseStatus,
} from '@genfeedai/contracts';
import { evaluateAgentPublishPolicy } from '@genfeedai/contracts/api-types/contracts/agent-publish-policy.contract';
import type { CreateReleaseGroupInput } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import type { AgentToolResult } from '@genfeedai/contracts/interfaces';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import { describe, expect, it, vi } from 'vitest';

function confirmedContext(brandId: string): ToolExecutionContext {
  return { ...scopedContext(brandId), confirmationOrigin: 'thread-ui-action' };
}

function scopedContext(brandId: string): ToolExecutionContext {
  return {
    brandId,
    organizationId: 'org-1',
    runId: 'run-1',
    strategyId: 'strategy-1',
    threadId: 'thread-1',
    userId: 'user-1',
    validatedScope: {
      brandId,
      contextVersion: 1,
      isLegacyFallback: false,
      isVersionExplicit: true,
      organizationId: 'org-1',
      source: 'explicit',
      threadId: 'thread-1',
      userId: 'user-1',
    },
  };
}

interface RepurposeServiceFake {
  repurpose(params: { platform: string; postId: string }): Promise<{
    adjustments: unknown[];
    draft: { id: string };
  }>;
}

interface SourcePostLibraryFake {
  findBrandId(
    sourcePostId: string,
    organizationId: string,
  ): Promise<string | null>;
  saveAsPost(
    sourcePostId: string,
    context: { brandId: string; organizationId: string; userId: string },
  ): Promise<{ ingredientIds: string[]; isCreated: boolean; postId: string }>;
}

function createHandler(
  postRepurposeService?: RepurposeServiceFake,
  sourcePostLibraryService?: SourcePostLibraryFake,
) {
  // Remembers the releases it makes, so a second publish from the same card
  // sees the first one the way the database would.
  const releases: Array<{
    id: string;
    idempotencyKey: string;
    organizationId: string;
    status: string;
    targets: Array<{ executionState: string; id: string; platform: string }>;
  }> = [];
  const listByIdempotencyKeyPrefix = (organizationId: string, prefix: string) =>
    releases.filter(
      (release) =>
        release.organizationId === organizationId &&
        release.idempotencyKey.startsWith(prefix),
    );
  const postGroupsService = {
    countByIdempotencyKeyPrefix: vi.fn(
      async (organizationId: string, prefix: string) =>
        listByIdempotencyKeyPrefix(organizationId, prefix).length,
    ),
    create: vi
      .fn()
      .mockImplementation(
        (
          organizationId: string,
          _userId: string,
          input: CreateReleaseGroupInput,
          idempotencyKey = '',
        ) => {
          const release = {
            id: 'release-1',
            idempotencyKey,
            organizationId,
            status: input.status ?? ReleaseStatus.DRAFT,
            targets: input.targets.map((target, index) => ({
              executionState: 'draft',
              id: `target-${index + 1}`,
              platform: target.platform,
            })),
          };
          releases.push(release);
          return Promise.resolve(release);
        },
      ),
    listByIdempotencyKeyPrefix: vi.fn(
      async (organizationId: string, prefix: string) =>
        listByIdempotencyKeyPrefix(organizationId, prefix),
    ),
    publishNow: vi.fn().mockImplementation(() => {
      for (const release of releases) {
        release.status = ReleaseStatus.SCHEDULED;
      }
      return Promise.resolve({
        id: 'release-1',
        organizationId: 'org-1',
        status: ReleaseStatus.SCHEDULED,
        targets: [
          { executionState: 'scheduled', id: 'target-1', platform: 'linkedin' },
          { executionState: 'scheduled', id: 'target-2', platform: 'twitter' },
        ],
      });
    }),
  };
  const ingredientsService = {
    findOne: vi.fn(),
  };
  const credentialsService = {
    find: vi.fn(),
  };
  const agentScopeContextService = {
    assertConsequentialBoundary: vi.fn().mockResolvedValue(undefined),
    assertResourceBrand: vi.fn(),
    assertBrandAuthorized: vi.fn().mockResolvedValue(undefined),
  };
  const agentStrategiesService = {
    findOne: vi.fn().mockResolvedValue({
      autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
      publishPolicy: { autoPublishEnabled: true },
    }),
  };
  const agentPublishAuditsService = {
    createAudit: vi.fn().mockResolvedValue({ id: 'audit-1' }),
  };
  // Server-owned confirmation cache backing `verifyPendingToolConfirmation`
  // (`agent-tool-pending-confirmation.util.ts`). Resolves a pending
  // confirmation matching whatever `sourceActionId` the caller requested so
  // existing card-confirmed tests keep passing without asserting on cache
  // internals; tests exercising rejection override `get` per-call.
  const cacheService = {
    get: vi.fn().mockImplementation((key: string) =>
      Promise.resolve({
        organizationId: 'org-1',
        sourceActionId: key.split(':').pop(),
        threadId: 'thread-1',
        toolName: 'create_post',
      }),
    ),
    set: vi.fn().mockResolvedValue(true),
  };
  const mediaReadinessService = {
    evaluatePublishReadiness: vi.fn().mockResolvedValue({
      checkedAt: '2026-09-19T10:00:00.000Z',
      diagnostics: [],
      isBlocked: false,
    }),
  };
  const postsService = {
    create: vi.fn(),
    find: vi.fn().mockResolvedValue([]),
    findOne: vi.fn(),
    findOneSelect: vi.fn(),
    patch: vi.fn(),
  };
  const autonomousPolicy = {
    assessMediaForPolicy: vi.fn().mockResolvedValue(undefined),
    resolveForTarget: vi
      .fn()
      .mockImplementation(
        async (input: { channelAllowsAutoPublish: boolean }) => {
          const strategy = await agentStrategiesService.findOne();
          return {
            autonomyMode: strategy.autonomyMode,
            result: evaluateAgentPublishPolicy({
              autonomyMode: strategy.autonomyMode,
              brandAllowsAutoPublish: strategy.publishPolicy.autoPublishEnabled,
              channelAllowsAutoPublish: input.channelAllowsAutoPublish,
            }),
          };
        },
      ),
    resolveForPost: vi.fn().mockResolvedValue({
      autonomyMode: AgentAutonomyMode.SUPERVISED,
      result: evaluateAgentPublishPolicy({
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        brandAllowsAutoPublish: false,
        channelAllowsAutoPublish: false,
      }),
    }),
  };
  const turboRunService = {
    createManualReviewTurboRun: vi.fn().mockResolvedValue({ id: 'review' }),
  };
  const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  const channelVideoService = {
    usesConvertedCopy: vi.fn().mockResolvedValue(false),
  };
  const timeSuggestionService = {
    suggest: vi.fn().mockResolvedValue({
      basis: 'learned',
      platform: 'linkedin',
      postCount: 24,
      scheduledAt: '2099-07-18T09:00:00.000Z',
      timezone: 'Europe/Paris',
    }),
  };
  const handler = new AgentPublishToolHandler(
    postGroupsService as never,
    postsService as never,
    logger as never,
    ingredientsService,
    credentialsService,
    agentScopeContextService as never,
    new AgentRepurposeToolHandler(
      postsService as never,
      logger as never,
      agentScopeContextService as never,
      postRepurposeService as never,
      undefined,
      sourcePostLibraryService as never,
    ),
    agentPublishAuditsService as never,
    cacheService as never,
    mediaReadinessService as never,
    autonomousPolicy as never,
    turboRunService as never,
    undefined,
    channelVideoService as never,
    timeSuggestionService as never,
  );

  return {
    autonomousPolicy,
    channelVideoService,
    turboRunService,
    agentPublishAuditsService,
    agentScopeContextService,
    agentStrategiesService,
    cacheService,
    credentialsService,
    handler,
    ingredientsService,
    mediaReadinessService,
    postGroupsService,
    postsService,
    timeSuggestionService,
  };
}

describe('AgentPublishToolHandler runtime injection', () => {
  it('resolves optional typed stores through their real exported Nest tokens', async () => {
    const f = createHandler();
    const module = await Test.createTestingModule({
      providers: [
        AgentPublishToolHandler,
        { provide: PostGroupsService, useValue: f.postGroupsService },
        { provide: PostsService, useValue: f.postsService },
        { provide: LoggerService, useValue: { error: vi.fn(), log: vi.fn() } },
        { provide: IngredientsService, useValue: f.ingredientsService },
        { provide: SERVER_TOKENS.credentials, useValue: f.credentialsService },
      ],
    }).compile();
    try {
      const handler = module.get(AgentPublishToolHandler);
      expect(Reflect.get(handler, 'ingredientsService')).toBe(
        f.ingredientsService,
      );
      expect(Reflect.get(handler, 'credentialsService')).toBe(
        f.credentialsService,
      );
    } finally {
      await module.close();
    }
  });
});

describe('AgentPublishToolHandler per-channel review', () => {
  it('rejects another brand before preparing connected account details', async () => {
    const {
      agentScopeContextService,
      cacheService,
      credentialsService,
      handler,
      ingredientsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-2',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-2',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'other-brand-account', platform: 'LINKEDIN' },
    ]);
    agentScopeContextService.assertResourceBrand.mockImplementation(() => {
      throw new Error(
        'selected content is outside the validated thread brand scope.',
      );
    });

    await expect(
      handler.preparePost(
        { contentId: 'ingredient-2' },
        scopedContext('brand-1'),
      ),
    ).rejects.toThrow('outside the validated thread brand scope');
    expect(agentScopeContextService.assertResourceBrand).toHaveBeenCalledWith(
      scopedContext('brand-1').validatedScope,
      'brand-2',
      'selected content',
    );
    expect(credentialsService.find).not.toHaveBeenCalled();
    expect(cacheService.set).not.toHaveBeenCalled();
  });

  it('attaches structured target proposals to the publish review card', async () => {
    const { credentialsService, handler, ingredientsService } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-linkedin', platform: 'LINKEDIN' },
      { id: 'cred-twitter', platform: 'twitter' },
    ]);

    const result = await handler.buildPublishCardResult(
      {
        caption: 'Ship this now',
        contentId: 'ingredient-1',
        platforms: ['linkedin', 'twitter'],
        visibility: PostVisibility.PUBLIC,
      },
      scopedContext('brand-1'),
    );

    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        contentId: 'ingredient-1',
        platforms: ['linkedin', 'twitter'],
        targets: expect.arrayContaining([
          expect.objectContaining({
            credentialId: 'cred-linkedin',
            label: 'LinkedIn',
            platform: CredentialPlatform.LINKEDIN,
            settings: expect.objectContaining({ visibility: 'PUBLIC' }),
          }),
          expect.objectContaining({
            credentialId: 'cred-twitter',
            label: 'X (Twitter)',
            platform: CredentialPlatform.TWITTER,
          }),
        ]),
        type: 'publish_post_card',
      }),
    );
  });

  it('marks a Beehiiv image proposal with a target-specific capability blocker', async () => {
    const { credentialsService, handler, ingredientsService } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: 'image',
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-beehiiv', platform: CredentialPlatform.BEEHIIV },
    ]);

    const result = await handler.buildPublishCardResult(
      {
        caption: 'Launch clip',
        contentId: 'ingredient-1',
        platforms: ['beehiiv'],
        visibility: PostVisibility.PUBLIC,
      },
      scopedContext('brand-1'),
    );

    const beehiiv = requireUiAction(
      result.nextActions,
      'publish_post_card',
    ).targets?.find((target) => target.platform === CredentialPlatform.BEEHIIV);
    expect(beehiiv?.blockers.map((blocker) => blocker.message)).toEqual(
      expect.arrayContaining(['Beehiiv does not support image media.']),
    );
  });

  it('sends canonical validated target payloads to the scheduler on confirm', async () => {
    const {
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-linkedin', platform: CredentialPlatform.LINKEDIN },
      { id: 'cred-twitter', platform: CredentialPlatform.TWITTER },
    ]);

    const result = await handler.createPost(
      {
        caption: 'Shared caption',
        contentId: 'ingredient-1',
        sourceActionId: 'publish-card-1',
        targets: [
          {
            caption: 'LinkedIn version',
            credentialId: 'cred-linkedin',
            platform: 'linkedin',
            settings: { visibility: 'PUBLIC' },
            visibility: PostVisibility.PUBLIC,
          },
          {
            caption: 'X version',
            credentialId: 'cred-twitter',
            platform: 'twitter',
            settings: { replyPolicy: 'mentioned' },
            visibility: PostVisibility.PUBLIC,
          },
        ],
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(true);
    expect(postGroupsService.create).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      expect.objectContaining({
        baseContent: 'Shared caption',
        targets: [
          expect.objectContaining({
            caption: 'LinkedIn version',
            credentialId: 'cred-linkedin',
            platform: CredentialPlatform.LINKEDIN,
            settings: expect.objectContaining({ visibility: 'PUBLIC' }),
          }),
          expect.objectContaining({
            caption: 'X version',
            credentialId: 'cred-twitter',
            platform: CredentialPlatform.TWITTER,
            settings: expect.objectContaining({ replyPolicy: 'mentioned' }),
          }),
        ],
      }),
      expect.stringMatching(/^agent-publish:/),
      expect.objectContaining({ sourceActionId: 'publish-card-1' }),
    );
    expect(postGroupsService.publishNow).toHaveBeenCalled();
  });

  it('applies posting-set provenance and signature attachments on schedule mutation', async () => {
    const {
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-twitter', platform: 'twitter' },
    ]);

    const result = await handler.createPost(
      {
        caption: 'Launch copy',
        contentId: 'ingredient-1',
        postingSetId: 'set-launch',
        sourceActionId: 'publish-card-1',
        targets: [
          {
            attachments: [
              {
                body: '— Genfeed',
                kind: 'signature',
                order: 0,
                platform: 'twitter',
              },
            ],
            credentialId: 'cred-twitter',
            platform: 'twitter',
            signatureIds: ['sig-twitter'],
          },
        ],
        timezone: 'Europe/Malta',
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(true);
    expect(result.data).toEqual(
      expect.objectContaining({
        autoPublishPolicyId: 'supervised.require_approval',
        postingSetId: 'set-launch',
      }),
    );
    expect(postGroupsService.create).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      expect.objectContaining({
        postingSetId: 'set-launch',
        targets: [
          expect.objectContaining({
            attachments: [
              expect.objectContaining({
                body: '— Genfeed',
                kind: 'signature',
              }),
            ],
            credentialId: 'cred-twitter',
          }),
        ],
        timezone: 'Europe/Malta',
      }),
      expect.stringMatching(/^agent-publish:/),
      expect.objectContaining({
        autoPublishPolicyId: 'supervised.require_approval',
        postingSetId: 'set-launch',
      }),
    );
  });

  it('rejects confirmation when a selected target violates channel capabilities', async () => {
    const {
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-beehiiv', platform: CredentialPlatform.BEEHIIV },
    ]);

    const result = await handler.createPost(
      {
        caption: 'Launch clip',
        contentId: 'ingredient-1',
        sourceActionId: 'publish-card-1',
        targets: [
          {
            credentialId: 'cred-beehiiv',
            platform: 'beehiiv',
            settings: {},
          },
        ],
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('Beehiiv does not support image media.');
    expect(postGroupsService.create).not.toHaveBeenCalled();
  });

  it('maps Prisma SCREAMING credential platforms onto release targets', async () => {
    const {
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-1', platform: 'TWITTER' },
    ]);

    const result = await handler.createPost(
      {
        caption: 'Launch post',
        contentId: 'ingredient-1',
        sourceActionId: 'action-1',
        targets: [
          {
            credentialId: 'cred-1',
            platform: 'twitter',
            visibility: PostVisibility.PUBLIC,
          },
        ],
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(true);
    expect(postGroupsService.create).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      expect.objectContaining({
        targets: [
          expect.objectContaining({
            credentialId: 'cred-1',
            platform: CredentialPlatform.TWITTER,
          }),
        ],
      }),
      expect.any(String),
      expect.any(Object),
    );
    expect(
      postGroupsService.create.mock.calls[0]?.[2].targets[0].platform,
    ).toBe('twitter');
  });

  it.each(['scheduled', 'immediate'] as const)(
    'reports mixed %s outcomes and audits only approved channels',
    async (mode) => {
      const {
        agentPublishAuditsService,
        credentialsService,
        handler,
        ingredientsService,
        postGroupsService,
      } = createHandler();
      ingredientsService.findOne.mockResolvedValue({
        brandId: 'brand-1',
        category: IngredientCategory.IMAGE,
        id: 'ingredient-1',
      });
      credentialsService.find.mockResolvedValue([
        { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
        { id: 'cred-2', isConnected: true, platform: 'LINKEDIN' },
      ]);
      const action =
        mode === 'scheduled'
          ? postGroupsService.create
          : postGroupsService.publishNow;
      action.mockImplementation(async () => {
        reportScheduleRefusals(
          [
            {
              targetId: 'held',
              error: new BadRequestException('The video is too long.'),
            },
          ],
          {
            release: {
              id: 'release-1',
              targets: [
                {
                  id: 'held',
                  platform: CredentialPlatform.LINKEDIN,
                  credentialId: 'cred-2',
                },
                {
                  id: 'approved',
                  platform: CredentialPlatform.TWITTER,
                  credentialId: 'cred-1',
                },
              ],
            },
            mode,
            approvedIds: ['approved'],
          },
        );
      });
      const result = await handler.createPost(
        {
          caption: 'Launch post',
          contentId: 'ingredient-1',
          sourceActionId: 'action-1',
          ...(mode === 'scheduled'
            ? { scheduledAt: '2099-12-01T10:00:00Z' }
            : {}),
          targets: [
            {
              credentialId: 'cred-1',
              platform: 'twitter',
              visibility: PostVisibility.PUBLIC,
            },
            {
              credentialId: 'cred-2',
              platform: 'linkedin',
              visibility: PostVisibility.PUBLIC,
            },
          ],
        },
        confirmedContext('brand-1'),
      );
      expect(result.success).toBe(false);
      expect(result.error).toMatch(/LinkedIn.*too long.*X.*do not send/i);
      expect(result.error).toContain(
        mode === 'scheduled' ? 'scheduled' : 'publishing',
      );
      expect(result.data).toMatchObject({
        releaseId: 'release-1',
        postIds: ['approved'],
      });
      expect(
        agentPublishAuditsService.createAudit.mock.calls.map(
          ([audit]) => audit.channel,
        ),
      ).toEqual(['twitter']);
    },
  );

  it('writes a permitted audit and publishes when autonomy, brand, and channel allow it', async () => {
    const {
      agentPublishAuditsService,
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
    ]);

    const result = await handler.createPost(
      {
        caption: 'Launch post',
        contentId: 'ingredient-1',
        sourceActionId: 'action-1',
        targets: [
          {
            credentialId: 'cred-1',
            platform: 'twitter',
            visibility: PostVisibility.PUBLIC,
          },
        ],
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(true);
    expect(postGroupsService.publishNow).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      'release-1',
    );
    expect(agentPublishAuditsService.createAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
        decision: AgentPublishDecision.PERMITTED,
        postGroupId: 'release-1',
      }),
    );
  });

  it.each<[string, Partial<ToolExecutionContext>, boolean]>([
    ['a person', {}, true],
    ['an API key', { apiKeyContext: { isApiKey: true, scopes: ['*'] } }, false],
  ])(
    'on a brand that requires a person, a card confirmed by %s decides the publish',
    async (_name, caller, isPublished) => {
      const h = createHandler();
      h.ingredientsService.findOne.mockResolvedValue({
        brandId: 'brand-1',
        category: IngredientCategory.IMAGE,
        id: 'ingredient-1',
      });
      h.credentialsService.find.mockResolvedValue([
        { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
      ]);
      h.autonomousPolicy.resolveForTarget.mockImplementation(
        async (input: { isMemberApproved?: boolean }) => ({
          autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
          result: evaluateAgentPublishPolicy({
            autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
            brandAllowsAutoPublish: input.isMemberApproved === true,
            channelAllowsAutoPublish: true,
          }),
        }),
      );

      await h.handler.createPost(
        {
          caption: 'Launch post',
          contentId: 'ingredient-1',
          sourceActionId: 'action-1',
          targets: [
            {
              credentialId: 'cred-1',
              platform: 'twitter',
              visibility: PostVisibility.PUBLIC,
            },
          ],
        },
        { ...confirmedContext('brand-1'), ...caller },
      );

      expect(h.postGroupsService.publishNow.mock.calls.length > 0).toBe(
        isPublished,
      );
    },
  );

  it.each([
    { convertingAccounts: ['cred-1', 'cred-2'], isSuccess: true },
    { convertingAccounts: ['cred-1'], isSuccess: false },
  ])(
    'follows the convert setting of every target account: $convertingAccounts',
    async ({ convertingAccounts, isSuccess }) => {
      const h = createHandler();
      h.ingredientsService.findOne.mockResolvedValue({
        brandId: 'brand-1',
        category: IngredientCategory.VIDEO,
        id: 'ingredient-1',
      });
      h.credentialsService.find.mockResolvedValue([
        { id: 'cred-1', isConnected: true, platform: 'INSTAGRAM' },
        { id: 'cred-2', isConnected: true, platform: 'INSTAGRAM' },
      ]);
      h.mediaReadinessService.evaluatePublishReadiness.mockResolvedValue({
        checkedAt: '2026-12-18T10:00:00.000Z',
        diagnostics: [
          {
            actual: '43.7Mbps',
            assetId: 'ingredient-1',
            code: 'media_video_bitrate_above_maximum',
            kind: 'video',
            limit: 'maximum 25Mbps',
            message: 'instagram: Video bitrate 43.7Mbps is too high.',
            platform: CredentialPlatform.INSTAGRAM,
            property: 'videoBitrate',
            severity: 'error',
          },
        ],
        isBlocked: true,
      });
      h.channelVideoService.usesConvertedCopy.mockImplementation(
        async ({ credentialId }: { credentialId: string }) =>
          convertingAccounts.includes(credentialId),
      );

      const result = await h.handler.createPost(
        {
          caption: 'Launch post',
          contentId: 'ingredient-1',
          sourceActionId: 'action-1',
          targets: ['cred-1', 'cred-2'].map((credentialId) => ({
            credentialId,
            platform: 'instagram',
            visibility: PostVisibility.PUBLIC,
          })),
        },
        confirmedContext('brand-1'),
      );

      expect(result.success).toBe(isSuccess);
      expect(h.postGroupsService.create.mock.calls.length > 0).toBe(isSuccess);
      expect(JSON.stringify(result)).toContain('43.7Mbps');
      expect(JSON.stringify(result).includes('A converted copy')).toBe(
        isSuccess,
      );
    },
  );

  it('blocks an off-spec asset before the release is created', async () => {
    const {
      credentialsService,
      handler,
      ingredientsService,
      mediaReadinessService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.VIDEO,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
    ]);
    mediaReadinessService.evaluatePublishReadiness.mockResolvedValue({
      checkedAt: '2026-09-19T10:00:00.000Z',
      diagnostics: [
        {
          actual: '1200s',
          assetId: 'ingredient-1',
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
    });

    const result = await handler.createPost(
      {
        caption: 'Launch post',
        contentId: 'ingredient-1',
        sourceActionId: 'action-1',
        targets: [
          {
            credentialId: 'cred-1',
            platform: 'twitter',
            visibility: PostVisibility.PUBLIC,
          },
        ],
      },
      confirmedContext('brand-1'),
    );

    expect(mediaReadinessService.evaluatePublishReadiness).toHaveBeenCalledWith(
      {
        assetIds: ['ingredient-1'],
        organizationId: 'org-1',
        platforms: [CredentialPlatform.TWITTER],
      },
    );
    expect(result.success).toBe(false);
    expect(result.error).toContain('1200s');
    expect(postGroupsService.create).not.toHaveBeenCalled();
    expect(postGroupsService.publishNow).not.toHaveBeenCalled();
  });

  it('publishes but surfaces warning diagnostics on the publish card', async () => {
    const {
      credentialsService,
      handler,
      ingredientsService,
      mediaReadinessService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
    ]);
    const warning = {
      actual: '4:1',
      assetId: 'ingredient-1',
      code: 'media_aspect_ratio_out_of_tolerance',
      kind: 'image',
      limit: '16:9 (±10%)',
      message: 'twitter: Aspect ratio 4:1 is outside the accepted ratios.',
      platform: CredentialPlatform.TWITTER,
      property: 'aspectRatio',
      severity: 'warning',
    };
    mediaReadinessService.evaluatePublishReadiness.mockResolvedValue({
      checkedAt: '2026-09-19T10:00:00.000Z',
      diagnostics: [warning],
      isBlocked: false,
    });

    const result = await handler.createPost(
      {
        caption: 'Launch post',
        contentId: 'ingredient-1',
        sourceActionId: 'action-1',
        targets: [
          {
            credentialId: 'cred-1',
            platform: 'twitter',
            visibility: PostVisibility.PUBLIC,
          },
        ],
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(true);
    expect(postGroupsService.create).toHaveBeenCalled();
    expect(result.data).toEqual(
      expect.objectContaining({ mediaDiagnostics: [warning] }),
    );
  });

  it('does not publish when policy denies auto-publish and returns an approval next action', async () => {
    const {
      agentPublishAuditsService,
      agentStrategiesService,
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    agentStrategiesService.findOne.mockResolvedValue({
      autonomyMode: AgentAutonomyMode.SUPERVISED,
      publishPolicy: { autoPublishEnabled: true },
    });
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
    ]);

    const result = await handler.createPost(
      {
        caption: 'Launch post',
        contentId: 'ingredient-1',
        sourceActionId: 'action-1',
        targets: [
          {
            credentialId: 'cred-1',
            platform: 'twitter',
            visibility: PostVisibility.PUBLIC,
          },
        ],
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(true);
    expect(postGroupsService.publishNow).not.toHaveBeenCalled();
    expect(result.data).toEqual(
      expect.objectContaining({ requiredAction: 'approval' }),
    );
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        requiresConfirmation: true,
        title: 'Publish requires approval',
        type: 'publish_post_card',
      }),
    );
    expect(agentPublishAuditsService.createAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        decision: AgentPublishDecision.DENIED,
      }),
    );
  });
});

describe('AgentPublishToolHandler: YouTube is available only in the Genfeed app', () => {
  const mcpStartedTurn = {
    generationEntry: {
      attribution: GenerationEntryAttribution.SERVER_VERIFIED,
      channel: GenerationEntryChannel.MCP,
    },
    origin: ActionOrigin.AGENT,
  };

  function withChannels() {
    const created = createHandler();
    created.ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.VIDEO,
      id: 'ingredient-1',
    });
    created.credentialsService.find.mockResolvedValue([
      { id: 'cred-linkedin', platform: 'LINKEDIN' },
      { id: 'cred-youtube', platform: CredentialPlatform.YOUTUBE },
    ]);
    return created;
  }

  function cardPlatforms(result: AgentToolResult): string[] {
    return (
      requireUiAction(result.nextActions, 'publish_post_card').targets ?? []
    ).map((target) => String(target.platform));
  }

  it('leaves YouTube off the card of a turn started from an MCP client', async () => {
    const { handler } = withChannels();

    const result = await runWithActionOrigin(mcpStartedTurn, () =>
      handler.buildPublishCardResult(
        {
          caption: 'Launch clip',
          contentId: 'ingredient-1',
          visibility: PostVisibility.PUBLIC,
        },
        scopedContext('brand-1'),
      ),
    );

    expect(result.success).toBe(true);
    expect(cardPlatforms(result)).toEqual([CredentialPlatform.LINKEDIN]);
  });

  it('refuses a card or a post that asks for YouTube from outside the app', async () => {
    const { handler } = withChannels();

    await expect(
      runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
        handler.buildPublishCardResult(
          {
            caption: 'Launch clip',
            contentId: 'ingredient-1',
            platforms: ['youtube'],
            visibility: PostVisibility.PUBLIC,
          },
          scopedContext('brand-1'),
        ),
      ),
    ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
    await expect(
      runWithActionOrigin(mcpStartedTurn, () =>
        handler.createPost(
          {
            caption: 'Launch clip',
            contentId: 'ingredient-1',
            platforms: ['youtube'],
          },
          scopedContext('brand-1'),
        ),
      ),
    ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
  });

  it('keeps YouTube on the card of a turn a member started in the app', async () => {
    const { handler } = withChannels();

    const result = await runWithActionOrigin(
      { origin: ActionOrigin.AGENT },
      () =>
        handler.buildPublishCardResult(
          {
            caption: 'Launch clip',
            contentId: 'ingredient-1',
            visibility: PostVisibility.PUBLIC,
          },
          scopedContext('brand-1'),
        ),
    );

    expect(cardPlatforms(result)).toEqual(
      expect.arrayContaining([
        CredentialPlatform.LINKEDIN,
        CredentialPlatform.YOUTUBE,
      ]),
    );
  });
});

describe('AgentPublishToolHandler server-owned confirmation (#4306)', () => {
  it('renders a publish card instead of scheduling when the model forges confirmed:true without a card', async () => {
    const {
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
    ]);

    const result = await handler.createPost(
      {
        caption: 'Launch post',
        confirmed: true,
        contentId: 'ingredient-1',
        platforms: ['twitter'],
        scheduledAt: '2026-09-10T12:00:00.000Z',
        sourceActionId: 'forged-action-id',
      },
      scopedContext('brand-1'),
    );

    expect(result.success).toBe(true);
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        requiresConfirmation: true,
        type: 'publish_post_card',
      }),
    );
    expect(postGroupsService.create).not.toHaveBeenCalled();
    expect(postGroupsService.publishNow).not.toHaveBeenCalled();
  });

  it('publishes when the card-button resume presents a verified sourceActionId', async () => {
    const {
      cacheService,
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
    ]);
    cacheService.get.mockResolvedValueOnce({
      organizationId: 'org-1',
      sourceActionId: 'verified-action-id',
      threadId: 'thread-1',
      toolName: 'create_post',
    });

    const result = await handler.createPost(
      {
        caption: 'Launch post',
        contentId: 'ingredient-1',
        sourceActionId: 'verified-action-id',
        targets: [
          {
            credentialId: 'cred-1',
            platform: 'twitter',
            visibility: PostVisibility.PUBLIC,
          },
        ],
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(true);
    expect(postGroupsService.create).toHaveBeenCalled();
  });

  it('rejects publishing when sourceActionId does not match a persisted confirmation', async () => {
    const {
      cacheService,
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
    ]);
    cacheService.get.mockResolvedValueOnce(null);

    const result = await handler.createPost(
      {
        caption: 'Launch post',
        contentId: 'ingredient-1',
        sourceActionId: 'unknown-action-id',
        targets: [
          {
            credentialId: 'cred-1',
            platform: 'twitter',
            visibility: PostVisibility.PUBLIC,
          },
        ],
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain(
      'sourceActionId does not match a persisted publish card.',
    );
    expect(postGroupsService.create).not.toHaveBeenCalled();
  });

  it('rejects confirmed:true on the MCP surface without publishing', async () => {
    const { handler, postGroupsService, postsService } = createHandler();

    const result = await runWithActionOrigin(
      { origin: ActionOrigin.MCP },
      async () => {
        const direct = await handler.createPost(
          {
            confirmed: true,
            content: 'Draft text',
            contentId: 'ingredient-1',
            platforms: ['twitter'],
          },
          scopedContext('brand-1'),
        );
        const prepared = await handler.preparePost(
          {
            confirmed: true,
            contentId: 'ingredient-1',
            platforms: ['twitter'],
          },
          scopedContext('brand-1'),
        );
        return { direct, prepared };
      },
    );

    expect(result.direct).toEqual(
      expect.objectContaining({
        creditsUsed: 0,
        error: expect.stringContaining('create_scheduled_release'),
        success: false,
      }),
    );
    expect(result.prepared).toEqual(
      expect.objectContaining({
        creditsUsed: 0,
        error: expect.stringContaining('create_scheduled_release'),
        success: false,
      }),
    );
    expect(result.prepared.nextActions).toBeUndefined();
    expect(postGroupsService.create).not.toHaveBeenCalled();
    expect(postGroupsService.publishNow).not.toHaveBeenCalled();
    expect(postsService.create).not.toHaveBeenCalled();
  });

  it('keeps the in-app confirmation card when confirmed:true is not an MCP call', async () => {
    const {
      credentialsService,
      handler,
      ingredientsService,
      postGroupsService,
    } = createHandler();
    ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
    });
    credentialsService.find.mockResolvedValue([
      { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
    ]);

    const result = await runWithActionOrigin(
      { origin: ActionOrigin.AGENT },
      () =>
        handler.createPost(
          {
            caption: 'Launch post',
            confirmed: true,
            contentId: 'ingredient-1',
            platforms: ['twitter'],
            sourceActionId: 'forged-action-id',
          },
          scopedContext('brand-1'),
        ),
    );

    expect(result.success).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.nextActions?.[0]).toEqual(
      expect.objectContaining({
        requiresConfirmation: true,
        type: 'publish_post_card',
      }),
    );
    expect(postGroupsService.create).not.toHaveBeenCalled();
    expect(postGroupsService.publishNow).not.toHaveBeenCalled();
  });
});

describe('a ready post for a finished asset', () => {
  const LINKEDIN = { id: 'cred-linkedin', platform: 'LINKEDIN' };

  function createReadyHandler(
    credentials: Array<{ id: string; platform: string }> = [LINKEDIN],
    ingredient: Record<string, unknown> = {},
  ) {
    const fixture = createHandler();
    fixture.ingredientsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id: 'ingredient-1',
      status: 'GENERATED',
      ...ingredient,
    });
    fixture.credentialsService.find.mockResolvedValue(credentials);
    return fixture;
  }

  function readCard(result: AgentToolResult) {
    const card = result.nextActions?.[0];
    if (card?.type !== 'publish_post_card') {
      throw new Error(`Expected a publish card, got ${card?.type}`);
    }
    return card;
  }

  it('recommends only the channels the asset can go to', async () => {
    const beehiiv = { id: 'cred-beehiiv', platform: 'BEEHIIV' };
    const { handler } = createReadyHandler([LINKEDIN, beehiiv]);

    const card = readCard(
      await handler.preparePost(
        { caption: 'Launch day', contentId: 'ingredient-1' },
        scopedContext('brand-1'),
      ),
    );

    expect(card.platforms).toEqual(['linkedin']);
    expect(
      card.targets?.map(({ credentialId, isSelected }) => [
        credentialId,
        isSelected,
      ]),
    ).toEqual([
      ['cred-linkedin', true],
      ['cred-beehiiv', false],
    ]);
  });

  it('keeps a channel the person named selected, with what blocks it', async () => {
    const beehiiv = { id: 'cred-beehiiv', platform: 'BEEHIIV' };
    const { handler } = createReadyHandler([LINKEDIN, beehiiv]);

    const card = readCard(
      await handler.preparePost(
        {
          caption: 'Launch day',
          contentId: 'ingredient-1',
          platforms: ['beehiiv'],
        },
        scopedContext('brand-1'),
      ),
    );

    const target = card.targets?.find(
      (entry) => entry.credentialId === 'cred-beehiiv',
    );
    expect(target?.isSelected).toBe(true);
    expect(target?.blockers.length).toBeGreaterThan(0);
  });

  it('puts the copy written for each channel on that channel', async () => {
    const { handler } = createReadyHandler([
      LINKEDIN,
      { id: 'cred-twitter', platform: 'TWITTER' },
    ]);

    const card = readCard(
      await handler.preparePost(
        {
          caption: 'Shared copy',
          channelCaptions: [{ caption: 'For LinkedIn', platform: 'LinkedIn' }],
          contentId: 'ingredient-1',
        },
        scopedContext('brand-1'),
      ),
    );

    expect(
      card.targets?.map(({ caption, platform }) => [platform, caption]),
    ).toEqual([
      ['linkedin', 'For LinkedIn'],
      ['twitter', 'Shared copy'],
    ]);
  });

  it('suggests a time with what it is based on', async () => {
    const { handler } = createReadyHandler();

    const card = readCard(
      await handler.preparePost(
        { caption: 'Hi', contentId: 'ingredient-1', suggestTime: true },
        scopedContext('brand-1'),
      ),
    );

    expect(card.scheduledAt).toBe('2099-07-18T09:00:00.000Z');
    expect(card.timeSuggestion).toMatchObject({
      basis: 'learned',
      postCount: 24,
    });
  });

  it("keeps the person's own time over a suggested one", async () => {
    const { handler } = createReadyHandler();

    const card = readCard(
      await handler.preparePost(
        {
          caption: 'Hi',
          contentId: 'ingredient-1',
          scheduledAt: '2099-01-01T08:00:00.000Z',
          suggestTime: true,
        },
        scopedContext('brand-1'),
      ),
    );

    expect(card.scheduledAt).toBe('2099-01-01T08:00:00.000Z');
    expect(card.timeSuggestion).toBeUndefined();
  });

  it.each([
    ['PROCESSING', 'still being made'],
    ['FAILED', 'could not be made'],
  ])('offers no post for a %s asset', async (status, reason) => {
    const { handler } = createReadyHandler([LINKEDIN], { status });

    const result = await handler.preparePost(
      { caption: 'Hi', contentId: 'ingredient-1' },
      scopedContext('brand-1'),
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain(reason);
    expect(result.nextActions).toBeUndefined();
  });

  it('does not publish an asset that failed after its card was shown', async () => {
    const { handler, postGroupsService } = createReadyHandler([LINKEDIN], {
      status: 'FAILED',
    });

    const result = await handler.createPost(
      {
        caption: 'Hi',
        confirmed: true,
        contentId: 'ingredient-1',
        platforms: ['linkedin'],
        sourceActionId: 'card-1',
      },
      confirmedContext('brand-1'),
    );

    expect(result.success).toBe(false);
    expect(
      await postGroupsService.countByIdempotencyKeyPrefix('org-1', ''),
    ).toBe(0);
  });

  it('makes one post when a card is sent again with edits', async () => {
    const { handler, postGroupsService } = createReadyHandler();
    const submit = (caption: string, scheduledAt: string) =>
      handler.createPost(
        {
          caption,
          confirmed: true,
          contentId: 'ingredient-1',
          platforms: ['linkedin'],
          scheduledAt,
          sourceActionId: 'card-1',
        },
        confirmedContext('brand-1'),
      );

    const first = await submit('First copy', '2099-07-18T09:00:00.000Z');
    const second = await submit('Edited copy', '2099-07-19T09:00:00.000Z');

    expect(first.success).toBe(true);
    expect(
      await postGroupsService.countByIdempotencyKeyPrefix('org-1', ''),
    ).toBe(1);
    expect(second).toMatchObject({
      data: { postIds: ['target-1'], totalCreated: 1 },
      success: true,
    });
    expect(second.data?.existingReleaseSummary).toContain('already scheduled');
  });

  it('gives the same card for a repeated request until it made a post', async () => {
    const { handler } = createReadyHandler();
    const offer = async () =>
      readCard(
        await handler.preparePost(
          { caption: 'Hi', contentId: 'ingredient-1', suggestTime: true },
          scopedContext('brand-1'),
        ),
      ).id;

    const first = await offer();
    expect(await offer()).toBe(first);

    await handler.createPost(
      {
        caption: 'Hi',
        confirmed: true,
        contentId: 'ingredient-1',
        platforms: ['linkedin'],
        scheduledAt: '2099-07-18T09:00:00.000Z',
        sourceActionId: first,
      },
      confirmedContext('brand-1'),
    );
    expect(await offer()).not.toBe(first);
  });

  describe('with no connected channel', () => {
    function createUnconnectedHandler() {
      const fixture = createReadyHandler([]);
      const drafts: Array<Record<string, unknown> & { id: string }> = [];
      fixture.postsService.create.mockImplementation(
        async (input: Record<string, unknown>) => {
          const draft = { ...input, id: `draft-${drafts.length + 1}` };
          drafts.push(draft);
          return draft;
        },
      );
      fixture.postsService.find.mockImplementation(async () => drafts);
      return { ...fixture, drafts };
    }

    it('keeps the post as a draft with the asset and offers to connect', async () => {
      const { drafts, handler } = createUnconnectedHandler();

      const result = await handler.preparePost(
        {
          channelCaptions: [{ caption: 'Launch day', platform: 'instagram' }],
          contentId: 'ingredient-1',
        },
        scopedContext('brand-1'),
      );

      expect(result.error).toBeUndefined();
      expect(result.success).toBe(true);
      expect(drafts).toHaveLength(1);
      expect(drafts[0]).toMatchObject({
        description: 'Launch day',
        ingredients: ['ingredient-1'],
      });
      expect(result.nextActions?.map((action) => action.type)).toContain(
        'oauth_connect_card',
      );
      expect(result.nextActions?.map((action) => action.type)).not.toContain(
        'publish_post_card',
      );
    });

    it('does not save a second draft for a repeated request', async () => {
      const { drafts, handler } = createUnconnectedHandler();
      const params = { contentId: 'ingredient-1' };

      await handler.preparePost(params, scopedContext('brand-1'));
      const result = await handler.preparePost(
        params,
        scopedContext('brand-1'),
      );

      expect(result.success).toBe(true);
      expect(drafts).toHaveLength(1);
    });

    it('saves nothing when another tool only asks for the card', async () => {
      const { drafts, handler } = createUnconnectedHandler();

      const result = await handler.buildPublishCardResult(
        { contentId: 'ingredient-1', visibility: PostVisibility.PUBLIC },
        scopedContext('brand-1'),
      );

      expect(result.success).toBe(false);
      expect(drafts).toHaveLength(0);
    });
  });
});

describe('repurpose_post through the MCP (#10583)', () => {
  const mcpContext = (): ToolExecutionContext => ({
    organizationId: 'org-1',
    userId: 'user-1',
  });

  function repurposeFrom(brandId: string | undefined) {
    const repurposeService: RepurposeServiceFake = {
      repurpose: async ({ platform, postId }) => ({
        adjustments: [],
        draft: { id: `${postId}-${platform}-draft` },
      }),
    };
    const f = createHandler(repurposeService);
    f.postsService.findOneSelect.mockResolvedValue({ brandId });
    return f;
  }

  const repurposeParams = {
    mode: PostRepurposeMode.DETERMINISTIC,
    platform: 'linkedin',
    postId: 'post-1',
  };

  it('returns the new draft for a call with no thread and no validated scope', async () => {
    const f = repurposeFrom('brand-1');

    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.repurposePost(repurposeParams, mcpContext()),
    );

    expect(result).toMatchObject({
      data: { id: 'post-1-linkedin-draft', status: 'draft' },
      success: true,
    });
  });

  it('refuses a source post whose brand the caller cannot use', async () => {
    const f = repurposeFrom('brand-2');
    f.agentScopeContextService.assertBrandAuthorized.mockRejectedValueOnce(
      new ForbiddenException('Brand access denied'),
    );

    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.repurposePost(repurposeParams, mcpContext()),
    );

    expect(result).toMatchObject({
      error: 'Brand access denied',
      success: false,
    });
  });

  it('still requires a validated scope outside the MCP', async () => {
    const f = repurposeFrom('brand-1');

    const result = await f.handler.repurposePost(repurposeParams, mcpContext());

    expect(result.success).toBe(false);
  });
});

describe('repurpose_post from an imported own-account post', () => {
  const mcpContext = (): ToolExecutionContext => ({
    organizationId: 'org-1',
    userId: 'user-1',
  });
  const importParams = {
    mode: PostRepurposeMode.DETERMINISTIC,
    platform: 'linkedin',
    sourcePostId: 'sp-1',
  };

  function repurposeImport(library: Partial<SourcePostLibraryFake> = {}) {
    const sourcePostLibrary = {
      findBrandId: vi.fn().mockResolvedValue('brand-1'),
      saveAsPost: vi.fn().mockResolvedValue({
        ingredientIds: ['ing-1'],
        isCreated: true,
        postId: 'saved-post',
      }),
      ...library,
    };
    const f = createHandler(
      {
        repurpose: async ({ platform, postId }) => ({
          adjustments: [],
          draft: { id: `${postId}-${platform}-draft` },
        }),
      },
      sourcePostLibrary,
    );
    f.postsService.findOneSelect.mockResolvedValue({ brandId: 'brand-1' });
    return { ...f, sourcePostLibrary };
  }

  it('saves the imported post, then repurposes the saved post', async () => {
    const f = repurposeImport();

    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.repurposePost(importParams, mcpContext()),
    );

    expect(f.sourcePostLibrary.findBrandId).toHaveBeenCalledWith(
      'sp-1',
      'org-1',
    );
    expect(f.sourcePostLibrary.saveAsPost).toHaveBeenCalledWith('sp-1', {
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    });
    expect(result).toMatchObject({
      data: { id: 'saved-post-linkedin-draft', status: 'draft' },
      success: true,
    });
  });

  it('checks the brand before copying any media', async () => {
    const f = repurposeImport();
    f.agentScopeContextService.assertBrandAuthorized.mockRejectedValueOnce(
      new ForbiddenException('Brand access denied'),
    );

    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.repurposePost(importParams, mcpContext()),
    );

    expect(result).toMatchObject({
      error: 'Brand access denied',
      success: false,
    });
    expect(f.sourcePostLibrary.saveAsPost).not.toHaveBeenCalled();
  });

  it('reports an imported post outside the organization as not found', async () => {
    const f = repurposeImport({ findBrandId: vi.fn().mockResolvedValue(null) });

    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.repurposePost(importParams, mcpContext()),
    );

    expect(result).toMatchObject({
      error: 'Source post sp-1 not found',
      success: false,
    });
    expect(f.sourcePostLibrary.saveAsPost).not.toHaveBeenCalled();
  });

  it('asks to retry while the video is still being copied', async () => {
    const f = repurposeImport({
      saveAsPost: vi
        .fn()
        .mockRejectedValue(
          new SourcePostMediaPendingError('The video is still being copied.'),
        ),
    });

    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.repurposePost(importParams, mcpContext()),
    );

    expect(result).toMatchObject({
      error: 'The video is still being copied.',
      success: false,
    });
  });

  it('needs either a post or an imported post', async () => {
    const f = repurposeImport();

    const result = await f.handler.repurposePost(
      { mode: PostRepurposeMode.DETERMINISTIC, platform: 'linkedin' },
      mcpContext(),
    );

    expect(result.success).toBe(false);
    expect(f.sourcePostLibrary.findBrandId).not.toHaveBeenCalled();
  });
});

describe('create_post mediaUrls through the MCP (#9673)', () => {
  const LIBRARY = {
    'img-1': { brandId: 'brand-1', category: 'IMAGE', status: 'UPLOADED' },
    'img-2': { brandId: 'brand-1', category: 'IMAGE', status: 'GENERATED' },
    'img-3': { brandId: 'brand-1', category: 'IMAGE', status: 'UPLOADED' },
    'img-pending': {
      brandId: 'brand-1',
      category: 'IMAGE',
      status: 'PROCESSING',
    },
    'img-other-brand': {
      brandId: 'brand-2',
      category: 'IMAGE',
      status: 'UPLOADED',
    },
    'vid-1': { brandId: 'brand-1', category: 'VIDEO', status: 'GENERATED' },
    // Generated media: the served URL carries the storage id from `s3Key`,
    // which is not the ingredient id (#10582).
    'cmgen-img': {
      brandId: 'brand-1',
      category: 'IMAGE',
      s3Key: 'ingredients/images/8f14e45f-ceea-467a-9575-0a9c4a1b2c3d',
      status: 'GENERATED',
    },
    'cmgen-vid': {
      brandId: 'brand-1',
      category: 'VIDEO',
      s3Key: 'ingredients/videos/0b6e1a52-77c3-4d10-9a4e-5f2d8c3e9b10',
      status: 'GENERATED',
    },
  } as const;

  function mcpDraft(params: Record<string, unknown>) {
    const f = createHandler();
    f.ingredientsService.findOne.mockImplementation(
      async (where: { id?: string; s3Key?: string }) => {
        const entries = Object.entries(LIBRARY) as Array<
          [string, { s3Key?: string }]
        >;
        const hit = entries.find(([id, row]) =>
          where.id !== undefined ? id === where.id : row.s3Key === where.s3Key,
        );
        return hit ? { id: hit[0], ...hit[1] } : null;
      },
    );
    f.postsService.create.mockImplementation(
      async (dto: Record<string, unknown>) => ({ id: 'post-1', ...dto }),
    );
    const run = runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.createPost(
        {
          content: 'Carousel caption',
          // Only a new draft has to name its network.
          ...('postId' in params ? {} : { platform: 'instagram' }),
          ...params,
        },
        scopedContext('brand-1'),
      ),
    );
    return { ...f, run };
  }

  const url = (kind: 'images' | 'videos', id: string) =>
    `https://cdn.test/ingredients/${kind}/${id}`;

  it('refuses a blank postId instead of creating a second draft', async () => {
    const { postsService, run } = mcpDraft({
      postId: ' ',
      brandId: 'brand-1',
      mediaUrls: [url('images', 'img-1')],
    });

    await expect(run).resolves.toMatchObject({
      error: 'Use the postId and brandId of the saved draft.',
      success: false,
    });
    expect(postsService.create).not.toHaveBeenCalled();
    expect(postsService.patch).not.toHaveBeenCalled();
  });

  describe('a draft that already exists (postId)', () => {
    function attachTo(params: Record<string, unknown>) {
      const f = mcpDraft({
        brandId: 'brand-1',
        content: undefined,
        postId: 'post-1',
        ...params,
      });
      f.postsService.patch.mockImplementation(
        async (id: string, dto: Record<string, unknown>) => ({
          id,
          label: 'Agent post',
          ...dto,
        }),
      );
      return f;
    }

    it('replaces the media with the URLs given', async () => {
      const f = attachTo({ mediaUrls: [url('videos', 'vid-1')] });

      const result = await f.run;

      expect(result.success).toBe(true);
      expect(f.postsService.patch).toHaveBeenCalledWith(
        'post-1',
        { category: 'VIDEO', ingredients: ['vid-1'] },
        [],
        expect.objectContaining({ brandId: 'brand-1' }),
      );
    });

    it('removes the media when mediaUrls is an empty list', async () => {
      const f = attachTo({ mediaUrls: [] });

      const result = await f.run;

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({ media: [] });
      expect(f.postsService.patch).toHaveBeenCalledWith(
        'post-1',
        { category: 'TEXT', ingredients: [] },
        [],
        expect.objectContaining({ brandId: 'brand-1' }),
      );
    });

    it('rewrites the text in place and leaves the media alone when mediaUrls is left out', async () => {
      const f = attachTo({ content: 'Reworded caption' });

      const result = await f.run;

      expect(result.success).toBe(true);
      expect(f.postsService.patch).toHaveBeenCalledWith(
        'post-1',
        { description: 'Reworded caption' },
        [],
        expect.objectContaining({ brandId: 'brand-1' }),
      );
      expect(f.postsService.create).not.toHaveBeenCalled();
    });

    it('says what to send when the call changes nothing', async () => {
      const f = attachTo({});

      await expect(f.run).resolves.toMatchObject({
        error: expect.stringContaining('empty mediaUrls list to remove'),
        success: false,
      });
      expect(f.postsService.patch).not.toHaveBeenCalled();
      expect(f.postsService.create).not.toHaveBeenCalled();
    });
  });

  it('saves a draft whose media matches the URLs, in order', async () => {
    const f = mcpDraft({
      mediaUrls: [
        url('images', 'img-3'),
        url('images', 'img-1'),
        url('images', 'img-2'),
      ],
    });

    const result = await f.run;

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      media: [
        { assetId: 'img-3', order: 0 },
        { assetId: 'img-1', order: 1 },
        { assetId: 'img-2', order: 2 },
      ],
    });
    await expect(
      f.postsService.create.mock.results[0].value,
    ).resolves.toMatchObject({
      category: 'IMAGE',
      ingredients: ['img-3', 'img-1', 'img-2'],
    });
  });

  it('takes the signed image url that get_assets returns', async () => {
    const f = mcpDraft({
      mediaUrls: [
        'https://cdn.genfeed.ai/ingredients/images/8f14e45f-ceea-467a-9575-0a9c4a1b2c3d?Expires=1790000000&Signature=abc&Key-Pair-Id=K1',
      ],
    });

    const result = await f.run;

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({
      media: [{ assetId: 'cmgen-img', order: 0 }],
    });
    await expect(
      f.postsService.create.mock.results[0].value,
    ).resolves.toMatchObject({
      category: 'IMAGE',
      ingredients: ['cmgen-img'],
    });
  });

  it('takes the signed video url that get_job_status returns', async () => {
    const f = mcpDraft({
      mediaUrls: [
        'https://cdn.genfeed.ai/ingredients/videos/0b6e1a52-77c3-4d10-9a4e-5f2d8c3e9b10?Expires=1790000000&Signature=abc&Key-Pair-Id=K1',
      ],
    });

    const result = await f.run;

    expect(result.success).toBe(true);
    await expect(
      f.postsService.create.mock.results[0].value,
    ).resolves.toMatchObject({
      category: 'VIDEO',
      ingredients: ['cmgen-vid'],
    });
  });

  it('refuses the same asset named by its id and by its served url', async () => {
    const f = mcpDraft({
      mediaUrls: [
        url('images', 'cmgen-img'),
        'https://cdn.genfeed.ai/ingredients/images/8f14e45f-ceea-467a-9575-0a9c4a1b2c3d?Expires=1',
      ],
    });

    const result = await f.run;

    expect(result).toMatchObject({
      error: expect.stringContaining('more than once'),
      success: false,
    });
  });

  it('saves a video draft as a video post', async () => {
    const f = mcpDraft({ mediaUrls: [url('videos', 'vid-1')] });

    const result = await f.run;

    expect(result.success).toBe(true);
    await expect(
      f.postsService.create.mock.results[0].value,
    ).resolves.toMatchObject({
      category: 'VIDEO',
      ingredients: ['vid-1'],
    });
  });

  it('still saves a text-only draft without media', async () => {
    const f = mcpDraft({});

    const result = await f.run;

    expect(result.success).toBe(true);
    await expect(
      f.postsService.create.mock.results[0].value,
    ).resolves.toMatchObject({
      ingredients: [],
    });
  });

  it.each([
    [
      'an external URL',
      ['https://example.com/photo.jpg'],
      'not a Library asset',
    ],
    [
      'an unknown asset',
      [url('images', 'missing')],
      'not found in the Library',
    ],
    [
      'another brand asset',
      [url('images', 'img-other-brand')],
      'different brand',
    ],
    ['an unfinished upload', [url('images', 'img-pending')], 'not ready yet'],
    [
      'a repeated asset',
      [url('images', 'img-1'), url('images', 'img-1')],
      'more than once',
    ],
    [
      'images mixed with a video',
      [url('images', 'img-1'), url('videos', 'vid-1')],
      'not a mix',
    ],
  ])(
    'fails the call for %s instead of dropping it',
    async (_name, mediaUrls, message) => {
      const f = mcpDraft({ mediaUrls });

      const result = await f.run;

      expect(result).toMatchObject({
        error: expect.stringContaining(message),
        success: false,
      });
      expect(f.postsService.create).not.toHaveBeenCalled();
    },
  );

  it('rejects more images than the target channel carousel takes', async () => {
    const f = mcpDraft({
      mediaUrls: Array.from({ length: 21 }, (_, index) =>
        url('images', `img-${index}`),
      ),
      platforms: ['instagram'],
    });

    const result = await f.run;

    expect(result).toMatchObject({
      error: expect.stringContaining('Instagram carousels take 2-20 images'),
      success: false,
    });
    expect(f.postsService.create).not.toHaveBeenCalled();
  });
});

describe('proactive publishing review boundary', () => {
  it('retains scheduled supervised content as a draft and links the same posts to review', async () => {
    const h = createHandler();
    h.agentStrategiesService.findOne.mockResolvedValue({
      autonomyMode: AgentAutonomyMode.SUPERVISED,
      publishPolicy: { autoPublishEnabled: true },
    });
    h.ingredientsService.findOne.mockResolvedValue({
      id: 'ingredient-1',
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
    });
    h.credentialsService.find.mockResolvedValue([
      { id: 'cred-1', isConnected: true, platform: 'TWITTER' },
    ]);
    const result = await h.handler.createPost(
      {
        contentId: 'ingredient-1',
        caption: 'Review me',
        platforms: ['twitter'],
        scheduledAt: '2030-01-01T10:00:00Z',
      },
      { ...scopedContext('brand-1'), isProactive: true },
    );
    expect(result.success).toBe(true);
    expect(h.autonomousPolicy.resolveForTarget).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        brandId: 'brand-1',
        strategyId: 'strategy-1',
        credentialId: 'cred-1',
      }),
    );
    expect(h.postGroupsService.create).toHaveBeenCalledWith(
      'org-1',
      'user-1',
      expect.objectContaining({
        status: ReleaseStatus.DRAFT,
        targets: [expect.objectContaining({ platform: 'twitter' })],
      }),
      expect.any(String),
      expect.any(Object),
    );
    const target = h.postGroupsService.create.mock.calls[0]?.[2].targets[0];
    expect(target?.scheduledAt).toBeUndefined();
    expect(h.postGroupsService.publishNow).not.toHaveBeenCalled();
    expect(h.turboRunService.createManualReviewTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({
        agentStrategyId: 'strategy-1',
        items: [
          expect.objectContaining({
            postId: 'target-1',
            workflowExecutionId: 'run-1',
          }),
        ],
      }),
      'user-1',
      'org-1',
      expect.stringContaining('agent-review:'),
    );
  });
  it('denies rescheduling a supervised strategy post before calling the scheduler', async () => {
    const h = createHandler();
    h.postsService.findOne.mockResolvedValue({
      id: 'post-1',
      brandId: 'brand-1',
      groupId: 'group-1',
    });
    const result = await h.handler.schedulePost(
      { postId: 'post-1', scheduledAt: '2030-01-01T10:00:00Z' },
      { ...scopedContext('brand-1'), isProactive: true },
    );
    expect(result.success).toBe(false);
    expect(result.data).toEqual({ id: 'post-1', requiredAction: 'approval' });
  });
});

it('creates proactive text as canonical channel targets and review items, never standalone drafts', async () => {
  const f = createHandler();
  f.agentStrategiesService.findOne.mockResolvedValue({
    autonomyMode: AgentAutonomyMode.SUPERVISED,
    publishPolicy: { autoPublishEnabled: true },
  });
  f.credentialsService.find.mockResolvedValue([
    { id: 'cred', isConnected: true, platform: 'TWITTER' },
  ]);
  const result = await f.handler.createPost(
    { content: 'A scoped text draft.', platform: 'twitter' },
    { ...scopedContext('brand-1'), isProactive: true },
  );
  expect(result.success).toBe(true);
  expect(f.postsService.create).not.toHaveBeenCalled();
  expect(f.postGroupsService.create).toHaveBeenCalledWith(
    'org-1',
    'user-1',
    expect.objectContaining({
      brandId: 'brand-1',
      status: ReleaseStatus.DRAFT,
      media: [],
    }),
    expect.any(String),
    expect.objectContaining({
      agentStrategyId: 'strategy-1',
      workflowExecutionId: 'run-1',
    }),
  );
  expect(f.turboRunService.createManualReviewTurboRun).toHaveBeenCalledWith(
    expect.objectContaining({
      items: [
        expect.objectContaining({ postId: 'target-1', platform: 'twitter' }),
      ],
    }),
    'user-1',
    'org-1',
    expect.any(String),
  );
  expect(f.postGroupsService.publishNow).not.toHaveBeenCalled();
});

describe('authorized proactive text draft constraint', () => {
  function constrainedHandler() {
    const f = createHandler();
    f.credentialsService.find.mockResolvedValue([
      { id: 'credential', isConnected: true, platform: 'LINKEDIN' },
    ]);
    return {
      ...f,
      ctx: {
        ...scopedContext('brand-1'),
        isProactive: true,
        proactiveTextDraftOnly: true as const,
      },
    };
  }

  it('keeps canonical targets unscheduled and review-bound when current policy permits publishing', async () => {
    const f = constrainedHandler();
    const result = await f.handler.createPost(
      {
        content: 'Draft under the admitted supervised run.',
        platforms: ['linkedin'],
        scheduledAt: '2099-01-01T10:00:00Z',
      },
      f.ctx,
    );
    expect(result).toMatchObject({
      success: true,
      data: { requiredAction: 'approval', postIds: ['target-1'] },
    });
    expect(f.autonomousPolicy.resolveForTarget).toHaveBeenCalledOnce();
    const release = f.postGroupsService.create.mock.calls[0][2];
    expect(release.status).toBe(ReleaseStatus.DRAFT);
    expect(release).not.toHaveProperty('scheduledDate');
    expect(release.targets[0].scheduledDate).toBeUndefined();
    expect(f.turboRunService.createManualReviewTurboRun).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        agentStrategyId: 'strategy-1',
        items: [
          expect.objectContaining({
            postId: 'target-1',
            platform: 'linkedin',
            workflowExecutionId: 'run-1',
          }),
        ],
      }),
      'user-1',
      'org-1',
      expect.any(String),
    );
    expect(f.agentPublishAuditsService.createAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        autonomyMode: AgentAutonomyMode.SUPERVISED,
        decision: AgentPublishDecision.DENIED,
        workflowExecutionId: 'run-1',
      }),
    );
    expect(f.postGroupsService.publishNow).not.toHaveBeenCalled();
    expect(f.postsService.create).not.toHaveBeenCalled();
  });

  it.each([ReleaseStatus.SCHEDULED, ReleaseStatus.PUBLISHED])(
    'refuses an incompatible idempotent %s release',
    async (status) => {
      const f = constrainedHandler();
      f.postGroupsService.create.mockResolvedValue({
        id: 'release-1',
        organizationId: 'org-1',
        status,
        targets: [
          { executionState: 'scheduled', id: 'target-1', platform: 'linkedin' },
        ],
      });
      const result = await f.handler.createPost(
        { content: 'Draft', platforms: ['linkedin'] },
        f.ctx,
      );
      expect(result.success).toBe(false);
      expect(result.error).toContain('existing release');
      expect(f.agentPublishAuditsService.createAudit).not.toHaveBeenCalled();
      expect(
        f.turboRunService.createManualReviewTurboRun,
      ).not.toHaveBeenCalled();
      expect(f.postGroupsService.publishNow).not.toHaveBeenCalled();
    },
  );

  it('retains release and review idempotency keys across same-run retries', async () => {
    const f = constrainedHandler();
    const params = {
      content: 'Same authorized draft',
      platforms: ['linkedin'],
    };
    await f.handler.createPost(params, f.ctx);
    await f.handler.createPost(params, f.ctx);
    const releaseKeys = f.postGroupsService.create.mock.calls.map(
      (call) => call[2].idempotencyKey,
    );
    const reviewKeys =
      f.turboRunService.createManualReviewTurboRun.mock.calls.map(
        (call) => call[3],
      );
    expect(releaseKeys[0]).toMatch(/^[a-f0-9]{64}$/);
    expect(releaseKeys[1]).toBe(releaseKeys[0]);
    expect(reviewKeys).toEqual([
      `agent-review:${releaseKeys[0]}`,
      `agent-review:${releaseKeys[0]}`,
    ]);
    expect(f.postGroupsService.publishNow).not.toHaveBeenCalled();
  });

  it('preserves the unflagged policy path', async () => {
    const f = constrainedHandler();
    const { proactiveTextDraftOnly: _constraint, ...ctx } = f.ctx;
    expect(
      (
        await f.handler.createPost(
          { content: 'Unconstrained existing path', platforms: ['linkedin'] },
          ctx,
        )
      ).success,
    ).toBe(true);
    expect(f.postGroupsService.publishNow).toHaveBeenCalledOnce();
    expect(f.turboRunService.createManualReviewTurboRun).not.toHaveBeenCalled();
  });

  const invalidInputs: Array<[string, Record<string, unknown>]> = [
    ['blank text', { content: '   ', platforms: ['linkedin'] }],
    ['no platforms', { content: 'Draft' }],
    ['unsupported platform', { content: 'Draft', platforms: ['unsupported'] }],
    ['unconnected platform', { content: 'Draft', platforms: ['twitter'] }],
    [
      'invalid schedule',
      { content: 'Draft', platforms: ['linkedin'], scheduledAt: 'tomorrow' },
    ],
    [
      'past schedule',
      {
        content: 'Draft',
        platforms: ['linkedin'],
        scheduledAt: '2000-01-01T10:00:00Z',
      },
    ],
    [
      'invalid visibility',
      { content: 'Draft', platforms: ['linkedin'], visibility: 'corrupt' },
    ],
    [
      'foreign selected credential',
      {
        content: 'Draft',
        targets: [{ platform: 'linkedin', credentialId: 'foreign' }],
      },
    ],
  ];
  it.each(invalidInputs)(
    'rejects %s before draft/review/publish writes',
    async (_name, params) => {
      const f = constrainedHandler();
      expect((await f.handler.createPost(params, f.ctx)).success).toBe(false);
      expect(f.postGroupsService.create).not.toHaveBeenCalled();
      expect(
        f.turboRunService.createManualReviewTurboRun,
      ).not.toHaveBeenCalled();
      expect(f.postGroupsService.publishNow).not.toHaveBeenCalled();
    },
  );

  it('rejects a connected platform that cannot accept text-only content', async () => {
    const f = constrainedHandler();
    f.credentialsService.find.mockResolvedValue([
      { id: 'instagram-credential', isConnected: true, platform: 'INSTAGRAM' },
    ]);
    expect(
      (
        await f.handler.createPost(
          { content: 'Text only', platforms: ['instagram'] },
          f.ctx,
        )
      ).success,
    ).toBe(false);
    expect(f.postGroupsService.create).not.toHaveBeenCalled();
    expect(f.turboRunService.createManualReviewTurboRun).not.toHaveBeenCalled();
    expect(f.postGroupsService.publishNow).not.toHaveBeenCalled();
  });
  it('requires a connected credential within the current tenant and brand', async () => {
    const f = constrainedHandler();
    f.credentialsService.find.mockResolvedValue([]);
    expect(
      (
        await f.handler.createPost(
          { content: 'Draft', platforms: ['linkedin'] },
          f.ctx,
        )
      ).success,
    ).toBe(false);
    expect(f.credentialsService.find).toHaveBeenCalledWith({
      brandId: 'brand-1',
      organizationId: 'org-1',
      isDeleted: false,
      isConnected: true,
      platform: { in: ['linkedin'] },
    });
    expect(f.postGroupsService.create).not.toHaveBeenCalled();
    expect(f.turboRunService.createManualReviewTurboRun).not.toHaveBeenCalled();
    expect(f.postGroupsService.publishNow).not.toHaveBeenCalled();
  });
});

describe('create_post text draft over MCP without a thread scope (#10081)', () => {
  const unscoped: ToolExecutionContext = {
    organizationId: 'org-1',
    userId: 'user-1',
  };

  function setup() {
    const f = createHandler();
    f.postsService.create.mockImplementation(
      async (dto: Record<string, unknown>) => ({ id: 'post-1', ...dto }),
    );
    return f;
  }

  it('saves the draft under a brand the caller is authorized for', async () => {
    const f = setup();

    const result = await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.createPost(
        { brandId: 'brand-1', content: 'Hello world', platform: 'x' },
        unscoped,
      ),
    );

    expect(result).toMatchObject({
      data: { id: 'post-1', reviewTurboRunId: 'review' },
      success: true,
    });
    expect(f.turboRunService.createManualReviewTurboRun).toHaveBeenCalledWith(
      {
        brandId: 'brand-1',
        items: [
          expect.objectContaining({
            caption: 'Hello world',
            format: 'post',
            platform: 'twitter',
            postId: 'post-1',
          }),
        ],
      },
      'user-1',
      'org-1',
      'agent-draft-review:post-1',
    );
    await expect(
      f.postsService.create.mock.results[0].value,
    ).resolves.toMatchObject({
      brandId: 'brand-1',
      organizationId: 'org-1',
      platform: 'twitter',
    });
  });

  it.each([
    ['no network', {}],
    ['a network Genfeed does not post to', { platform: 'myspace' }],
  ])(
    'asks for the network of a draft with %s and saves nothing',
    async (_case, params) => {
      const f = setup();

      const result = await runWithActionOrigin(
        { origin: ActionOrigin.MCP },
        () =>
          f.handler.createPost(
            { brandId: 'brand-1', content: 'Hello world', ...params },
            unscoped,
          ),
      );

      expect(result).toMatchObject({
        error: expect.stringContaining('Name the network'),
        success: false,
      });
      expect(f.postsService.create).not.toHaveBeenCalled();
    },
  );

  it('keeps the network of the draft it replaces', async () => {
    const f = setup();
    f.postsService.findOne.mockResolvedValue({
      id: 'post-0',
      platform: 'linkedin',
    });

    await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.createPost(
        { brandId: 'brand-1', content: 'Hello', draftPostId: 'post-0' },
        unscoped,
      ),
    );

    await expect(
      f.postsService.create.mock.results[0].value,
    ).resolves.toMatchObject({ platform: 'linkedin' });
  });

  it('rejects a brand the caller is not authorized for and saves nothing', async () => {
    const f = setup();
    f.agentScopeContextService.assertBrandAuthorized.mockRejectedValueOnce(
      new Error('Brand not authorized'),
    );

    await expect(
      runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
        f.handler.createPost(
          { brandId: 'brand-2', content: 'Hello world' },
          unscoped,
        ),
      ),
    ).rejects.toThrow('Brand not authorized');
    expect(f.postsService.create).not.toHaveBeenCalled();
  });

  it('rejects a call that names no brand and saves nothing', async () => {
    const f = setup();

    await expect(
      runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
        f.handler.createPost({ content: 'Hello world' }, unscoped),
      ),
    ).rejects.toThrow('brandId is required to save a post draft.');
    expect(f.postsService.create).not.toHaveBeenCalled();
  });

  it('authorizes the named brand with the caller and its API key limits', async () => {
    const f = setup();
    const apiKeyContext = {
      apiKeyId: 'key-1',
      isApiKey: true,
      scopes: ['posts:write'],
    };

    await runWithActionOrigin({ origin: ActionOrigin.MCP }, () =>
      f.handler.createPost(
        { brandId: 'brand-1', content: 'Hello world' },
        { ...unscoped, apiKeyContext },
      ),
    );

    expect(
      f.agentScopeContextService.assertBrandAuthorized,
    ).toHaveBeenCalledWith('brand-1', {
      ...apiKeyContext,
      organizationId: 'org-1',
      userId: 'user-1',
    });
  });

  it('still requires a validated scope outside MCP', async () => {
    const f = setup();

    await expect(
      f.handler.createPost({ brandId: 'brand-1', content: 'Hi' }, unscoped),
    ).rejects.toThrow('Validated agent scope is required');
    expect(f.postsService.create).not.toHaveBeenCalled();
  });
});
