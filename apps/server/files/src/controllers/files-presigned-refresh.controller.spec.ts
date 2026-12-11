import { FilesPresignedRefreshController } from '@files/controllers/files-presigned-refresh.controller';
import { describe, expect, it, vi } from 'vitest';

function createController(
  refreshPresignedDownloadUrl = vi.fn(async (url: string) => `${url}#new`),
) {
  return {
    controller: new FilesPresignedRefreshController({
      refreshPresignedDownloadUrl,
    } as never),
    refreshPresignedDownloadUrl,
  };
}

describe('FilesPresignedRefreshController', () => {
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
