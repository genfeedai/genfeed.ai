import type { BrandsService } from '@api/collections/brands/services/brands.service';
import { CampaignPlanningService } from '@api/collections/campaigns/services/campaign-planning.service';
import { CampaignsService } from '@api/collections/campaigns/services/campaigns.service';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import { AgentContextAssemblyService } from '@api/services/agent-context-assembly/agent-context-assembly.service';
import { BRAND_CONTEXT_CHARACTER_BUDGET } from '@api/services/agent-context-assembly/brand-context-budget.util';
import { ContentHarnessService } from '@api/services/harness/harness.service';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type { OpenRouterChatCompletionParams } from '@api/services/integrations/openrouter/dto/openrouter.dto';
import { brandAccessFixture } from '@api/shared/testing/brand-access.fixture';
import { findStoredBrand } from '@api/shared/testing/brand-store.fixture';
import {
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMemberTables } from '@api/shared/testing/member-tables.fixture';
import { ContentCampaignStatus } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const ORG = 'org-1';
const USER = 'user-1';
const BRAND = 'brand-1';
const PLAN_COST = 3;
const PLAN = {
  brief: 'A practical launch sequence',
  objective: 'Teach the audience',
};
const REQUEST = {
  brandId: BRAND,
  idempotencyKey: 'request-1',
  name: '  Product launch  ',
};

/** One brand of one member, with the real planning, brand rules and prompt. */
function createWorld() {
  const members = createMemberTables({
    brandId: BRAND,
    organizationId: ORG,
    userId: USER,
  });
  const tables = createInMemoryTables({
    unique: { campaign: ['organizationId', 'idempotencyKey'] },
  });
  const prisma = asPrismaService({
    ...members.delegates,
    campaign: tables.model('campaign'),
    post: tables.model('post'),
  });
  const world = {
    answers: [JSON.stringify(PLAN)] as (Error | string)[],
    balance: 100,
    billed: [] as number[],
    brands: [
      {
        agentConfig: { voice: { style: 'two short sentences', tone: 'warm' } },
        description: 'Software for small bakeries',
        id: BRAND,
        isDeleted: false,
        label: 'Crumb',
        organizationId: ORG,
      },
    ],
    /** Errors the next brand reads end in, first one first. */
    brandReadFaults: [] as Error[],
    canComposeRules: true,
    guardrails: ['Never promise a delivery date'],
    /** Saved reference notes that match the campaign. */
    notes: [] as { content: string; id: string; relevance: number }[],
    model: { cost: PLAN_COST, pricingType: 'fixed' } as Row | null,
    requests: [] as OpenRouterChatCompletionParams[],
  };
  const logger = createMockLogger();
  const locks = new Set<string>();
  const cache = {
    generateKey: (...parts: string[]) => parts.join(':'),
    getOrSet: (_key: string, read: () => Promise<unknown>) => read(),
    withLock: async (key: string, work: () => Promise<unknown>) => {
      if (locks.has(key)) return null;
      locks.add(key);
      try {
        return await work();
      } finally {
        locks.delete(key);
      }
    },
  };
  const brandAccessService = brandAccessFixture(prisma);
  const brands = {
    brandAccessService,
    findOne: async (where: object) => {
      const fault = world.brandReadFaults.shift();
      if (fault) throw fault;
      return findStoredBrand(world.brands, where);
    },
    resolveBrandKitAssets: async () => ({ references: [] }),
  } as unknown as BrandsService;
  const none = async () => [];
  const knowledge = {
    retrieveBrandContentMemory: async () => world.notes,
    retrieveBrandKnowledge: none,
    retrieveOrgAndPersonalContentMemory: none,
  };
  const packs = new ContentHarnessService(
    { get: () => undefined } as never,
    logger,
  );
  const harness = new HarnessGenerationService(
    {
      composeBrief: async (
        ...args: Parameters<ContentHarnessService['composeBrief']>
      ) => {
        if (!world.canComposeRules) throw new Error('packs unavailable');
        return packs.composeBrief(...args);
      },
    } as ContentHarnessService,
    logger,
    brandAccessService,
    brands,
    {
      resolveContributionForBrand: async () => ({
        contribution: { guardrails: world.guardrails },
        profileId: 'profile-1',
        profileRevision: 1,
      }),
    } as never,
    knowledge as never,
  );
  const context = new AgentContextAssemblyService(
    brands,
    { getInsights: none } as never,
    knowledge as never,
    { findOneSelect: async () => null } as never,
    prisma,
    cache as never,
    logger,
    { getTopPatternsForBrand: none } as never,
    { findOne: async () => null } as never,
    undefined as never,
  );
  const llm = new LlmDispatcherService(
    logger,
    { get: () => undefined } as never,
    {} as never,
    {} as never,
    {} as never,
    {
      chatCompletion: async (params: OpenRouterChatCompletionParams) => {
        world.requests.push(params);
        const answer = world.answers.shift() ?? 'no answer left';
        if (answer instanceof Error) throw answer;
        return {
          choices: [{ message: { content: answer } }],
          id: `answer-${world.requests.length}`,
          model: params.model,
        };
      },
    } as never,
    { resolveApiKey: async () => null } as never,
    {
      beginWorkflowOperation: async () => undefined,
      recordCompletion: async () => undefined,
    } as never,
    { resolve: async () => null } as never,
  );
  const service = new CampaignPlanningService(
    prisma,
    context,
    llm,
    new CampaignsService(prisma),
    { findOne: async () => world.model } as never,
    {
      checkOrganizationCreditsAvailable: async (_org: string, needed: number) =>
        world.balance >= needed,
      getOrganizationCreditsBalance: async () => world.balance,
    } as never,
    cache as never,
    harness,
    logger,
  );
  return Object.assign(world, {
    campaigns: tables.table('campaign'),
    generate: (request: Partial<typeof REQUEST> = {}) =>
      service.generate(ORG, USER, { ...REQUEST, ...request }, (credits) =>
        world.billed.push(credits),
      ),
    insertCampaign: (columns: Row) =>
      tables.insert('campaign', {
        brandId: BRAND,
        id: 'stored-campaign',
        idempotencyKey: REQUEST.idempotencyKey,
        organizationId: ORG,
        ...columns,
      }),
    members,
    systemPrompt: () => String(world.requests[0]?.messages[0].content),
  });
}

