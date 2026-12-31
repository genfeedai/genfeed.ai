import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowMediaProcessingExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-processing-executor-registrar.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { MediaUrlService } from '@api/services/media-urls/media-url.service';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import {
  createExecutableActionNode,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ORGANIZATION_ID = 'org-1';
// An upload's storage uuid is not its asset id.
const STORAGE_ID = '0f8b6c1e-2d4a-4b7e-9c31-5a6d7e8f9012';
const ASSET_ID = 'ckupload000000000000asset';
const UPLOAD_URL = `https://cdn.test/ingredients/videos/${STORAGE_ID}?signature=abc`;
const CDN = 'https://cdn.test/ingredients';
const DELIVERY_OFF = {
  cdnUrl: 'https://cdn.test',
  get: () => undefined,
  ingredientsEndpoint: CDN,
  isAuthorizedMediaDeliveryEnabled: false,
};
const context = {
  organizationId: ORGANIZATION_ID,
  runId: 'run-1',
  userId: 'user-1',
  workflowId: 'workflow-1',
  workflowVersionId: 'version-1',
};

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

interface AssetRow {
  brandId: string;
  category: IngredientCategory;
  id: string;
  isDeleted: boolean;
  organizationId: string;
  s3Key: string;
  status: IngredientStatus;
}

interface AssetWhere {
  id?: string;
  isDeleted?: boolean;
  organizationId?: string;
  s3Key?: { endsWith: string };
}

function upload(overrides: Partial<AssetRow> = {}): AssetRow {
  return {
    brandId: 'brand-1',
    category: IngredientCategory.VIDEO,
    id: ASSET_ID,
    isDeleted: false,
    organizationId: ORGANIZATION_ID,
    s3Key: `ingredients/videos/${STORAGE_ID}`,
    status: IngredientStatus.UPLOADED,
    ...overrides,
  };
}

function buildHelper(rows: AssetRow[]): WorkflowEngineExecutorHelperService {
  const matching = (where: AssetWhere) =>
    rows.filter(
      (row) =>
        (where.id === undefined || row.id === where.id) &&
        (where.isDeleted === undefined || row.isDeleted === where.isDeleted) &&
        (where.organizationId === undefined ||
          row.organizationId === where.organizationId) &&
        (where.s3Key === undefined || row.s3Key.endsWith(where.s3Key.endsWith)),
    );
  return new WorkflowEngineExecutorHelperService(
    asConfigService(DELIVERY_OFF),
    undefined,
    undefined,
    {
      find: async (where: AssetWhere) => matching(where),
      patchAll: async () => ({ modifiedCount: 1 }),
      findOne: async (where: AssetWhere) => matching(where)[0] ?? null,
      findOneSelect: async (where: AssetWhere) => matching(where)[0] ?? null,
    } as unknown as IngredientsService,
  );
}

/** The helper with the saved cover recorded instead of written to a database. */
function buildCoverHelper(
  rows: AssetRow[],
): WorkflowEngineExecutorHelperService {
  const helper = buildHelper(rows);
  vi.spyOn(helper, 'createWorkflowOutputIngredient').mockImplementation(
    async ({ parentIngredientId }) => ({
      ingredientId: `cover-of-${parentIngredientId}`,
      metadataId: 'metadata-1',
    }),
  );
  vi.spyOn(helper, 'patchMetadata').mockResolvedValue(undefined);
  vi.spyOn(helper, 'completeOutput').mockResolvedValue(undefined);
  return helper;
}

/** The real media lookup over one stored row. */
function buildMediaUrls(row: AssetRow): AuthorizedMediaUrlService {
  const config = asConfigService(DELIVERY_OFF);
  const matches = (where: {
    id?: { in: string[] };
    isDeleted: boolean;
    organizationId: string;
    s3Key?: string;
  }) =>
    (!where.id || where.id.in.includes(row.id)) &&
    (!where.s3Key || where.s3Key === row.s3Key) &&
    where.isDeleted === row.isDeleted &&
    where.organizationId === row.organizationId;
  const prisma = asPrismaService({
    ingredient: {
      findFirst: async ({ where }: { where: never }) =>
        matches(where) ? row : null,
      findMany: async ({ where }: { where: never }) =>
        matches(where) ? [row] : [],
    },
  });
  return new AuthorizedMediaUrlService(
    prisma,
    config,
    new MediaUrlService(config),
    createMockLogger(),
  );
}

const lookup = (rows: AssetRow[], value: unknown = UPLOAD_URL) =>
  buildHelper(rows).requireMediaAsset(value, ORGANIZATION_ID, [
    IngredientCategory.VIDEO,
  ]);

describe('workflow Library media lookup', () => {
  it('finds an upload from the URL that names its stored file', async () => {
    await expect(lookup([upload()])).resolves.toMatchObject({
      id: ASSET_ID,
      storageKey: STORAGE_ID,
      storageType: 'videos',
    });
  });

  it('prefers the asset whose id matches over one that only stores that name', async () => {
    const exact = upload({ id: STORAGE_ID, s3Key: 'ingredients/videos/other' });

    await expect(lookup([upload(), exact])).resolves.toMatchObject({
      id: STORAGE_ID,
      storageKey: 'other',
    });
  });

  it('refuses a file name that two assets store', async () => {
    await expect(
      lookup([upload(), upload({ id: 'ckupload000000000000other' })]),
    ).rejects.toThrow('more than one Library asset');
  });

  it("refuses another organization's upload", async () => {
    await expect(lookup([upload({ organizationId: 'org-2' })])).rejects.toThrow(
      'Media asset is unavailable',
    );
  });

  it('refuses a deleted upload', async () => {
    await expect(lookup([upload({ isDeleted: true })])).rejects.toThrow(
      'Media asset is unavailable',
    );
  });

  it('takes the brand from an upload named by its stored file', async () => {
    await expect(
      buildHelper([upload()]).resolveBrandIdFromInputOrFail(
        undefined,
        UPLOAD_URL,
        'videoStitch',
        ORGANIZATION_ID,
      ),
    ).resolves.toBe('brand-1');
  });
});

describe('cover and frame nodes on an uploaded video', () => {
  function register() {
    const files = {
      extractMetadataFromUrl: vi.fn().mockResolvedValue({ duration: 0 }),
      generateThumbnail: vi
        .fn()
        .mockResolvedValue({ thumbnailUrl: 'https://cdn.test/cover.jpg' }),
      getPresignedDownloadUrl: vi.fn(),
      getPresignedDownloadUrlForObjectKey: vi
        .fn()
        .mockResolvedValue('https://storage.test/signed'),
      uploadToS3: vi.fn().mockResolvedValue({ s3Key: 'stored-cover' }),
    };
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      buildCoverHelper([upload()]),
      asConfigService(DELIVERY_OFF),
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
      { resolveCoverStyle: vi.fn().mockResolvedValue(undefined) } as never,
    ).register(engine);
    const run = (actionId: string) =>
      engine.getExecutor('genfeedAction')?.(
        createExecutableActionNode({
          actionId,
          id: 'node-1',
          label: 'Node',
          parameters: actionId === 'brandCover' ? { brandId: 'brand-1' } : {},
        }),
        new Map([['video', UPLOAD_URL]]),
        context,
      );
    return { files, run };
  }

  it('covers it: reads the stored file and reports the saved cover', async () => {
    const { files, run } = register();

    await expect(run('brandCover')).resolves.toMatchObject({
      id: `cover-of-${ASSET_ID}`,
      image: `${CDN}/images/cover-of-${ASSET_ID}`,
    });
    expect(files.getPresignedDownloadUrlForObjectKey).toHaveBeenCalledWith(
      `ingredients/videos/${STORAGE_ID}`,
    );
    expect(files.generateThumbnail.mock.calls[0]?.[0]).toBe(
      'https://storage.test/signed',
    );
    expect(files.generateThumbnail.mock.calls[0]?.[1]).toBe(ASSET_ID);
  });

  it('reads the stored file when extracting a frame', async () => {
    const { files, run } = register();

    // A zero duration stops the node right after the source is read.
    await expect(run('videoFrameExtract')).rejects.toThrow('readable duration');
    expect(files.extractMetadataFromUrl).toHaveBeenCalledWith(
      'https://storage.test/signed',
    );
    expect(files.getPresignedDownloadUrlForObjectKey).toHaveBeenCalledWith(
      `ingredients/videos/${STORAGE_ID}`,
    );
  });
});

