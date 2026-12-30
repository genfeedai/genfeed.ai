import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowInputAssetResolverService } from '@api/collections/workflows/services/workflow-input-asset-resolver.service';
import { IngredientCategory } from '@genfeedai/contracts';
import { asConfigService } from '@libs/config/config.mock';

const LIBRARY = [
  { category: 'IMAGE', id: 'image-1', organizationId: 'org-1' },
  { category: 'IMAGE', id: 'image-2', organizationId: 'org-1' },
  { category: 'VIDEO', id: 'video-1', organizationId: 'org-1' },
  { category: 'GIF', id: 'gif-1', organizationId: 'org-1' },
  { category: 'VIDEO_EDIT', id: 'edit-1', organizationId: 'org-1' },
  { category: 'VOICE', id: 'voice-1', organizationId: 'org-1' },
  { category: 'IMAGE', id: 'image-other-tenant', organizationId: 'org-2' },
];

/** A Library that returns rows in storage order, not request order. */
function setup() {
  const ingredientsService = {
    findByIds: vi.fn(async (ids: string[], organizationId: string) =>
      LIBRARY.filter(
        (row) => row.organizationId === organizationId && ids.includes(row.id),
      ).reverse(),
    ),
  };
  const service = new WorkflowInputAssetResolverService(
    ingredientsService as unknown as IngredientsService,
    new WorkflowEngineExecutorHelperService(
      asConfigService({
        ingredientsEndpoint: 'https://cdn.example/ingredients',
        isAuthorizedMediaDeliveryEnabled: true,
      }),
    ),
  );
  return { service };
}

const image = (value: unknown, inputKey = 'sourceImage') => ({
  inputKey,
  type: 'image' as const,
  value,
});

describe('WorkflowInputAssetResolverService', () => {
  it('returns one stable URL per input in input order, named after the Library id', async () => {
    const { service } = setup();

    await expect(
      service.resolveMany(
        [
          image(' image-2 '),
          image('https://elsewhere.example/a.png'),
          { inputKey: 'referenceVideo', type: 'video', value: 'video-1' },
          image('image-2'),
        ],
        'org-1',
      ),
    ).resolves.toEqual([
      'https://cdn.example/ingredients/images/image-2',
      'https://elsewhere.example/a.png',
      'https://cdn.example/ingredients/videos/video-1',
      'https://cdn.example/ingredients/images/image-2',
    ]);
  });

  it('resolves an upload to a URL the workflow nodes trace back to its Library record', async () => {
    const { service } = setup();
    const findOneSelect = vi.fn(async ({ id }: { id: string }) =>
      id === 'video-1'
        ? {
            id: 'video-1',
            brandId: 'brand-1',
            category: 'VIDEO',
            // Uploads are stored under a uuid that is not the Library id.
            s3Key: 'ingredients/videos/3f2c9a1e-7d4b-4c55-9a0e-1b2c3d4e5f60',
            status: 'UPLOADED',
          }
        : null,
    );
    const helper = new WorkflowEngineExecutorHelperService(
      asConfigService({ isAuthorizedMediaDeliveryEnabled: true }),
      undefined,
      undefined,
      { findOneSelect } as unknown as IngredientsService,
    );

    const [url] = await service.resolveMany(
      [{ inputKey: 'referenceVideo', type: 'video', value: 'video-1' }],
      'org-1',
    );

    await expect(
      helper.requireMediaAsset(url, 'org-1', [IngredientCategory.VIDEO]),
    ).resolves.toMatchObject({ brandId: 'brand-1', id: 'video-1' });
  });

  it.each([
    ['image', 'gif-1', 'images'],
    ['video', 'edit-1', 'videos'],
    ['audio', 'voice-1', 'voices'],
  ] as const)(
    'names an %s input %s under /%s, where nodes look for it',
    async (type, value, segment) => {
      const { service } = setup();

      await expect(
        service.resolveMany([{ inputKey: 'media', type, value }], 'org-1'),
      ).resolves.toEqual([
        `https://cdn.example/ingredients/${segment}/${value}`,
      ]);
    },
  );

  it.each([
    ['another organization', 'image-other-tenant'],
    ['another media type', 'video-1'],
    ['nothing', 'missing'],
  ])('refuses an id that names %s', async (_, id) => {
    const { service } = setup();

    await expect(
      service.resolveMany([image('image-1'), image(id)], 'org-1'),
    ).rejects.toThrow(
      `Input sourceImage needs a image from your Library: ${id} is not one`,
    );
  });

  it('reports the first invalid input in input order', async () => {
    const { service } = setup();

    await expect(
      service.resolveMany(
        [image('missing', 'firstFrame'), image(42, 'lastFrame')],
        'org-1',
      ),
    ).rejects.toThrow('Input firstFrame needs a image from your Library');
    await expect(
      service.resolveMany(
        [image('', 'firstFrame'), image('missing', 'lastFrame')],
        'org-1',
      ),
    ).rejects.toThrow('Input firstFrame needs a Library asset id or a URL');
  });
});
