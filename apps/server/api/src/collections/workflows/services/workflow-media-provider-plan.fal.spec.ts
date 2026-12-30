import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import { IngredientCategory } from '@genfeedai/contracts';
import {
  createExecutableActionNode,
  type ExecutionContext,
} from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { hashProviderContract } from '@libs/utils/provider-contract.util';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/collections/workflows/services/workflow-engine-executor-helper.service',
  () => ({ WorkflowEngineExecutorHelperService: class {} }),
);
vi.mock('@api/services/integrations/fal/services/fal.service', () => ({
  FalService: class {},
}));
vi.mock('@api/shared/modules/prisma/prisma.service', () => ({
  PrismaService: class {},
}));
vi.mock('@libs/logger/logger.service', () => ({ LoggerService: class {} }));

const context: ExecutionContext = {
  organizationId: 'org-1',
  userId: 'user-1',
  runId: 'run-1',
  workflowId: 'workflow-1',
  workflowVersionId: 'version-1',
};
function fixture(
  contract: { endpoint?: string; inputSchema?: Record<string, unknown> } = {},
) {
  const raw = {
    endpoint: 'bytedance/seedance-2.5/reference-to-video',
    schemaFamily: 'video-reference-v1',
    inputSchema: {
      type: 'object',
      required: ['prompt', 'duration'],
      properties: {
        prompt: { type: 'string' },
        duration: { type: 'string', enum: ['6', '8'] },
        resolution: { type: 'string', const: '480p' },
        aspect_ratio: { type: 'string', enum: ['16:9', 'auto'] },
        task: { type: 'string', enum: ['extension', 'editing'] },
        image_urls: { type: 'array', items: { type: 'string' } },
        video_urls: { type: 'array', items: { type: 'string' } },
      },
    },
    outputSchema: {
      type: 'object',
      required: ['video'],
      properties: {
        video: {
          type: 'object',
          required: ['url'],
          properties: { url: { type: 'string', format: 'uri' } },
        },
      },
    },
    openapi: null,
    pricing: null,
    ...(contract as object),
  };
  const snapshot = {
    ...raw,
    modelId: 'model-1',
    provider: 'fal',
    version: hashProviderContract(raw),
    reviewStatus: 'approved',
    mappingStatus: 'supported',
  };
  const model = {
    id: 'model-1',
    key: `fal/${raw.endpoint}`,
    endpoint: raw.endpoint,
    provider: 'fal',
    isActive: true,
    isDeleted: false,
    reviewedProviderContractVersion: snapshot.version,
    providerContracts: [snapshot],
  };
  const findFirst = vi.fn().mockResolvedValue(model);
  const effects = {
    createWorkflowOutputIngredient: vi.fn(),
    createAndLinkProcessingOutput: vi.fn(),
    createProviderContinuation: vi.fn(),
  };
  const helper = {
    ...effects,
    requireBrandId: (value: unknown) => String(value),
    hasOrganizationAsset: vi.fn().mockResolvedValue(true),
    buildMediaIngredientUrl: (id: string) => `https://api.test/images/${id}`,
    requireMediaAsset: async () => {
      throw new Error('Media asset is unavailable');
    },
    buildStoredVideoUrl: async (id: string) => `https://api.test/videos/${id}`,
    resolveMediaAssetId: async (id: string) => id,
    extractIngredientId: (value: unknown) =>
      typeof value === 'string'
        ? value.match(/\/(?:videos|images)\/([^/?#]+)/)?.[1]
        : undefined,
  } as unknown as WorkflowEngineExecutorHelperService;
  const personas = personasServiceStub();
  const findStoredVideo = vi
    .fn()
    .mockResolvedValue({ s3Key: 'videos/source-1.mp4' });
  const files = {
    getPresignedDownloadUrl: vi
      .fn()
      .mockResolvedValue('https://stored.test/source.mp4'),
    getPresignedDownloadUrlForObjectKey: vi
      .fn()
      .mockResolvedValue('https://stored.test/source.mp4'),
    fingerprintMedia: vi
      .fn()
      .mockResolvedValue({ assetHash: 'a'.repeat(64), sizeBytes: 1000 }),
    probeMediaFromUrl: vi.fn().mockResolvedValue({
      sizeBytes: 1000,
      durationSeconds: 3,
      width: 864,
      height: 496,
      frameRate: 24,
    }),
  };
  const prisma = asPrismaService({
    model: { findFirst },
    ingredient: { findFirst: findStoredVideo },
  });
  const service = new WorkflowMediaProviderPlanService(
    helper,
    createMockLogger(),
    personas,
    undefined,
    files as unknown as FilesClientService,
    undefined,
    undefined,
    prisma,
  );
  const prepare = (params: Record<string, unknown> = {}) =>
    service.prepareVideo({
      model: model.key,
      params: {
        brandId: 'brand-1',
        prompt: 'Continue the scene',
        duration: 6,
        resolution: '1080p',
        aspect_ratio: '16:9',
        ...params,
      },
      context,
      node: createExecutableActionNode({
        id: 'video-1',
        actionId: 'videoGen',
        parameters: {},
      }),
    });
  return {
    raw,
    snapshot,
    model,
    findFirst,
    prepare,
    effects,
    personas,
    service,
    files,
    findStoredVideo,
  };
}

describe('reviewed Fal workflow provider preparation', () => {
  it('prepares the real published adapter input and exact endpoint without a Replicate target or effects', async () => {
    const f = fixture();
    const prepared = await f.prepare();
    expect(prepared.provider).toBe('fal');
    expect(prepared.target).toEqual({ endpoint: f.raw.endpoint });
    expect(prepared.input).toEqual({
      prompt: 'Continue the scene',
      duration: '6',
      resolution: '480p',
      aspect_ratio: '16:9',
    });
    if (prepared.provider !== 'fal')
      throw new Error('Expected native Fal plan');
    expect(prepared.preparedFalDispatch).toEqual({
      endpoint: f.raw.endpoint,
      input: prepared.input,
    });
    expect(prepared.reviewedOutput.version).toBe(f.snapshot.version);
    expect(prepared.generationBriefEvidence.status).toBe('exempted');
    expect(prepared.schemaPreparation).toMatchObject({
      kind: 'reviewed-provider-schema',
      schemaVersion: f.snapshot.version,
      inputSchemaHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(f.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          key: f.model.key,
          isDeleted: false,
          OR: [{ organizationId: 'org-1' }, { organizationId: null }],
        },
      }),
    );
    for (const effect of Object.values(f.effects))
      expect(effect).not.toHaveBeenCalled();
  });
  it('preserves actual requested reference arrays and canonical extension aspect behavior', async () => {
    const f = fixture();
    const prepared = await f.prepare({
      task: 'extension',
      references: ['https://api.test/images/still-1'],
      videoReferences: ['https://api.test/videos/source-1'],
      parentIngredientId: 'source-1',
    });
    expect(prepared.input).toMatchObject({
      task: 'extension',
      aspect_ratio: 'auto',
      image_urls: ['https://api.test/images/still-1'],
      video_urls: ['https://stored.test/source.mp4'],
    });
    if (prepared.provider !== 'fal') throw new Error('Expected Fal plan');
    expect(prepared.nativeOutputQuoteEvidence).toMatchObject({
      width: 864,
      height: 496,
      duration: 6,
      sourceVersion: 'a'.repeat(64),
    });
    expect(prepared.referenceQuoteEvidence).toMatchObject({
      inputDuration: 3,
      referenceEvidenceHash: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    expect(f.findStoredVideo).toHaveBeenCalledWith({
      select: { s3Key: true },
      where: {
        id: 'source-1',
        organizationId: 'org-1',
        isDeleted: false,
        category: IngredientCategory.VIDEO,
      },
    });
    expect(prepared.output.parentIngredientId).toBe('source-1');
    expect(prepared.output.references).toContain('source-1');
  });
  it('sends a guide clip and a cast picture to Seedance 2.0 Mini as references', async () => {
    const f = fixture({
      endpoint: 'bytedance/seedance-2.0/mini/reference-to-video',
      inputSchema: {
        type: 'object',
        required: ['prompt'],
        properties: {
          prompt: { type: 'string' },
          duration: {
            type: 'string',
            enum: ['auto', '4', '5', '6', '7', '8', '9', '10'],
            default: 'auto',
          },
          resolution: {
            type: 'string',
            enum: ['480p', '720p'],
            default: '720p',
          },
          aspect_ratio: {
            type: 'string',
            enum: ['auto', '16:9', '9:16'],
            default: 'auto',
          },
          generate_audio: { type: 'boolean', default: true },
          image_urls: { type: 'array', items: { type: 'string' } },
          video_urls: { type: 'array', items: { type: 'string' } },
        },
      },
    });
    f.files.probeMediaFromUrl.mockResolvedValue({
      sizeBytes: 1000,
      durationSeconds: 10,
      width: 720,
      height: 1280,
      frameRate: 24,
    });
    const prepared = await f.prepare({
      aspect_ratio: undefined,
      duration: 10,
      height: 1280,
      prompt: 'Follow the camera of @Video1 around @Image1.',
      references: ['https://api.test/images/cast-1'],
      resolution: '720p',
      videoReferences: ['https://api.test/videos/guide-1'],
      width: 720,
    });

    // Never `auto`: fal would pick the shape and length, and so the price.
    expect(prepared.input).toEqual({
      aspect_ratio: '9:16',
      duration: '10',
      generate_audio: true,
      image_urls: ['https://api.test/images/cast-1'],
      prompt: 'Follow the camera of @Video1 around @Image1',
      resolution: '720p',
      video_urls: ['https://stored.test/source.mp4'],
    });
    if (prepared.provider !== 'fal') throw new Error('Expected Fal plan');
    expect(prepared.referenceQuoteEvidence).toMatchObject({
      inputDuration: 10,
    });
  });
  it('refuses an admitted video whose bytes changed while measuring the quote input', async () => {
    const f = fixture();
    f.files.fingerprintMedia
      .mockReset()
      .mockResolvedValueOnce({ assetHash: 'a'.repeat(64), sizeBytes: 1000 })
      .mockResolvedValueOnce({ assetHash: 'b'.repeat(64), sizeBytes: 1000 });
    await expect(
      f.prepare({
        task: 'extension',
        videoReferences: ['https://api.test/videos/source-1'],
        parentIngredientId: 'source-1',
      }),
    ).rejects.toThrow();
    for (const effect of Object.values(f.effects))
      expect(effect).not.toHaveBeenCalled();
  });
  it('rejects an unreviewed model with a 4xx BadRequestException instead of substituting a provider', async () => {
    const f = fixture();
    f.model.isActive = false;
    const rejection = f.prepare();
    await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
    await expect(rejection).rejects.toThrow('exact_provider_model_unavailable');
    for (const effect of Object.values(f.effects))
      expect(effect).not.toHaveBeenCalled();
  });
  it('rejects an empty image prompt with a 4xx BadRequestException instead of a raw ZodError', async () => {
    const f = fixture();
    const serviceWithPromptBuilder = new WorkflowMediaProviderPlanService(
      {
        requireBrandId: (value: unknown) => String(value),
      } as unknown as WorkflowEngineExecutorHelperService,
      createMockLogger(),
      f.personas,
      {} as never,
    );
    const rejection = serviceWithPromptBuilder.prepareImage({
      model: 'google/nano-banana-2',
      params: { brandId: 'brand-1', prompt: '   ' },
      context,
      node: createExecutableActionNode({
        id: 'image-1',
        actionId: 'imageGen',
        parameters: {},
      }),
    });
    await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
    await expect(rejection).rejects.toThrow(
      'Image generation requires a non-empty prompt.',
    );
  });
  it('sends HeyGen Video 1 with a first frame to its image endpoint', async () => {
    const f = fixture({
      endpoint: 'heygen/heygen-video/text-to-video',
      inputSchema: { type: 'object', properties: {} },
    });
    const prepared = await f.prepare({
      aspect_ratio: '9:16',
      duration: 15,
      height: 1344,
      references: ['https://api.test/images/first-frame-1'],
      resolution: '768P',
      width: 768,
    });
    const endpoint = 'heygen/heygen-video/image-to-video';
    expect(prepared.input).toEqual({
      duration: 15,
      image_url: 'https://api.test/images/first-frame-1',
      prompt: 'Continue the scene',
      prompt_enhancement: 'disabled',
      resolution: '768p',
    });
    if (prepared.provider !== 'fal') throw new Error('Expected Fal plan');
    expect(prepared.target).toEqual({ endpoint });
    expect(prepared.reviewedOutput).toMatchObject({
      endpoint: f.raw.endpoint,
      target: { endpoint },
    });
  });
  it('rejects changed schema bytes even when the approval pointer is retained', async () => {
    const f = fixture();
    f.raw.inputSchema.properties.duration.enum = ['30'];
    await expect(f.prepare()).rejects.toThrow('provider_snapshot_unverified');
  });
  it('rejects unsupported requested duration through the actual reviewed schema', async () => {
    await expect(fixture().prepare({ duration: 30 })).rejects.toThrow();
  });
  it('never silently drops the last frame when the reviewed endpoint cannot accept it', async () => {
    await expect(
      fixture().prepare({ lastFrame: 'https://api.test/images/last-1' }),
    ).rejects.toThrow('cannot honor its last frame');
  });
  it('refuses raw node identity locks without a reviewed native reference mapping', async () => {
    await expect(
      fixture().prepare({
        identityReferences: [{ assetId: 'identity-1', role: 'character' }],
      }),
    ).rejects.toThrow('reviewed reference mapping');
  });
  it('refuses lost character/source admission before querying provider contracts', async () => {
    const f = fixture();
    vi.mocked(f.personas.resolveCharacterReferences).mockRejectedValueOnce(
      new Error('Lost source access'),
    );
    await expect(f.prepare({ parentIngredientId: 'source-1' })).rejects.toThrow(
      'Lost source access',
    );
    expect(f.findFirst).not.toHaveBeenCalled();
  });
  it('does not copy arbitrary node provider input or callback fields into the actual request', async () => {
    const prepared = await fixture().prepare({
      webhook_url: 'https://untrusted.test/callback',
      providerInput: { duration: '30' },
      input: { model: 'other' },
    });
    expect(prepared.input).not.toHaveProperty('webhook_url');
    expect(prepared.input).not.toHaveProperty('providerInput');
    expect(prepared.input.duration).toBe('6');
  });
});