describe('uploaded media on an install that keeps files on local disk', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** The files service signs for S3 whatever the install stores files on. */
  function buildFiles() {
    const files = new FilesClientService(
      {
        get: () => of({ data: { downloadUrl: 'https://s3.test/signed' } }),
        post: () => of({ data: { downloadUrl: 'https://s3.test/signed' } }),
      } as never,
      asConfigService(DELIVERY_OFF),
      createMockLogger(),
    );
    const generateThumbnail = vi
      .spyOn(files, 'generateThumbnail')
      .mockResolvedValue({ thumbnailUrl: 'https://cdn.test/cover.jpg' });
    vi.spyOn(files, 'uploadToS3').mockResolvedValue({
      s3Key: 'stored-cover',
    } as never);
    return { files, generateThumbnail };
  }

  const cover = async (cloud: boolean) => {
    vi.stubEnv('GENFEED_CLOUD', cloud ? 'true' : 'false');
    const { files, generateThumbnail } = buildFiles();
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      buildCoverHelper([upload()]),
      asConfigService(DELIVERY_OFF),
      undefined,
      undefined,
      undefined,
      files,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { resolveCoverStyle: vi.fn().mockResolvedValue(undefined) } as never,
    ).register(engine);
    await getActionExecutor(engine, 'brandCover')?.(
      {
        config: { brandId: 'brand-1' },
        id: 'node-1',
        inputs: [],
        label: 'Cover',
        type: 'brandCover',
      },
      new Map([['video', UPLOAD_URL]]),
      context,
    );
    return generateThumbnail.mock.calls[0]?.[0];
  };

  it('covers an upload from the file the install serves', async () => {
    await expect(cover(false)).resolves.toBe(`${CDN}/videos/${STORAGE_ID}`);
  });

  it('keeps the presigned link on S3', async () => {
    await expect(cover(true)).resolves.toBe('https://s3.test/signed');
  });

  const PHOTO = upload({
    category: IngredientCategory.IMAGE,
    s3Key: `ingredients/images/${STORAGE_ID}`,
  });
  const sendAvatarPhoto = async (row: AssetRow) => {
    const config = asConfigService(DELIVERY_OFF);
    const generateAvatarVideo = vi
      .fn()
      .mockRejectedValue(new Error('stop before the provider'));
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      buildHelper([row]),
      config,
      { generateAvatarVideo } as never,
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
      buildMediaUrls(row),
    ).register(engine);
    const error = await Promise.resolve(
      getActionExecutor(engine, 'aiAvatarVideo')?.(
        {
          config: { brandId: 'brand-1' },
          id: 'node-1',
          inputs: [],
          label: 'Avatar',
          type: 'aiAvatarVideo',
        },
        new Map([
          ['photoUrl', ASSET_ID],
          ['script', 'Hello'],
        ]),
        context,
      ),
    ).catch((reason: Error) => reason.message);
    return { error, photoUrl: generateAvatarVideo.mock.calls[0]?.[0].photoUrl };
  };

  it('sends the avatar the file an uploaded photo stores', async () => {
    await expect(sendAvatarPhoto(PHOTO)).resolves.toMatchObject({
      photoUrl: `${CDN}/images/${STORAGE_ID}`,
    });
  });

  it.each([
    ["another organization's", { organizationId: 'org-2' }],
    ['a deleted', { isDeleted: true }],
  ])('sends no link to %s photo', async (_label, change) => {
    await expect(sendAvatarPhoto({ ...PHOTO, ...change })).resolves.toEqual({
      error: `Media with identifier '${ASSET_ID}' not found`,
      photoUrl: undefined,
    });
  });
});

