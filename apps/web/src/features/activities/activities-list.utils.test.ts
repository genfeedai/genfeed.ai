import {
  ActivityKey,
  ActivityKeys,
  getActivityMessageDescriptor,
  IngredientCategory,
} from '@genfeedai/contracts';
import type { IActivity } from '@genfeedai/contracts/interfaces';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  formatActivityClock,
  formatActivityDayHeading,
  getActivityAssetId,
  getActivityCreditAmount,
  getActivityCreditsDelta,
  getActivityDayKey,
  getActivityDescription,
  getActivityDestinationPath,
  getActivityDetailText,
  getActivityIngredientPreviewUrl,
  getActivityLifecycleText,
  getActivityMediaPreviewUrl,
  getActivityResultType,
  getActivityRunDuration,
  getActivitySourceLabel,
  getActivityStatus,
  getActivityValueFields,
  getActivityVideoUrl,
  getGenerationCreditAmount,
  getPostGroupLink,
  getPostTrail,
  humanizeActivityToken,
} from './activities-list.utils';

describe('getActivityDescription', () => {
  it('delegates catalog-backed activity copy to the supplied formatter', () => {
    const activity = {
      key: ActivityKey.IMAGE_PROCESSING,
    } as IActivity;
    const formatter = vi.fn(() => 'Localized activity copy');

    expect(getActivityDescription(activity, formatter)).toBe(
      'Localized activity copy',
    );
    expect(formatter).toHaveBeenCalledWith(
      getActivityMessageDescriptor(ActivityKey.IMAGE_PROCESSING),
    );
  });

  it('keeps the English formatter as the non-app fallback', () => {
    const activity = {
      key: ActivityKey.VIDEO_REFRAME_PROCESSING,
    } as IActivity;

    expect(getActivityDescription(activity)).toBe('Reframing a video...');
  });

  it('passes credit context through the catalog descriptor', () => {
    const activity = {
      key: ActivityKey.CREDITS_REMOVE,
      source: 'image-generate',
      value: '1200',
    } as IActivity;
    const formatter = vi.fn(
      (descriptor) => `${descriptor.params.source}:${descriptor.params.amount}`,
    );

    expect(getActivityDescription(activity, formatter)).toBe(
      'Image generation:1,200',
    );
    expect(formatter).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'activity.credits.remove',
        params: expect.objectContaining({
          amount: '1,200',
          source: 'Image generation',
        }),
      }),
    );
  });

  it('explains the charged action and keeps its amount separate', () => {
    const activity = {
      key: ActivityKey.CREDITS_REMOVE,
      source: 'system',
      value: JSON.stringify({
        description: 'AI brand profile generation',
        value: 1,
      }),
    } as IActivity;

    expect(getActivityDescription(activity)).toBe(
      'AI brand profile generation',
    );
    expect(getActivityCreditAmount(activity)).toBe(1);
  });

  it('uses known sources for old charges without guessing onboarding', () => {
    expect(
      getActivityDescription({
        key: ActivityKey.CREDITS_REMOVE,
        source: 'brand-interview',
        value: '1',
      } as IActivity),
    ).toBe('Brand context interview');
    expect(
      getActivityDescription({
        key: ActivityKey.CREDITS_REMOVE,
        source: 'system',
        value: '1',
      } as IActivity),
    ).toBe('Credit usage — details unavailable');
  });

  it('routes failed media and disconnected social accounts to the page you can act on', () => {
    expect(
      getActivityDestinationPath({
        entityId: 'ing-9',
        entityModel: 'Ingredient',
        key: ActivityKey.IMAGE_FAILED,
        value: JSON.stringify({ error: 'Provider timed out' }),
      } as IActivity),
    ).toBe('/library/assets?type=image&asset=ing-9');
    expect(
      getActivityDestinationPath({
        key: ActivityKey.SOCIAL_INTEGRATION_DISCONNECTED,
        value: 'Twitter credential requires reconnection',
      } as IActivity),
    ).toBe('/agent?connectors=socials');
    expect(
      getActivityDestinationPath({
        entityId: 'exec-7',
        entityModel: 'WorkflowExecution',
        key: ActivityKey.WORKFLOW_EXECUTION_FAILED,
        value: 'Daily trends digest',
      } as IActivity),
    ).toBe('/automation/runs/exec-7');
    expect(
      getActivityDetailText({
        key: ActivityKey.IMAGE_FAILED,
        value: JSON.stringify({ error: 'Provider timed out' }),
      } as IActivity),
    ).toBeUndefined();
    expect(
      getActivityDetailText({
        key: ActivityKey.WORKFLOW_EXECUTION_FAILED,
        value: 'Daily trends digest',
      } as IActivity),
    ).toBe('Daily trends digest');
    expect(
      getActivityDetailText({
        entityId: 'exec-7',
        key: ActivityKey.WORKFLOW_EXECUTION_FAILED,
        value: 'GPT-4o',
      } as IActivity),
    ).toBe('GPT-4o');
    expect(
      getActivityDetailText({
        key: ActivityKey.IMAGE_PROCESSING,
        value: 'cmg1a2b3c0000xyz',
      } as IActivity),
    ).toBeUndefined();
  });

  it('keeps music labels accurate while omitting raw provider diagnostics from compact rows', () => {
    const activity = {
      key: ActivityKey.MUSIC_FAILED,
      value: JSON.stringify({
        label: 'Image Generation',
        error:
          'Prediction failed: {"ingredientId":"private-id","secret":"token"}',
      }),
    } as IActivity;
    expect(getActivityDescription(activity)).toBe('Failed to generate music');
    expect(getActivityDetailText(activity)).toBeUndefined();
  });

  it('formats the classified cause instead of leaking provider text', () => {
    const activity = {
      key: ActivityKey.MUSIC_FAILED,
      value: JSON.stringify({
        error: 'Provider timed out: private-diagnostic',
      }),
    } as IActivity;
    const formatter = vi.fn(() => 'Readable timeout guidance');
    expect(getActivityDetailText(activity, formatter)).toBe(
      'Readable timeout guidance',
    );
    expect(formatter).toHaveBeenCalledWith('timeout');
  });

  it('exposes structured source and credit metadata for compact activity feeds', () => {
    const activity = {
      key: ActivityKey.CREDITS_REMOVE,
      source: 'prompt-create',
      value: JSON.stringify({ value: 1 }),
    } as IActivity;

    expect(getActivitySourceLabel(activity.source)).toBe('Prompt creation');
    expect(getActivityCreditAmount(activity)).toBe(1);
  });

  it('never derives a preview from the ingredient id', () => {
    const activity = {
      entityId: 'ing-42',
      entityModel: 'Ingredient',
      key: ActivityKey.IMAGE_PROCESSING,
      value: JSON.stringify({ ingredientId: 'ing-42', type: 'generation' }),
    } as IActivity;

    expect(getActivityAssetId(activity)).toBe('ing-42');
    expect(getActivityMediaPreviewUrl(activity)).toBeUndefined();
    expect(
      getActivityMediaPreviewUrl(activity, {
        resultType: IngredientCategory.VIDEO,
      }),
    ).toBeUndefined();
    expect(
      getActivityMediaPreviewUrl(
        {
          ...activity,
          ingredient: { id: 'ing-42', ingredientUrl: 'https://cdn.example/s' },
        } as unknown as IActivity,
        { getPreviewUrl: getActivityIngredientPreviewUrl },
      ),
    ).toBe('https://cdn.example/s');
  });
});

