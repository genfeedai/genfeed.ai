import {
  type IScheduledReleaseBatchPost,
  MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT,
} from '@genfeedai/contracts/interfaces';
import {
  approvedExclusions,
  currentReviewDigest,
  isScheduleReviewCall,
  readExcludedIndexes,
  reviewDigest,
  scheduleReviewDetails,
  scheduleReviewFor,
  withoutApprovedExclusions,
} from '@mcp/services/mcp-schedule-review.util';
import type { McpApprovalResource } from '@mcp/shared/interfaces/approval.interface';

const post = (
  extra: Partial<IScheduledReleaseBatchPost> = {},
): IScheduledReleaseBatchPost => ({
  accountHandle: '@brand',
  accountLabel: 'Brand',
  error: null,
  index: 0,
  isRemoved: false,
  media: [
    { assetId: 'a1', kind: 'image', order: 0, url: null },
    { assetId: 'a2', kind: 'image', order: 1, url: null },
  ],
  platform: 'instagram',
  releaseId: null,
  scheduledAt: '2026-12-20T10:00:00.000Z',
  text: 'Caption',
  timezone: 'Europe/Malta',
  title: 'Launch',
  ...extra,
});

describe('the scheduling review (#13003)', () => {
  describe('reviewDigest', () => {
    it('is the same for the same posts', () => {
      expect(reviewDigest([post()])).toBe(reviewDigest([post()]));
    });

    it('is the same when only the signed media link is renewed (#13296)', () => {
      const signed = (signature: string) =>
        post({
          media: [
            {
              assetId: 'a1',
              kind: 'image',
              order: 0,
              url: `https://cdn.genfeed.ai/1.png?Signature=${signature}`,
            },
          ],
        });

      expect(reviewDigest([signed('one')])).toBe(reviewDigest([signed('two')]));
    });

    it.each([
      ['the caption', { text: 'Edited caption' }],
      ['the time', { scheduledAt: '2026-12-21T10:00:00.000Z' }],
      ['the timezone', { timezone: 'UTC' }],
      ['the account', { accountHandle: '@other' }],
      [
        'the media order',
        {
          media: [
            { assetId: 'a2', kind: 'image', order: 0, url: null },
            { assetId: 'a1', kind: 'image', order: 1, url: null },
          ] satisfies IScheduledReleaseBatchPost['media'],
        },
      ],
      [
        'another channel',
        {
          channels: [
            {
              accountHandle: '@brand',
              accountLabel: 'Brand',
              platform: 'linkedin',
              scheduledAt: '2026-12-21T10:00:00.000Z',
              text: 'LinkedIn caption',
              timezone: 'UTC',
            },
          ],
        },
      ],
    ])('changes when %s changes', (_label, change) => {
      expect(reviewDigest([post(change)])).not.toBe(reviewDigest([post()]));
    });
  });

  describe('isScheduleReviewCall', () => {
    it('reviews a dated release', () => {
      expect(
        isScheduleReviewCall('create_scheduled_release', {
          release: {
            scheduledDate: '2026-12-20T10:00:00.000Z',
            targets: [{ platform: 'linkedin' }],
          },
        }),
      ).toBe(true);
    });

    it('does not review an undated draft or another tool', () => {
      expect(
        isScheduleReviewCall('create_scheduled_release', {
          release: { targets: [{ platform: 'linkedin' }] },
        }),
      ).toBe(false);
      expect(
        isScheduleReviewCall('control_scheduled_release', {
          action: 'publish-now',
        }),
      ).toBe(false);
    });
  });

  describe('approvedExclusions (#13003)', () => {
    const releases = [{ a: 1 }, { b: 2 }, { c: 3 }];

    it('reads the posts recorded with the approve', () => {
      expect(
        approvedExclusions({
          releases,
          [MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT]: [2],
        }),
      ).toEqual([2]);
    });

    it('reads nothing when the approve left no post out', () => {
      expect(approvedExclusions({ releases })).toBeUndefined();
    });

    it.each([
      ['a malformed record', 'all'],
      ['a post outside the batch', [5]],
      ['every post', [0, 1, 2]],
    ])('refuses %s, so nothing is scheduled', (_label, value) => {
      expect(() =>
        approvedExclusions({
          releases,
          [MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT]: value,
        }),
      ).toThrow();
    });

    it('runs the tool without the record', () => {
      expect(
        withoutApprovedExclusions({
          releases,
          [MCP_APPROVAL_EXCLUDED_INDEXES_ARGUMENT]: [2],
        }),
      ).toEqual({ releases });
    });
  });

  describe('readExcludedIndexes', () => {
    it('keeps every post when nothing is left out', () => {
      expect(readExcludedIndexes(undefined, 3)).toEqual([]);
    });

    it('sorts and dedupes the posts left out', () => {
      expect(readExcludedIndexes([2, 0, 2], 3)).toEqual([0, 2]);
    });

    it.each([
      ['a position outside the batch', [3]],
      ['a negative position', [-1]],
      ['a non-list', '1'],
      ['a fraction', [0.5]],
    ])('refuses %s', (_label, value) => {
      expect(() => readExcludedIndexes(value, 3)).toThrow(
        'excludedIndexes must list positions',
      );
    });

    it('refuses leaving every post out', () => {
      expect(() => readExcludedIndexes([0, 1, 2], 3)).toThrow(
        'Every post was left out',
      );
    });
  });

  it('lists every channel and setting of each release', () => {
    expect(
      scheduleReviewDetails([
        {
          targets: [
            {
              credentialId: 'credential-1',
              platform: 'instagram',
              scheduledDate: '2026-12-20T10:00:00.000Z',
              settings: { shareToFeed: true },
            },
            {
              credentialId: 'credential-2',
              platform: 'tiktok',
              privacy: 'public',
            },
          ],
        },
      ]),
    ).toEqual([
      {
        channels: ['instagram', 'tiktok'],
        index: 0,
        settings: ['instagram: shareToFeed: true', 'tiktok: privacy: public'],
      },
    ]);
  });

  it('never calls a waiting post scheduled, but names any other status', () => {
    const settingsFor = (status: string) =>
      scheduleReviewDetails([{ status, targets: [] }])[0]?.settings;

    expect(settingsFor('scheduled')).toEqual([]);
    expect(settingsFor('draft')).toEqual(['status: draft']);
  });

  it('spells out release settings and nested channel settings', () => {
    expect(
      scheduleReviewDetails([
        {
          attachments: [{ kind: 'link', url: 'https://genfeed.ai' }],
          baseContent: 'Shown as the post text',
          campaignId: 'campaign-1',
          recurrence: { days: ['mon', 'thu'], frequency: 'weekly' },
          scheduledDate: '2026-12-20T10:00:00.000Z',
          targets: [
            {
              credentialId: 'credential-1',
              platform: 'youtube',
              settings: { privacy: { status: 'unlisted' }, tags: ['a', 'b'] },
            },
          ],
          title: 'Shown as the post title',
        },
      ]),
    ).toEqual([
      {
        channels: ['youtube'],
        index: 0,
        settings: [
          'attachments[1].kind: link',
          'attachments[1].url: https://genfeed.ai',
          'campaignId: campaign-1',
          'recurrence.days: mon, thu',
          'recurrence.frequency: weekly',
          'youtube: privacy.status: unlisted',
          'youtube: tags: a, b',
        ],
      },
    ]);
  });

  describe('a preview that does not show every post', () => {
    const release = {
      scheduledDate: '2026-12-20T10:00:00.000Z',
      targets: [{ platform: 'instagram' }],
    };
    const approval: McpApprovalResource = {
      arguments: { releases: [release, release] },
      id: 'approval-1',
      status: 'PENDING',
      toolName: 'create_scheduled_release',
    };
    const logger = { warn: vi.fn() };
    const schedulerShowing = (posts: IScheduledReleaseBatchPost[]) => ({
      previewScheduledReleaseBatch: vi.fn().mockResolvedValue(posts),
    });

    it('offers a card with an Approve when every post is shown', async () => {
      const review = await scheduleReviewFor(
        schedulerShowing([post(), post({ index: 1 })]),
        approval,
        [],
        logger,
      );
      expect(review?.digest).toBe(reviewDigest([post(), post({ index: 1 })]));
    });

    it.each([
      ['drops a post', [post()]],
      ['repeats a post', [post(), post()]],
      ['shows them out of order', [post({ index: 1 }), post()]],
    ])('offers no Approve when it %s', async (_label, posts) => {
      await expect(
        scheduleReviewFor(schedulerShowing(posts), approval, [], logger),
      ).resolves.toBeUndefined();
      await expect(
        currentReviewDigest(schedulerShowing(posts), approval),
      ).rejects.toThrow('every post');
    });

    it('offers no Approve past the batch preview cap', async () => {
      const releases = Array.from({ length: 51 }, () => release);
      const posts = releases
        .slice(0, 50)
        .map((_release, index) => post({ index }));
      await expect(
        scheduleReviewFor(
          schedulerShowing(posts),
          { ...approval, arguments: { releases } },
          [],
          logger,
        ),
      ).resolves.toBeUndefined();
    });
  });
});