describe('input nodes with authorized delivery off', () => {
  const VIDEO = upload();
  const IMAGE = upload({
    category: IngredientCategory.IMAGE,
    s3Key: `ingredients/images/${STORAGE_ID}`,
  });

  async function runInput(
    type: 'input-image' | 'input-video',
    row: AssetRow,
    config: Record<string, unknown>,
  ) {
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      buildHelper([row]),
      asConfigService(DELIVERY_OFF),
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
      undefined,
      buildMediaUrls(row),
    ).register(engine);
    return engine.getExecutor(type)?.(
      { config, id: 'node-1', inputs: [], label: 'Input', type },
      new Map(),
      context,
    );
  }

  it.each([
    ['input-image', IMAGE, `${CDN}/images/${STORAGE_ID}`],
    ['input-video', VIDEO, `${CDN}/videos/${STORAGE_ID}`],
  ] as const)('%s links the file an upload stores', async (type, row, url) => {
    await expect(runInput(type, row, { itemId: ASSET_ID })).resolves.toBe(url);
  });

  it('links a generated asset, stored under its own id', async () => {
    const generated = upload({ s3Key: `ingredients/videos/${ASSET_ID}` });

    await expect(
      runInput('input-video', generated, {
        itemId: ASSET_ID,
        source: 'library',
      }),
    ).resolves.toBe(`${CDN}/videos/${ASSET_ID}`);
  });

  it.each([
    ["another organization's", { organizationId: 'org-2' }],
    ['a deleted', { isDeleted: true }],
  ])('refuses %s asset', async (_label, change) => {
    await expect(
      runInput('input-video', { ...VIDEO, ...change }, { itemId: ASSET_ID }),
    ).rejects.toThrow(`Media with identifier '${ASSET_ID}' not found`);
  });

  it.each([
    [
      'a brand reference',
      { itemId: 'reference-1', source: 'brand-references' },
      'https://cdn.test/references/reference-1',
    ],
    [
      'an explicit URL',
      { itemId: ASSET_ID, source: 'url', url: 'https://example.test/a.mp4' },
      'https://example.test/a.mp4',
    ],
    [
      'the saved link of a Library item',
      { itemId: ASSET_ID, selectedResolvedUrl: 'https://cdn.test/saved.mp4' },
      'https://cdn.test/saved.mp4',
    ],
  ])('keeps %s', async (_label, config, url) => {
    await expect(runInput('input-video', VIDEO, config)).resolves.toBe(url);
  });
});

