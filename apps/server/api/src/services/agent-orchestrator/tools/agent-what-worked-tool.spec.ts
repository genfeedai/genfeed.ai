import { OutlierLibraryService } from '@api/collections/outlier-library/services/outlier-library.service';
import { PostAnalyticsService } from '@api/collections/posts/services/post-analytics.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { WhatWorkedService } from '@api/collections/posts/services/what-worked.service';
import { AnalyticsService } from '@api/endpoints/analytics/analytics.service';
import { AgentAnalyticsToolHandler } from '@api/services/agent-orchestrator/tools/agent-analytics-tool-handler.service';
import { AgentPublishToolHandler } from '@api/services/agent-orchestrator/tools/agent-publish-tool-handler.service';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { testId } from '@helpers/testing/test-id.helper';
import { Test } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ctx: ToolExecutionContext = {
  brandId: testId('brand'),
  organizationId: testId('org'),
  userId: testId('user'),
};

function own(id: string, views: number) {
  return {
    id,
    platform: 'instagram',
    source: 'own' as const,
    title: id,
    views,
  };
}

function outlier(id: string) {
  return {
    captionExcerpt: `caption ${id}`,
    comments: 120,
    coverUrl: `https://p16.tiktokcdn.com/${id}.jpeg`,
    creator: { avatarUrl: null, displayName: 'Creator', handle: 'creator' },
    id,
    likes: 0,
    outlierRatio: 9.2,
    platform: 'tiktok',
    publishedAt: new Date('2026-11-28T10:00:00.000Z'),
    saves: null,
    shares: null,
    url: `https://www.tiktok.com/@creator/video/${id}`,
    views: 900_000,
  };
}

describe('get_what_worked', () => {
  const whatWorked = { readOwn: vi.fn() };
  const library = { listOutliers: vi.fn() };
  let handler: AgentAnalyticsToolHandler;

  beforeEach(async () => {
    vi.clearAllMocks();
    whatWorked.readOwn.mockResolvedValue([own('p1', 500), own('p2', 400)]);
    library.listOutliers.mockResolvedValue([outlier('o1'), outlier('o2')]);
    const module = await Test.createTestingModule({
      providers: [
        AgentAnalyticsToolHandler,
        { provide: AgentPublishToolHandler, useValue: {} },
        { provide: PostsService, useValue: {} },
        { provide: AnalyticsService, useValue: {} },
        { provide: PostAnalyticsService, useValue: {} },
        { provide: WhatWorkedService, useValue: whatWorked },
        { provide: OutlierLibraryService, useValue: library },
      ],
    }).compile();
    handler = module.get(AgentAnalyticsToolHandler);
  });

  it('answers with the data and the card the person picks a reference from', async () => {
    const result = await handler.getWhatWorked(
      { format: 'video', platform: 'Instagram' },
      ctx,
    );

    expect(result.success).toBe(true);
    expect(whatWorked.readOwn).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: ctx.brandId,
        format: 'video',
        organizationId: ctx.organizationId,
        periodDays: 30,
        platform: 'instagram',
      }),
    );
    const data = result.data as { items: Array<{ id: string }> };
    expect(data.items.map((item) => item.id)).toEqual(['p1', 'p2', 'o1', 'o2']);
    const [card] = result.nextActions ?? [];
    expect(card).toMatchObject({
      format: 'video',
      periodDays: 30,
      platform: 'instagram',
      type: 'what_worked_card',
    });
    expect((card as { items: unknown[] }).items).toHaveLength(4);
  });

  it('reads outliers as numbers, a link and a linked cover, of the same format', async () => {
    const result = await handler.getWhatWorked({ format: 'video' }, ctx);

    expect(library.listOutliers).toHaveBeenCalledWith(
      expect.objectContaining({ type: ['video', 'reel'] }),
    );
    const data = result.data as { items: Array<Record<string, unknown>> };
    // An unreported count is left out; a reported zero is kept.
    expect(data.items.at(-1)).toEqual({
      author: { handle: 'creator', name: 'Creator' },
      comments: 120,
      coverUrl: 'https://p16.tiktokcdn.com/o2.jpeg',
      id: 'o2',
      likes: 0,
      multiple: 9.2,
      platform: 'tiktok',
      postedAt: '2026-11-28T10:00:00.000Z',
      source: 'outlier',
      title: 'caption o2',
      url: 'https://www.tiktok.com/@creator/video/o2',
      views: 900_000,
    });
  });

  it('keeps room for outliers and never shows more than five', async () => {
    whatWorked.readOwn.mockResolvedValue(
      ['a', 'b', 'c', 'd'].map((id) => own(id, 100)),
    );
    library.listOutliers.mockResolvedValue([outlier('o1'), outlier('o2')]);

    const result = await handler.getWhatWorked({}, ctx);

    const data = result.data as { items: Array<{ id: string }> };
    expect(data.items.map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
      'o1',
      'o2',
    ]);
  });

  it('skips outliers for a platform the library does not list', async () => {
    const result = await handler.getWhatWorked({ platform: 'linkedin' }, ctx);

    expect(library.listOutliers).not.toHaveBeenCalled();
    const data = result.data as { items: Array<{ id: string }> };
    expect(data.items.map((item) => item.id)).toEqual(['p1', 'p2']);
  });

  it('says there is nothing to learn from and still returns a card', async () => {
    whatWorked.readOwn.mockResolvedValue([]);
    library.listOutliers.mockResolvedValue([]);

    const result = await handler.getWhatWorked({ periodDays: 7 }, ctx);

    expect(result.success).toBe(true);
    expect(result.data).toMatchObject({ items: [], periodDays: 7 });
    expect(JSON.stringify(result.data)).toContain('without a reference');
    expect(result.nextActions?.[0]).toMatchObject({
      items: [],
      type: 'what_worked_card',
    });
  });

  it('falls back to 30 days for a period it does not offer', async () => {
    await handler.getWhatWorked({ periodDays: 45 }, ctx);

    expect(whatWorked.readOwn).toHaveBeenCalledWith(
      expect.objectContaining({ periodDays: 30 }),
    );
  });
});
