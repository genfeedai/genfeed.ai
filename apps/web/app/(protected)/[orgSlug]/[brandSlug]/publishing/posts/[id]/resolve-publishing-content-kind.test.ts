import { describe, expect, it, type Mock, vi } from 'vitest';

import {
  type ContentLookup,
  resolveNonPostContentKindFromId,
} from './resolve-publishing-content-kind';

function mockLookup(result: 'ok' | 'miss'): {
  findOne: Mock<ContentLookup['findOne']>;
} {
  return {
    findOne: vi.fn<ContentLookup['findOne']>(async () => {
      if (result === 'ok') {
        return { id: 'x' };
      }
      throw new Error('not found');
    }),
  };
}

describe('resolveNonPostContentKindFromId', () => {
  it('returns article when only articles has the id (no query param needed)', async () => {
    const kind = await resolveNonPostContentKindFromId('article-1', {
      articles: mockLookup('ok'),
      newsletters: mockLookup('miss'),
    });
    expect(kind).toBe('article');
  });

  it('returns newsletter when only newsletters has the id', async () => {
    const kind = await resolveNonPostContentKindFromId('nl-1', {
      articles: mockLookup('miss'),
      newsletters: mockLookup('ok'),
    });
    expect(kind).toBe('newsletter');
  });

  it('prefers article over newsletter if both somehow match', async () => {
    const kind = await resolveNonPostContentKindFromId('shared-id', {
      articles: mockLookup('ok'),
      newsletters: mockLookup('ok'),
    });
    expect(kind).toBe('article');
  });

  it('stops at the first hit instead of probing the next table', async () => {
    const newsletters = mockLookup('miss');

    await resolveNonPostContentKindFromId('article-1', {
      articles: mockLookup('ok'),
      newsletters,
    });

    expect(newsletters.findOne).not.toHaveBeenCalled();
  });

  it('returns null when nothing matches', async () => {
    const kind = await resolveNonPostContentKindFromId('missing', {
      articles: mockLookup('miss'),
      newsletters: mockLookup('miss'),
    });
    expect(kind).toBeNull();
  });
});
