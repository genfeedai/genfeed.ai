import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandsService } from '@api/collections/brands/services/brands.service';
import {
  createCreditsWorld,
  NOW,
  ORG,
} from '@api/collections/credits/services/credits.world.testing';
import { PromptTransformationService } from '@api/collections/prompts/services/prompt-transformation.service';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import { TemplatesService } from '@api/collections/templates/services/templates.service';
import { DEFAULT_MINI_TEXT_MODEL } from '@api/constants/default-mini-text-model.constant';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { AgentChatModelRegistryService } from '@api/services/agent-orchestrator/agent-chat-model-registry.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { CrunPromptBuilder } from '@api/services/prompt-builder/builders/crun-prompt.builder';
import { ReplicatePromptBuilder } from '@api/services/prompt-builder/builders/replicate-prompt.builder';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import {
  ActivityKey,
  ModelCategory,
  PromptCategory,
  PromptStatus,
  PromptTemplateKey,
  Status,
} from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import type { ConfigService } from '@libs/config/config.service';
import type { RedisService } from '@libs/redis/redis.service';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import type { Request } from 'express';

vi.unmock('@genfeedai/prisma');

const promptId = testId('prompt');
const brandId = testId('brand');
const foreignBrandId = testId('brand', 2);
const userId = testId('user');
const user = {
  brandId,
  id: 'auth-user-1',
  organizationId: ORG,
  userId,
} as unknown as User;

type Completion = { apiKey?: string; input: unknown; model: string };

function createWorld({ hasRegistry = false } = {}) {
  const credits = createCreditsWorld({
    defaults: {
      activity: { isDeleted: false },
      prompt: { isDeleted: false },
      template: { isDeleted: false },
    },
  });
  const { logger, prisma, seed } = credits;
  /** What reached the text model. */
  const completions: Completion[] = [];
  const provider = { failure: undefined as Error | undefined };
  /** What clients of the app were told. */
  const published: { channel: string; event: Record<string, unknown> }[] = [];

  const redis = {
    publish: async (channel: string, event: Record<string, unknown>) => {
      published.push({ channel, event });
    },
  } as unknown as RedisService;
  const publisher = new NotificationsPublisherService(redis, {
    membersOutsideBrand: async () => [],
  } as never);
  const templates = new TemplatesService(
    prisma,
    {} as never,
    { updateByTemplateKey: async () => undefined } as never,
    logger,
    {} as never,
    {} as never,
  );
  const config: ConfigService = asConfigService({ get: () => undefined });
  // findOne is all the service uses; the other dependencies stay unused.
  const unused = {} as never;
  const brands = new BrandsService(
    prisma,
    logger,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
    unused,
  );
  const service = new PromptTransformationService(
    new ActivityRecorderService(
      prisma,
      { enqueue: async () => undefined } as never,
      publisher,
      logger,
    ),
    config,
    brands,
    credits.service,
    logger,
    {
      generateTextCompletionSync: async (
        model: string,
        input: unknown,
        apiKey?: string,
      ) => {
        completions.push({ apiKey, input, model });
        if (provider.failure) throw provider.failure;
        return 'Generated prompt';
      },
    } as unknown as ReplicateService,
    new PromptBuilderService(
      logger,
      templates,
      new ReplicatePromptBuilder(config),
      new CrunPromptBuilder(),
    ),
    new PromptsService(prisma, logger),
    publisher,
    templates,
    hasRegistry ? new AgentChatModelRegistryService(prisma, logger) : undefined,
  );

  seed('brand', {
    description: 'Outdoor brand',
    id: brandId,
    isDeleted: false,
    label: 'Summit',
    organizationId: ORG,
    primaryColor: '#123456',
    text: 'Use an adventurous voice',
  });
  seed('brand', {
    id: foreignBrandId,
    isDeleted: false,
    label: 'Rival',
    organizationId: 'org-other',
  });
  seed('prompt', {
    brandId,
    category: PromptCategory.MODELS_PROMPT_IMAGE,
    id: promptId,
    organizationId: ORG,
    original: 'A mountain at sunrise',
    scope: 'USER',
    status: PromptStatus.GENERATED,
    userId,
  });
  const template = (key: string, content: string) =>
    seed('template', {
      content,
      isActive: true,
      key,
      organizationId: null,
      purpose: 'prompt',
      version: 1,
    });

  const prompt = (id: string) =>
    credits.rows('prompt').find((row) => row.id === id);
  /** The one activity of the request, with its JSON value read. */
  const activity = () => {
    const [row] = credits.rows('activity');
    const stored = row?.data as { key?: string; value?: string };
    return {
      ...row,
      data: JSON.parse(stored.value ?? '{}'),
      key: stored.key,
    };
  };

  return {
    ...credits,
    activity,
    completions,
    prompt,
    provider,
    published,
    service,
    template,
  };
}