describe('generation credit amounts', () => {
  it('never treats credits in unrelated activity JSON as a generation charge', () => {
    expect(
      getGenerationCreditAmount({
        key: 'organization.update.completed',
        value: '{"credits":12}',
      }),
    ).toBeNull();
  });
  it('reads settled media generation charges only', () => {
    expect(
      getGenerationCreditAmount({
        key: ActivityKeys.image.generate.completed,
        value: '{"credits":12}',
      }),
    ).toBe(12);
    expect(
      getGenerationCreditAmount({
        key: ActivityKeys.image.generate.processing,
        value: '{"credits":12}',
      }),
    ).toBeNull();
    expect(
      getGenerationCreditAmount({
        key: ActivityKeys.image.upscale.completed,
        value: '{"credits":12}',
      }),
    ).toBe(12);
  });
  it.each([
    ActivityKeys.image.generate.processing,
    ActivityKeys.image.generate.failed,
  ])('shows the charges a %s row stands for', (key) => {
    expect(
      getActivityCreditsDelta({
        foldedActivityIds: ['charge-1'],
        key,
        value: '{"credits":12}',
      } as IActivity),
    ).toBe('\u221212');
  });
  it('shows the total when the reader may read none of its charges', () => {
    expect(
      getGenerationCreditAmount({
        foldedActivityIds: [],
        key: ActivityKeys.image.generate.processing,
        value: '{"credits":12}',
      }),
    ).toBe(12);
  });
});

