import {
  resolveAssetProcessingUrl,
  resolveIngredientProcessingUrl,
  resolveLibraryMediaUrl,
} from '@api/services/media-urls/processing-media-url.util';
import { describe, expect, it, vi } from 'vitest';

const ASSET = {
  id: 'asset-1',
  storageKey: 'images/asset-1',
  storageType: 'images',
};

const STORED = {
  id: 'upload-1',
  objectKey: 'ingredients/images/stored-file',
  organizationId: 'org-1',
};

/** Finds the upload by its id or its stored key, inside its organization. */
async function findStoredMedia(
  organizationId: string,
  ingredientId: string,
  objectKey?: string,
) {
  if (organizationId !== STORED.organizationId) return null;
  if (ingredientId === 'asset-1') return { id: 'asset-1', objectKey: null };
  return ingredientId === STORED.id || objectKey === STORED.objectKey
    ? STORED
    : null;
}

function issuer(url?: string) {
  return {
    findStoredMedia,
    issueServerPublish: vi
      .fn()
      .mockResolvedValue(new Map(url ? [['asset-1', url]] : [])),
  };
}

describe('resolveIngredientProcessingUrl', () => {
  it('uses the public ingredients endpoint when authorized delivery is off', async () => {
    const authorizedMediaUrls = issuer('https://signed.test/a');

    await expect(
      resolveIngredientProcessingUrl(
        {
          authorizedMediaUrls,
          configService: {
            cdnUrl: 'https://cdn.test',
            ingredientsEndpoint: 'https://cdn.test/ingredients',
            isAuthorizedMediaDeliveryEnabled: false,
          },
        },
        'org-1',
        'asset-1',
        'images',
      ),
    ).resolves.toBe('https://cdn.test/ingredients/images/asset-1');
    expect(authorizedMediaUrls.issueServerPublish).not.toHaveBeenCalled();
  });

  it('issues an authorized URL when delivery is on', async () => {
    const authorizedMediaUrls = issuer('https://signed.test/a');

    await expect(
      resolveIngredientProcessingUrl(
        {
          authorizedMediaUrls,
          configService: {
            cdnUrl: 'https://cdn.test',
            ingredientsEndpoint: 'https://cdn.test/ingredients',
            isAuthorizedMediaDeliveryEnabled: true,
          },
        },
        'org-1',
        'asset-1',
        'images',
      ),
    ).resolves.toBe('https://signed.test/a');
    expect(authorizedMediaUrls.issueServerPublish).toHaveBeenCalledWith(
      'org-1',
      ['asset-1'],
    );
  });

  it('fails when delivery is on but no issuer or URL is available', async () => {
    const configService = {
      cdnUrl: 'https://cdn.test',
      ingredientsEndpoint: 'https://cdn.test/ingredients',
      isAuthorizedMediaDeliveryEnabled: true,
    };

    await expect(
      resolveIngredientProcessingUrl(
        { configService },
        'org-1',
        'asset-1',
        'x',
      ),
    ).rejects.toThrow('Authorized media issuer is unavailable');
    await expect(
      resolveIngredientProcessingUrl(
        { authorizedMediaUrls: issuer(), configService },
        'org-1',
        'asset-1',
        'x',
      ),
    ).rejects.toThrow('The source has no authorized media URL');
  });
});

describe('with authorized delivery off, for an upload', () => {
  const deps = {
    authorizedMediaUrls: issuer(),
    configService: {
      cdnUrl: 'https://cdn.test',
      ingredientsEndpoint: 'https://cdn.test/ingredients',
      isAuthorizedMediaDeliveryEnabled: false,
    },
  };
  const storedUrl = 'https://cdn.test/ingredients/images/stored-file';

  it('links the file the asset stores', async () => {
    await expect(
      resolveIngredientProcessingUrl(deps, 'org-1', 'upload-1', 'images'),
    ).resolves.toBe(storedUrl);
  });

  it("refuses another organization's asset", async () => {
    await expect(
      resolveIngredientProcessingUrl(deps, 'org-2', 'upload-1', 'images'),
    ).rejects.toThrow('not found');
  });

  it('refuses to guess a link when no lookup is available', async () => {
    await expect(
      resolveIngredientProcessingUrl(
        { configService: deps.configService },
        'org-1',
        'upload-1',
        'images',
      ),
    ).rejects.toThrow('Stored media lookup is unavailable');
  });

  it.each([
    ['its asset id', 'https://cdn.test/ingredients/images/upload-1', storedUrl],
    ['its stored file', storedUrl, storedUrl],
    [
      'an unknown name',
      'https://cdn.test/ingredients/images/unknown',
      'https://cdn.test/ingredients/images/unknown',
    ],
  ])('resolves a Library URL naming %s', async (_label, url, expected) => {
    await expect(resolveLibraryMediaUrl(deps, 'org-1', url)).resolves.toBe(
      expected,
    );
  });
});

