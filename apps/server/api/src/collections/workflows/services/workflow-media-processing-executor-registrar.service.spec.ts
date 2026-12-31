import type { AvatarVideoGenerationService } from '@api/collections/videos/services/avatar-video-generation.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowMediaProcessingExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-processing-executor-registrar.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { findMediaWithoutKey } from '@api/services/media-urls/stored-media.testing';
import { metadataTableWorld } from '@api-test/fixtures/metadata-row.world';
import { IngredientCategory } from '@genfeedai/contracts';
import {
  createExecutableActionNode,
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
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

/** Issues one URL per id that names the organization and the id. */
function signingIssuer(): AuthorizedMediaUrlService {
  return {
    findStoredMedia: findMediaWithoutKey,
    issueServerPublish: async (organizationId: string, ids: string[]) =>
      new Map(
        ids.map((id) => [id, `https://signed.test/${organizationId}/${id}`]),
      ),
  } as unknown as AuthorizedMediaUrlService;
}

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
    const statuses = new Map<string, string>();
    const helper = {
      buildImageIngredientUrl: (id: string) => `https://cdn/images/${id}`,
      completeOutput: async (id: string) => {
        statuses.set(id, 'GENERATED');
      },
      createWorkflowOutputIngredient: async (args: {
        brandId: string;
        parentIngredientId: string;
      }) => {
        const ingredientId = `cover-of-${args.parentIngredientId}-${args.brandId}`;
        statuses.set(ingredientId, 'PROCESSING');
        return { ingredientId, metadataId: 'metadata-1' };
      },
      extractIngredientId: (value: unknown) =>
        typeof value === 'string' ? value : undefined,
      failOutput: async (id: string) => {
        statuses.set(id, 'FAILED');
      },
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
      patchMetadata: async () => undefined,
      requireMediaAsset: vi.fn(
        async (id: string, organizationId: string, categories: string[]) => {
          if (organizationId !== 'org-1') {
            throw new Error('Library media asset not found');
          }
          return {
            brandId: 'brand-1',
            category: categories[0],
            id,
            storageKey: id,
            storageType:
              categories[0] === IngredientCategory.VIDEO ? 'videos' : 'images',
          };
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
      uploadToS3: vi.fn().mockResolvedValue({
        height: 1080,
        s3Key: 'ingredients/images/stored-cover',
        width: 1920,
      }),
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
    return { brandCoverStyle, config, engine, files, statuses };
  }

  it('covers the source image with the brand title style, signature and configured placement', async () => {
    const { brandCoverStyle, config, engine, files, statuses } =
      registerBrandCover();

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

    // The cover is its own Library image, not the plain source or a link that
    // expires.
    const coverId = 'cover-of-image-asset-brand-1';
    expect(result).toEqual({
      id: coverId,
      image: `https://cdn/images/${coverId}`,
      status: 'GENERATED',
    });
    expect(files.uploadToS3).toHaveBeenCalledWith(coverId, 'images', {
      type: 'url',
      url: 'https://cdn/cover.jpg',
    });
    expect(statuses).toEqual(new Map([[coverId, 'GENERATED']]));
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

  it('marks the cover failed when it cannot be stored', async () => {
    const { config, engine, files, statuses } = registerBrandCover();
    files.uploadToS3.mockRejectedValue(new Error('storage down'));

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
        context,
      ),
    ).rejects.toThrow('storage down');
    expect(statuses.get('cover-of-image-asset-brand-1')).toBe('FAILED');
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

describe('WorkflowMediaProcessingExecutorRegistrarService videoFrameExtract', () => {
  const context = {
    organizationId: 'org-1',
    runId: 'run-1',
    userId: 'user-1',
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
  };
  const sourceUrl = 'https://media.example/videos/video-1';

  function setup(upload: () => Promise<Record<string, unknown>>) {
    const metadata = metadataTableWorld();
    const statuses = new Map<string, string>();
    const helper = {
      buildImageIngredientUrl: (id: string) =>
        `https://media.example/images/${id}`,
      completeOutput: async (id: string) => {
        statuses.set(id, 'GENERATED');
      },
      createWorkflowOutputIngredient: async (args: {
        brandId: string;
        parentIngredientId: string;
      }) => {
        const ingredientId = `frame-of-${args.parentIngredientId}-${args.brandId}`;
        statuses.set(ingredientId, 'PROCESSING');
        return { ingredientId, metadataId: 'metadata-1' };
      },
      extractIngredientId: () => 'video-1',
      extractMediaUrl: (value: unknown) => value,
      failOutput: async (id: string) => {
        statuses.set(id, 'FAILED');
      },
      getOptionalNumberConfig: (
        source: Record<string, unknown>,
        key: string,
        fallback: number,
      ) => (typeof source[key] === 'number' ? source[key] : fallback),
      patchMetadata: metadata.patch,
      readConfigString: (source: Record<string, unknown>, key: string) =>
        typeof source[key] === 'string' ? source[key] : undefined,
      requireMediaAsset: async (_value: unknown, organizationId: string) => {
        if (organizationId !== 'org-1') {
          throw new Error('Library media asset not found');
        }
        return { brandId: 'brand-1', id: 'video-1', storageKey: 'video-1' };
      },
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const files = {
      extractMetadataFromUrl: async () => ({ duration: 8, width: 1080 }),
      generateThumbnail: async (_url: string, id: string, seconds: number) => ({
        ingredientId: id,
        thumbnailUrl: `https://media.example/thumbnails/${id}-${seconds}`,
      }),
      getPresignedDownloadUrl: async () => 'https://signed.example/video-1',
      uploadToS3: vi.fn(upload),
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
    const run = (config: Record<string, unknown>, organizationId = 'org-1') =>
      getActionExecutor(engine, 'videoFrameExtract')?.(
        {
          config,
          id: 'frame',
          inputs: [],
          label: 'Frame',
          type: 'videoFrameExtract',
        },
        new Map<string, unknown>([['video', sourceUrl]]),
        { ...context, organizationId },
      );
    return { files, metadata, run, statuses };
  }
  const stored = async () => ({
    height: 1920,
    publicUrl: 'https://media.example/stored',
    s3Key: 'ingredients/images/stored',
    width: 1080,
  });

  it.each([
    [{ timestampSeconds: 0 }, 0],
    [{ selectionMode: 'last' }, 7.95],
  ])('saves the frame picked by %o as a Library image', async (config, at) => {
    const { files, metadata, run, statuses } = setup(stored);
    const image = 'https://media.example/images/frame-of-video-1-brand-1';
    await expect(run(config)).resolves.toEqual({
      image,
      last_frame: image,
      sourceVideo: sourceUrl,
    });
    expect(files.uploadToS3).toHaveBeenCalledWith(
      'frame-of-video-1-brand-1',
      'images',
      { type: 'url', url: `https://media.example/thumbnails/video-1-${at}` },
    );
    expect(statuses.get('frame-of-video-1-brand-1')).toBe('GENERATED');
    expect(metadata.rows).toEqual(
      new Map([['metadata-1', { height: 1920, width: 1080 }]]),
    );
  });

  it('marks the frame failed when it cannot be stored', async () => {
    const { run, statuses } = setup(async () => {
      throw new Error('storage down');
    });
    await expect(run({})).rejects.toThrow('storage down');
    expect(statuses.get('frame-of-video-1-brand-1')).toBe('FAILED');
  });

  it('rejects a source video of another organization', async () => {
    const { files, run } = setup(stored);
    await expect(run({}, 'org-2')).rejects.toThrow(
      'Library media asset not found',
    );
    expect(files.uploadToS3).not.toHaveBeenCalled();
  });
});

describe('WorkflowMediaProcessingExecutorRegistrarService effect-captions', () => {
  it('asks the files service to discard the captioned output once it is stored', async () => {
    const sources: unknown[] = [];
    const helper = {
      buildVideoIngredientUrl: (id: string) => `https://media.test/${id}`,
      completeOutput: async () => undefined,
      extractIngredientId: () => 'video-1',
      resolveMediaAssetId: async (id: string) => id,
      buildStoredVideoUrl: async (id: string) => `https://media.test/${id}`,
      getRequiredBrandId: () => 'brand-1',
      getRequiredJobOutputPath: (result: { outputPath: string }) =>
        result.outputPath,
      getVideoResultInput: () => 'video-1',
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const files = {
      uploadToS3: async (_id: string, _type: string, source: unknown) => {
        sources.push(source);
        return { s3Key: 'videos/output-1' };
      },
    };
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      helper,
      { isAuthorizedMediaDeliveryEnabled: false } as never,
      undefined,
      { create: async () => undefined } as never,
      {
        processVideo: async () => ({ jobId: 'job-1' }),
        waitForJob: async () => ({ outputPath: '/output/captioned.mp4' }),
      } as never,
      files as never,
      {} as never,
      { patch: async () => undefined } as never,
      undefined,
      {
        createMediaDocumentsInternal: async () => ({
          ingredientData: { id: 'output-1' },
          metadataData: { id: 'metadata-1' },
        }),
      } as never,
      { generateCaptions: async () => 'captions' } as never,
    ).register(engine);

    await expect(
      getActionExecutor(engine, 'effect-captions')?.(
        {
          config: {},
          id: 'captions',
          inputs: [],
          label: 'Captions',
          type: 'effect-captions',
        },
        new Map<string, unknown>([['video', 'video-1']]),
        {
          organizationId: 'org-1',
          runId: 'run-1',
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        },
      ),
    ).resolves.toMatchObject({ id: 'output-1' });
    expect(sources).toEqual([
      {
        discardAfterUpload: true,
        path: '/output/captioned.mp4',
        type: 'file',
      },
    ]);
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

  const context = {
    organizationId: 'org-1',
    runId: 'run-1',
    userId: 'user-1',
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
  };
  it.each([
    {
      aspectRatio: '9:16',
      isSigned: false,
      photo: 'https://cdn/image.png',
      sent: 'https://cdn/image.png',
    },
    {
      aspectRatio: '16:9',
      isSigned: false,
      photo: 'wide-photo',
      sent: 'https://cdn/images/wide-photo',
    },
    {
      aspectRatio: '9:16',
      isSigned: true,
      photo: 'https://cdn/images/library-photo',
      sent: 'https://signed.test/org-1/library-photo',
    },
    {
      aspectRatio: '9:16',
      isSigned: true,
      photo: 'https://cdn/images/stored-file?Signature=abc',
      sent: 'https://cdn/images/stored-file?Signature=abc',
    },
  ])(
    'passes the chosen engine and shared speech to the $aspectRatio avatar with photo $photo',
    async ({ aspectRatio, isSigned, photo, sent }) => {
      const helper = {
        createProviderContinuation: async () => ({
          continuationId: 'continuation',
        }),
        markProviderContinuationSubmitted: vi.fn(),
        extractIngredientId: (value: string) => value.split('/').at(-1),
        buildMusicIngredientUrl: (id: string) => `https://cdn/musics/${id}`,
        getAspectRatioConfig: (value: string) => value,
        getOptionalStringInput: (values: Map<string, string>, key: string) =>
          values.get(key),
        getRequiredStringInput: (values: Map<string, string>, key: string) =>
          values.get(key),
        readConfigString: (config: Record<string, string>, key: string) =>
          config[key],
        wrapEngineExecutor,
      };
      const avatar = {
        generateAvatarVideo: vi.fn(
          async (
            _params: unknown,
            _context: unknown,
            ready: (id: string) => Promise<void>,
          ) => {
            await ready('output');
            return {
              ingredientId: 'output',
              externalId: 'provider-job',
              status: 'processing',
            };
          },
        ),
      };
      const engine = new WorkflowEngine();
      new WorkflowMediaProcessingExecutorRegistrarService(
        helper as unknown as WorkflowEngineExecutorHelperService,
        asConfigService({
          ingredientsEndpoint: 'https://cdn',
          isAuthorizedMediaDeliveryEnabled: isSigned,
        }),
        avatar as unknown as AvatarVideoGenerationService,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        signingIssuer(),
      ).register(engine);
      await getActionExecutor(engine, 'aiAvatarVideo')?.(
        {
          id: 'presenter',
          inputs: [],
          label: 'Presenter',
          type: 'aiAvatarVideo',
          config: { aspectRatio, model: 'auto', brandId: 'brand-1' },
        },
        new Map([
          ['script', 'Hello'],
          ['audioUrl', 'https://cdn/musics/speech-1'],
          ['photoUrl', photo],
          ['model', 'heygen/heygen-avatar-6-turbo'],
        ]),
        context,
      );
      expect(avatar.generateAvatarVideo.mock.calls[0]?.[0]).toMatchObject({
        aspectRatio,
        model: 'heygen/heygen-avatar-6-turbo',
        audioIngredientId: 'speech-1',
        photoUrl: sent,
      });
    },
  );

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
          asConfigService({ get: vi.fn() }),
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
      isAuthorizedMediaDeliveryEnabled?: boolean;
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
        asConfigService({
          ingredientsEndpoint: 'https://cdn.example/ingredients',
          isAuthorizedMediaDeliveryEnabled:
            options?.isAuthorizedMediaDeliveryEnabled ?? false,
        }),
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
        undefined,
        signingIssuer(),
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

    it('inspects Library media through signed URLs and leaves other URLs alone', async () => {
      const { continuityResolver, engine, files } = createVideoQaHarness({
        isAuthorizedMediaDeliveryEnabled: true,
      });

      const output = await getActionExecutor(engine, 'videoQa')?.(
        {
          config: {
            characterReferenceUrls: [
              'https://cdn.example/ingredients/images/character-1',
            ],
            isContinuityQaEnabled: true,
            productReferenceUrls: ['https://shop.example/product.png'],
          },
          id: 'video-qa-1',
          inputs: [],
          label: 'Segment 1 Continuity QA',
          type: 'videoQa',
        },
        new Map([['video', 'https://cdn.example/ingredients/videos/clip-1']]),
        executionContext,
      );

      expect(files.inspectVideoQa).toHaveBeenCalledWith(
        expect.objectContaining({
          videoUrl: 'https://signed.test/org-1/clip-1',
        }),
      );
      expect(continuityResolver.resolve).toHaveBeenCalledWith(
        expect.objectContaining({
          characterReferenceUrls: ['https://signed.test/org-1/character-1'],
          productReferenceUrls: ['https://shop.example/product.png'],
        }),
      );
      // The next node gets the stable URL, not a grant that expires.
      expect(output).toMatchObject({
        video: 'https://cdn.example/ingredients/videos/clip-1',
      });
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
    const config = asConfigService({
      get: vi.fn(),
      ingredientsEndpoint: 'https://cdn.example/ingredients',
      isAuthorizedMediaDeliveryEnabled: isAuthorizedDeliveryEnabled,
    });
    const helper = {
      readConfigString: (
        value: Record<string, unknown> | undefined,
        key: string,
      ) => (typeof value?.[key] === 'string' ? value[key] : undefined),
      resolveConfiguredMediaInput: (node: {
        config?: Record<string, unknown>;
      }) => node.config?.url ?? node.config?.resolvedUrl,
      readSavedMediaUrl: (node: { config?: Record<string, unknown> }) =>
        node.config?.resolvedUrl,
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

describe('WorkflowMediaProcessingExecutorRegistrarService musicSource', () => {
  async function runMusicSource(trackBrandId: string) {
    const track = {
      brandId: trackBrandId,
      id: 'track-1',
      organizationId: 'org-1',
      status: 'GENERATED',
    };
    const musics = {
      findOne: async (where: Partial<typeof track>) =>
        (where.brandId ?? track.brandId) === track.brandId &&
        where.organizationId === track.organizationId
          ? track
          : null,
    };
    const helper = {
      buildMusicIngredientUrl: (id: string) => `https://cdn/${id}.mp3`,
      getDocumentId: (document: { id?: string } | null) => document?.id,
      getRequiredBrandId: () => 'brand-1',
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      helper,
      { isAuthorizedMediaDeliveryEnabled: false } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      musics as never,
    ).register(engine);

    return getActionExecutor(engine, 'musicSource')?.(
      {
        config: { brandId: 'brand-1' },
        id: 'music-1',
        inputs: [],
        label: 'Music',
        type: 'musicSource',
      },
      new Map(),
      {
        organizationId: 'org-1',
        runId: 'run-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      },
    );
  }

  it('uses a track of the brand', async () => {
    await expect(runMusicSource('brand-1')).resolves.toMatchObject({
      musicIngredientId: 'track-1',
    });
  });

  it('stops instead of using a track of another brand', async () => {
    await expect(runMusicSource('brand-2')).rejects.toThrow(
      'No generated music is available for this brand',
    );
  });
});