const remixRequest = (creditsConfig?: object) =>
  ({ creditsConfig }) as unknown as Request;

const sentToModel = (completion?: Completion) =>
  JSON.stringify(completion?.input);

describe('PromptTransformationService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('parsing a prompt', () => {
    const parse = (world: ReturnType<typeof createWorld>, brand: string) =>
      world.service.parse(
        {
          brandId: brand,
          category: PromptCategory.MODELS_PROMPT_IMAGE,
          original: 'A mountain at sunrise',
        },
        user,
      );

    it("adds the organization's brand voice to the parsed prompt", async () => {
      const result = await parse(createWorld(), brandId);

      expect(result.normalizedType).toBe(PromptCategory.MODELS_PROMPT_IMAGE);
      expect(JSON.parse(result.promptString)).toEqual({
        brand: {
          description: 'Outdoor brand',
          label: 'Summit',
          primaryColor: '#123456',
          systemPrompt: 'Use an adventurous voice',
        },
        prompt: 'A mountain at sunrise',
      });
    });

    it('leaves out a brand that belongs to another organization', async () => {
      const result = await parse(createWorld(), foreignBrandId);

      expect(result.promptString).not.toContain('Rival');
    });
  });

  describe('remixing a prompt', () => {
    const remix = async (
      world: ReturnType<typeof createWorld>,
      creditsConfig?: object,
      finalChannelEvents = 2,
    ) => {
      const created = await world.service.createRemix(
        remixRequest(creditsConfig),
        promptId,
        user,
      );
      // The completion runs after the request has been answered.
      await vi.waitFor(() =>
        expect(world.published).toHaveLength(finalChannelEvents),
      );
      return created;
    };

    it('answers with a processing copy and fills it in afterwards', async () => {
      const world = createWorld();

      const created = await world.service.createRemix(
        remixRequest({ amount: 7 }),
        promptId,
        user,
      );

      expect(created).toMatchObject({
        brandId,
        organizationId: ORG,
        original: 'A mountain at sunrise',
        status: PromptStatus.PROCESSING,
        userId,
      });
      await vi.waitFor(() => expect(world.published).toHaveLength(2));
      expect(world.prompt(created.id)).toMatchObject({
        enhanced: 'Generated prompt',
        status: PromptStatus.GENERATED,
      });
      expect(world.activity()).toMatchObject({
        data: { promptId: created.id, sourcePromptId: promptId },
        key: ActivityKey.PROMPT_REMIX_COMPLETED,
        organizationId: ORG,
        userId,
      });
      expect(world.published[0]).toMatchObject({
        channel: 'background-task-update',
        event: {
          room: getUserRoomName(user.id),
          status: 'processing',
          taskId: created.id,
        },
      });
      expect(world.published[1]).toMatchObject({
        channel: 'scoped-events',
        event: {
          data: { result: 'Generated prompt', status: Status.COMPLETED },
        },
      });
      expect(world.wallet.balance).toBe(100);
    });

    it('sends the remix template to the model', async () => {
      const world = createWorld();
      world.template(
        PromptTemplateKey.REMIX,
        'Remix for {{category}}: {{{promptString}}}',
      );
      world.template('system.image', 'You rewrite image prompts');

      await remix(world);

      const sent = sentToModel(world.completions[0]);
      expect(sent).toContain(`Remix for ${PromptCategory.MODELS_PROMPT_IMAGE}`);
      expect(world.completions[0]?.model).toBe(DEFAULT_MINI_TEXT_MODEL);
    });

    it('sends the plain prompt when no remix template exists', async () => {
      const world = createWorld();

      await remix(world);

      const sent = sentToModel(world.completions[0]);
      expect(sent).toContain('A mountain at sunrise');
      expect(sent).not.toContain('Outdoor brand');
      expect(world.problems).toContain('Template not found, using fallback');
    });

    it.each([
      ['org-openrouter-key', 'org-openrouter-key'],
      [undefined, undefined],
    ])(
      'completes with the key the credit guard settled (%s)',
      async (byokApiKeyOverride, expected) => {
        const world = createWorld();

        await remix(world, { amount: 0, byokApiKeyOverride });

        expect(world.completions).toHaveLength(1);
        expect(world.completions[0]?.apiKey).toBe(expected);
      },
    );

    it('returns the charged credits to the wallet when the model fails', async () => {
      const world = createWorld();
      world.provider.failure = new Error('generation failed');

      const created = await remix(world, { amount: 7 });

      expect(world.wallet.balance).toBe(107);
      expect(world.rows('creditTransaction')).toMatchObject([
        {
          amount: 7,
          brandId,
          organizationId: ORG,
          source: 'prompt-remix-refund',
        },
      ]);
      expect(world.prompt(created.id)?.status).toBe(PromptStatus.FAILED);
      expect(world.activity()).toMatchObject({
        data: { error: 'generation failed' },
        key: ActivityKey.PROMPT_REMIX_FAILED,
      });
      expect(world.published.at(-1)?.event).toMatchObject({
        data: { error: 'generation failed', status: Status.FAILED },
      });
    });

    it('still marks the remix as failed when the refund cannot be written', async () => {
      const world = createWorld();
      world.provider.failure = new Error('generation failed');
      world.world.onQuery = (statement) => {
        if (statement === 'creditTransaction.create')
          throw new Error('ledger down');
      };

      const created = await remix(world, { amount: 7 });

      expect(world.errors).toContain('Failed to refund credits');
      expect(world.prompt(created.id)?.status).toBe(PromptStatus.FAILED);
    });

    it("refuses another user's prompt and starts nothing", async () => {
      const world = createWorld();

      await expect(
        world.service.createRemix(remixRequest(), promptId, {
          ...user,
          userId: testId('user', 2),
        }),
      ).rejects.toMatchObject({
        response: { title: 'PromptsOperationsController not found' },
        status: 404,
      });
      expect(world.rows('prompt')).toHaveLength(1);
      expect(world.rows('activity')).toEqual([]);
      expect(world.completions).toEqual([]);
    });
  });

  describe('enhancing a prompt', () => {
    it('stores the enhanced text and completes the activity', async () => {
      const world = createWorld();

      const result = await world.service.enhanceExisting(promptId, user);

      expect(result.model).toBe(DEFAULT_MINI_TEXT_MODEL);
      expect(result.prompt).toMatchObject({
        enhanced: 'Generated prompt',
        id: promptId,
        status: PromptStatus.GENERATED,
      });
      expect(world.activity()).toMatchObject({
        data: { progress: 100, promptId, type: 'enhance' },
        key: ActivityKey.PROMPT_ENHANCE_COMPLETED,
      });
      expect(world.published[0]?.event).toMatchObject({
        room: getUserRoomName(user.id),
        status: 'processing',
        taskId: promptId,
      });
      expect(world.completions[0]?.apiKey).toBeUndefined();
    });

    it.each([
      [PromptCategory.MODELS_PROMPT_IMAGE, true],
      [PromptCategory.PRESET_DESCRIPTION_TEXT, false],
    ])(
      'gives cinematography guidance only for visual prompts (%s)',
      async (category, isGuided) => {
        const world = createWorld();
        const row = world.prompt(promptId);
        if (row) Object.assign(row, { category });

        await world.service.enhanceExisting(promptId, user);

        expect(
          sentToModel(world.completions[0]).includes(
            'Cinematography vocabulary',
          ),
        ).toBe(isGuided);
      },
    );

    it('uses the system prompt template of the stored category', async () => {
      const world = createWorld();
      world.template('system.image', 'You rewrite image prompts');

      await world.service.enhanceExisting(promptId, user);

      expect(sentToModel(world.completions[0])).toContain(
        'You rewrite image prompts',
      );
    });

    it('dispatches with the key resolved for the chosen model', async () => {
      const world = createWorld();

      await world.service.enhanceExisting(
        promptId,
        user,
        async (model) => `key-for:${model}`,
      );

      expect(world.completions[0]?.apiKey).toBe(
        `key-for:${DEFAULT_MINI_TEXT_MODEL}`,
      );
    });

    it('prefers the admin default text model over the seed model', async () => {
      const world = createWorld({ hasRegistry: true });
      world.seed('model', {
        capabilities: ['agent-chat'],
        category: ModelCategory.TEXT,
        cost: 1,
        isActive: true,
        isDefault: true,
        isDeleted: false,
        key: 'anthropic/claude-sonnet-5',
        label: 'Sonnet',
        lifecycle: 'recommended',
        organizationId: null,
        provider: 'openrouter',
        recommendedFor: [],
        supportsFeatures: [],
      });

      const result = await world.service.enhanceExisting(promptId, user);

      expect(result.model).toBe('anthropic/claude-sonnet-5');
      expect(world.completions[0]?.model).toBe('anthropic/claude-sonnet-5');
    });

    it('marks the prompt failed and reports the reason', async () => {
      const world = createWorld();
      world.provider.failure = new Error('generation failed');

      await expect(
        world.service.enhanceExisting(promptId, user),
      ).rejects.toMatchObject({
        response: { message: 'generation failed' },
        status: 400,
      });
      expect(world.prompt(promptId)?.status).toBe(PromptStatus.FAILED);
      expect(world.activity()).toMatchObject({
        data: { error: 'generation failed' },
        key: ActivityKey.PROMPT_ENHANCE_FAILED,
      });
    });
  });
});
