import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import { type Observable, of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { InstagramAnalyticsService } from './instagram-analytics.service';

vi.mock('@libs/utils/encryption/encryption.util', () => ({
  EncryptionUtil: { decrypt: (value: string) => value },
}));
describe('InstagramAnalyticsService v26 contracts', () => {
  it.each([0, 100])(
    'preserves observed views=%s without relabeling them impressions',
    async (views) => {
      const get = vi.fn().mockReturnValue(
        of({
          data: {
            id: 'media',
            like_count: 2,
            comments_count: 0,
            media_type: 'IMAGE',
            insights: {
              data: [
                { name: 'views', total_value: { value: views } },
                { name: 'reach', values: [{ value: 10 }] },
              ],
            },
          },
        }),
      );
      const service = new InstagramAnalyticsService(
        { get } as unknown as HttpService,
        createMockLogger(),
        'https://graph.facebook.com',
        'v26.0',
        async () => ({ id: 'credential', accessToken: 'token' }),
      );
      const result = await service.getMediaAnalytics(
        'org',
        'brand',
        'media',
        'credential',
      );
      expect(get).toHaveBeenCalledWith(
        'https://graph.facebook.com/v26.0/media',
        expect.objectContaining({
          params: expect.objectContaining({
            fields: expect.stringContaining('insights.metric(views,'),
          }),
        }),
      );
      expect(result.views).toBe(views);
      expect(result.impressions).toBeUndefined();
      expect(result.learningMetrics?.metrics.views).toEqual({
        value: views,
        availability: 'observed',
        source: 'views',
      });
      expect(result.learningMetrics?.metrics.impressions).toBeUndefined();
      expect(result.reach).toBe(10);
    },
  );

  it.each([
    [{ data: [{ id: 'reply-1' }, { id: 'reply-2' }] }, 2],
    [undefined, 0],
  ])(
    'measures a comment by its likes and replies only',
    async (replies, count) => {
      // Graph answers 400 when a comment is asked for a field only media has.
      const get = vi.fn(
        (_url: string, { params }: { params: { fields: string } }) => {
          if (/comments_count|media_type|insights/.test(params.fields))
            throw new Error(
              'Tried accessing nonexisting field (comments_count)',
            );
          return of({ data: { id: 'comment', like_count: 4, replies } });
        },
      );
      const service = new InstagramAnalyticsService(
        { get } as unknown as HttpService,
        createMockLogger(),
        'https://graph.facebook.com',
        'v26.0',
        async () => ({ id: 'credential', accessToken: 'token' }),
      );

      const result = await service.getCommentAnalytics(
        'org',
        'brand',
        'comment',
        'credential',
      );

      expect(result).toMatchObject({ comments: count, likes: 4 });
      expect(result).not.toHaveProperty('views');
      expect(result.learningMetrics?.metrics).toMatchObject({
        comments: { availability: 'observed', value: count },
        likes: { availability: 'observed', value: 4 },
        views: { availability: 'unavailable' },
      });
    },
  );
});

describe('InstagramAnalyticsService.isAccountReadable', () => {
  function createService(
    response: Observable<unknown>,
    externalId: string | undefined = 'account',
  ) {
    const get = vi.fn().mockReturnValue(response);
    const service = new InstagramAnalyticsService(
      { get } as unknown as HttpService,
      createMockLogger(),
      'https://graph.facebook.com',
      'v26.0',
      async () => ({ accessToken: 'token', externalId, id: 'credential' }),
    );
    return { get, service };
  }

  it('is true when the login reads its own account and media', async () => {
    const { get, service } = createService(of({ data: { id: 'account' } }));

    await expect(
      service.isAccountReadable('org', 'brand', 'credential'),
    ).resolves.toBe(true);
    expect(get).toHaveBeenCalledWith(
      'https://graph.facebook.com/v26.0/account',
      expect.objectContaining({
        params: expect.objectContaining({ fields: 'id,media.limit(1){id}' }),
      }),
    );
  });

  it('is false when the account cannot be read', async () => {
    const { service } = createService(throwError(() => new Error('refused')));

    await expect(
      service.isAccountReadable('org', 'brand', 'credential'),
    ).resolves.toBe(false);
  });

  it('is false for a login without an account id', async () => {
    const { get, service } = createService(of({ data: {} }), '');

    await expect(
      service.isAccountReadable('org', 'brand', 'credential'),
    ).resolves.toBe(false);
    expect(get).not.toHaveBeenCalled();
  });
});

describe('InstagramAnalyticsService.readComment', () => {
  const MISSING = {
    response: {
      data: {
        error: { code: 100, error_subcode: 33, type: 'GraphMethodException' },
      },
      status: 400,
    },
  };

  /** Answers for the comment and for the account that owns the post. */
  function read(comment: Observable<unknown>, account: Observable<unknown>) {
    const service = new InstagramAnalyticsService(
      {
        get: (url: string) => (url.endsWith('/comment') ? comment : account),
      } as unknown as HttpService,
      createMockLogger(),
      'https://graph.facebook.com',
      'v26.0',
      async () => ({
        accessToken: 'token',
        externalId: 'account',
        id: 'credential',
      }),
    );
    return service.readComment('org', 'brand', 'comment', 'credential');
  }
  const account = of({ data: { id: 'account' } });

  it('reads the comment as it is now', async () => {
    const comment = of({
      data: {
        hidden: true,
        id: 'comment',
        text: 'link',
        timestamp: '2026-12-01T09:00:00+0000',
      },
    });

    await expect(read(comment, account)).resolves.toEqual({
      isHidden: true,
      text: 'link',
      writtenAt: new Date('2026-12-01T09:00:00.000Z'),
    });
  });

  it('is null for a comment that is gone while the account is readable', async () => {
    await expect(
      read(
        throwError(() => MISSING),
        account,
      ),
    ).resolves.toBeNull();
  });

  it.each([
    ['the account cannot be read either', MISSING],
    ['Instagram is down', new Error('timeout')],
  ])('throws when %s', async (_label, error) => {
    await expect(
      read(
        throwError(() => error),
        throwError(() => new Error('refused')),
      ),
    ).rejects.toBe(error);
  });
});
