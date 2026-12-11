import { FilesPresignedRefreshService } from '@api/services/files-microservice/client/files-presigned-refresh.service';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';

describe('FilesPresignedRefreshService', () => {
  it('posts the URLs to the files app and returns them in order', async () => {
    const post = vi
      .fn()
      .mockReturnValue(of({ data: { urls: ['a#new', 'b'] } }));
    const service = new FilesPresignedRefreshService(
      { post } as never,
      { get: vi.fn().mockReturnValue('http://files.test') } as never,
    );

    await expect(service.refresh(['a', 'b'])).resolves.toEqual(['a#new', 'b']);
    expect(post).toHaveBeenCalledWith(
      'http://files.test/v1/files/presigned-download/refresh',
      { urls: ['a', 'b'] },
      expect.objectContaining({ timeout: expect.any(Number) }),
    );
  });
});
