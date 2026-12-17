import { describe, expect, it } from 'vitest';
import { buildHookLibrary } from './hook-library.helper';

describe('hook library shared by Analytics and assistants', () => {
  it('groups original post IDs by normalized opening without recomputing the measured averages', () => {
    const metrics = {
      hook: 'why now?',
      postCount: 2,
      avgEngagement: 6,
      avgViews: 41,
    };
    const videos = ['WHY NOW?', ' Why now? ', 'Another post'].map(
      (hook, index) => ({
        hook,
        id: String(index),
        platforms: ['twitter'],
        description: 'Full post',
        title: 'Title',
        totalEngagement: 0,
        totalViews: 0,
      }),
    );
    expect(
      buildHookLibrary([metrics, { ...metrics, hook: ' ' }], videos),
    ).toEqual([
      {
        ...metrics,
        text: 'Why now?',
        lever: 'curiosity',
        sourcePostIds: ['0', '1'],
      },
    ]);
  });
  it('retains the web fallback without attributing unrelated sources', () => {
    const item = {
      hook: 'avoid these 3 mistakes',
      postCount: 1,
      avgEngagement: 0,
      avgViews: 0,
    };
    expect(buildHookLibrary([item], [])).toEqual([
      { ...item, text: item.hook, lever: 'avoidance', sourcePostIds: [] },
    ]);
  });
});