type World = ReturnType<typeof createWorld>;

/** Nothing was asked of the model, charged or stored. */
function expectNoPlan(w: World, stored = 0): void {
  expect(w.requests).toEqual([]);
  expect(w.billed).toEqual([]);
  expect(w.campaigns).toHaveLength(stored);
}

describe('CampaignPlanningService', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('stores a draft from just a name and charges the model once', async () => {
    const w = createWorld();

    const result = await w.generate();

    expect(w.campaigns).toEqual([
      expect.objectContaining({
        ...PLAN,
        brandId: BRAND,
        idempotencyKey: 'request-1',
        name: 'Product launch',
        organizationId: ORG,
        status: ContentCampaignStatus.DRAFT,
        userId: USER,
      }),
    ]);
    expect(result).toEqual({
      campaign: expect.objectContaining({ id: w.campaigns[0].id, ...PLAN }),
    });
    expect(w.billed).toEqual([PLAN_COST]);
    expect(w.requests).toHaveLength(1);
    expect(w.requests[0].model).toBe(DEFAULT_TEXT_MODEL);
    expect(w.requests[0].messages[1]).toEqual({
      content: JSON.stringify({ campaignIdea: 'Product launch' }),
      role: 'user',
    });
  });

  it('writes the plan against the facts, the voice and the rules of the brand', async () => {
    const w = createWorld();

    await w.generate();

    expect(w.systemPrompt()).toContain('Software for small bakeries');
    expect(w.systemPrompt()).toContain('two short sentences');
    expect(w.systemPrompt()).toContain('Never promise a delivery date');
    expect(w.systemPrompt()).toContain('Do not invent offers');
  });

  it('asks again when the answer is not a plan, and charges both answers', async () => {
    const w = createWorld();
    w.answers = ['{"objective":""}', JSON.stringify(PLAN)];

    await w.generate();

    expect(w.campaigns).toEqual([expect.objectContaining(PLAN)]);
    expect(w.billed).toEqual([PLAN_COST, PLAN_COST]);
  });

  it('keeps a provider failure retryable without an empty campaign', async () => {
    const w = createWorld();
    w.answers = [new Error('Provider unavailable'), JSON.stringify(PLAN)];

    await expect(w.generate()).rejects.toThrow('Provider unavailable');
    expect(w.campaigns).toEqual([]);
    expect(w.billed).toEqual([]);

    await w.generate();
    expect(w.campaigns).toHaveLength(1);
  });

  it('refuses a blank name', async () => {
    const w = createWorld();

    await expect(w.generate({ name: '   ' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expectNoPlan(w);
  });

  it.each([
    ['deleted', { isDeleted: true }],
    ['of another organization', { organizationId: 'org-2' }],
  ])('refuses a brand that is %s', async (_label, columns) => {
    const w = createWorld();
    Object.assign(w.members.rows.brand, columns);

    await expect(w.generate()).rejects.toMatchObject({ status: 404 });
    expectNoPlan(w);
  });

  it('drafts nothing when the brand disappears while it is planned', async () => {
    const w = createWorld();
    w.brands = [];

    await expect(w.generate()).rejects.toMatchObject({ status: 404 });
    expectNoPlan(w);
  });

  it('refuses a member who lost the brand on the hosted product', async () => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    const w = createWorld();
    await w.generate({ idempotencyKey: 'before' });
    expect(w.campaigns).toHaveLength(1);
    w.members.assignOtherBrand();

    await expect(w.generate()).rejects.toBeInstanceOf(ForbiddenException);
    expect(w.campaigns).toHaveLength(1);
    expect(w.requests).toHaveLength(1);
  });

  it.each([
    [
      'costs more than the balance',
      { balance: PLAN_COST - 1 },
      'Insufficient credits',
    ],
    ['has no price', { model: null }, 'pricing is unavailable'],
  ])('asks nothing of a model that %s', async (_label, columns, reason) => {
    const w = Object.assign(createWorld(), columns);

    await expect(w.generate()).rejects.toThrow(reason);
    expectNoPlan(w);
  });

  describe('the same request again', () => {
    it('returns the stored campaign without a second charge', async () => {
      const w = createWorld();

      const first = await w.generate();
      const second = await w.generate();

      expect(second.campaign.id).toBe(first.campaign.id);
      expect(w.requests).toHaveLength(1);
      expect(w.billed).toEqual([PLAN_COST]);
      expect(w.campaigns).toHaveLength(1);
    });

    it('is refused as busy while the first one still runs', async () => {
      const w = createWorld();

      const [first, second] = await Promise.allSettled([
        w.generate(),
        w.generate(),
      ]);

      expect(first.status).toBe('fulfilled');
      expect(second).toMatchObject({
        reason: expect.objectContaining({
          message: expect.stringContaining('busy'),
          status: 409,
        }),
      });
      expect(w.requests).toHaveLength(1);
      expect(w.campaigns).toHaveLength(1);
    });

    it('is refused before paid work once its campaign was deleted', async () => {
      const w = createWorld();
      w.insertCampaign({ isDeleted: true });

      for (let attempt = 0; attempt < 2; attempt += 1) {
        await expect(w.generate()).rejects.toMatchObject({
          message: expect.stringContaining('new request key'),
          status: 409,
        });
      }

      expectNoPlan(w, 1);
    });

    it('starts a new campaign under a fresh key and leaves the deleted one', async () => {
      const w = createWorld();
      w.insertCampaign({ isDeleted: true });

      await w.generate({ idempotencyKey: 'fresh-key' });

      expect(w.campaigns).toEqual([
        expect.objectContaining({ id: 'stored-campaign', isDeleted: true }),
        expect.objectContaining({ ...PLAN, idempotencyKey: 'fresh-key' }),
      ]);
    });

    it.each([false, true])(
      'is not blocked by the key of another organization (deleted: %s)',
      async (isDeleted) => {
        const w = createWorld();
        w.insertCampaign({ isDeleted, organizationId: 'org-2' });

        await w.generate();

        expect(w.campaigns[1]).toMatchObject({ ...PLAN, organizationId: ORG });
      },
    );

    it.each([
      [false, BadRequestException],
      [true, ConflictException],
    ])(
      'never answers with the campaign of another brand (deleted: %s)',
      async (isDeleted, refusal) => {
        const w = createWorld();
        w.insertCampaign({ brandId: 'other-brand', isDeleted });

        await expect(w.generate()).rejects.toBeInstanceOf(refusal);
        expectNoPlan(w, 1);
      },
    );
  });

  describe('the rules of the brand', () => {
    it('says so when they could not be read and the default style was used', async () => {
      const w = createWorld();
      w.brandReadFaults = [new Error('connection lost')];

      const result = await w.generate();

      expect(result.notice).toContain("Genfeed's default style");
      expect(w.campaigns).toEqual([expect.objectContaining(PLAN)]);
    });

    it('stops with a retryable error before paid work when there are none at all', async () => {
      const w = createWorld();
      w.canComposeRules = false;

      await expect(w.generate()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expectNoPlan(w);
    });

    it('leaves saved notes out when they do not fit next to the rules', async () => {
      const w = createWorld();
      const rules = Array.from(
        { length: 27 },
        (_, index) => `Rule ${index}: ${'x'.repeat(80)}`,
      );
      w.guardrails = rules;
      w.notes = Array.from({ length: 5 }, (_, index) => ({
        content: `Saved note ${index} ${'y'.repeat(400)}`,
        id: `note-${index}`,
        relevance: 0.9,
      }));

      await w.generate();

      expect(w.systemPrompt()).toContain(rules[26]);
      expect(w.systemPrompt()).not.toContain('Saved note 4');
      expect(w.campaigns).toEqual([expect.objectContaining(PLAN)]);
    });

    it('stops with a retryable error before paid work when they are too long', async () => {
      const w = createWorld();
      w.guardrails = ['x'.repeat(BRAND_CONTEXT_CHARACTER_BUDGET + 1)];

      await expect(w.generate()).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expectNoPlan(w);
    });
  });
});