describe('activity output and timing', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it('plays a completed video only from the signed URL on its ingredient', () => {
    expect(
      getActivityVideoUrl({
        key: ActivityKey.VIDEO_GENERATED,
        entityId: 'video-1',
      } as IActivity),
    ).toBeUndefined();
    expect(
      getActivityVideoUrl({
        entityId: 'video-1',
        ingredient: { ingredientUrl: 'https://cdn.example/signed-video?sig=1' },
        key: ActivityKey.VIDEO_GENERATED,
      } as unknown as IActivity),
    ).toBe('https://cdn.example/signed-video?sig=1');
    expect(
      getActivityVideoUrl({
        key: ActivityKey.VIDEO_PROCESSING,
        entityId: 'video-1',
      } as IActivity),
    ).toBeUndefined();
    expect(
      getActivityIngredientPreviewUrl(
        { id: 'video-1', thumbnailUrl: '/placeholders/portrait.jpg' },
        IngredientCategory.VIDEO,
      ),
    ).toBeUndefined();
    expect(
      getActivityIngredientPreviewUrl(
        { id: 'video-1', thumbnailUrl: 'https://cdn.example/signed?sig=1' },
        IngredientCategory.VIDEO,
      ),
    ).toBe('https://cdn.example/signed?sig=1');
  });
  it('shows start and finish together and does not invent a finish for running work', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-23T12:00:00Z'));
    const activity = {
      key: ActivityKey.IMAGE_GENERATED,
      value: JSON.stringify({
        startedAt: '2026-09-08T18:52:06Z',
        completedAt: '2026-09-08T18:52:19Z',
      }),
    } as IActivity;
    expect(getActivityLifecycleText(activity)).toBe(
      'Started Sep 8, 6:52 PM UTC · Finished Sep 8, 6:52 PM UTC',
    );
    expect(
      getActivityLifecycleText({
        ...activity,
        value: JSON.stringify({ startedAt: '2026-09-08T18:52:06Z' }),
      }),
    ).not.toContain('Finished');
    expect(
      getActivityLifecycleText({
        key: ActivityKey.CREDITS_REMOVE,
      } as IActivity),
    ).toBeUndefined();
  });

  it('reads the readable fields from a stored value for the admin detail', () => {
    const fields = getActivityValueFields({
      value: JSON.stringify({
        completedAt: '2026-09-08T18:52:19Z',
        error: ' Provider timed out ',
        resultId: 'img-1',
        resultType: 'image',
        startedAt: '2026-09-08T18:52:06Z',
      }),
    });
    expect(fields).toMatchObject({
      completedAt: '2026-09-08T18:52:19Z',
      error: 'Provider timed out',
      resultId: 'img-1',
      resultType: 'image',
      startedAt: '2026-09-08T18:52:06Z',
    });
    expect(fields.raw).toContain('\n  "resultId": "img-1"');
    expect(getActivityValueFields({ value: 'plain text' })).toEqual({
      raw: 'plain text',
    });
  });
});

describe('getActivityCreditsDelta', () => {
  it('is the plain signed amount of a credit movement', () => {
    expect(
      getActivityCreditsDelta({
        key: ActivityKey.CREDITS_REMOVE,
        source: 'system',
        value: JSON.stringify({ description: 'Image generation', value: 4 }),
      } as IActivity),
    ).toBe('\u22124');
    expect(
      getActivityCreditsDelta({
        key: ActivityKey.CREDITS_ADD,
        source: 'system',
        value: '25',
      } as IActivity),
    ).toBe('+25');
  });

  it.each([
    {
      category: 'transfer-in',
      expected: '+15',
      key: ActivityKey.CREDITS_ADD,
      value: 15,
    },
    {
      category: 'transfer-out',
      expected: '\u221225',
      key: ActivityKey.CREDITS_REMOVE,
      value: 25,
    },
  ])(
    'signs a $category credit payment as $expected',
    ({ category, expected, key, value }) => {
      expect(
        getActivityCreditsDelta({
          key,
          source: 'tip',
          value: JSON.stringify({ category, value }),
        } as IActivity),
      ).toBe(expected);
    },
  );

  it('has nothing for activities that move no credits', () => {
    expect(
      getActivityCreditsDelta({
        key: ActivityKey.POST_PUBLISHED,
        source: 'system',
        value: 'Published',
      } as IActivity),
    ).toBeNull();
  });
});

describe('getActivityStatus', () => {
  it('reports the state a post moved to for transition rows', () => {
    const activity = {
      key: ActivityKey.POST_LIFECYCLE_TRANSITION,
      value: JSON.stringify({ from: 'scheduled', to: 'Publishing' }),
    } as IActivity;

    expect(getActivityStatus(activity)).toBe('publishing');
  });

  it('is empty for audit rows that record no status', () => {
    expect(
      getActivityStatus({
        key: ActivityKey.POST_LIFECYCLE_TRANSITION,
        value: 'not json',
      } as IActivity),
    ).toBe('');
    expect(
      getActivityStatus({
        key: ActivityKey.BRAND_OS_EXPORT_DOWNLOAD,
      } as IActivity),
    ).toBe('');
  });

  it('keeps the stored status on other rows', () => {
    expect(
      getActivityStatus({
        key: ActivityKey.POST_PUBLISHED,
        status: 'completed',
      } as IActivity),
    ).toBe('completed');
  });
});

