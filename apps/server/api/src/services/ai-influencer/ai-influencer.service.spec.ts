import { AiInfluencerService } from '@api/services/ai-influencer/ai-influencer.service';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { FileInputType, IngredientStatus } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('AiInfluencerService.createIngredientRecord', () => {
  const ingredientsService = { create: vi.fn(), patch: vi.fn() };
  const filesClientService = { uploadToS3: vi.fn() };
  const loggerService = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
  const persona = {
    brandId: 'brand-1',
    id: 'persona-1',
    organizationId: 'org-1',
    slug: 'mika',
    userId: 'user-1',
  };

  const service = new AiInfluencerService(
    generationKindsWithOff(),
    {} as never,
    ingredientsService as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    filesClientService as never,
    loggerService as never,
    testTextTaskModel(),
  );

  beforeEach(() => {
    vi.clearAllMocks();
    ingredientsService.create.mockResolvedValue({ id: 'ing-1' });
    ingredientsService.patch.mockResolvedValue({
      id: 'ing-1',
      s3Key: 'ingredients/images/ing-1',
    });
    filesClientService.uploadToS3.mockResolvedValue({
      publicUrl: 'https://cdn.genfeed.ai/ingredients/images/ing-1',
      s3Key: 'ingredients/images/ing-1',
    });
  });

  it('copies the provider image into storage and stores only its key', async () => {
    const result = await service.createIngredientRecord(
      persona as never,
      'https://fal.media/files/x.png',
      'caption',
    );

    const created = ingredientsService.create.mock.calls[0]?.[0];
    expect(created).not.toHaveProperty('cdnUrl');
    expect(created.status).toBe(IngredientStatus.PROCESSING);
    expect(filesClientService.uploadToS3).toHaveBeenCalledWith(
      'ing-1',
      'images',
      { type: FileInputType.URL, url: 'https://fal.media/files/x.png' },
    );
    expect(ingredientsService.patch).toHaveBeenCalledWith('ing-1', {
      s3Key: 'ingredients/images/ing-1',
      status: IngredientStatus.GENERATED,
    });
    expect(result).toEqual({ id: 'ing-1', s3Key: 'ingredients/images/ing-1' });
  });

  it('fails loudly instead of keeping a temporary provider URL', async () => {
    filesClientService.uploadToS3.mockResolvedValue({ publicUrl: 'x' });

    await expect(
      service.createIngredientRecord(
        persona as never,
        'https://fal.media/files/x.png',
        'caption',
      ),
    ).rejects.toThrow(/no object key/);
    expect(ingredientsService.patch).toHaveBeenCalledTimes(1);
    expect(ingredientsService.patch).toHaveBeenCalledWith('ing-1', {
      status: IngredientStatus.FAILED,
    });
  });

  it('marks the ingredient failed when the upload itself rejects', async () => {
    filesClientService.uploadToS3.mockRejectedValue(new Error('files down'));

    await expect(
      service.createIngredientRecord(
        persona as never,
        'https://fal.media/files/x.png',
        'caption',
      ),
    ).rejects.toThrow('files down');
    expect(ingredientsService.patch).toHaveBeenCalledWith('ing-1', {
      status: IngredientStatus.FAILED,
    });
  });
});

describe('AiInfluencerService.generateCaption brand rules', () => {
  const harness = { formatBrief: vi.fn(), resolveTextBrief: vi.fn() };
  const openRouter = {
    chatCompletion: vi.fn().mockResolvedValue({
      choices: [{ message: { content: 'A caption #sunset' } }],
    }),
  };
  const persona = {
    brandId: 'brand-1',
    label: 'Mika',
    organizationId: 'org-1',
    slug: 'mika',
    userId: 'user-1',
  };
  const build = (harnessService: unknown) =>
    new AiInfluencerService(
      generationKindsWithOff(),
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      openRouter as never,
      {} as never,
      {} as never,
      {} as never,
      { error: vi.fn(), log: vi.fn() } as never,
      testTextTaskModel(),
      harnessService as never,
    );

  beforeEach(() => {
    vi.clearAllMocks();
    openRouter.chatCompletion.mockResolvedValue({
      choices: [{ message: { content: 'A caption #sunset' } }],
    });
    harness.resolveTextBrief.mockResolvedValue({ id: 'brief' });
    harness.formatBrief.mockReturnValue('BRAND BRIEF: dry, concrete.');
  });

  it("writes the caption against the persona's brand brief", async () => {
    await build(harness).generateCaption(persona as never);

    expect(harness.resolveTextBrief.mock.calls[0][0]).toMatchObject({
      brandId: 'brand-1',
      organizationId: 'org-1',
      userId: 'user-1',
    });
    const system = openRouter.chatCompletion.mock.calls[0][0].messages[0]
      .content as string;
    expect(system.startsWith('BRAND BRIEF: dry, concrete.')).toBe(true);
    expect(system).toContain('the brand rules win');
    expect(
      JSON.stringify(openRouter.chatCompletion.mock.calls[0][0].messages),
    ).not.toContain('280 characters');
  });

  it('writes nothing when only the default packs could be built', async () => {
    harness.resolveTextBrief.mockResolvedValue({
      receipts: { brandOs: 'none', fallback: 'default_packs' },
    });

    await expect(
      build(harness).generateCaption(persona as never),
    ).rejects.toThrow('Nothing was posted');
    expect(openRouter.chatCompletion.mock.calls).toHaveLength(0);
  });

  it('keeps the persona voice when the persona has no brand', async () => {
    await build(harness).generateCaption({
      ...persona,
      brandId: undefined,
    } as never);

    expect(harness.resolveTextBrief.mock.calls).toHaveLength(0);
    expect(openRouter.chatCompletion.mock.calls).toHaveLength(1);
  });
});

describe('AiInfluencerService.generateImage', () => {
  it("draws the persona's picture on Replicate when our fal account is empty", async () => {
    const service = new AiInfluencerService(
      generationKindsWithOff(),
      {} as never,
      {} as never,
      {
        generateImage: vi
          .fn()
          .mockRejectedValue(new FalOutOfCreditError({ isCustomerKey: false })),
      } as never,
      {
        getPrediction: vi.fn().mockResolvedValue({
          output: ['https://replicate.example/mika.png'],
          status: 'succeeded',
        }),
        runModel: vi.fn().mockResolvedValue('prediction-1'),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
      testTextTaskModel(),
    );

    await expect(
      service.generateImage('org-1', {
        height: 1024,
        loraPath: 'https://files.example/mika.safetensors',
        prompt: 'a photo of mika',
        width: 1024,
      }),
    ).resolves.toBe('https://replicate.example/mika.png');
  });
});