describe('captions on an uploaded video with authorized delivery off', () => {
  it.each([
    ['the stored file URL', UPLOAD_URL],
    ['the asset id URL', `https://cdn.test/ingredients/videos/${ASSET_ID}`],
  ])('burns into the stored file, given %s', async (_label, input) => {
    const processVideo = vi.fn().mockResolvedValue({ jobId: 'job-1' });
    const createCaption = vi.fn().mockResolvedValue(undefined);
    const createDocuments = vi.fn().mockResolvedValue({
      ingredientData: { id: 'output-1' },
      metadataData: { id: 'metadata-1' },
    });
    const engine = new WorkflowEngine();
    new WorkflowMediaProcessingExecutorRegistrarService(
      buildHelper([upload()]),
      asConfigService(DELIVERY_OFF),
      undefined,
      { create: createCaption } as never,
      {
        processVideo,
        waitForJob: async () => ({ outputPath: '/output/captioned.mp4' }),
      } as never,
      { uploadToS3: async () => ({ s3Key: 'videos/output-1' }) } as never,
      {} as never,
      { patch: async () => undefined } as never,
      undefined,
      { createMediaDocumentsInternal: createDocuments } as never,
      { generateCaptions: async () => 'captions' } as never,
    ).register(engine);

    await getActionExecutor(engine, 'effect-captions')?.(
      {
        config: { brandId: 'brand-1' },
        id: 'node-1',
        inputs: [],
        label: 'Captions',
        type: 'effect-captions',
      },
      new Map([['video', input]]),
      context,
    );

    expect(processVideo).toHaveBeenCalledWith(
      expect.objectContaining({
        params: expect.objectContaining({
          inputPath: `${CDN}/videos/${STORAGE_ID}`,
        }),
      }),
    );
    expect(createCaption.mock.calls[0]?.[0].ingredientId).toBe(ASSET_ID);
    expect(createDocuments.mock.calls[0]?.[0].parentId).toBe(ASSET_ID);
  });
});
