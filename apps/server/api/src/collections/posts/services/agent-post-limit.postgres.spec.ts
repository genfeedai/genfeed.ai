import { randomUUID } from 'node:crypto';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import { PostGroupPersistenceService } from '@api/collections/post-groups/services/post-group-persistence.service';
import {
  AGENT_WORKING_DRAFT_SOURCE,
  assertAgentPostRoom,
  readAgentPostRoom,
} from '@api/collections/posts/services/agent-post-limit.util';
import type { PostCreateInput } from '@api/collections/posts/services/post-create.types';
import { PostsService } from '@api/collections/posts/services/posts.service';
import {
  buildContentAgentCreateInput,
  parseSaveContentAgentArgs,
} from '@api/services/agent-orchestrator/tools/save-content-agent';
import {
  PersistedReviewDecision,
  PostCategory,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMediaUrlExtension } from '@libs/prisma/media-url.extension';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error('Agent post limit proof needs a disposable local database');
  }
}

/**
 * "Posts a week" holds whatever the model does. The proof runs the real
 * services that write posts against a database, two at a time.
 */
describe.skipIf(!connectionString)("an agent's weekly post limit", () => {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
  }).$extends(createMediaUrlExtension({ cdnUrl: 'http://127.0.0.1' }));
  const logger = {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
  const asPrisma = asPrismaService(prisma);
  const posts = new PostsService(
    asPrisma,
    logger as never,
    { completeMissions: vi.fn().mockResolvedValue([]) } as never,
  );
  const strategies = new AgentStrategiesService(asPrisma, logger as never);
  const groups = new PostGroupPersistenceService(
    asPrisma,
    new PostGroupContractService(),
    { resolveForCredentials: async () => new Map() } as never,
  );
  const suffix = randomUUID();
  const organizationId = `org-${suffix}`;
  const brandId = `brand-${suffix}`;
  const userId = `user-${suffix}`;
  const credentialId = `credential-${suffix}`;

  beforeAll(async () => {
    await prisma.user.create({ data: { handle: userId, id: userId } });
    await prisma.organization.create({
      data: {
        id: organizationId,
        label: organizationId,
        slug: organizationId,
        userId,
      },
    });
    await prisma.brand.create({
      data: {
        id: brandId,
        label: brandId,
        organizationId,
        slug: brandId,
        userId,
      },
    });
    await prisma.credential.create({
      data: {
        brandId,
        id: credentialId,
        isConnected: true,
        organizationId,
        platform: 'TWITTER',
        userId,
      },
    });
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function hire(config: Prisma.InputJsonObject): Promise<string> {
    const agent = await prisma.agentStrategy.create({
      data: { brandId, config, label: 'Agent', organizationId, userId },
    });
    return agent.id;
  }

  function write(
    agentStrategyId: string,
    extra: Partial<PostCreateInput> = {},
    options?: Parameters<PostsService['create']>[2],
  ) {
    return posts.create(
      {
        agentStrategyId,
        brandId,
        category: PostCategory.TEXT,
        description: 'A post by the agent',
        ingredients: [],
        label: 'Post',
        organizationId,
        targetExecutionState: TargetExecutionState.DRAFT,
        userId,
        ...extra,
      },
      [],
      options,
    );
  }

  /** What `create_post` writes during an agent's run. */
  function release(
    agentStrategyId: string,
    workflowExecutionId?: string,
    baseContent = 'A post by the agent',
    replacesDraftId?: string,
  ) {
    return prisma.$transaction((tx) =>
      groups.createPostGroup(
        tx as never,
        {
          input: {
            baseContent,
            brandId,
            media: [],
            targets: [{ credentialId, platform: 'twitter' }],
            timezone: 'UTC',
            title: 'Post',
          } as never,
          organizationId,
          provenance: {
            agentStrategyId,
            replacesDraftId,
            source: 'agent',
            workflowExecutionId,
          },
          scheduledAt: null,
          status: ReleaseStatus.DRAFT,
          userId,
        } as never,
      ),
    );
  }

  function made(agentStrategyId: string) {
    return prisma.post.findMany({
      where: { agentStrategyId, isDeleted: false, organizationId },
    });
  }

  function startRun(): Promise<string> {
    return prisma.$transaction(async (tx) => {
      const workflowId = randomUUID();
      const workflowVersionId = randomUUID();
      await tx.workflow.create({
        data: {
          currentVersionId: workflowVersionId,
          id: workflowId,
          organizationId,
          userId,
        },
      });
      await tx.workflowVersion.create({
        data: {
          contentHash: 'sha256:v1:fixture',
          graph: { edges: [], lockedNodeIds: [], nodes: [] },
          id: workflowVersionId,
          organizationId,
          userId,
          version: 1,
          workflowId,
        },
      });
      const run = await tx.workflowExecution.create({
        data: { organizationId, userId, workflowId, workflowVersionId },
      });
      return run.id;
    });
  }

  /** Moves the agent's posts to yesterday, or to last week on a Monday. */
  async function sleep(agentStrategyId: string): Promise<void> {
    await prisma.post.updateMany({
      data: { createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      where: { agentStrategyId, organizationId },
    });
  }

  const accepted = (results: PromiseSettledResult<unknown>[]) =>
    results.filter((result) => result.status === 'fulfilled').length;

  it('lets two runs at once make one post between them at 7 a week', async () => {
    const agent = await hire({ postsPerWeek: 7 });

    const results = await Promise.allSettled([
      write(agent),
      release(agent),
      write(agent),
      release(agent),
    ]);

    expect(accepted(results)).toBe(1);
    expect(await made(agent)).toHaveLength(1);
  });

  it('never passes the week, counting drafts that wait for review', async () => {
    const agent = await hire({ postsPerWeek: 3 });
    const unpaced = { skipsDailyPace: true };

    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => write(agent, {}, unpaced)),
    );

    expect(accepted(results)).toBe(3);
    expect(await made(agent)).toHaveLength(3);
    await expect(write(agent)).rejects.toThrow('3 posts for this week');
  });

  it('gives the place of a refused post back', async () => {
    const agent = await hire({ postsPerWeek: 7 });
    const refused = await write(agent);
    await expect(write(agent)).rejects.toThrow('for today');

    await prisma.post.update({
      data: { reviewDecision: PersistedReviewDecision.REJECTED },
      where: { id: refused.id },
    });

    await expect(write(agent)).resolves.toBeDefined();
    await expect(write(agent)).rejects.toThrow('for today');
  });

  it('starts again the next day', async () => {
    const agent = await hire({ postsPerWeek: 7 });
    await write(agent);
    await sleep(agent);

    await expect(write(agent)).resolves.toBeDefined();
  });

  it('counts one post on several channels, and its replies, once', async () => {
    const agent = await hire({ postsPerWeek: 7 });
    const groupId = randomUUID();
    const root = await write(agent, { groupId } as never);

    await expect(write(agent, { groupId } as never)).resolves.toBeDefined();
    await expect(
      write(agent, { order: 1, parentId: root.id } as never),
    ).resolves.toBeDefined();
    await expect(write(agent)).rejects.toThrow('for today');
  });

  it('replaces the text a run generated with the post it hands over', async () => {
    const agent = await hire({ postsPerWeek: 7 });
    const workflowExecutionId = await startRun();
    const text = await write(agent, {
      description: 'Generated text',
      source: AGENT_WORKING_DRAFT_SOURCE,
      workflowExecutionId,
    });
    await expect(
      assertAgentPostRoom(asPrisma, {
        organizationId,
        strategyId: agent,
        workflowExecutionId,
      }),
    ).rejects.toThrow('Generated text');

    await release(agent, workflowExecutionId, 'Generated text');

    const kept = await made(agent);
    expect(kept).toHaveLength(1);
    expect(kept[0]?.id).not.toBe(text.id);
    await expect(release(agent, workflowExecutionId)).rejects.toThrow(
      'for today',
    );
  });

  it('keeps every generated text a post does not name or repeat', async () => {
    const agent = await hire({ postsPerWeek: 14 });
    const workflowExecutionId = await startRun();
    const [first, second] = [
      await write(agent, {
        description: 'First text',
        source: AGENT_WORKING_DRAFT_SOURCE,
        workflowExecutionId,
      }),
      await write(agent, {
        description: 'Second text',
        source: AGENT_WORKING_DRAFT_SOURCE,
        workflowExecutionId,
      }),
    ];
    const edited = 'Second text, edited';

    await expect(release(agent, workflowExecutionId, edited)).rejects.toThrow(
      `draftPostId ${second.id}: Second text`,
    );
    expect(await made(agent)).toHaveLength(2);

    await release(agent, workflowExecutionId, edited, second.id);
    const kept = (await made(agent)).map(({ id }) => id);
    expect(kept).toHaveLength(2);
    expect(kept).toContain(first.id);
    expect(kept).not.toContain(second.id);
  });

  it('never replaces a draft the run did not generate', async () => {
    const agent = await hire({ postsPerWeek: 14 });
    const workflowExecutionId = await startRun();
    const own = await posts.create(
      {
        brandId,
        category: PostCategory.TEXT,
        description: 'Written by a person',
        ingredients: [],
        label: 'Post',
        organizationId,
        targetExecutionState: TargetExecutionState.DRAFT,
        userId,
      },
      [],
    );

    await expect(
      release(agent, workflowExecutionId, 'New text', own.id),
    ).rejects.toThrow('is not text this run generated');
    await expect(
      prisma.post.findUniqueOrThrow({ where: { id: own.id } }),
    ).resolves.toMatchObject({ isDeleted: false });
  });

  it('counts a post and its translations once, each language once', async () => {
    const agent = await hire({ postsPerWeek: 7 });
    const scope = { organizationId, strategyId: agent };
    const source = await write(agent);
    const into = (language: string) => ({
      id: language,
      language,
      originalPostId: source.id,
    });

    await expect(
      assertAgentPostRoom(asPrisma, scope, [into('fr'), into('de')]),
    ).resolves.toBeUndefined();
    await Promise.all([
      write(agent, { language: 'fr', originalPostId: source.id }),
      write(agent, { language: 'de', originalPostId: source.id }),
    ]);

    await expect(
      assertAgentPostRoom(asPrisma, scope, [into('fr')]),
    ).rejects.toThrow('for today');
    await expect(
      write(agent, { language: 'fr', originalPostId: source.id }),
    ).rejects.toThrow('for today');
    await expect(write(agent)).rejects.toThrow('for today');
  });

  it('counts the translations of a post by someone else as one post', async () => {
    const agent = await hire({ postsPerWeek: 7 });
    const other = await hire({});
    const source = await write(other);

    await Promise.all(
      (['fr', 'de', 'es'] as const).map((language) =>
        write(agent, { language, originalPostId: source.id }),
      ),
    );

    expect(await made(agent)).toHaveLength(3);
    await expect(write(agent)).rejects.toThrow('for today');
  });

  it('refuses a batch larger than what is left', async () => {
    const agent = await hire({ postsPerWeek: 14 });
    const scope = { organizationId, strategyId: agent };

    await expect(assertAgentPostRoom(asPrisma, scope, 2)).resolves.toBe(
      undefined,
    );
    await expect(assertAgentPostRoom(asPrisma, scope, 10)).rejects.toThrow(
      '2 more today, not 10',
    );
  });

  it('leaves agents without a number, or with their own ceiling, as they were', async () => {
    const free = await hire({});
    const planned = await hire({
      postsPerWeek: 1,
      publishingCeilingPerWeek: 2,
      readyDraftReserve: 5,
    });

    for (const agent of [free, planned]) {
      await write(agent);
      await write(agent);
      expect(await made(agent)).toHaveLength(2);
      await expect(
        readAgentPostRoom(asPrisma, { organizationId, strategyId: agent }),
      ).resolves.toBeNull();
    }
  });

  it('creates an agent switched off, without a run to come', async () => {
    const request = parseSaveContentAgentArgs({
      brandId,
      label: 'Switched off',
      platforms: ['twitter'],
      postsPerWeek: 7,
      startPaused: true,
    });
    if (typeof request === 'string' || request.mode !== 'create')
      throw new Error('expected a create');

    const { id } = await strategies.create(
      buildContentAgentCreateInput({ organizationId, request, userId }),
    );

    const stored = await prisma.agentStrategy.findUniqueOrThrow({
      where: { id },
    });
    expect(stored.isActive).toBe(false);
    expect(stored.scheduleInitiatingActor).toBeNull();
    expect(stored.config).not.toHaveProperty('nextRunAt');
  });
});
