import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { WhatWorkedService } from '@api/collections/posts/services/what-worked.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import {
  BriefStyleOptionsService,
  type BriefStyleRequest,
} from '@api/services/agent-orchestrator/tools/brief-style-options.service';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ctx: ToolExecutionContext = {
  brandId: 'brand-1',
  organizationId: 'org-1',
  userId: 'user-1',
};

const request: BriefStyleRequest = {
  brandId: 'brand-1',
  format: 'video',
  hasReference: false,
  hook: 'The coffee that fixes Monday',
  scenes: [{ id: 'scene-1', title: 'Pour the first cup' }],
};

function post(ingredientId: string, kind: 'image' | 'video' = 'video') {
  return {
    id: `post-${ingredientId}`,
    media: { ingredientId, kind },
    platform: 'instagram',
    source: 'own' as const,
    title: `Post ${ingredientId}`,
    views: 10,
  };
}

const prompted = (enhancedPrompt: string) => ({
  generationHarness: { enhancedPrompt },
});

describe('BriefStyleOptionsService', () => {
  const readOwn = vi.fn();
  const findOneSelect = vi.fn();
  let assets: Record<string, unknown>;
  let service: BriefStyleOptionsService;

  beforeEach(() => {
    vi.resetAllMocks();
    assets = {
      a: {
        generationHarness: {
          enhancedPrompt: '',
          vocabulary: [
            {
              category: 'film-genre',
              source: 'user',
              term: 'film noir',
              termId: 'film-noir',
            },
            {
              category: 'camera-movement',
              source: 'enhanced',
              term: 'push in',
              termId: 'push-in',
            },
          ],
        },
      },
      b: prompted('A street at golden hour, anamorphic lens'),
    };
    readOwn.mockResolvedValue([post('a'), post('b')]);
    findOneSelect.mockImplementation(
      async (where: { id: string; organizationId: string }) =>
        where.organizationId === 'org-1' ? (assets[where.id] ?? null) : null,
    );
    service = new BriefStyleOptionsService(
      { readOwn } as unknown as WhatWorkedService,
      { findOneSelect } as unknown as IngredientsService,
    );
  });

  it('offers the looks of the brand’s own posts, from new and older receipts', async () => {
    const { styleOptions } = await service.resolve(request, ctx);
    expect(styleOptions?.map(({ media }) => media.ingredientId)).toEqual([
      'a',
      'b',
    ]);
    expect(styleOptions?.[0].terms).toHaveLength(1);
    expect(styleOptions?.[1].terms).toContain('golden hour');
    expect(readOwn).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand-1',
        format: 'video',
        organizationId: 'org-1',
      }),
    );
  });

  it.each<[string, Partial<BriefStyleRequest>, Partial<ToolExecutionContext>]>([
    ['a reference is set', { hasReference: true }, {}],
    ['the hook names a genre', { hook: 'A film noir coffee ad' }, {}],
    ['the person passed', { style: 'none' }, {}],
    ['there is no brand', { brandId: undefined }, {}],
    ['a file is attached', {}, { attachmentUrls: ['https://cdn.test/a.png'] }],
    ['nobody is there to choose', {}, { isProactive: true }],
    ['a strategy runs it', {}, { strategyId: 'strategy-1' }],
  ])('offers nothing when %s', async (_name, brief, context) => {
    await expect(
      service.resolve({ ...request, ...brief }, { ...ctx, ...context }),
    ).resolves.toEqual({});
    expect(readOwn).not.toHaveBeenCalled();
  });

  it('keeps a look the person named', async () => {
    await expect(
      service.resolve({ ...request, style: 'our Midnight Look' }, ctx),
    ).resolves.toEqual({ style: 'our Midnight Look' });
  });

  it('offers nothing when only one distinct look exists', async () => {
    assets.b = assets.a;
    await expect(service.resolve(request, ctx)).resolves.toEqual({});
  });

  it('leaves out a video whose look has no words, but keeps such an image', async () => {
    assets.b = prompted('A cup on a table');
    await expect(service.resolve(request, ctx)).resolves.toEqual({});

    readOwn.mockResolvedValue([post('a', 'image'), post('b', 'image')]);
    const { styleOptions } = await service.resolve(
      { ...request, format: 'image' },
      ctx,
    );
    expect(styleOptions?.[1]).toMatchObject({
      media: { ingredientId: 'b', kind: 'image' },
      terms: [],
    });
  });

  it('never offers an asset the organization cannot read', async () => {
    await expect(
      service.resolve(request, { ...ctx, organizationId: 'org-2' }),
    ).resolves.toEqual({});
  });

  it('lets the brief go on when the posts cannot be read', async () => {
    readOwn.mockRejectedValue(new Error('down'));
    await expect(service.resolve(request, ctx)).resolves.toEqual({});
  });
});
