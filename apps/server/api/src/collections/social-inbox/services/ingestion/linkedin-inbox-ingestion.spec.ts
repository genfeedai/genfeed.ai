import { SocialInboxIngestionService } from '@api/collections/social-inbox/services/social-inbox-ingestion.service';
import { describe, expect, it, vi } from 'vitest';

const LIST_LENGTH = 12;

describe('LinkedIn comment sync position', () => {
  it('goes on in the middle of each post where its last sync stopped', async () => {
    const cache = new Map<string, unknown>();
    const listPostComments = vi.fn(
      async (
        _organizationId: string,
        _brandId: string,
        _postUrn: string,
        { limit, start }: { limit: number; start: number },
      ) => ({
        comments: [],
        nextStart: start + limit < LIST_LENGTH ? start + limit : undefined,
        total: LIST_LENGTH,
      }),
    );
    const posts = [{ brandId: 'brand-1', externalId: 'urn-1', id: 'post-1' }];
    const service = new SocialInboxIngestionService(
      {
        credential: {
          findMany: async () => [{ brandId: 'brand-1', id: 'credential-1' }],
        },
        post: { findMany: async () => posts },
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { listPostComments } as never,
      {} as never,
      {} as never,
      {} as never,
      {
        generateKey: (...parts: string[]) => parts.join(':'),
        get: async (key: string) => cache.get(key) ?? null,
        set: async (key: string, value: unknown) => cache.set(key, value),
      } as never,
    );
    const startsOfSync = async () => {
      listPostComments.mockClear();
      await service.ingestLinkedInComments(
        { organizationId: 'org-1' },
        { limit: 2 },
      );
      return listPostComments.mock.calls.map(([, , urn, { start }]) => [
        urn,
        start,
      ]);
    };

    // The first page, one that moves on, and the last.
    expect(await startsOfSync()).toEqual([
      ['urn-1', 0],
      ['urn-1', 2],
      ['urn-1', 10],
    ]);
    // Another post starts its own round.
    posts.push({ brandId: 'brand-1', externalId: 'urn-2', id: 'post-2' });
    expect(await startsOfSync()).toEqual([
      ['urn-1', 0],
      ['urn-1', 4],
      ['urn-1', 10],
      ['urn-2', 0],
      ['urn-2', 2],
      ['urn-2', 10],
    ]);
  });
});
