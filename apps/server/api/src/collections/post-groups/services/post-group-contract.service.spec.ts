import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type {
  SchedulerPostAnalytics,
  SchedulerPostGroup,
  SchedulerPostTarget,
} from '@api/collections/post-groups/services/post-group.types';
import { PostGroupContractService } from '@api/collections/post-groups/services/post-group-contract.service';
import {
  CredentialPlatform,
  IngredientCategory,
  IngredientStatus,
  PostCategory,
  PostStatus,
  PostVisibility,
  ReleaseStatus,
  ReleaseTargetSource,
  TargetAnalyticsCapability,
  TargetAnalyticsCollectionState,
  TargetAnalyticsFreshness,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import { CHANNEL_VIDEO_GENERATION_SOURCE } from '@genfeedai/contracts/constants/channel-video.constant';
import { BadRequestException } from '@nestjs/common';

describe('PostGroupContractService', () => {
  const service = new PostGroupContractService();
  const now = new Date('2026-07-19T12:00:00.000Z');

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('toPostStatus', () => {
    it('maps every release status onto a valid legacy PostStatus member', () => {
      const legacyStatuses = Object.values(PostStatus) as string[];
      for (const status of Object.values(ReleaseStatus)) {
        expect(legacyStatuses).toContain(service.toPostStatus(status));
      }
    });

    it('keeps paused and cancelled targets out of the publish sweep vocabulary', () => {
      expect(service.toPostStatus(ReleaseStatus.PAUSED)).toBe(PostStatus.DRAFT);
      expect(service.toPostStatus(ReleaseStatus.CANCELLED)).toBe(
        PostStatus.DRAFT,
      );
      expect(service.toPostStatus(ReleaseStatus.PUBLISHING)).toBe(
        PostStatus.PROCESSING,
      );
      expect(service.toPostStatus(ReleaseStatus.PARTIALLY_PUBLISHED)).toBe(
        PostStatus.SCHEDULED,
      );
    });

    it('preserves already-valid non-release PostStatus values', () => {
      expect(service.toPostStatus(PostStatus.PRIVATE)).toBe(PostStatus.PRIVATE);
      expect(service.toPostStatus(PostStatus.UNLISTED)).toBe(
        PostStatus.UNLISTED,
      );
      expect(service.toPostStatus(PostStatus.PENDING)).toBe(
        PostStatus.PROCESSING,
      );
      expect(service.toPostStatus('not-a-real-status')).toBe(
        PostStatus.SCHEDULED,
      );
    });
  });

  it('parses the shared create contract and lets the header own idempotency', () => {
    const input = service.parseCreateInput(
      {
        baseContent: 'Launch note',
        idempotencyKey: 'body-key',
        targets: [
          {
            credentialId: 'credential-1',
            platform: CredentialPlatform.TWITTER,
          },
        ],
        timezone: 'UTC',
        title: 'Launch',
      },
      ' header-key ',
    );

    expect(input.idempotencyKey).toBe('header-key');
    expect(service.resolveCreateStatus(input)).toBe(ReleaseStatus.DRAFT);
  });

  it('maps durable rows into the canonical release contract', () => {
    const group = makeGroup();
    const target = makeTarget();

    expect(service.toReleaseGroup(group, [target])).toEqual(
      expect.objectContaining({
        attachments: [],
        firstTagColor: null,
        id: 'group-1',
        media: [{ assetId: 'asset-1', kind: 'image' }],
        status: ReleaseStatus.SCHEDULED,
        targetSummary: {
          scheduled: 1,
          total: 1,
        },
        targets: [
          expect.objectContaining({
            analytics: {
              collection: {
                capability: TargetAnalyticsCapability.SUPPORTED,
                error: null,
                freshness: TargetAnalyticsFreshness.UNAVAILABLE,
                lastCollectedAt: null,
                requestedAt: null,
                state: TargetAnalyticsCollectionState.UNAVAILABLE,
              },
              snapshot: null,
              state: 'unavailable',
            },
            credentialId: 'credential-1',
            executionState: TargetExecutionState.SCHEDULED,
            id: 'target-1',
            releaseId: 'group-1',
            settings: { replyPolicy: 'everyone' },
          }),
        ],
      }),
    );
  });

  describe('YouTube is available only in the Genfeed app', () => {
    const mixedTargets = (): SchedulerPostTarget[] => [
      makeTarget({ id: 'target-x', platform: CredentialPlatform.TWITTER }),
      makeTarget({
        id: 'target-yt',
        order: 1,
        platform: CredentialPlatform.YOUTUBE,
      }),
    ];

    it.each(OUTSIDE_CALLERS)(
      'leaves YouTube targets out of a mixed release for %s',
      (_name, context) => {
        const release = runWithActionOrigin(context, () =>
          service.toReleaseGroup(makeGroup(), mixedTargets()),
        );

        expect(release.targets?.map((target) => target.id)).toEqual([
          'target-x',
        ]);
        expect(release.targetSummary).toMatchObject({ total: 1 });
      },
    );

    it.each(OUTSIDE_CALLERS)(
      'refuses a release that only targets YouTube for %s',
      (_name, context) => {
        expect(() =>
          runWithActionOrigin(context, () =>
            service.toReleaseGroup(makeGroup(), [
              makeTarget({ platform: CredentialPlatform.YOUTUBE }),
            ]),
          ),
        ).toThrow(YoutubeAppOnlyException);
      },
    );

    it.each(IN_APP_CALLERS)(
      'keeps every target, YouTube included, for %s',
      (_name, context) => {
        const release = runWithActionOrigin(context, () =>
          service.toReleaseGroup(makeGroup(), mixedTargets()),
        );

        expect(release.targets?.map((target) => target.id)).toEqual([
          'target-x',
          'target-yt',
        ]);
        expect(release.targetSummary).toMatchObject({ total: 2 });
      },
    );
  });

  it('flags only the scheduled target whose channel video is still converting', () => {
    const makeScheduled = (id: string, status: IngredientStatus) =>
      makeTarget({
        id,
        ingredientLinks: [
          {
            ingredient: {
              generationSource: CHANNEL_VIDEO_GENERATION_SOURCE,
              status,
            },
          },
        ],
        targetExecutionState: TargetExecutionState.SCHEDULED,
      });

    const release = service.toReleaseGroup(makeGroup(), [
      makeScheduled('converting', IngredientStatus.PROCESSING),
      makeScheduled('ready', IngredientStatus.GENERATED),
    ]);

    expect(
      (release.targets ?? []).map((t) => [t.id, t.isConvertingVideo]),
    ).toEqual([
      ['converting', true],
      ['ready', false],
    ]);
  });

  it('says when a target was found gone from its network', () => {
    const release = service.toReleaseGroup(makeGroup(), [
      makeTarget({
        id: 'gone',
        removedFromPlatformAt: new Date('2026-12-24T12:00:00.000Z'),
      }),
      makeTarget({ id: 'live', removedFromPlatformAt: null }),
    ]);

    expect(
      (release.targets ?? []).map((t) => [t.id, t.removedFromPlatformAt]),
    ).toEqual([
      ['gone', '2026-12-24T12:00:00.000Z'],
      ['live', null],
    ]);
  });

  it('flags a published TikTok Inbox receipt on its target and rolls the release up as a draft', () => {
    const inboxReceipt = makeTarget({
      externalId: 'v_inbox_url~receipt',
      id: 'inbox',
      platform: CredentialPlatform.TIKTOK,
      targetExecutionState: TargetExecutionState.PUBLISHED,
    });
    const livePost = makeTarget({
      externalId: '7300000000000000000',
      id: 'live',
      platform: CredentialPlatform.TIKTOK,
      publicationDate: new Date('2026-07-19T09:00:00.000Z'),
      publishedAt: new Date('2026-07-19T09:00:00.000Z'),
      targetExecutionState: TargetExecutionState.PUBLISHED,
      url: 'https://www.tiktok.com/@brand/video/7300000000000000000',
    });

    const inboxOnly = service.toReleaseGroup(makeGroup(), [inboxReceipt]);
    const mixed = service.toReleaseGroup(makeGroup(), [inboxReceipt, livePost]);

    expect(inboxOnly.status).toBe(ReleaseStatus.DRAFT);
    expect(
      (inboxOnly.targets ?? []).map((t) => [t.id, t.isProviderDraft]),
    ).toEqual([['inbox', true]]);
    // The stored target state is untouched; only the roll-up reads it as draft.
    expect(inboxOnly.targets?.[0]?.executionState).toBe(
      TargetExecutionState.PUBLISHED,
    );
    expect(mixed.status).toBe(ReleaseStatus.PARTIALLY_PUBLISHED);
    expect((mixed.targets ?? []).map((t) => [t.id, t.isProviderDraft])).toEqual(
      [
        ['inbox', true],
        ['live', false],
      ],
    );
  });

  it('reads a release that only left a DEV draft as a draft with no publish time', () => {
    const stampedAt = new Date('2026-12-05T09:35:00.000Z');
    const devDraft = makeTarget({
      externalId: '4821',
      id: 'dev',
      platform: CredentialPlatform.DEV_TO,
      targetExecutionState: TargetExecutionState.PUBLISHED,
      url: 'https://dev.to/brand/a-title-temp-slug-123',
    });
    const devLive = makeTarget({
      ...devDraft,
      publicationDate: stampedAt,
      publishedAt: stampedAt,
      url: 'https://dev.to/brand/a-title-1abc',
    });
    // An earlier roll-up stored the release as published.
    const group = makeGroup({
      publishedAt: stampedAt,
      status: ReleaseStatus.PUBLISHED,
    });

    const held = service.toReleaseGroup(group, [devDraft]);
    expect(held).toMatchObject({
      publishedAt: null,
      status: ReleaseStatus.DRAFT,
      targetSummary: { draft: 1, total: 1 },
    });
    expect(held.targetSummary).not.toHaveProperty('published');
    expect(held.targets?.[0]).toMatchObject({
      isProviderDraft: true,
      publishedAt: null,
      url: 'https://dev.to/brand/a-title-temp-slug-123',
    });

    expect(service.toReleaseGroup(group, [devLive])).toMatchObject({
      publishedAt: stampedAt.toISOString(),
      status: ReleaseStatus.PUBLISHED,
      targetSummary: { published: 1, total: 1 },
    });
  });

  it('projects the first tag color from the first target post', () => {
    const release = service.toReleaseGroup(makeGroup(), [
      makeTarget({
        tags: [
          {
            backgroundColor: '#ef4444',
            id: 'tag-launch',
            isDeleted: false,
            label: 'Launch',
            textColor: '#ffffff',
          },
          {
            backgroundColor: '#22c55e',
            id: 'tag-evergreen',
            isDeleted: false,
            label: 'Evergreen',
            textColor: '#ffffff',
          },
        ],
      }),
      makeTarget({
        id: 'target-2',
        tags: [
          {
            backgroundColor: '#3b82f6',
            id: 'tag-other',
            isDeleted: false,
            label: 'Other',
            textColor: '#ffffff',
          },
        ],
      }),
    ]);

    expect(release.firstTagColor).toBe('#ef4444');
  });

  it('leaves firstTagColor empty when the first target is untagged', () => {
    const release = service.toReleaseGroup(makeGroup(), [
      makeTarget(),
      makeTarget({
        id: 'target-2',
        tags: [
          {
            backgroundColor: '#ef4444',
            id: 'tag-launch',
            isDeleted: false,
            label: 'Launch',
            textColor: '#ffffff',
          },
        ],
      }),
    ]);

    expect(release.firstTagColor).toBeNull();
  });

  it('projects release status from targets instead of the persisted group value', () => {
    const release = service.toReleaseGroup(
      makeGroup({ status: ReleaseStatus.PUBLISHED }),
      [
        makeTarget({
          targetExecutionState: TargetExecutionState.FAILED,
        }),
      ],
    );

    expect(release.status).toBe(ReleaseStatus.FAILED);
  });

  it('maps only an exact target analytics snapshot into the release contract', () => {
    const group = makeGroup();
    const target = makeTarget();
    const analytics = makeAnalytics();

    const release = service.toReleaseGroup(
      group,
      [target],
      new Map([[target.id, analytics]]),
    );

    expect(release.targets?.[0]?.analytics).toEqual({
      collection: {
        capability: TargetAnalyticsCapability.SUPPORTED,
        error: null,
        freshness: TargetAnalyticsFreshness.FRESH,
        lastCollectedAt: '2026-07-21T12:30:00.000Z',
        requestedAt: null,
        state: TargetAnalyticsCollectionState.READY,
      },
      snapshot: {
        comments: 8,
        engagementRate: 0.14,
        impressions: 4200,
        likes: 55,
        saves: 3,
        shares: 5,
        snapshotDate: '2026-07-21T00:00:00.000Z',
        updatedAt: '2026-07-21T12:30:00.000Z',
        views: 1000,
      },
      state: 'ready',
    });
    expect(release.analyticsComparison).toEqual(
      expect.objectContaining({
        metricDefinitions: [
          'views',
          'likes',
          'comments',
          'shares',
          'saves',
          'engagementRate',
        ],
        releaseId: 'group-1',
        state: 'ready',
        targets: [
          expect.objectContaining({
            metrics: expect.objectContaining({ views: 1000 }),
            snapshotIdentity: {
              snapshotDate: '2026-07-21T00:00:00.000Z',
              updatedAt: '2026-07-21T12:30:00.000Z',
            },
            targetId: 'target-1',
          }),
        ],
      }),
    );
  });

  it.each([
    ['organization', { organizationId: 'org-2' }],
    ['brand', { brandId: 'brand-2' }],
    ['platform', { platform: CredentialPlatform.LINKEDIN }],
    ['target', { postId: 'target-2' }],
  ])(
    'rejects an analytics row from a different %s scope',
    (_scope, overrides) => {
      const group = makeGroup();
      const target = makeTarget();
      const analytics = makeAnalytics(overrides);

      const release = service.toReleaseGroup(
        group,
        [target],
        new Map([[target.id, analytics]]),
      );

      expect(release.targets?.[0]?.analytics).toEqual({
        collection: {
          capability: TargetAnalyticsCapability.SUPPORTED,
          error: null,
          freshness: TargetAnalyticsFreshness.UNAVAILABLE,
          lastCollectedAt: null,
          requestedAt: null,
          state: TargetAnalyticsCollectionState.UNAVAILABLE,
        },
        snapshot: null,
        state: 'unavailable',
      });
    },
  );

  it('preserves the last-good snapshot while surfacing a retryable failure', () => {
    vi.setSystemTime(new Date('2026-07-21T14:00:00.000Z'));
    const group = makeGroup();
    const target = makeTarget({
      analyticsCollectedAt: new Date('2026-07-21T12:30:00.000Z'),
      analyticsCollectionError: {
        code: 'analytics.rate_limited',
        failedAt: '2026-07-21T13:45:00.000Z',
        isRetryable: true,
        message: 'Twitter analytics is temporarily rate limited.',
      },
      analyticsCollectionRequestedAt: new Date('2026-07-21T13:40:00.000Z'),
      analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
    });

    const release = service.toReleaseGroup(
      group,
      [target],
      new Map([[target.id, makeAnalytics()]]),
    );

    expect(release.targets?.[0]?.analytics).toEqual(
      expect.objectContaining({
        collection: {
          capability: TargetAnalyticsCapability.SUPPORTED,
          error: {
            code: 'analytics.rate_limited',
            failedAt: '2026-07-21T13:45:00.000Z',
            isRetryable: true,
            message: 'Twitter analytics is temporarily rate limited.',
          },
          freshness: TargetAnalyticsFreshness.STALE,
          lastCollectedAt: '2026-07-21T12:30:00.000Z',
          requestedAt: '2026-07-21T13:40:00.000Z',
          state: TargetAnalyticsCollectionState.FAILED,
        },
        state: 'ready',
      }),
    );
  });

  describe('calendar placement (scheduledAt)', () => {
    const staleGroup = () =>
      makeGroup({ scheduledAt: new Date('2026-07-22T12:00:00.000Z') });

    it('places a queued release at its target schedule after a target was rescheduled alone', () => {
      const release = service.toReleaseGroup(staleGroup(), [
        makeTarget({ scheduledDate: new Date('2026-07-25T12:00:00.000Z') }),
      ]);

      expect(release.scheduledAt).toBe('2026-07-25T12:00:00.000Z');
    });

    it('places a queued release at its earliest active target and ignores cancelled and skipped ones', () => {
      const release = service.toReleaseGroup(staleGroup(), [
        makeTarget({
          id: 'target-cancelled',
          scheduledDate: new Date('2026-07-21T09:00:00.000Z'),
          targetExecutionState: TargetExecutionState.CANCELLED,
        }),
        makeTarget({
          id: 'target-skipped',
          scheduledDate: new Date('2026-07-21T10:00:00.000Z'),
          targetExecutionState: TargetExecutionState.SKIPPED,
        }),
        makeTarget({
          id: 'target-later',
          scheduledDate: new Date('2026-07-26T12:00:00.000Z'),
        }),
        makeTarget({
          id: 'target-earlier',
          scheduledDate: new Date('2026-07-24T12:00:00.000Z'),
        }),
      ]);

      expect(release.scheduledAt).toBe('2026-07-24T12:00:00.000Z');
    });

    it('does not use the group default when the post has no schedule', () => {
      const release = service.toReleaseGroup(staleGroup(), [
        makeTarget({
          scheduledDate: null,
          targetExecutionState: TargetExecutionState.DRAFT,
        }),
      ]);

      expect(release.scheduledAt).toBeNull();
    });

    it('places a live release at its channel schedule', () => {
      const release = service.toReleaseGroup(staleGroup(), [
        makeTarget({
          publishedAt: new Date('2026-07-19T11:00:00.000Z'),
          scheduledDate: new Date('2026-07-19T10:00:00.000Z'),
          targetExecutionState: TargetExecutionState.PUBLISHED,
        }),
      ]);

      expect(release.scheduledAt).toBe('2026-07-19T10:00:00.000Z');
    });

    it('places a post published ahead of its slot at its publish time', () => {
      const slot = new Date('2026-07-22T12:00:00.000Z');
      const live = new Date('2026-07-19T11:00:00.000Z');
      const release = service.toReleaseGroup(
        makeGroup({ publishedAt: live, scheduledAt: slot }),
        [
          makeTarget({
            publishedAt: live,
            scheduledDate: slot,
            targetExecutionState: TargetExecutionState.PUBLISHED,
          }),
        ],
      );

      expect(release.scheduledAt).toBe(live.toISOString());
      expect(release.targets?.[0]?.scheduledAt).toBe(live.toISOString());
    });

    it('uses the post schedule even when a separate group placement is later and overdue', () => {
      const release = service.toReleaseGroup(
        makeGroup({ scheduledAt: new Date('2026-07-19T08:00:00.000Z') }),
        [makeTarget({ scheduledDate: new Date('2026-07-18T08:00:00.000Z') })],
      );

      expect(release.scheduledAt).toBe('2026-07-18T08:00:00.000Z');
    });

    it('follows repeated post schedule updates without changing the group time', () => {
      const group = staleGroup();
      for (const scheduledAt of [
        '2026-07-19T12:50:00.000Z',
        '2026-07-18T08:15:00.000Z',
        '2026-07-25T18:35:00.000Z',
      ]) {
        const release = service.toReleaseGroup(group, [
          makeTarget({ scheduledDate: new Date(scheduledAt) }),
        ]);
        expect(release.scheduledAt).toBe(scheduledAt);
        expect(release.scheduledAt).toBe(release.targets?.[0]?.scheduledAt);
      }
    });

    it('removes the calendar time when the post is unscheduled', () => {
      const release = service.toReleaseGroup(staleGroup(), [
        makeTarget({ scheduledDate: null }),
      ]);
      expect(release.scheduledAt).toBeNull();
    });

    it('matches the channel time when rescheduling leaves the old group slot in the past', () => {
      const release = service.toReleaseGroup(
        makeGroup({ scheduledAt: new Date('2026-07-19T08:00:00.000Z') }),
        [makeTarget({ scheduledDate: new Date('2026-07-19T12:50:00.000Z') })],
      );

      expect(release.scheduledAt).toBe('2026-07-19T12:50:00.000Z');
      expect(release.scheduledAt).toBe(release.targets?.[0]?.scheduledAt);
    });
  });

  it('reports provider capability gaps without collection errors', () => {
    const group = makeGroup();
    const target = makeTarget({
      platform: CredentialPlatform.DISCORD,
    });

    const release = service.toReleaseGroup(group, [target]);

    expect(release.targets?.[0]?.analytics.collection).toEqual({
      capability: TargetAnalyticsCapability.UNSUPPORTED,
      error: null,
      freshness: TargetAnalyticsFreshness.UNAVAILABLE,
      lastCollectedAt: null,
      requestedAt: null,
      state: TargetAnalyticsCollectionState.UNAVAILABLE,
    });
  });

  it('preserves validation and strict schedule error categories', () => {
    expect(() => service.parseFutureScheduleDate('not-a-date')).toThrow(
      BadRequestException,
    );
    expect(() =>
      service.parseFutureScheduleDate('2026-07-19T11:59:58.000Z'),
    ).toThrow('must be now or in the future');
    expect(
      service.parseFutureScheduleDate(new Date().toISOString()).getTime(),
    ).toBeGreaterThan(Date.now() - 2000);
    expect(() => service.parseCredentialPlatform('unsupported')).toThrow(
      'not supported',
    );
  });

  it('parses historical schedule timestamps while still requiring ISO-8601', () => {
    expect(
      service.parseScheduleDate('2026-07-01T09:00:00.000Z').toISOString(),
    ).toBe('2026-07-01T09:00:00.000Z');
    expect(() => service.parseScheduleDate('Tuesday')).toThrow(
      BadRequestException,
    );
  });

  it('clones a live release into a scheduled create payload without recurrence', () => {
    const input = service.buildRepublishCreateInput(
      makeGroup({
        recurrence: { frequency: 'weekly', interval: 1 },
        status: ReleaseStatus.PUBLISHED,
      }),
      [
        makeTarget({
          description: 'X-specific caption',
          targetExecutionState: TargetExecutionState.PUBLISHED,
        }),
        makeTarget({
          credentialId: 'credential-2',
          id: 'target-2',
          targetExecutionState: TargetExecutionState.CANCELLED,
        }),
      ],
      '2026-07-21T09:00:00.000Z',
    );

    expect(input).toEqual(
      expect.objectContaining({
        baseContent: 'Launch note',
        brandId: 'brand-1',
        scheduledDate: '2026-07-21T09:00:00.000Z',
        status: ReleaseStatus.SCHEDULED,
        title: 'Launch',
      }),
    );
    expect(input.recurrence).toBeUndefined();
    expect(input.targets).toEqual([
      expect.objectContaining({
        caption: 'X-specific caption',
        credentialId: 'credential-1',
        platform: CredentialPlatform.TWITTER,
        scheduledDate: '2026-07-21T09:00:00.000Z',
      }),
    ]);
  });

  it.each([
    {
      expected: ReleaseTargetSource.MANUAL,
      name: 'a target with no provenance',
      overrides: {},
    },
    {
      expected: ReleaseTargetSource.AGENT,
      name: 'a target carrying only agent provenance',
      overrides: { agentThreadId: 'thread-1' },
    },
    {
      expected: ReleaseTargetSource.AGENT,
      name: 'a target whose only provenance is a context source',
      overrides: { agentContextSource: 'brand-voice' },
    },
    {
      expected: ReleaseTargetSource.WORKFLOW,
      name: 'a target executed by a workflow despite agent provenance',
      overrides: {
        agentThreadId: 'thread-1',
        workflowExecutionId: 'execution-1',
      },
    },
  ])('derives $expected for $name', ({ expected, overrides }) => {
    const release = service.toReleaseGroup(makeGroup(), [
      makeTarget(overrides),
    ]);

    expect(release.targets?.[0]?.source).toBe(expected);
  });

  it('matches only the provenance fields supplied by the caller', () => {
    const target = makeTarget({
      agentContextSource: 'explicit',
      agentContextVersion: 4,
      agentThreadId: 'thread-1',
    });

    expect(
      service.matchesScheduleProvenance(target, {
        agentContextSource: 'explicit',
        agentThreadId: 'thread-1',
      }),
    ).toBe(true);
    expect(
      service.matchesScheduleProvenance(target, {
        agentContextVersion: 3,
      }),
    ).toBe(false);
  });

  it('uses a per-target caption override for channel validation', () => {
    const shared = service.validateTarget(
      { baseContent: 'x'.repeat(25_001), media: [] },
      {
        credentialId: 'credential-twitter',
        platform: CredentialPlatform.TWITTER,
        visibility: PostVisibility.PUBLIC,
      },
      'publish_now',
    );
    const overridden = service.validateTarget(
      { baseContent: 'x'.repeat(25_001), media: [] },
      {
        caption: 'Short X caption',
        credentialId: 'credential-twitter',
        platform: CredentialPlatform.TWITTER,
        visibility: PostVisibility.PUBLIC,
      },
      'publish_now',
    );

    expect(shared.valid).toBe(false);
    expect(shared.errors.some((issue) => issue.field === 'caption')).toBe(true);
    expect(overridden.valid).toBe(true);
    expect(service.readTargetCaption(undefined, 'Shared caption')).toBe(
      'Shared caption',
    );
    expect(service.readTargetCaption('  X override  ', 'Shared caption')).toBe(
      'X override',
    );
  });

  describe('validateTargetUpdate (#5193)', () => {
    it('validates the target video added after creating a media-less release', () => {
      const validation = service.validateTargetUpdate(
        makeGroup({ media: [] }),
        makeTarget({
          category: PostCategory.VIDEO,
          ingredients: [{ id: 'video-1', category: IngredientCategory.VIDEO }],
          platform: CredentialPlatform.YOUTUBE,
          targetSettings: { privacyStatus: 'private' },
        }),
        { visibility: PostVisibility.PRIVATE },
      );
      expect(validation?.valid).toBe(true);
    });

    it('does not reuse release media after the target media was removed', () => {
      expect(() =>
        service.validateTargetUpdate(
          makeGroup({ media: [{ assetId: 'video-1', kind: 'video' }] }),
          makeTarget({
            category: PostCategory.VIDEO,
            ingredients: [],
            platform: CredentialPlatform.YOUTUBE,
          }),
          { visibility: PostVisibility.PRIVATE },
        ),
      ).toThrow();
    });
    it('does not re-run the channel contract when neither settings nor visibility change', () => {
      const validation = service.validateTargetUpdate(
        makeGroup(),
        makeTarget(),
        { order: 2 },
      );

      expect(validation).toBeUndefined();
    });

    it('validates against the release real media instead of treating every target as media-less', () => {
      // The old check never loaded media/caption at all, so it validated
      // settings/visibility in isolation with an implicit empty media array
      // — which would have wrongly failed a YouTube target that actually has
      // valid video media, exactly like this one.
      const group = makeGroup({
        media: [{ assetId: 'asset-1', kind: 'video' }],
      });
      const target = makeTarget({
        platform: CredentialPlatform.YOUTUBE,
        targetSettings: { privacyStatus: 'private' },
      });

      const validation = service.validateTargetUpdate(group, target, {
        visibility: PostVisibility.PUBLIC,
      });

      expect(validation?.valid).toBe(true);
    });

    it('rejects a settings update when the release has no media a video-only channel accepts', () => {
      const group = makeGroup({ media: [] });
      const target = makeTarget({ platform: CredentialPlatform.YOUTUBE });

      expect(() =>
        service.validateTargetUpdate(group, target, {
          settings: { privacyStatus: 'public' },
        }),
      ).toThrow(BadRequestException);
    });

    it('uses the target caption override over the release base content', () => {
      const group = makeGroup({ baseContent: 'x'.repeat(300) });
      const target = makeTarget({
        description: 'Short X caption',
        platform: CredentialPlatform.TWITTER,
      });

      const validation = service.validateTargetUpdate(group, target, {
        visibility: PostVisibility.PUBLIC,
      });

      expect(validation?.valid).toBe(true);
    });

    it('does not throw an invalid settings update when the target is reverting to draft', () => {
      const group = makeGroup({ media: [] });
      const target = makeTarget({ platform: CredentialPlatform.YOUTUBE });

      expect(() =>
        service.validateTargetUpdate(group, target, {
          executionState: TargetExecutionState.DRAFT,
          settings: { privacyStatus: 'public' },
        }),
      ).not.toThrow();
    });
  });
});

function makeGroup(
  overrides: Partial<SchedulerPostGroup> = {},
): SchedulerPostGroup {
  return {
    attachments: [],
    baseContent: 'Launch note',
    brandId: 'brand-1',
    campaignId: null,
    createdAt: new Date('2026-07-19T10:00:00.000Z'),
    id: 'group-1',
    idempotencyKey: 'request-1',
    isDeleted: false,
    media: [{ assetId: 'asset-1', kind: 'image' }],
    organizationId: 'org-1',
    ownerId: 'user-1',
    postingSetId: null,
    publishedAt: null,
    rssFeedItemId: null,
    rssSourceId: null,
    recurrence: null,
    scheduledAt: new Date('2026-07-20T10:00:00.000Z'),
    status: ReleaseStatus.SCHEDULED,
    statusTransitions: [],
    timezone: 'UTC',
    title: 'Launch',
    updatedAt: new Date('2026-07-19T10:00:00.000Z'),
    ...overrides,
  };
}

function makeTarget(
  overrides: Partial<SchedulerPostTarget> = {},
): SchedulerPostTarget {
  return {
    agentContextSource: null,
    agentContextVersion: null,
    agentStrategyId: null,
    agentThreadId: null,
    analyticsCollectedAt: null,
    analyticsCollectionAttemptKey: null,
    analyticsCollectionError: null,
    analyticsCollectionRequestedAt: null,
    analyticsCollectionState: TargetAnalyticsCollectionState.UNAVAILABLE,
    brandId: 'brand-1',
    campaignId: null,
    createdAt: new Date('2026-07-19T10:00:00.000Z'),
    credentialId: 'credential-1',
    externalId: null,
    externalShortcode: null,
    groupId: 'group-1',
    id: 'target-1',
    isDeleted: false,
    lastAttemptAt: null,
    order: 0,
    platform: CredentialPlatform.TWITTER,
    publicationDate: null,
    publishedAt: null,
    publishApprovalId: null,
    analyticsFailureCount: 0,
    removedFromPlatformAt: null,
    retryCount: 0,
    scheduledDate: new Date('2026-07-20T10:00:00.000Z'),
    status: PostStatus.SCHEDULED,
    targetAttachments: [],
    targetError: null,
    targetExecutionState: TargetExecutionState.SCHEDULED,
    targetIdempotencyKey: 'target-request-1',
    targetReadiness: null,
    targetSettings: { replyPolicy: 'everyone' },
    targetValidationIssues: [],
    targetValidationState: TargetValidationState.VALID,
    timezone: 'UTC',
    updatedAt: new Date('2026-07-19T10:00:00.000Z'),
    url: null,
    visibility: PostVisibility.PUBLIC,
    workflowExecutionId: null,
    ...overrides,
  };
}

function makeAnalytics(
  overrides: Partial<SchedulerPostAnalytics> = {},
): SchedulerPostAnalytics {
  return {
    brandId: 'brand-1',
    date: new Date('2026-07-21T00:00:00.000Z'),
    engagementRate: 0.14,
    id: 'analytics-1',
    impressions: 4200,
    organizationId: 'org-1',
    platform: CredentialPlatform.TWITTER,
    postId: 'target-1',
    totalComments: 8,
    totalLikes: 55,
    totalSaves: 3,
    totalShares: 5,
    totalViews: 1000,
    updatedAt: new Date('2026-07-21T12:30:00.000Z'),
    ...overrides,
  };
}
