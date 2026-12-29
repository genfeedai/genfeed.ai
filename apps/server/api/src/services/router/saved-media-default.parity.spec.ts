import type { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import type { EditImageDto } from '@api/collections/images/dto/edit-image.dto';
import {
  resolveImageEditDefaultModel,
  resolveImageGenerationModel,
} from '@api/collections/images/services/resolve-image-generation-model.util';
import type { CreateVideoDto } from '@api/collections/videos/dto/create-video.dto';
import { VideoGenerationPreparationService } from '@api/collections/videos/services/video-generation-preparation.service';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { testConversationModelChoice } from '@api/services/router/conversation-model-choice.fixture';
import { MediaTaskModelService } from '@api/services/router/media-task-model.service';
import { ModelCategory } from '@genfeedai/contracts';
import { describe, expect, it, vi } from 'vitest';

const REGISTRY = 'registry/default';
const brand = {
  defaultImageEditModel: 'saved/image-edit',
  defaultImageModel: 'saved/image',
  defaultImageToVideoModel: 'saved/image-to-video',
  defaultMusicModel: null,
  defaultVideoModel: 'saved/video',
  defaultVoiceModel: null,
  id: 'brand-1',
};
const scope = { brandId: brand.id, organizationId: 'org-1' };

function setup(personal: Record<string, string> = {}) {
  const router = {
    getDefaultModel: vi.fn().mockResolvedValue(REGISTRY),
    resolveModelKey: vi.fn(
      async ({ candidates }: { candidates?: (string | undefined)[] }) => {
        const key = candidates?.find(Boolean);
        return key
          ? { key, source: 'candidate' }
          : { key: REGISTRY, source: 'registry-default' };
      },
    ),
    selectModel: vi.fn(async ({ category }: { category: ModelCategory }) => {
      const key = `router/${category.toLowerCase()}`;
      return { modelDetails: { cost: 50, key }, selectedModel: key };
    }),
  };
  const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  const mediaTaskModel = new MediaTaskModelService(
    router as never,
    {
      brand: { findFirst: vi.fn().mockResolvedValue(brand) },
      organizationSetting: { findFirst: vi.fn().mockResolvedValue(null) },
    } as never,
    logger as never,
    {
      find: vi.fn(
        async (field: string, { userId }: { userId?: string | null }) =>
          userId ? personal[field] : undefined,
      ),
    } as never,
    testConversationModelChoice(),
  );
  const validateModelForOrg = vi.fn(async (key: string) => ({
    category: key.includes('video')
      ? ModelCategory.VIDEO
      : key.includes('edit')
        ? ModelCategory.IMAGE_EDIT
        : ModelCategory.IMAGE,
    cost: 50,
    isActive: true,
    isDeleted: false,
    key,
    organizationId: null,
    provider: 'replicate',
  }));
  const quote = new AgentGenerationEstimateService(
    router as never,
    { validateModelForOrg } as never,
    logger as never,
    testModelCreditQuote({
      findOne: async ({ key }: { key: string }) => validateModelForOrg(key),
    } as never),
    { buildPrompt: vi.fn() } as never,
    mediaTaskModel,
  );
  const unused = {} as never;
  const video = new VideoGenerationPreparationService(
    unused,
    { findOne: vi.fn().mockResolvedValue(brand) } as never,
    unused,
    unused,
    unused,
    logger as never,
    { validateModelForOrg } as never,
    mediaTaskModel,
    { resolveCharacterReferences: vi.fn().mockResolvedValue({}) } as never,
    unused,
    unused,
    router as never,
    unused,
    unused,
  );
  const dependencies = {
    constructorName: 'spec',
    loggerService: logger as never,
    mediaTaskModel,
    routerService: router as never,
  };
  return {
    mediaTaskModel,
    quote,
    runEdit: () =>
      resolveImageEditDefaultModel(dependencies, {} as EditImageDto, scope),
    runImage: async (dto: Partial<CreateImageDto>) =>
      (
        await resolveImageGenerationModel(
          dependencies,
          dto as CreateImageDto,
          'A red car',
          brand as never,
          null,
          scope.organizationId,
        )
      ).model,
    runVideo: async (dto: Partial<CreateVideoDto>) =>
      (
        await video.resolve(
          { brandId: brand.id, organizationId: scope.organizationId } as never,
          { text: 'A red car', ...dto } as CreateVideoDto,
          {} as never,
        )
      ).model,
  };
}

// The quote a person approves and the run they pay for must name one model.
describe('saved media defaults: the quoted model is the model that runs', () => {
  it('quotes and runs the saved image model, without needing a prompt to price it', async () => {
    const { quote, runImage } = setup();
    expect(await quote.estimate({ ...scope, category: 'image' })).toMatchObject(
      { isAvailable: true, modelKey: 'saved/image' },
    );
    expect(await runImage({})).toBe('saved/image');
  });

  it('quotes and runs the saved image editor', async () => {
    const { quote, runEdit } = setup();
    const { modelKey } = await quote.estimate({
      ...scope,
      category: 'image-edit',
    });
    expect(modelKey).toBe('saved/image-edit');
    expect(await runEdit()).toBe('saved/image-edit');
  });

  it('quotes and runs the saved text-to-video model', async () => {
    const { quote, runVideo } = setup();
    expect(await quote.estimate({ ...scope, category: 'video' })).toMatchObject(
      { isAvailable: true, modelKey: 'saved/video' },
    );
    expect(await runVideo({})).toBe('saved/video');
  });

  it('quotes and runs the saved image-to-video model when a still starts the video', async () => {
    const { quote, runVideo } = setup();
    expect(
      await quote.estimate({
        ...scope,
        category: 'video',
        referenceUrls: ['https://cdn.test/still.png'],
      }),
    ).toMatchObject({ isAvailable: true, modelKey: 'saved/image-to-video' });
    expect(await runVideo({ references: ['still-1'] as never })).toBe(
      'saved/image-to-video',
    );
  });

  it('routes when Auto is chosen, whatever is saved', async () => {
    const { quote, runImage, runVideo } = setup();
    const auto = { autoSelectModel: true, prompt: 'A red car' };
    for (const category of ['image', 'video'] as const) {
      expect(
        (await quote.estimate({ ...scope, ...auto, category })).modelKey,
      ).toBe(`router/${category}`);
    }
    expect(await runImage({ autoSelectModel: true })).toBe('router/image');
    expect(await runVideo({ autoSelectModel: true })).toBe('router/video');
  });

  it("quotes and runs the member's own model ahead of the brand's", async () => {
    const { mediaTaskModel, quote, runImage, runVideo } = setup({
      defaultImageModel: 'mine/image',
      defaultVideoModel: 'mine/video',
    });
    const user = { organizationId: scope.organizationId, userId: 'user-1' };
    for (const category of ['image', 'video'] as const) {
      expect(
        (await quote.estimate({ ...scope, category, userId: 'user-1' }))
          .modelKey,
      ).toBe(`mine/${category}`);
    }
    expect(
      await runImage(
        await mediaTaskModel.withPersonalDefault('image', user, {}),
      ),
    ).toBe('mine/image');
    expect(
      await runVideo(
        await mediaTaskModel.withPersonalDefault('video', user, {}),
      ),
    ).toBe('mine/video');
    // Scheduled work names no member, so it stays on the brand's model.
    expect(await runImage({})).toBe('saved/image');
  });
});