describe('getActivityRunDuration', () => {
  it('measures a run from its own timestamps', () => {
    expect(
      getActivityRunDuration({
        key: ActivityKey.VIDEO_GENERATED,
        value: JSON.stringify({
          completedAt: '2026-11-02T10:01:42.000Z',
          startedAt: '2026-11-02T10:00:00.000Z',
        }),
      } as IActivity),
    ).toBe('1m 42s');
  });

  it('is null when the row has no run', () => {
    expect(
      getActivityRunDuration({
        key: ActivityKey.POST_PUBLISHED,
        value: 'Published to instagram',
      } as IActivity),
    ).toBeNull();
  });
});

describe('activity time formatting', () => {
  it('reads the clock and day in UTC', () => {
    expect(formatActivityClock('2026-11-02T23:59:07.000Z')).toBe('23:59');
    expect(getActivityDayKey('2026-11-02T23:59:07.000Z')).toBe('2026-11-02');
    expect(formatActivityClock(undefined)).toBe('—');
    expect(getActivityDayKey(undefined)).toBe('unknown');
  });

  it('labels today, yesterday and older days', () => {
    const now = new Date('2026-11-02T12:00:00.000Z');

    expect(formatActivityDayHeading('2026-11-02', now)).toBe(
      'Today · Mon, Nov 2 · UTC',
    );
    expect(formatActivityDayHeading('2026-11-01', now)).toBe(
      'Yesterday · Sun, Nov 1 · UTC',
    );
    expect(formatActivityDayHeading('2026-10-30', now)).toBe(
      'Fri, Oct 30 · UTC',
    );
    expect(formatActivityDayHeading('unknown', now)).toBe('Unknown date');
  });
});

describe('humanizeActivityToken', () => {
  it.each([
    ['breakout-remix-offered', 'Breakout remix offered'],
    ['breakout-detection', 'Breakout detection'],
    ['workflow', 'Workflow'],
    ['BreakoutResponse', 'Breakout response'],
    ['needs_review', 'Needs review'],
  ])('reads %s as %s', (token, expected) => {
    expect(humanizeActivityToken(token)).toBe(expected);
  });

  it('has nothing to say for an empty token', () => {
    expect(humanizeActivityToken('')).toBeUndefined();
    expect(humanizeActivityToken(null)).toBeUndefined();
  });
});

describe('a post folded from its lifecycle activities', () => {
  const postRow = {
    entityId: 'post-1',
    entityModel: 'post',
    ingredient: { category: 'VIDEO', id: 'media-1' },
    key: ActivityKey.POST_LIFECYCLE_TRANSITION,
    postGroup: {
      eventIds: ['a', 'b'],
      postId: 'post-1',
      status: 'published',
      steps: [
        { at: '2026-11-26T08:45:03Z', from: 'scheduled', to: 'publishing' },
        { at: '2026-11-26T08:45:33Z', from: 'publishing', to: 'published' },
      ],
    },
    preview: {
      kind: 'post',
      platform: 'instagram',
      text: 'Cold brew season is here.\nThree new roasts.',
      url: 'https://instagram.com/p/1',
    },
    value: JSON.stringify({ from: 'publishing', to: 'published' }),
  } as unknown as IActivity;

  it('reads as the post, by the first line of its text', () => {
    expect(getActivityDescription(postRow)).toBe('Cold brew season is here.');
  });

  it('reads the post as plain text when its copy is stored as HTML', () => {
    const htmlRow = {
      ...postRow,
      preview: {
        ...postRow.preview,
        text: '<p>Synthetic test &amp; demo &lt;3.</p><p>Second paragraph</p>',
      },
    } as unknown as IActivity;

    expect(getActivityDescription(htmlRow)).toBe('Synthetic test & demo <3.');
  });

  it('shows the state the post is in now', () => {
    expect(getActivityStatus(postRow)).toBe('published');
  });

  it('names every state the post went through, in order', () => {
    expect(getPostTrail(postRow)).toBe('Scheduled → Publishing → Published');
    expect(getPostTrail({ key: 'alpha' } as IActivity)).toBeUndefined();
  });

  it('shows the kind of the first media of the post', () => {
    expect(getActivityResultType(postRow)).toBe(IngredientCategory.VIDEO);
  });

  it('links to the network only once the post is out', () => {
    expect(getPostGroupLink(postRow)).toEqual({
      platform: 'instagram',
      url: 'https://instagram.com/p/1',
    });
    expect(
      getPostGroupLink({
        ...postRow,
        postGroup: { ...postRow.postGroup, status: 'publishing' },
      } as IActivity),
    ).toBeUndefined();
  });
});
