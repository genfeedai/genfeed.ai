import type { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowMediaProcessingExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-processing-executor-registrar.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import {
  createExecutableActionNode,
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { ConfigService } from '@libs/config/config.service';
import { Test } from '@nestjs/testing';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock(
  '@api/collections/workflows/services/workflow-engine-executor-helper.service',
  () => ({ WorkflowEngineExecutorHelperService: class {} }),
);
vi.mock('@api/services/files-microservice/client/files-client.service', () => ({
  FilesClientService: class {},
}));

const wrapEngineExecutor =
  (executor: INodeExecutor) =>
  async (...args: Parameters<NodeExecutor>) =>
    (
      await executor.execute({
        context: args[2],
        inputs: args[1],
        node: args[0],
      })
    ).data;

function getActionExecutor(
  engine: WorkflowEngine,
  actionId: string,
): NodeExecutor | undefined {
  const executor = engine.getExecutor('genfeedAction');
  return executor
    ? (node, inputs, context) =>
        executor(
          createExecutableActionNode({
            actionId,
            id: node.id,
            label: node.label,
            parameters: node.config,
          }),
          inputs,
          context,
        )
    : undefined;
}

describe('WorkflowMediaProcessingExecutorRegistrarService brandCover', () => {
  const context = {
    organizationId: 'org-1',
    runId: 'run-1',
    userId: 'user-1',
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
  };

  function registerBrandCover() {
    const config: Record<string, unknown> = {
      brandId: 'brand-1',
      placement: 'top-left',
      title: 'Configured title',
      variant: 'live',
      width: 3840,
    };
    const helper = {
      extractIngredientId: (value: unknown) =>
        typeof value === 'string' ? value : undefined,
      getOptionalNumberConfig: (
        source: Record<string, unknown>,
        key: string,
        fallback: number,
      ) => (typeof source[key] === 'number' ? source[key] : fallback),
      getOptionalStringInput: (inputs: Map<string, unknown>, key: string) => {
        const value = inputs.get(key);
        return typeof value === 'string' && value ? value : undefined;
      },
      getRequiredBrandId: () => 'brand-1',
      requireMediaAsset: vi.fn(
        async (id: string, organizationId: string, categories: string[]) => {
          if (organizationId !== 'org-1') {
            throw new Error('Library media asset not found');
          }
          return { category: categories[0], id, storageKey: `key-${id}` };
        },
      ),
      readConfigString: (source: Record<string, unknown>, key: string) =>
        typeof source[key] === 'string' ? source[key] : undefined,
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const files = {
      generateThumbnail: vi
        .fn()
        .mockResolvedValue({ thumbnailUrl: 'https://cdn/cover.jpg' }),
      getPresignedDownloadUrl: vi.fn().mockResolvedValue('https://cdn/in.png'),
    };
    const brandCoverStyle = {
      resolveCoverStyle: vi.fn().mockResolvedValue({
        signature: { opacity: 1, position: 'top-right', text: 'SSS' },
        title: { accentColor: '#E83B3B', color: '#FFFFFF' },
      }),
    };
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      helper,
      { isAuthorizedMediaDeliveryEnabled: false } as never,
      undefined,
      undefined,
      undefined,
      files as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      brandCoverStyle as never,
    ).register(engine);
    return { brandCoverStyle, config, engine, files };
  }

  it('covers the source image with the brand title style, signature and configured placement', async () => {
    const { brandCoverStyle, config, engine, files } = registerBrandCover();

    const result = await getActionExecutor(engine, 'brandCover')?.(
      {
        config,
        id: 'cover-1',
        inputs: [],
        label: 'Cover',
        type: 'brandCover',
      },
      new Map([['image', 'image-asset']]),
      context,
    );

    expect(result).toEqual({
      id: 'image-asset',
      image: 'https://cdn/cover.jpg',
      status: 'generated',
    });
    expect(brandCoverStyle.resolveCoverStyle).toHaveBeenCalledWith(
      'brand-1',
      'org-1',
      'live',
    );
    expect(files.generateThumbnail).toHaveBeenCalledWith(
      'https://cdn/in.png',
      'image-asset',
      0,
      3840,
      'Configured title',
      true,
      {
        signature: { opacity: 1, position: 'top-right', text: 'SSS' },
        title: {
          accentColor: '#E83B3B',
          color: '#FFFFFF',
          placement: 'top-left',
        },
      },
    );
  });

  it('prefers a title wired in from an upstream node over the configured one', async () => {
    const { config, engine, files } = registerBrandCover();

    await getActionExecutor(engine, 'brandCover')?.(
      {
        config,
        id: 'cover-1',
        inputs: [],
        label: 'Cover',
        type: 'brandCover',
      },
      new Map([
        ['image', 'image-asset'],
        ['title', 'Wired title'],
      ]),
      context,
    );

    expect(files.generateThumbnail.mock.calls[0]?.[4]).toBe('Wired title');
  });

  it('takes the cover frame from a source video at the configured second', async () => {
    const { config, engine, files } = registerBrandCover();

    await getActionExecutor(engine, 'brandCover')?.(
      {
        config: { ...config, timestampSeconds: 12 },
        id: 'cover-1',
        inputs: [],
        label: 'Cover',
        type: 'brandCover',
      },
      new Map([['video', 'video-asset']]),
      context,
    );

    expect(files.getPresignedDownloadUrl).toHaveBeenCalledWith(
      'video-asset',
      'videos',
    );
    expect(files.generateThumbnail.mock.calls[0]?.[1]).toBe('video-asset');
    expect(files.generateThumbnail.mock.calls[0]?.[2]).toBe(12);
  });

  it('rejects a source ingredient that belongs to another organization', async () => {
    const { config, engine, files } = registerBrandCover();

    await expect(
      getActionExecutor(engine, 'brandCover')?.(
        {
          config,
          id: 'cover-1',
          inputs: [],
          label: 'Cover',
          type: 'brandCover',
        },
        new Map([['image', 'image-asset']]),
        { ...context, organizationId: 'org-2' },
      ),
    ).rejects.toThrow('Library media asset not found');
    expect(files.generateThumbnail).not.toHaveBeenCalled();
  });

  it('rejects a cover without a source image ingredient', async () => {
    const { config, engine } = registerBrandCover();

    await expect(
      getActionExecutor(engine, 'brandCover')?.(
        {
          config,
          id: 'cover-1',
          inputs: [],
          label: 'Cover',
          type: 'brandCover',
        },
        new Map(),
        context,
      ),
    ).rejects.toThrow('brandCover requires a source image or video ingredient');
  });
});

describe('WorkflowMediaProcessingExecutorRegistrarService', () => {
  it('rejects an activated overlay issuer denial before fetching media or invoking files processing', async () => {
    const helper = {
      requireMediaAsset: vi.fn(async (value: unknown) => ({
        id: String(value),
        brandId: 'brand-1',
        category: 'video',
        storageKey: 'stale-key',
        storageType: 'videos',
      })),
      extractMusicIngredientId: () => undefined,
      readConfigString: () => undefined,
      createWorkflowOutputIngredient: vi.fn().mockResolvedValue({
        ingredientId: 'output-1',
        metadataId: 'metadata-1',
      }),
      completeOutput: vi.fn().mockResolvedValue(undefined),
      failOutput: vi.fn().mockResolvedValue(undefined),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const issuer = {
      issueServerPublish: vi
        .fn()
        .mockRejectedValue(new Error('Scoped media unavailable')),
    };
    const files = { audioOverlay: vi.fn(), getPresignedDownloadUrl: vi.fn() };
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      helper,
      { isAuthorizedMediaDeliveryEnabled: true } as never,
      undefined,
      undefined,
      undefined,
      files as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      issuer as never,
    ).register(engine);
    await expect(
      getActionExecutor(engine, 'soundOverlay')?.(
        {
          config: {},
          id: 'overlay-1',
          inputs: [],
          label: 'Overlay',
          type: 'soundOverlay',
        },
        new Map([
          ['videoUrl', 'video-asset'],
          ['soundUrl', 'sound-asset'],
        ]),
        {
          organizationId: 'org-1',
          runId: 'run-1',
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        },
      ),
    ).rejects.toThrow('Scoped media unavailable');
    expect(files.getPresignedDownloadUrl).not.toHaveBeenCalled();
    expect(files.audioOverlay).not.toHaveBeenCalled();
    expect(issuer.issueServerPublish).toHaveBeenCalledWith('org-1', [
      'video-asset',
    ]);
  });

  it('rejects a sound overlay whose soundtrack asset belongs to a different brand than the video', async () => {
    const requireMediaAsset = vi.fn(async (value: unknown) => {
      if (value === 'video-asset') {
        return {
          brandId: 'brand-1',
          category: 'video',
          id: 'video-asset',
          storageKey: 'video-key',
          storageType: 'videos',
        };
      }
      if (value === 'sound-asset') {
        return {
          brandId: 'brand-2',
          category: 'music',
          id: 'sound-asset',
          storageKey: 'sound-key',
          storageType: 'musics',
        };
      }
      throw new Error(`Unexpected media reference: ${String(value)}`);
    });
    const helper = {
      extractMusicIngredientId: () => undefined,
      readConfigString: () => undefined,
      requireMediaAsset,
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const files = { audioOverlay: vi.fn(), getPresignedDownloadUrl: vi.fn() };
    const engine = new WorkflowEngine();

    new WorkflowMediaProcessingExecutorRegistrarService(
      helper,
      { get: vi.fn() } as never,
      undefined,
      undefined,
      undefined,
      files as never,
    ).register(engine);

    await expect(
      getActionExecutor(engine, 'soundOverlay')?.(
        {
          config: {},
          id: 'sound-overlay-1',
          inputs: [],
          label: 'Sound overlay',
          type: 'soundOverlay',
        },
        new Map([
          ['videoUrl', 'video-asset'],
          ['soundUrl', 'sound-asset'],
        ]),
        {
          organizationId: 'org-1',
          runId: 'run-1',
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        },
      ),
    ).rejects.toThrow('Soundtrack brand must match the source video');

    expect(files.getPresignedDownloadUrl).not.toHaveBeenCalled();
    expect(files.audioOverlay).not.toHaveBeenCalled();
  });

  describe('avatar submission intent', () => {
    it.each(['submission transport lost', 'accepted identity write failed'])(
      'does not convert %s into confirmed provider failure',
      async (message) => {
        const accepted = message === 'accepted identity write failed';
        const helper = {
          createProviderContinuation: vi
            .fn()
            .mockResolvedValue({ continuationId: 'continuation-1' }),
          failProviderContinuationSubmission: vi.fn(),
          getAspectRatioConfig: () => undefined,
          getOptionalStringInput: () => undefined,
          getRequiredStringInput: () => 'script',
          markProviderContinuationSubmitted: accepted
            ? vi.fn().mockRejectedValue(new Error(message))
            : vi.fn(),
          readConfigString: () => undefined,
          wrapEngineExecutor,
        };
        const avatar = {
          generateAvatarVideo: vi.fn(
            async (
              _input: unknown,
              _context: unknown,
              beforeSubmit: (ingredientId: string) => Promise<void>,
            ) => {
              await beforeSubmit('ingredient-1');
              if (!accepted) throw new Error(message);
              return {
                externalId: 'accepted-job',
                ingredientId: 'ingredient-1',
                status: 'PROCESSING',
              };
            },
          ),
        };
        const engine = new WorkflowEngine();
        new WorkflowMediaProcessingExecutorRegistrarService(
          helper as unknown as WorkflowEngineExecutorHelperService,
          { get: vi.fn() } as unknown as ConfigService,
          avatar as unknown as AvatarVideoGenerationService,
        ).register(engine);
        await expect(
          getActionExecutor(engine, 'aiAvatarVideo')?.(
            {
              config: {},
              id: 'avatar-1',
              inputs: [],
              label: 'Avatar',
              type: 'aiAvatarVideo',
            },
            new Map(),
            {
              organizationId: 'org-1',
              runId: 'run-1',
              userId: 'user-1',
              workflowId: 'workflow-1',
              workflowVersionId: 'version-1',
            },
          ),
        ).rejects.toThrow(message);
        expect(helper.createProviderContinuation).toHaveBeenCalledOnce();
        expect(
          helper.failProviderContinuationSubmission,
        ).not.toHaveBeenCalled();
        if (accepted)
          expect(helper.markProviderContinuationSubmitted).toHaveBeenCalledWith(
            {
              continuationId: 'continuation-1',
              externalId: 'accepted-job',
              organizationId: 'org-1',
            },
          );
      },
    );
  });

  describe('videoQa continuity references', () => {
    const executionContext = {
      organizationId: 'org-1',
      runId: 'run-1',
      userId: 'user-1',
      workflowId: 'workflow-1',
      workflowVersionId: 'version-1',
    };
    const healthyInspection = {
      contactSheetUrl: 'https://cdn.example/sheet.png',
      decodeOk: true,
      detectLog: '',
      loudnessLog: `
[Parsed_ebur128_0 @ 0x7fa] Summary:

  Integrated loudness:
    I:         -16.1 LUFS
    Threshold: -26.2 LUFS
`,
      probeJson: JSON.stringify({
        format: { duration: '8.000000' },
        streams: [
          {
            avg_frame_rate: '30/1',
            codec_name: 'h264',
            codec_type: 'video',
            height: 1080,
            r_frame_rate: '30/1',
            width: 1920,
          },
          { channels: 2, codec_name: 'aac', codec_type: 'audio' },
        ],
      }),
    };

    function createVideoQaHarness(options?: {
      requireMediaAsset?: ReturnType<typeof vi.fn>;
    }) {
      const requireMediaAsset =
        options?.requireMediaAsset ??
        vi.fn(async (value: unknown) => ({
          brandId: 'brand-1',
          category: 'IMAGE',
          id: String(value),
          storageKey: `${String(value)}.png`,
          storageType: 'images',
        }));
      const helper = {
        buildMediaIngredientUrl: (ingredientId: string) =>
          `https://api.test/images/${ingredientId}`,
        requireMediaAsset,
        wrapEngineExecutor,
      } as unknown as WorkflowEngineExecutorHelperService;
      const files = {
        getPresignedDownloadUrl: vi
          .fn()
          .mockImplementation(async (key: string) => `https://cdn.test/${key}`),
        inspectVideoQa: vi.fn().mockResolvedValue(healthyInspection),
      };
      const continuityResolver = {
        resolve: vi.fn().mockResolvedValue({
          finding: {
            character: {
              confidence: 1,
              summary: 'Consistent.',
              verdict: 'consistent',
            },
            clipId: 'clip-1',
            clipIndex: 0,
            errors: [],
            evidenceFrames: [],
            outfit: {
              confidence: 1,
              summary: 'Consistent.',
              verdict: 'consistent',
            },
            product: {
              confidence: null,
              summary: 'Not assessed.',
              verdict: 'not_assessed',
            },
            videoUrl: 'https://cdn.example/clip.mp4',
          },
          modelKey: 'openai/vision',
        }),
      };
      const engine = new WorkflowEngine();
      new WorkflowMediaProcessingExecutorRegistrarService(
        helper,
        { get: vi.fn() } as never,
        undefined,
        undefined,
        undefined,
        files as never,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        continuityResolver as never,
      ).register(engine);

      return { continuityResolver, engine, files, requireMediaAsset };
    }

    it('resolves locked character ingredient ids to reachable image URLs', async () => {
      const { continuityResolver, engine, files, requireMediaAsset } =
        createVideoQaHarness();

      await getActionExecutor(engine, 'videoQa')?.(
        {
          config: {
            characterReferenceUrls: ['character-1'],
            isContinuityQaEnabled: true,
            productReferenceUrls: ['product-1'],
          },
          id: 'video-qa-1',
          inputs: [],
          label: 'Segment 1 Continuity QA',
          type: 'videoQa',
        },
        new Map([['video', 'https://cdn.example/clip.mp4']]),
        executionContext,
      );

      expect(requireMediaAsset).toHaveBeenCalledWith(
        'character-1',
        'org-1',
        expect.arrayContaining(['IMAGE', 'AVATAR']),
      );
      expect(files.getPresignedDownloadUrl).toHaveBeenCalledWith(
        'character-1.png',
        'images',
      );
      expect(continuityResolver.resolve).toHaveBeenCalledWith(
        expect.objectContaining({
          characterReferenceUrls: ['https://cdn.test/character-1.png'],
          productReferenceUrls: ['https://cdn.test/product-1.png'],
        }),
      );
    });

    it('skips with canonical_references_unavailable when locked refs cannot be resolved', async () => {
      const { continuityResolver, engine } = createVideoQaHarness({
        requireMediaAsset: vi.fn(async () => {
          throw new Error('unavailable');
        }),
      });

      const output = await getActionExecutor(engine, 'videoQa')?.(
        {
          config: {
            characterReferenceUrls: ['character-1'],
            isContinuityQaEnabled: true,
          },
          id: 'video-qa-1',
          inputs: [],
          label: 'Segment 1 Continuity QA',
          type: 'videoQa',
        },
        new Map([['video', 'https://cdn.example/clip.mp4']]),
        executionContext,
      );

      expect(continuityResolver.resolve).not.toHaveBeenCalled();
      expect(output).toMatchObject({
        continuityQa: {
          clips: [],
          skipReason: 'canonical_references_unavailable',
          status: 'skipped',
        },
      });
      expect(
        (
          output as {
            continuityQa?: {
              clips?: Array<{ character?: { verdict?: string } }>;
            };
          }
        ).continuityQa?.clips?.some(
          (clip) => clip.character?.verdict === 'consistent',
        ),
      ).toBeFalsy();
    });
  });
});

describe('workflow direct media input grants', () => {
  const context = {
    organizationId: 'org-1',
    runId: 'run-1',
    userId: 'user-1',
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
  };

  async function createInputHarness(isAuthorizedDeliveryEnabled = true) {
    vi.stubEnv('PORT', '3001');
    vi.stubEnv('DATABASE_URL', 'postgresql://fixture@127.0.0.1:5432/unused');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });
    const config = new ConfigService();
    vi.spyOn(config, 'isAuthorizedMediaDeliveryEnabled', 'get').mockReturnValue(
      isAuthorizedDeliveryEnabled,
    );
    vi.spyOn(config, 'ingredientsEndpoint', 'get').mockReturnValue(
      'https://cdn.example/ingredients',
    );
    const helper = {
      readConfigString: (
        value: Record<string, unknown> | undefined,
        key: string,
      ) => (typeof value?.[key] === 'string' ? value[key] : undefined),
      resolveConfiguredMediaInput: (node: {
        config?: Record<string, unknown>;
      }) => node.config?.url ?? node.config?.resolvedUrl,
    };
    const issuer = {
      issueServerPublish: vi.fn(
        async () =>
          new Map([['media-1', 'https://grant.example/media-1?sig=fresh']]),
      ),
    };
    const module = await Test.createTestingModule({
      providers: [
        WorkflowMediaProcessingExecutorRegistrarService,
        { provide: WorkflowEngineExecutorHelperService, useValue: helper },
        { provide: ConfigService, useValue: config },
        { provide: AuthorizedMediaUrlService, useValue: issuer },
      ],
    }).compile();
    onTestFinished(() => module.close());
    const engine = new WorkflowEngine();
    module
      .get(WorkflowMediaProcessingExecutorRegistrarService)
      .register(engine);
    return { engine, issuer };
  }

  it.each([
    ['input-image', 'image'],
    ['input-video', 'video'],
  ])('reauthorizes saved Library media for %s', async (type, itemCategory) => {
    const { engine, issuer } = await createInputHarness();
    const result = await engine.getExecutor(type)?.(
      {
        id: 'input-1',
        inputs: [],
        label: 'Media',
        type,
        config: {
          itemCategory,
          itemId: 'media-1',
          source: 'library',
          resolvedUrl: 'https://cdn.example/unsigned-or-expired',
        },
      },
      new Map(),
      context,
    );
    expect(result).toBe('https://grant.example/media-1?sig=fresh');
    expect(issuer.issueServerPublish).toHaveBeenCalledWith('org-1', [
      'media-1',
    ]);
  });

  it('reauthorizes a brand video as an ingredient rather than a brand image asset', async () => {
    const { engine } = await createInputHarness();
    const result = await engine.getExecutor('input-video')?.(
      {
        id: 'input-1',
        inputs: [],
        label: 'Video',
        type: 'input-video',
        config: {
          source: 'brand-references',
          itemId: 'media-1',
          itemCategory: 'reference',
          resolvedUrl: 'https://cdn.example/old',
        },
      },
      new Map(),
      context,
    );
    expect(result).toBe('https://grant.example/media-1?sig=fresh');
  });

  it('preserves an explicit URL input', async () => {
    const { engine, issuer } = await createInputHarness();
    const result = await engine.getExecutor('input-video')?.(
      {
        id: 'input-1',
        inputs: [],
        label: 'Video',
        type: 'input-video',
        config: { source: 'url', url: 'https://owned.example/video.mp4' },
      },
      new Map(),
      context,
    );
    expect(result).toBe('https://owned.example/video.mp4');
    expect(issuer.issueServerPublish).not.toHaveBeenCalled();
  });

  it('keeps self-hosted media resolution when authorized delivery is off', async () => {
    const { engine, issuer } = await createInputHarness(false);
    const result = await engine.getExecutor('input-video')?.(
      {
        id: 'input-1',
        inputs: [],
        label: 'Video',
        type: 'input-video',
        config: {
          source: 'library',
          itemId: 'media-1',
          itemCategory: 'video',
          resolvedUrl: 'https://cdn.example/ingredients/videos/media-1',
        },
      },
      new Map(),
      context,
    );
    expect(result).toBe('https://cdn.example/ingredients/videos/media-1');
    expect(issuer.issueServerPublish).not.toHaveBeenCalled();
  });

  it('rejects unavailable media rather than using its saved URL', async () => {
    const { engine, issuer } = await createInputHarness();
    issuer.issueServerPublish.mockResolvedValue(new Map());
    await expect(
      engine.getExecutor('input-video')?.(
        {
          id: 'input-1',
          inputs: [],
          label: 'Video',
          type: 'input-video',
          config: {
            source: 'library',
            itemId: 'media-1',
            resolvedUrl: 'https://cdn.example/old',
          },
        },
        new Map(),
        context,
      ),
    ).rejects.toThrow('The source has no authorized media URL');
  });
});

describe('WorkflowMediaProcessingExecutorRegistrarService video effects', () => {
  const context = {
    organizationId: 'org-1',
    runId: 'run-1',
    userId: 'user-1',
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
  };

  function registerEffects(overrides: { isFilesBroken?: boolean } = {}) {
    const helper = {
      buildVideoIngredientUrl: (id: string) => `https://api/videos/${id}`,
      completeOutput: vi.fn().mockResolvedValue(undefined),
      createWorkflowOutputIngredient: vi
        .fn()
        .mockResolvedValue({ ingredientId: 'out-1', metadataId: 'meta-1' }),
      failOutput: vi.fn().mockResolvedValue(undefined),
      getOptionalNumberConfig: (
        source: Record<string, unknown>,
        key: string,
        fallback: number,
      ) => (typeof source[key] === 'number' ? source[key] : fallback),
      getOptionalStringInput: (inputs: Map<string, unknown>, key: string) => {
        const value = inputs.get(key);
        return typeof value === 'string' && value ? value : undefined;
      },
      patchMetadata: vi.fn().mockResolvedValue(undefined),
      readConfigString: (source: Record<string, unknown>, key: string) =>
        typeof source[key] === 'string' ? source[key] : undefined,
      requireMediaAsset: vi.fn(async (id: string) => ({
        brandId: id === 'other-brand-video' ? 'brand-2' : 'brand-1',
        id,
        storageKey: `key-${id}`,
        storageType: 'videos',
      })),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const done = {
      duration: 8,
      publicUrl: 'https://cdn/out.mp4',
      s3Key: 'ingredients/videos/out-1.mp4',
    };
    const files = {
      getPresignedDownloadUrl: vi.fn(
        async (id: string) => `https://cdn/${id}.mp4`,
      ),
      splitScreen: overrides.isFilesBroken
        ? vi.fn().mockRejectedValue(new Error('encoder failed'))
        : vi.fn().mockResolvedValue(done),
      textOverlay: vi.fn().mockResolvedValue(done),
    };
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      helper,
      { isAuthorizedMediaDeliveryEnabled: false } as never,
      undefined,
      undefined,
      undefined,
      files as never,
    ).register(engine);
    return { engine, files, helper };
  }

  const run = (
    engine: WorkflowEngine,
    actionId: string,
    config: Record<string, unknown>,
    inputs: Map<string, unknown>,
  ) =>
    getActionExecutor(engine, actionId)?.(
      { config, id: 'node-1', inputs: [], label: actionId, type: actionId },
      inputs,
      context,
    );

  it('stacks two Library videos in the order given and returns the new video', async () => {
    const { engine, files, helper } = registerEffects();

    const result = await run(
      engine,
      'effect-split-screen',
      { layout: 'vertical' },
      new Map([['videos', ['clip-a', 'clip-b']]]),
    );

    expect(files.splitScreen).toHaveBeenCalledWith({
      height: 1920,
      layout: 'vertical',
      outputKey: 'out-1.mp4',
      urls: ['https://cdn/key-clip-a.mp4', 'https://cdn/key-clip-b.mp4'],
      width: 1080,
    });
    expect(helper.createWorkflowOutputIngredient).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        parentIngredientId: 'clip-a',
        references: ['clip-a', 'clip-b'],
      }),
    );
    expect(helper.completeOutput).toHaveBeenCalledWith('out-1', 'org-1', {
      s3Key: 'ingredients/videos/out-1.mp4',
    });
    expect(result).toEqual({
      id: 'out-1',
      status: 'GENERATED',
      videoUrl: 'https://api/videos/out-1',
    });
  });

  it('refuses a split screen that does not get exactly two videos', async () => {
    const { engine, files } = registerEffects();

    await expect(
      run(engine, 'effect-split-screen', {}, new Map([['videos', ['clip-a']]])),
    ).rejects.toThrow('needs exactly two videos');
    await expect(
      run(
        engine,
        'effect-split-screen',
        { layout: 'diagonal' },
        new Map([['videos', ['clip-a', 'clip-b']]]),
      ),
    ).rejects.toThrow('layout must be horizontal or vertical');
    expect(files.splitScreen).not.toHaveBeenCalled();
  });

  it('refuses to stack videos of two brands', async () => {
    const { engine, files } = registerEffects();

    await expect(
      run(
        engine,
        'effect-split-screen',
        {},
        new Map([['videos', ['clip-a', 'other-brand-video']]]),
      ),
    ).rejects.toThrow('Every source video must belong to the brand');
    expect(files.splitScreen).not.toHaveBeenCalled();
  });

  it('fails the new video when the files service fails', async () => {
    const { engine, helper } = registerEffects({ isFilesBroken: true });

    await expect(
      run(
        engine,
        'effect-split-screen',
        {},
        new Map([['videos', ['clip-a', 'clip-b']]]),
      ),
    ).rejects.toThrow('encoder failed');
    expect(helper.failOutput).toHaveBeenCalledWith('out-1', 'org-1');
    expect(helper.completeOutput).not.toHaveBeenCalled();
  });

  it('sets the label from the text input on one video', async () => {
    const { engine, files } = registerEffects();

    await run(
      engine,
      'effect-text-overlay',
      { position: 'top', text: 'configured', textColor: '#FFFFFF' },
      new Map([
        ['text', 'Kling 4.0'],
        ['video', 'clip-a'],
      ]),
    );

    expect(files.textOverlay).toHaveBeenCalledWith({
      fontColor: '#FFFFFF',
      fontSize: 48,
      outputKey: 'out-1.mp4',
      position: 'top',
      text: 'Kling 4.0',
      videoUrl: 'https://cdn/key-clip-a.mp4',
    });
  });

  it('refuses a label without text or a position outside the frame', async () => {
    const { engine, files } = registerEffects();

    await expect(
      run(engine, 'effect-text-overlay', {}, new Map([['video', 'clip-a']])),
    ).rejects.toThrow('needs the text to set');
    await expect(
      run(
        engine,
        'effect-text-overlay',
        { position: 'left', text: 'Kling' },
        new Map([['video', 'clip-a']]),
      ),
    ).rejects.toThrow('position must be top, center or bottom');
    expect(files.textOverlay).not.toHaveBeenCalled();
  });
});