describe('resolveLibraryMediaUrl', () => {
  const deps = {
    authorizedMediaUrls: issuer('https://signed.test/a'),
    configService: {
      cdnUrl: 'https://cdn.test',
      ingredientsEndpoint: 'https://cdn.test/ingredients',
      isAuthorizedMediaDeliveryEnabled: true,
    },
  };

  it.each(['images', 'videos', 'voices'])(
    'signs a stable /%s URL',
    async (category) => {
      await expect(
        resolveLibraryMediaUrl(
          deps,
          'org-1',
          `https://cdn.test/ingredients/${category}/asset-1`,
        ),
      ).resolves.toBe('https://signed.test/a');
    },
  );

  it.each([
    'https://cdn.test/ingredients/videos/stored-file?Signature=abc',
    'https://cdn.test/ingredients/videos/asset-1/thumbnail',
    'https://cdn.test.evil.example/ingredients/videos/asset-1',
    'https://elsewhere.example/videos/asset-1',
  ])('returns %s unchanged', async (url) => {
    await expect(resolveLibraryMediaUrl(deps, 'org-1', url)).resolves.toBe(url);
  });

  it('signs the asset behind a URL that names its stored file', async () => {
    const authorizedMediaUrls = {
      findStoredMedia,
      issueServerPublish: async (_organizationId: string, ids: string[]) =>
        new Map(ids.map((id) => [id, `https://signed.test/${id}`])),
    };

    await expect(
      resolveLibraryMediaUrl(
        { ...deps, authorizedMediaUrls: authorizedMediaUrls as never },
        'org-1',
        'https://cdn.test/ingredients/images/stored-file',
      ),
    ).resolves.toBe('https://signed.test/upload-1');
  });

  it('refuses a Library URL the organization has no grant for', async () => {
    await expect(
      resolveLibraryMediaUrl(
        deps,
        'org-1',
        'https://cdn.test/ingredients/videos/foreign',
      ),
    ).rejects.toThrow('The source has no authorized media URL');
  });
});

describe('resolveAssetProcessingUrl', () => {
  const filesClientService = {
    getPresignedDownloadUrl: vi.fn().mockResolvedValue('https://s3.test/key'),
    getPresignedDownloadUrlForObjectKey: vi
      .fn()
      .mockResolvedValue('https://s3.test/object'),
  };

  it('presigns the object key when there is one', async () => {
    await expect(
      resolveAssetProcessingUrl(
        {
          configService: {
            cdnUrl: '',
            ingredientsEndpoint: '',
            isAuthorizedMediaDeliveryEnabled: false,
          },
          filesClientService,
        },
        'org-1',
        { ...ASSET, objectKey: 'object-1' },
      ),
    ).resolves.toBe('https://s3.test/object');
    expect(
      filesClientService.getPresignedDownloadUrlForObjectKey,
    ).toHaveBeenCalledWith('object-1');
  });

  it('presigns the storage key without an object key', async () => {
    await expect(
      resolveAssetProcessingUrl(
        {
          configService: {
            cdnUrl: '',
            ingredientsEndpoint: '',
            isAuthorizedMediaDeliveryEnabled: false,
          },
          filesClientService,
        },
        'org-1',
        ASSET,
      ),
    ).resolves.toBe('https://s3.test/key');
    expect(filesClientService.getPresignedDownloadUrl).toHaveBeenCalledWith(
      'images/asset-1',
      'images',
    );
  });

  it('issues an authorized URL when delivery is on', async () => {
    await expect(
      resolveAssetProcessingUrl(
        {
          authorizedMediaUrls: issuer('https://signed.test/a'),
          configService: {
            cdnUrl: '',
            ingredientsEndpoint: '',
            isAuthorizedMediaDeliveryEnabled: true,
          },
        },
        'org-1',
        ASSET,
      ),
    ).resolves.toBe('https://signed.test/a');
  });

  it('fails without storage access when delivery is off', async () => {
    await expect(resolveAssetProcessingUrl({}, 'org-1', ASSET)).rejects.toThrow(
      'File storage service is unavailable',
    );
  });
});
