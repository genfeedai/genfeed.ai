import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { WorkflowInputAssetResolverService } from '@api/collections/workflows/services/workflow-input-asset-resolver.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { ConfigService } from '@libs/config/config.service';

const LIBRARY = [
  { category: 'IMAGE', id: 'image-1', organizationId: 'org-1' },
  { category: 'IMAGE', id: 'image-2', organizationId: 'org-1' },
  { category: 'VIDEO', id: 'video-1', organizationId: 'org-1' },
  { category: 'IMAGE', id: 'image-other-tenant', organizationId: 'org-2' },
];

/** A Library that returns rows in storage order, not request order. */
function setup({ isAuthorized = true } = {}) {
  const issued: { ids: string[]; organizationId: string }[] = [];
  const ingredientsService = {
    findByIds: vi.fn(async (ids: string[], organizationId: string) =>
      LIBRARY.filter(
        (row) => row.organizationId === organizationId && ids.includes(row.id),
      ).reverse(),
    ),
  };
  const authorizedMediaUrls = {
    issueServerPublish: async (
      organizationId: string,
      ids: readonly string[],
    ) => {
      issued.push({ ids: [...ids], organizationId });
      return new Map(ids.map((id) => [id, `https://signed.example/${id}`]));
    },
  };
  const service = new WorkflowInputAssetResolverService(
    ingredientsService as unknown as IngredientsService,
    {
      ingredientsEndpoint: 'https://cdn.example/ingredients',
      isAuthorizedMediaDeliveryEnabled: isAuthorized,
    } as unknown as ConfigService,
    authorizedMediaUrls as unknown as AuthorizedMediaUrlService,
  );
  return { issued, service };
}

const image = (value: unknown, inputKey = 'sourceImage') => ({
  inputKey,
  type: 'image' as const,
  value,
});

describe('WorkflowInputAssetResolverService', () => {
  it('returns one URL per input in input order from one scoped grant', async () => {
    const { issued, service } = setup();

    await expect(
      service.resolveMany(
        [
          image(' image-2 '),
          image('https://elsewhere.example/a.png'),
          image('image-1'),
          image('image-2'),
        ],
        'org-1',
      ),
    ).resolves.toEqual([
      'https://signed.example/image-2',
      'https://elsewhere.example/a.png',
      'https://signed.example/image-1',
      'https://signed.example/image-2',
    ]);
    expect(issued).toEqual([
      { ids: ['image-2', 'image-1'], organizationId: 'org-1' },
    ]);
  });

  it('uses the public ingredients endpoint without authorized delivery', async () => {
    const { issued, service } = setup({ isAuthorized: false });

    await expect(
      service.resolveMany([image('image-1')], 'org-1'),
    ).resolves.toEqual(['https://cdn.example/ingredients/images/image-1']);
    expect(issued).toEqual([]);
  });

  it.each([
    ['another organization', 'image-other-tenant'],
    ['another media type', 'video-1'],
    ['nothing', 'missing'],
  ])('refuses an id that names %s and issues no URL', async (_, id) => {
    const { issued, service } = setup();

    await expect(
      service.resolveMany([image('image-1'), image(id)], 'org-1'),
    ).rejects.toThrow(
      `Input sourceImage needs a image from your Library: ${id} is not one`,
    );
    expect(issued).toEqual([]);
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
