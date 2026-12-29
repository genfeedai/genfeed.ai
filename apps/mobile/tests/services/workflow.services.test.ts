import { IngredientFormat, Platform } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@/services/api/base-http.service';
import { ingredientsService } from '@/services/api/ingredients.service';
import { postsService } from '@/services/api/posts.service';
import { reviewInboxService } from '@/services/api/review-inbox.service';

const scope = { brandId: 'brand-1', organizationId: 'org-1' };
const fetchMock = vi.fn();

function respond(payload: unknown, status = 200) {
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify(payload), {
      headers: { 'content-type': 'application/json' },
      status,
    }),
  );
}

function lastRequest(): { body: unknown; method?: string; url: URL } {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return {
    body: init.body ? JSON.parse(String(init.body)) : undefined,
    method: init.method,
    url: new URL(url),
  };
}

describe('create, review and schedule requests', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('keeps the reason code the API gives', async () => {
    respond(
      {
        errors: [
          {
            code: 'insufficient_credits',
            detail: 'Buy credits at https://example.org',
          },
        ],
      },
      402,
    );

    await expect(apiRequest('token', 'posts')).rejects.toMatchObject({
      code: 'insufficient_credits',
      message: 'You don’t have enough credits for this request.',
      status: 402,
    });
  });

  it('starts an image for the current brand', async () => {
    respond({ data: { attributes: {}, id: 'img-1', type: 'image' } });

    await expect(
      ingredientsService.createMedia('token', scope, {
        category: 'image',
        format: IngredientFormat.PORTRAIT,
        text: 'A red bike',
      }),
    ).resolves.toBe('img-1');
    expect(lastRequest()).toMatchObject({
      body: { ...scope, format: 'portrait', text: 'A red bike' },
      method: 'POST',
    });
    expect(lastRequest().url.pathname).toBe('/v1/images');
  });

  it('creates a short video under the active brand', async () => {
    respond({ data: { id: 'vid-1', type: 'video', attributes: {} } });
    await expect(
      ingredientsService.createMedia('token', scope, {
        category: 'video',
        format: IngredientFormat.PORTRAIT,
        text: 'Winter',
      }),
    ).resolves.toBe('vid-1');
    expect(lastRequest().url.pathname).toBe('/v1/videos');
    expect(lastRequest()).toMatchObject({
      method: 'POST',
      body: {
        ...scope,
        category: 'VIDEO',
        text: 'Winter',
        duration: 5,
        format: 'portrait',
      },
    });
  });
  it('reads scheduled posts for one brand and one window', async () => {
    respond({
      data: [{ attributes: { label: 'Launch' }, id: 'post-1', type: 'post' }],
    });

    const result = await postsService.findScheduled('token', scope, {
      endDate: '2026-12-31T00:00:00.000Z',
      startDate: '2026-12-17T00:00:00.000Z',
    });

    expect(result.data).toEqual([
      expect.objectContaining({ id: 'post-1', label: 'Launch' }),
    ]);
    expect(Object.fromEntries(lastRequest().url.searchParams)).toMatchObject({
      brandId: 'brand-1',
      endDate: '2026-12-31T00:00:00.000Z',
      sort: 'scheduledDate: 1',
      startDate: '2026-12-17T00:00:00.000Z',
    });
  });

  it('sends the request key with a post draft', async () => {
    respond({ description: 'Hi', postId: 'post-1' });
    const request = {
      brandId: 'brand-1',
      platform: Platform.TWITTER,
      prompt: 'Say hi',
      requestKey: '4c0a2c1e-5f0e-4f0a-9f39-0f6f9b1a7c11',
    };

    await postsService.generateDraft('token', request);

    expect(lastRequest()).toMatchObject({ body: request, method: 'POST' });
  });

  it('lists, reads and decides review items', async () => {
    respond({
      data: [{ attributes: { actionTitle: 'Post' }, id: 'item-1', type: 'x' }],
    });
    const inbox = await reviewInboxService.findPending('token', scope);
    expect(inbox.data).toEqual([{ actionTitle: 'Post', id: 'item-1' }]);

    respond({ posts: [], status: 'pending' });
    await reviewInboxService.findBatch('token', 'a/b');
    expect(lastRequest().url.pathname).toBe('/v1/review-inbox/batches/a%2Fb');

    respond({
      data: { attributes: { status: 'approved' }, id: 'item-1', type: 'x' },
    });
    const decision = {
      decision: 'approve',
      excludedIndexes: [1],
      itemId: 'item-1',
    } as const;
    await reviewInboxService.decide('token', {
      ...decision,
      excludedIndexes: [...decision.excludedIndexes],
    });
    expect(lastRequest()).toMatchObject({ body: decision, method: 'POST' });
  });

  it('does not report a decision the API did not confirm', async () => {
    respond({ data: null });

    await expect(
      reviewInboxService.decide('token', {
        decision: 'approve',
        itemId: 'item-1',
      }),
    ).rejects.toThrow('not confirmed');
  });
});
