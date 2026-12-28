import {
  AUTHOR,
  BRAND,
  createAgentMemoriesWorld,
  ORG,
  OTHER_BRAND,
  OTHER_ORG,
  TEAMMATE,
} from '@api/collections/agent-memories/services/agent-memories.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { KnowledgeMemoryScope } from '@genfeedai/contracts';
import { TenantIsolationError } from '@libs/prisma/tenant-guard';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-07-06T08:00:00.000Z');
const { BRAND: BRAND_SCOPE, ORG: ORG_SCOPE, PERSONAL } = KnowledgeMemoryScope;

describe('AgentMemoriesService', () => {
  let world: ReturnType<typeof createAgentMemoriesWorld>;
  type Service = typeof world.memories;
  type Payload = Parameters<Service['createMemory']>[2];

  const create = (
    payload: Partial<Payload> = {},
    userId = AUTHOR,
    options?: Parameters<Service['createMemory']>[3],
  ) =>
    world.as(ORG, () =>
      world.memories.createMemory(
        userId,
        ORG,
        { content: 'Keep hooks short', ...payload },
        options,
      ),
    );
  /** A stored memory, as old or as foreign as a spec needs it. */
  const seed = (id: string, columns: Row = {}): Row =>
    world.seed('agentMemory', {
      content: id,
      id,
      organizationId: ORG,
      scope: PERSONAL,
      userId: AUTHOR,
      ...columns,
    });
  const daysAgo = (days: number): Date =>
    new Date(NOW.getTime() - days * 86_400_000);
  const ids = (found: ReadonlyArray<{ id: string }>): string[] =>
    found.map(({ id }) => id);

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    vi.stubEnv('GENFEED_CLOUD', '1');
    world = createAgentMemoriesWorld();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  describe('saving a memory', () => {
    it('stores it with its first revision, which stays the current one', async () => {
      world.seed('post', { id: 'post-1', organizationId: ORG });
      const source = {
        sourceContentId: 'post-1',
        sourceType: 'agent-save',
        sourceUrl: 'https://example.com/post-1',
      };

      const memory = await create({
        ...source,
        brandId: BRAND,
        confidence: 0.9,
        contentType: 'post',
        importance: 0.8,
        kind: 'winner',
        performanceSnapshot: { isWinner: true },
        platform: 'linkedin',
        summary: 'Short hooks',
        tags: ['hooks'],
      });

      expect(world.live('agentMemory')).toEqual([
        expect.objectContaining({
          ...source,
          brandId: BRAND,
          confidence: 0.9,
          content: 'Keep hooks short',
          contentType: 'post',
          importance: 0.8,
          kind: 'winner',
          organizationId: ORG,
          performanceSnapshot: { isWinner: true },
          platform: 'linkedin',
          scope: PERSONAL,
          summary: 'Short hooks',
          tags: ['hooks'],
          userId: AUTHOR,
        }),
      ]);
      expect(world.live('agentMemoryRevision')).toEqual([
        expect.objectContaining({
          confidence: 0.9,
          content: 'Keep hooks short',
          id: memory.currentRevisionId,
          importance: 0.8,
          kind: 'original',
          memoryId: memory.id,
          organizationId: ORG,
          originalCreatedAt: NOW,
          originalOwnerUserId: AUTHOR,
          provenance: source,
          revision: 1,
          summary: 'Short hooks',
          tags: ['hooks'],
        }),
      ]);
    });

    it('fills in what the caller left out and holds scores between 0 and 1', async () => {
      expect(await create({ confidence: 7, importance: -1 })).toMatchObject({
        confidence: 1,
        contentType: 'generic',
        importance: 0,
        kind: 'instruction',
        scope: PERSONAL,
        tags: [],
      });
      expect(
        await create({
          contentType: 'poem' as Payload['contentType'],
          importance: Number.NaN,
          kind: 'rumour' as Payload['kind'],
        }),
      ).toMatchObject({
        confidence: 0.5,
        contentType: 'generic',
        importance: 0.5,
        kind: 'instruction',
      });
    });

    it.each(['agentMemoryRevision.create', 'agentMemory.update'])(
      'stores nothing when %s fails',
      async (statement) => {
        world.failures.set(statement, new Error('Database is away'));

        await expect(create()).rejects.toThrow('Database is away');

        expect(world.rows('agentMemory')).toEqual([]);
        expect(world.rows('agentMemoryRevision')).toEqual([]);
      },
    );

    it.each([
      ['user', PERSONAL],
      ['campaign', BRAND_SCOPE],
      [PERSONAL, PERSONAL],
      [BRAND_SCOPE, BRAND_SCOPE],
      [ORG_SCOPE, ORG_SCOPE],
    ])('reads the scope "%s" as %s', async (scope, stored) => {
      const memory = await create({
        brandId: BRAND,
        scope: scope as Payload['scope'],
      });

      expect(memory.scope).toBe(stored);
    });

    it('refuses an unknown scope and a brand memory without a brand', async () => {
      await expect(
        create({ scope: 'team' as Payload['scope'] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(create({ scope: BRAND_SCOPE })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(create({ campaignId: '  ' })).rejects.toBeInstanceOf(
        BadRequestException,
      );

      expect(world.rows('agentMemory')).toEqual([]);
    });

    it('shares a memory with the whole organization only with organization billing', async () => {
      vi.stubEnv('GENFEED_CLOUD', '0');
      await expect(create({ scope: ORG_SCOPE })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(world.rows('agentMemory')).toEqual([]);

      vi.stubEnv('GENFEED_CLOUD', '1');
      await expect(create({ scope: ORG_SCOPE })).resolves.toMatchObject({
        scope: ORG_SCOPE,
      });
    });
  });

  describe('what a memory points at', () => {
    beforeEach(() => {
      for (const [suffix, organizationId] of [
        ['ours', ORG],
        ['theirs', OTHER_ORG],
      ])
        for (const table of [
          'agentCampaign',
          'agentMessage',
          'ingredient',
          'post',
        ])
          world.seed(table, { id: `${table}-${suffix}`, organizationId });
    });

    it.each([
      ['brand', { brandId: OTHER_BRAND }],
      ['campaign', { campaignId: 'agentCampaign-theirs' }],
      ['message', { sourceMessageId: 'agentMessage-theirs' }],
      ['post', { sourceContentId: 'post-theirs' }],
      ['ingredient', { sourceContentId: 'ingredient-theirs' }],
      ['campaign as content', { sourceContentId: 'agentCampaign-theirs' }],
    ])('refuses a %s of another organization', async (_label, reference) => {
      await expect(
        create(reference, AUTHOR, { verifyProvenance: true }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(world.rows('agentMemory')).toEqual([]);
    });

    it.each([
      { brandId: BRAND },
      { campaignId: 'agentCampaign-ours' },
      { sourceMessageId: 'agentMessage-ours' },
      { sourceContentId: 'post-ours' },
      { sourceContentId: 'ingredient-ours' },
      { sourceContentId: 'agentCampaign-ours' },
    ])('accepts %o of its own organization', async (reference) => {
      await expect(
        create(reference, AUTHOR, { verifyProvenance: true }),
      ).resolves.toMatchObject(reference);
    });

    it('refuses a brand that was deleted', async () => {
      Object.assign(world.row('brand', BRAND), { isDeleted: true });

      await expect(create({ brandId: BRAND })).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('lets a background job name any source, but no foreign brand or campaign', async () => {
      const labels = { sourceContentId: 'task-7', sourceMessageId: 'approved' };

      await expect(create(labels)).resolves.toMatchObject(labels);
      await expect(
        create({ ...labels, brandId: OTHER_BRAND }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        create({ ...labels, campaignId: 'agentCampaign-theirs' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('reading memories', () => {
    beforeEach(() => {
      seed('mine-old', { createdAt: daysAgo(3) });
      seed('mine-brand', {
        brandId: BRAND,
        createdAt: daysAgo(2),
        scope: BRAND_SCOPE,
      });
      seed('mine-new', { createdAt: daysAgo(1) });
      seed('mine-deleted', { isDeleted: true });
      seed('teammate', { createdAt: daysAgo(4), userId: TEAMMATE });
      seed('teammate-brand', {
        brandId: BRAND,
        createdAt: daysAgo(5),
        scope: BRAND_SCOPE,
        userId: TEAMMATE,
      });
      seed('teammate-org', {
        createdAt: daysAgo(6),
        scope: ORG_SCOPE,
        userId: TEAMMATE,
      });
      seed('second-brand', {
        brandId: 'brand-2',
        createdAt: daysAgo(7),
        scope: BRAND_SCOPE,
        userId: TEAMMATE,
      });
      seed('foreign', { organizationId: OTHER_ORG, scope: ORG_SCOPE });
    });

    it('lists the memories of one person, newest first', async () => {
      const list = (limit?: number) =>
        world.as(ORG, () =>
          world.memories.listForUser(AUTHOR, ORG, limit ? { limit } : {}),
        );

      expect(ids(await list())).toEqual(['mine-new', 'mine-brand', 'mine-old']);
      expect(ids(await list(1))).toEqual(['mine-new']);
    });

    it('lists only the private ones as personal', async () => {
      const list = (limit?: number) =>
        world.as(ORG, () =>
          world.memories.listPersonalForUser(
            AUTHOR,
            ORG,
            limit ? { limit } : {},
          ),
        );

      expect(ids(await list())).toEqual(['mine-new', 'mine-old']);
      expect(ids(await list(1))).toEqual(['mine-new']);
    });

    it('lists the shared memories of a brand of the organization', async () => {
      seed('mine-private-about-the-brand', { brandId: BRAND });
      const list = (brandId: string, limit?: number) =>
        world.as(ORG, () =>
          world.memories.listForBrand(brandId, ORG, limit ? { limit } : {}),
        );

      expect(ids(await list(BRAND))).toEqual(['mine-brand', 'teammate-brand']);
      expect(ids(await list(BRAND, 1))).toEqual(['mine-brand']);
      await expect(list(OTHER_BRAND)).rejects.toMatchObject({ status: 404 });
      world.row('brand', BRAND).isDeleted = true;
      await expect(list(BRAND)).rejects.toMatchObject({ status: 404 });
    });

    it('pages through everything shared, with its author', async () => {
      const page = await world.as(ORG, () =>
        world.memories.listForOrganization(ORG, {
          limit: 2,
          page: 2,
          skip: 2,
        }),
      );

      expect(page).toMatchObject({
        docs: [
          {
            id: 'teammate-org',
            user: { email: 'user-2@example.com', id: TEAMMATE, name: TEAMMATE },
          },
          { id: 'second-brand' },
        ],
        hasNextPage: false,
        limit: 2,
        page: 2,
        totalDocs: 4,
        totalPages: 2,
      });
    });

    it('refuses the shared list without organization billing', async () => {
      vi.stubEnv('GENFEED_CLOUD', '0');

      await expect(
        world.as(ORG, () =>
          world.memories.listForOrganization(ORG, {
            limit: 2,
            page: 1,
            skip: 0,
          }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lists what a campaign taught, for one content type when asked', async () => {
      const campaign = { campaignId: 'campaign-1', scope: BRAND_SCOPE };
      seed('tweet', { ...campaign, contentType: 'tweet', userId: TEAMMATE });
      seed('article', {
        ...campaign,
        contentType: 'article',
        createdAt: daysAgo(1),
      });
      seed('forgotten', { ...campaign, isDeleted: true });
      seed('other-campaign', { ...campaign, campaignId: 'campaign-2' });
      seed('foreign-campaign', { ...campaign, organizationId: OTHER_ORG });
      const list = (
        contentType?: Parameters<Service['getCampaignMemories']>[2],
      ) =>
        world.as(ORG, () =>
          world.memories.getCampaignMemories('campaign-1', ORG, contentType),
        );

      expect(ids(await list())).toEqual(['tweet', 'article']);
      expect(ids(await list('article'))).toEqual(['article']);
      await expect(
        world.as(ORG, () => world.memories.getCampaignMemories(' ', ORG)),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('saves a campaign memory for the brand of the campaign', async () => {
      world.seed('agentCampaign', { id: 'campaign-1', organizationId: ORG });

      await world.as(ORG, () =>
        world.memories.saveCampaignMemory(AUTHOR, ORG, 'campaign-1', {
          brandId: BRAND,
          content: 'Mondays work',
        }),
      );

      const [memory] = await world.as(ORG, () =>
        world.memories.getCampaignMemories('campaign-1', ORG),
      );
      expect(memory).toMatchObject({
        brandId: BRAND,
        content: 'Mondays work',
        scope: BRAND_SCOPE,
      });
    });

    describe('for a generation', () => {
      type Options = Parameters<Service['getFeedbackMemoriesForGeneration']>[2];
      const recall = (options: Options = {}) =>
        world.as(ORG, () =>
          world.memories.getMemoriesForPrompt(AUTHOR, ORG, options),
        );
      const recalled = async (options?: Options) =>
        ids(await recall(options)).sort();

      it("uses own, brand and shared memories, never a colleague's private ones", async () => {
        expect(await recalled({ brandId: BRAND })).toEqual([
          'mine-brand',
          'mine-new',
          'mine-old',
          'teammate-brand',
          'teammate-org',
        ]);
        expect(await recalled()).toEqual([
          'mine-new',
          'mine-old',
          'teammate-org',
        ]);
      });

      it('leaves out organization memories without organization billing', async () => {
        vi.stubEnv('GENFEED_CLOUD', '0');

        expect(await recalled()).toEqual(['mine-new', 'mine-old']);
      });

      it('adds what the campaign taught', async () => {
        Object.assign(world.row('agentMemory', 'second-brand'), {
          campaignId: 'campaign-1',
        });

        expect(await recalled({ campaignId: 'campaign-1' })).toContain(
          'second-brand',
        );
        await expect(recall({ campaignId: ' ' })).rejects.toBeInstanceOf(
          BadRequestException,
        );
      });

      it('gives at most eight, or as many as asked', async () => {
        for (let index = 0; index < 9; index += 1) seed(`extra-${index}`);

        expect(await recall()).toHaveLength(8);
        expect(await recall({ limit: 3 })).toHaveLength(3);
      });

      it('puts a pinned memory first', async () => {
        expect(ids(await recall())[0]).toBe('mine-new');
        const [first] = await world.as(ORG, () =>
          world.memories.getFeedbackMemoriesForGeneration(AUTHOR, ORG, {
            pinnedMemoryIds: ['mine-old'],
          }),
        );

        expect(first.id).toBe('mine-old');
        expect(first.generationInfluence.reasons).toContain(
          'Pinned to this thread',
        );
      });

      it('puts the newer of two equal memories first', async () => {
        const createdAt = daysAgo(200);
        Object.assign(world.row('agentMemory', 'mine-old'), { createdAt });
        Object.assign(world.row('agentMemory', 'mine-new'), {
          createdAt: daysAgo(100),
        });
        Object.assign(world.row('agentMemory', 'teammate-org'), {
          isDeleted: true,
        });

        expect(ids(await recall())).toEqual(['mine-new', 'mine-old']);
      });

      it('ranks what fits the request and proved itself, and says why', async () => {
        seed('winner', {
          brandId: BRAND,
          confidence: 0.92,
          content: 'Lead with the customer pain.',
          contentType: 'post',
          createdAt: daysAgo(2),
          importance: 0.8,
          kind: 'winner',
          performanceSnapshot: { isWinner: true },
          platform: 'LinkedIn',
          scope: BRAND_SCOPE,
          tags: ['launch', 'hook'],
        });
        seed('advice', {
          confidence: 0.95,
          content: 'Old writing advice.',
          contentType: 'generic',
          createdAt: daysAgo(120),
          importance: 0.9,
          platform: 'twitter',
        });

        const found = await world.as(ORG, () =>
          world.memories.getFeedbackMemoriesForGeneration(AUTHOR, ORG, {
            brandId: BRAND,
            contentType: 'post',
            platform: 'linkedin',
            query: 'Write a LinkedIn launch post, sharp HOOK in it',
          }),
        );

        const [winner] = found;
        const advice = found.find(({ id }) => id === 'advice');
        expect(winner).toMatchObject({
          generationInfluence: {
            matchedPromptTerms: ['linkedin', 'launch', 'hook'],
            rankingFactors: {
              brand: 6,
              contentType: 7,
              kind: 7,
              performance: 5,
              platform: 8,
              query: 9,
            },
            reasons: [
              'Matches the selected brand',
              'Matches the requested platform linkedin',
              'Matches requested content type post',
              'Prior winning pattern',
              'High confidence feedback (0.92)',
              'Recent feedback',
              'Performance snapshot marks this as a winner',
              'Matches prompt terms: linkedin, launch, hook',
            ],
          },
          id: 'winner',
        });
        expect(advice?.generationInfluence.rankingFactors).toEqual({
          confidence: 3.8,
          contentType: 1,
          importance: 2.7,
          kind: 3,
        });
      });
    });
  });

  describe('forgetting a memory', () => {
    const save = (payload: Row = {}) =>
      world.capture({
        brandId: BRAND,
        content: 'Short hooks win',
        kind: 'reference',
        ...payload,
      });
    const forget = {
      archiveMemory: (id: string) => world.memories.archiveMemory(id, ORG),
      archivePersonalMemory: (id: string, userId = AUTHOR) =>
        world.memories.archivePersonalMemory(id, userId, ORG),
      removeMemory: (id: string, userId = AUTHOR) =>
        world.memories.removeMemory(id, userId, ORG),
    };
    const library = () => world.live('contextBase')[0].data;

    it.each([
      ['archiveMemory', BRAND_SCOPE],
      ['archivePersonalMemory', PERSONAL],
      ['removeMemory', PERSONAL],
      ['removeMemory', BRAND_SCOPE],
    ] as const)(
      '%s takes a %s memory out of the knowledge library as well',
      async (method, scope) => {
        const { memory } = await save({ scope });
        await save({ content: 'Long hooks lose', scope });
        expect(library()).toMatchObject({ entryCount: 2 });

        await world.as<unknown>(ORG, () => forget[method](memory.id));

        expect(world.live('agentMemory')).toEqual([
          expect.objectContaining({ content: 'Long hooks lose' }),
        ]);
        expect(world.row('agentMemory', memory.id).isDeleted).toBe(true);
        expect(world.live('contextEntry')).toEqual([
          expect.objectContaining({
            data: expect.objectContaining({ content: 'Long hooks lose' }),
          }),
        ]);
        expect(world.rows('contextEmbeddingJob')).toEqual([
          expect.objectContaining({
            safeFailureCode: 'SOURCE_RETIRED',
            status: 'CANCELLED',
          }),
          expect.objectContaining({ status: 'PENDING' }),
        ]);
        expect(library()).toMatchObject({ entryCount: 1 });
      },
    );

    it('answers with the archived memory', async () => {
      const { memory } = await save();

      await expect(
        world.as(ORG, () => forget.archivePersonalMemory(memory.id)),
      ).resolves.toMatchObject({ id: memory.id, isDeleted: true });
      const shared = await save({ scope: BRAND_SCOPE });
      await expect(
        world.as(ORG, () => forget.archiveMemory(shared.memory.id)),
      ).resolves.toMatchObject({ id: shared.memory.id, isDeleted: true });
    });

    it.each<[string, (entry: Row) => void]>([
      [
        'only carry the id of the memory',
        (entry) => Object.assign(entry, { sourceAgentMemoryId: null }),
      ],
      [
        'are only linked to the memory',
        (entry) => Object.assign(entry, { data: { metadata: {} } }),
      ],
    ])('also takes out entries that %s', async (_which, change) => {
      const { memory } = await save();
      change(world.live('contextEntry')[0]);

      await world.as(ORG, () => forget.removeMemory(memory.id));

      expect(world.live('contextEntry')).toEqual([]);
    });

    describe('when another memory comes from the same post', () => {
      const contents = () =>
        world.live('contextEntry').map(({ data }) => (data as Row).content);

      beforeEach(() => {
        world.seed('post', { id: 'post-1', organizationId: ORG });
      });

      it.each([
        ['archiveMemory', BRAND_SCOPE],
        ['archivePersonalMemory', PERSONAL],
        ['removeMemory', PERSONAL],
      ] as const)(
        '%s keeps what the other one taught',
        async (method, scope) => {
          const { memory } = await save({ scope, sourceContentId: 'post-1' });
          await save({
            content: 'Long hooks lose',
            scope,
            sourceContentId: 'post-1',
          });

          await world.as<unknown>(ORG, () => forget[method](memory.id));

          expect(contents()).toEqual(['Long hooks lose']);
          expect(library()).toMatchObject({ entryCount: 1 });
        },
      );

      it('keeps the entry of a memory with the same words', async () => {
        const { memory } = await save({ sourceContentId: 'post-1' });
        const twin = await save({ sourceContentId: 'post-1' });

        await world.as(ORG, () => forget.removeMemory(memory.id));

        expect(world.live('contextEntry')).toEqual([
          expect.objectContaining({ sourceAgentMemoryId: twin.memory.id }),
        ]);
      });

      it('takes out only its own entry when neither is linked to its memory', async () => {
        const { memory } = await save({ sourceContentId: 'post-1' });
        await save({ content: 'Long hooks lose', sourceContentId: 'post-1' });
        for (const entry of world.live('contextEntry'))
          entry.sourceAgentMemoryId = null;

        await world.as(ORG, () => forget.removeMemory(memory.id));

        expect(contents()).toEqual(['Long hooks lose']);
      });
    });

    it.each(['archivePersonalMemory', 'removeMemory'] as const)(
      '%s leaves the memory of somebody else alone',
      async (method) => {
        const { memory } = await save();

        await expect(
          world.as<unknown>(ORG, () => forget[method](memory.id, TEAMMATE)),
        ).rejects.toBeInstanceOf(NotFoundException);

        expect(world.live('agentMemory')).toHaveLength(1);
        expect(world.live('contextEntry')).toHaveLength(1);
      },
    );

    it('keeps private and shared memories on their own way out', async () => {
      const { memory: personal } = await save();
      const { memory: shared } = await save({ scope: BRAND_SCOPE });

      await expect(
        world.as(ORG, () => forget.archiveMemory(personal.id)),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(
        world.as(ORG, () => forget.archivePersonalMemory(shared.id)),
      ).rejects.toBeInstanceOf(NotFoundException);
      vi.stubEnv('GENFEED_CLOUD', '0');
      await expect(
        world.as(ORG, () => forget.archiveMemory(shared.id)),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expect(world.live('agentMemory')).toHaveLength(2);
    });

    it.each([
      ['archiveMemory', BRAND_SCOPE],
      ['archivePersonalMemory', PERSONAL],
      ['removeMemory', PERSONAL],
    ] as const)(
      '%s keeps the memory when its knowledge cannot be taken out',
      async (method, scope) => {
        const { memory } = await save({ scope });
        world.failures.set(
          'contextEntry.updateMany',
          new Error('Database is away'),
        );

        await expect(
          world.as<unknown>(ORG, () => forget[method](memory.id)),
        ).rejects.toThrow('Database is away');

        expect(world.live('agentMemory')).toHaveLength(1);
        expect(world.rows('contextEmbeddingJob')).toEqual([
          expect.objectContaining({ status: 'PENDING' }),
        ]);
      },
    );

    it('cannot be reached while signed in to another organization', async () => {
      const { memory } = await save();

      await expect(
        world.as(OTHER_ORG, () => forget.removeMemory(memory.id)),
      ).rejects.toBeInstanceOf(TenantIsolationError);

      expect(world.live('agentMemory')).toHaveLength(1);
    });
  });

  describe('turning a memory into a skill', () => {
    const promote = (id: string) =>
      world.as(ORG, () => world.memories.promoteMemory(id, ORG, TEAMMATE));
    const reject = (id: string) =>
      world.as(ORG, () => world.memories.rejectMemoryPromotion(id, ORG));

    it('writes a published skill from it and remembers which revision it came from', async () => {
      const { currentRevisionId, id } = await create({
        brandId: BRAND,
        content: 'Lead with the pain',
        scope: BRAND_SCOPE,
        summary: 'Pain-first hooks',
      });

      const promoted = await promote(id);

      const [skill] = world.live('skill');
      expect(skill).toMatchObject({
        config: {
          defaultInstructions: 'Lead with the pain',
          description: 'Pain-first hooks',
          isEnabled: true,
          name: 'Pain-first hooks',
          promotedAt: NOW.toISOString(),
          promotedByUserId: TEAMMATE,
          slug: `memory-${id}`,
          source: 'custom',
          sourceMemoryId: id,
          status: 'published',
        },
        label: 'Pain-first hooks',
        organizationId: ORG,
      });
      expect(promoted).toMatchObject({
        id,
        promotedAt: NOW,
        promotedByUserId: TEAMMATE,
        promotedRevisionId: currentRevisionId,
        promotedSkillId: skill.id,
      });
    });

    it.each([
      [
        { content: ' Lead with the pain ', summary: '  ' },
        'Lead with the pain',
      ],
      [{ content: 'x'.repeat(200), summary: null }, 'x'.repeat(140)],
      [{ content: 'Long', summary: 'y'.repeat(200) }, 'y'.repeat(140)],
      [{ content: null, summary: null }, 'Promoted memory shared'],
    ])('names the skill after %o', async (columns, label) => {
      seed('shared', { scope: ORG_SCOPE, ...columns });

      await promote('shared');

      expect(world.live('skill')).toEqual([
        expect.objectContaining({
          config: expect.objectContaining({
            defaultInstructions: columns.content ?? label,
          }),
          label,
        }),
      ]);
    });

    it('makes one skill, also when two admins press the button together', async () => {
      seed('shared', { scope: ORG_SCOPE });

      const answers = await Promise.allSettled([
        promote('shared'),
        promote('shared'),
      ]);

      expect(answers.map(({ status }) => status)).toEqual([
        'fulfilled',
        'rejected',
      ]);
      await expect(promote('shared')).rejects.toBeInstanceOf(ConflictException);
      expect(world.live('skill')).toHaveLength(1);
    });

    it('leaves no skill behind when the memory cannot be marked', async () => {
      seed('shared', { scope: ORG_SCOPE });
      world.failures.set(
        'agentMemory.updateMany',
        new Error('Database is away'),
      );

      await expect(promote('shared')).rejects.toThrow('Database is away');

      expect(world.rows('skill')).toEqual([]);
    });

    it('is offered for shared memories of the organization only, with organization billing', async () => {
      seed('private');
      seed('foreign', { organizationId: OTHER_ORG, scope: ORG_SCOPE });
      seed('deleted', { isDeleted: true, scope: ORG_SCOPE });
      seed('shared', { scope: ORG_SCOPE });

      for (const id of ['private', 'foreign', 'deleted'])
        for (const answer of [promote, reject])
          await expect(answer(id)).rejects.toBeInstanceOf(NotFoundException);
      vi.stubEnv('GENFEED_CLOUD', '0');
      for (const answer of [promote, reject])
        await expect(answer('shared')).rejects.toBeInstanceOf(
          ForbiddenException,
        );

      expect(world.rows('skill')).toEqual([]);
    });

    it('changes nothing when the promotion is turned down', async () => {
      const before = { ...seed('shared', { scope: ORG_SCOPE }) };

      await expect(reject('shared')).resolves.toMatchObject({ id: 'shared' });

      expect(world.row('agentMemory', 'shared')).toEqual(before);
      expect(world.rows('skill')).toEqual([]);
    });
  });
});
