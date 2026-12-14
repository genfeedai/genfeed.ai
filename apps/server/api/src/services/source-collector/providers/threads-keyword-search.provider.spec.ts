import { ThreadsKeywordSearchProvider } from '@api/services/source-collector/providers/threads-keyword-search.provider';
import { CredentialPlatform, SocialSourcePlatform } from '@genfeedai/contracts';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { BadRequestException } from '@nestjs/common';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('ThreadsKeywordSearchProvider', () => {
  const context = { brandId: 'brand-1', organizationId: 'org-1' };
  const credential = {
    accessToken: 'encrypted-token',
    grantedScopes: ['threads_basic', 'threads_keyword_search'],
  };
  const configService = { get: vi.fn() };
  const credentialsService = { resolveBrandAccount: vi.fn() };
  const httpService = { get: vi.fn() };
  let provider: ThreadsKeywordSearchProvider;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(EncryptionUtil, 'decrypt').mockReturnValue('plain-token');
    credentialsService.resolveBrandAccount.mockResolvedValue(credential);
    httpService.get.mockReturnValue(of({ data: { data: [] } }));
    provider = new ThreadsKeywordSearchProvider(
      configService as never,
      credentialsService as never,
      httpService as never,
    );
  });

  it('searches the newest posts with the brand’s own Threads account', async () => {
    httpService.get.mockReturnValue(
      of({
        data: {
          data: [
            {
              id: '2',
              media_type: 'IMAGE',
              media_url: 'https://cdn.example/2.jpg',
              permalink: 'https://www.threads.com/@author/post/b',
              text: 'ai video is here',
              timestamp: '2026-12-14T08:00:00+0000',
              topic_tag: 'AI',
              username: 'author',
            },
            { text: 'no id' },
          ],
        },
      }),
    );

    const result = await provider.search('ai video', {
      ...context,
      limit: 500,
      since: new Date('2026-12-13T00:00:00Z'),
    });

    expect(credentialsService.resolveBrandAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        ...context,
        platform: CredentialPlatform.THREADS,
      }),
    );
    const [url, options] = httpService.get.mock.calls[0] ?? [];
    expect(url).toMatch(
      /^https:\/\/graph\.threads\.net\/v[\d.]+\/keyword_search$/,
    );
    expect(options).toMatchObject({
      params: {
        access_token: 'plain-token',
        limit: 100,
        q: 'ai video',
        search_type: 'RECENT',
        since: 1_797_120_000,
      },
    });
    expect(result).toMatchObject({
      handle: 'ai video',
      platform: SocialSourcePlatform.THREADS,
      provider: 'brand-oauth',
    });
    expect(result.posts).toEqual([
      expect.objectContaining({
        authorUsername: 'author',
        contentUrl: 'https://www.threads.com/@author/post/b',
        createdAt: new Date('2026-12-14T08:00:00Z'),
        hashtags: ['AI'],
        id: '2',
        mediaUrls: ['https://cdn.example/2.jpg'],
        platform: SocialSourcePlatform.THREADS,
        text: 'ai video is here',
      }),
    ]);
  });

  it('stops at the last post it read', async () => {
    httpService.get.mockReturnValue(
      of({ data: { data: [{ id: '3' }, { id: '2' }, { id: '1' }] } }),
    );

    const result = await provider.search('ai video', {
      ...context,
      sinceId: '2',
    });

    expect(result.posts.map((post) => post.id)).toEqual(['3']);
  });

  it('asks to connect an account and calls nothing without one', async () => {
    credentialsService.resolveBrandAccount.mockResolvedValue(null);

    await expect(provider.search('ai video', context)).rejects.toThrow(
      'Connect a Threads account',
    );
    expect(httpService.get).not.toHaveBeenCalled();
  });

  it('never looks up an account without a brand', async () => {
    await expect(
      provider.search('ai video', { organizationId: 'org-1' }),
    ).rejects.toThrow('Connect a Threads account');
    expect(credentialsService.resolveBrandAccount).not.toHaveBeenCalled();
  });

  it('asks to reconnect when the grant lacks keyword search', async () => {
    credentialsService.resolveBrandAccount.mockResolvedValue({
      ...credential,
      grantedScopes: ['threads_basic'],
    });

    await expect(provider.search('ai video', context)).rejects.toThrow(
      'grant keyword search access',
    );
    expect(httpService.get).not.toHaveBeenCalled();
  });

  it('asks to reconnect when Threads refuses the permission, and passes other errors on', async () => {
    const refused = {
      isAxiosError: true,
      response: { data: { error: { code: 10 } }, status: 403 },
    };
    httpService.get.mockReturnValueOnce(throwError(() => refused));
    await expect(provider.search('ai video', context)).rejects.toBeInstanceOf(
      BadRequestException,
    );

    const outage = new Error('socket hang up');
    httpService.get.mockReturnValueOnce(throwError(() => outage));
    await expect(provider.search('ai video', context)).rejects.toBe(outage);
  });
});
