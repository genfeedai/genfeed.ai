import { FilesStorageController } from '@files/controllers/files-storage.controller';

describe('FilesStorageController exact stored object signing', () => {
  it('preserves reserved characters in the JSON storage key', async () => {
    const getPresignedDownloadUrlForStoredKey = vi
      .fn()
      .mockResolvedValue('https://s3.test/signed');
    const controller = new FilesStorageController(
      {} as never,
      { getPresignedDownloadUrlForStoredKey } as never,
      {} as never,
    );
    const storageKey = 'ingredients/images/random key?part=#preview%2F.png';
    await expect(
      controller.getPresignedDownloadUrlForObjectKey({ storageKey }),
    ).resolves.toEqual({
      downloadUrl: 'https://s3.test/signed',
      expiresIn: 300,
      key: storageKey,
    });
    expect(getPresignedDownloadUrlForStoredKey).toHaveBeenCalledWith(
      storageKey,
      300,
    );
  });

  it.each([undefined, '', '  '])(
    'rejects an empty key %s before signing',
    async (storageKey) => {
      const getPresignedDownloadUrlForStoredKey = vi.fn();
      const controller = new FilesStorageController(
        {} as never,
        { getPresignedDownloadUrlForStoredKey } as never,
        {} as never,
      );
      await expect(
        controller.getPresignedDownloadUrlForObjectKey({ storageKey }),
      ).rejects.toThrow('storageKey is required');
      expect(getPresignedDownloadUrlForStoredKey).not.toHaveBeenCalled();
    },
  );
});

describe('FilesStorageController stored object existence', () => {
  function createController(storedObjectExists = vi.fn()) {
    return {
      controller: new FilesStorageController(
        {} as never,
        {} as never,
        { storedObjectExists } as never,
      ),
      storedObjectExists,
    };
  }

  it('reports existence for one trimmed full storage key', async () => {
    const { controller, storedObjectExists } = createController(
      vi.fn().mockResolvedValue(true),
    );

    await expect(
      controller.storedObjectExists({
        storageKey: ' ingredients/images/a ',
      }),
    ).resolves.toEqual({ exists: true, storageKey: 'ingredients/images/a' });
    expect(storedObjectExists).toHaveBeenCalledWith('ingredients/images/a');
  });

  it.each([undefined, '', '  '])(
    'rejects an empty key %s before touching storage',
    async (storageKey) => {
      const { controller, storedObjectExists } = createController();

      await expect(
        controller.storedObjectExists({ storageKey }),
      ).rejects.toThrow('storageKey is required');
      expect(storedObjectExists).not.toHaveBeenCalled();
    },
  );
});

describe('FilesStorageController presigned URL refresh', () => {
  function createController(
    refreshPresignedDownloadUrl = vi.fn(async (url: string) => `${url}#new`),
  ) {
    return {
      controller: new FilesStorageController(
        {} as never,
        { refreshPresignedDownloadUrl } as never,
        {} as never,
      ),
      refreshPresignedDownloadUrl,
    };
  }

  it('re-signs every URL in order with the default life', async () => {
    const { controller, refreshPresignedDownloadUrl } = createController();

    await expect(
      controller.refreshPresignedDownloadUrls({ urls: ['a', 'b'] }),
    ).resolves.toEqual({ expiresIn: 300, urls: ['a#new', 'b#new'] });
    expect(refreshPresignedDownloadUrl).toHaveBeenCalledWith('a', 300);
  });

  it.each([undefined, [], 'a', Array.from({ length: 51 }, () => 'a')])(
    'rejects a url list of %j',
    async (urls) => {
      const { controller, refreshPresignedDownloadUrl } = createController();

      await expect(
        controller.refreshPresignedDownloadUrls({ urls }),
      ).rejects.toThrow('urls must hold 1 to 50 strings');
      expect(refreshPresignedDownloadUrl).not.toHaveBeenCalled();
    },
  );
});
