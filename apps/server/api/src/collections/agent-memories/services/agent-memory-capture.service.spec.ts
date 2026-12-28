import {
  AUTHOR,
  BRAND,
  createAgentMemoriesWorld,
  ORG,
  OTHER_BRAND,
  TEAMMATE,
} from '@api/collections/agent-memories/services/agent-memories.world.testing';
import { KnowledgeMemoryScope } from '@genfeedai/contracts';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-07-06T08:00:00.000Z');
const { BRAND: BRAND_SCOPE, PERSONAL } = KnowledgeMemoryScope;

describe('AgentMemoryCaptureService', () => {
  let world: ReturnType<typeof createAgentMemoriesWorld>;
  type Payload = Parameters<typeof world.capture>[0];

  const winner: Payload = {
    brandId: BRAND,
    content: 'Short hooks win',
    kind: 'winner',
    scope: BRAND_SCOPE,
  };
  const expectNothingStored = () => {
    for (const table of [
      'agentMemory',
      'agentMemoryRevision',
      'brandMemory',
      'contextBase',
      'contextEntry',
      'contextEmbeddingJob',
    ])
      expect(world.rows(table), table).toEqual([]);
    expect(world.queued).toEqual([]);
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vi.stubEnv('GENFEED_CLOUD', '1');
    world = createAgentMemoriesWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('keeps a plain memory to itself', async () => {
    const saved = await world.capture({ content: 'I like short hooks' });

    expect(saved).toMatchObject({
      memory: {
        content: 'I like short hooks',
        scope: PERSONAL,
        userId: AUTHOR,
      },
      wroteBrandInsight: false,
      wroteContextMemory: false,
    });
    expect(world.live('agentMemory')).toHaveLength(1);
    expect(world.rows('brandMemory')).toEqual([]);
    expect(world.rows('contextBase')).toEqual([]);
  });

  it('teaches the brand what won and files it in its knowledge library', async () => {
    world.seed('post', { id: 'post-1', organizationId: ORG });

    const { memory, ...written } = await world.capture({
      ...winner,
      confidence: 0.8,
      contentType: 'post',
      importance: 0.9,
      performanceSnapshot: { engagementScore: 71 },
      sourceContentId: 'post-1',
      sourceType: 'agent-review',
      sourceUrl: 'https://example.com/post-1',
      summary: 'Short hooks',
      tags: ['hooks'],
    });

    expect(written).toEqual({
      wroteBrandInsight: true,
      wroteContextMemory: true,
    });
    expect(await world.brandInsights()).toEqual([
      {
        category: 'winner',
        confidence: 0.8,
        createdAt: NOW.toISOString(),
        insight: 'Short hooks',
        source: 'agent-review',
      },
    ]);
    const [library] = world.live('contextBase');
    expect(library).toMatchObject({
      createdById: AUTHOR,
      data: {
        category: 'content_library',
        entryCount: 1,
        isActive: true,
        label: 'Saved Content Memory',
        source: 'manual',
      },
      organizationId: ORG,
      sourceBrandId: BRAND,
    });
    const [entry] = world.live('contextEntry');
    expect(entry).toMatchObject({
      contextBaseId: library.id,
      data: {
        content: 'Short hooks win',
        metadata: {
          contentType: 'post',
          engagementScore: 71,
          source: 'agent-review',
          sourceId: 'post-1',
          sourceUrl: 'https://example.com/post-1',
          tags: ['hooks'],
        },
        relevanceWeight: 0.9,
      },
      organizationId: ORG,
      sourceAgentMemoryId: memory.id,
      sourceAgentMemoryRevisionId: memory.currentRevisionId,
    });
    const [job] = world.live('contextEmbeddingJob');
    expect(job).toMatchObject({
      actorIsApiKey: false,
      actorUserId: AUTHOR,
      contextEntryId: entry.id,
      origin: 'ACTOR',
      sourceMemoryId: memory.id,
      status: 'PENDING',
    });
    expect(world.queued).toEqual([
      { generation: 1, jobId: job.id, organizationId: ORG },
    ]);
  });

  it('describes a memory that came without details by itself', async () => {
    const { memory } = await world.capture(winner);

    expect(await world.brandInsights()).toEqual([
      expect.objectContaining({
        confidence: 0.6,
        insight: 'Short hooks win',
        source: 'agent-save',
      }),
    ]);
    expect(world.live('contextEntry')[0].data).toMatchObject({
      metadata: {
        contentType: 'generic',
        source: 'agent-save',
        sourceId: memory.id,
      },
      relevanceWeight: 0.75,
    });
  });

  it.each([
    [{ kind: 'winner', scope: PERSONAL }, true, false],
    [{ kind: 'pattern', scope: PERSONAL }, true, false],
    [{ kind: 'preference', scope: BRAND_SCOPE }, true, true],
    [{ kind: 'preference', scope: PERSONAL }, false, false],
    [{ kind: 'reference', scope: PERSONAL }, false, true],
    [{ kind: 'positive_example', scope: PERSONAL }, false, true],
    [{ kind: 'negative_example', scope: PERSONAL }, false, false],
    [{ contentType: 'newsletter' }, false, true],
    [{ contentType: 'tweet' }, false, false],
    [{ saveToContextMemory: true }, false, true],
    [{ saveToContextMemory: false }, false, false],
  ] as ReadonlyArray<readonly [Partial<Payload>, boolean, boolean]>)(
    'saves %o: brand insight %s, knowledge library %s',
    async (payload, isInsight, isKnowledge) => {
      const saved = await world.capture({
        brandId: BRAND,
        content: 'A lesson',
        ...payload,
      });

      expect(saved.wroteBrandInsight).toBe(isInsight);
      expect(saved.wroteContextMemory).toBe(isKnowledge);
      expect(await world.brandInsights()).toHaveLength(isInsight ? 1 : 0);
      expect(world.live('contextEntry')).toHaveLength(isKnowledge ? 1 : 0);
    },
  );

  it('has no brand to teach when the memory names none', async () => {
    const saved = await world.capture({
      content: 'Short hooks win',
      kind: 'winner',
      saveToContextMemory: true,
    });

    expect(saved).toMatchObject({
      wroteBrandInsight: false,
      wroteContextMemory: false,
    });
    expect(world.rows('brandMemory')).toEqual([]);
    expect(world.rows('contextBase')).toEqual([]);
  });

  it('files the next memory in the same library, whoever saves it', async () => {
    await world.capture(winner);
    await world.capture({ ...winner, content: 'Long hooks lose' }, TEAMMATE);

    const libraries = world.live('contextBase');
    expect(libraries).toHaveLength(1);
    expect(libraries[0].data).toMatchObject({ entryCount: 2 });
    expect(await world.brandInsights()).toHaveLength(2);
  });

  it.each([
    ['of another brand', { sourceBrandId: 'brand-2' }],
    ['of another kind', { data: { category: 'faq', isActive: true } }],
    [
      'that was switched off',
      { data: { category: 'content_library', isActive: false } },
    ],
    ['that was deleted', { isDeleted: true }],
  ])('opens a new library next to one %s', async (_label, columns) => {
    world.seed('contextBase', {
      data: { category: 'content_library', entryCount: 0, isActive: true },
      id: 'known-library',
      organizationId: ORG,
      sourceBrandId: BRAND,
      ...columns,
    });

    await world.capture(winner);

    expect(world.live('contextEntry')).toHaveLength(1);
    expect(world.live('contextEntry')[0].contextBaseId).not.toBe(
      'known-library',
    );
  });

  it.each([
    [1.5, 1],
    [-1, 0],
    [Number.NaN, 0.6],
  ])('takes a confidence of %s as %s', async (confidence, stored) => {
    await world.capture({ ...winner, confidence });

    expect(await world.brandInsights()).toEqual([
      expect.objectContaining({ confidence: stored }),
    ]);
  });

  it.each([
    [`  Short\n\n hooks   win `, 'Short hooks win'],
    ['x'.repeat(220), 'x'.repeat(220)],
    ['x'.repeat(221), `${'x'.repeat(217)}...`],
  ])('shortens a long memory for the brand', async (content, insight) => {
    await world.capture({ ...winner, content });

    expect(await world.brandInsights()).toEqual([
      expect.objectContaining({ insight }),
    ]);
  });

  it('keeps the memory when the embedding queue is away', async () => {
    world.queue.isDown = true;

    await expect(world.capture(winner)).resolves.toMatchObject({
      wroteContextMemory: true,
    });

    expect(world.live('contextEmbeddingJob')).toEqual([
      expect.objectContaining({ status: 'PENDING' }),
    ]);
  });

  describe('who may save', () => {
    it.each([
      ['left the organization', 'member', { isActive: false }],
      ['had their account deleted', 'user', { isDeleted: true }],
    ])('refuses somebody who %s', async (_label, table, columns) => {
      const person = world
        .rows(table)
        .find((row) => (row.userId ?? row.id) === AUTHOR);
      Object.assign(person ?? {}, columns);

      await expect(world.capture(winner)).rejects.toBeInstanceOf(
        ForbiddenException,
      );

      expectNothingStored();
    });

    it('refuses a brand the person cannot open', async () => {
      await expect(
        world.capture({ ...winner, brandId: OTHER_BRAND }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expectNothingStored();
    });

    it('refuses a source of another organization', async () => {
      world.seed('post', { id: 'post-9', organizationId: 'org-2' });

      await expect(
        world.capture({ ...winner, sourceContentId: 'post-9' }),
      ).rejects.toMatchObject({ status: 404 });

      expectNothingStored();
    });

    it.each([
      ['a campaign of a colleague', { brandId: BRAND, userId: TEAMMATE }],
      ['a campaign of another brand', { brandId: 'brand-3', userId: AUTHOR }],
    ])(
      'stores nothing when the library refuses %s, however often it is retried',
      async (_label, campaign) => {
        world.seed('brand', { id: 'brand-3', organizationId: ORG });
        world.seed('agentCampaign', {
          id: 'campaign-1',
          organizationId: ORG,
          ...campaign,
        });

        for (const _attempt of [1, 2])
          await expect(
            world.capture({ ...winner, campaignId: 'campaign-1' }),
          ).rejects.toBeInstanceOf(ForbiddenException);

        expectNothingStored();
      },
    );

    it('files a memory of the own campaign in the library', async () => {
      world.seed('agentCampaign', {
        brandId: BRAND,
        id: 'campaign-1',
        organizationId: ORG,
        userId: AUTHOR,
      });

      await expect(
        world.capture({ ...winner, campaignId: 'campaign-1' }),
      ).resolves.toMatchObject({
        memory: { campaignId: 'campaign-1' },
        wroteContextMemory: true,
      });
      expect(world.live('contextEntry')).toHaveLength(1);
    });

    it('keeps a memory of the campaign of a colleague that is not for the library', async () => {
      world.seed('agentCampaign', {
        brandId: BRAND,
        id: 'campaign-1',
        organizationId: ORG,
        userId: TEAMMATE,
      });

      await expect(
        world.capture({ campaignId: 'campaign-1', content: 'Posts at noon' }),
      ).resolves.toMatchObject({ wroteContextMemory: false });
      expect(world.live('agentMemory')).toHaveLength(1);
    });

    it('does not find a campaign of another organization', async () => {
      world.seed('agentCampaign', {
        brandId: BRAND,
        id: 'campaign-9',
        organizationId: 'org-2',
        userId: AUTHOR,
      });

      await expect(
        world.capture({ ...winner, campaignId: 'campaign-9' }),
      ).rejects.toMatchObject({ status: 404 });

      expectNothingStored();
    });

    it('refuses a brand memory without a brand', async () => {
      await expect(
        world.capture({ ...winner, brandId: undefined }),
      ).rejects.toBeInstanceOf(BadRequestException);

      expectNothingStored();
    });

    it.each([undefined, { origin: 'CODE_OWNED_WORKFLOW' }])(
      'refuses the authority %o',
      async (authority) => {
        await expect(
          world.captureWith(
            winner,
            authority as Parameters<typeof world.captureWith>[1],
          ),
        ).rejects.toBeInstanceOf(ForbiddenException);

        expectNothingStored();
      },
    );

    it('lets a background job save under its own name and label its source freely', async () => {
      const { memory } = await world.captureWith(
        { ...winner, sourceContentId: 'any-label' },
        { origin: 'DERIVED_MEMORY' },
      );

      expect(memory.sourceContentId).toBe('any-label');
      const [job] = world.live('contextEmbeddingJob');
      expect(job).toMatchObject({
        origin: 'DERIVED_MEMORY',
        sourceMemoryId: memory.id,
      });
      expect(job.actorUserId).toBeUndefined();
    });
  });
});
