import { TrendNotificationWorkflowService } from '@api/collections/workflows/services/trend-notification-workflow.service';
import { describe, expect, it, vi } from 'vitest';

type DigestItem = Record<string, unknown>;

function readTrends(result: Record<string, unknown>): DigestItem[] {
  return result.trends as DigestItem[];
}

const RUN = { executionId: 'run-1', organizationId: 'org-1' };

const OWNER_WINDOW = 'workflow-trend-summary:org-1:daily:owner-1:';

const READ_STATE = {
  minViralScore: 80,
  organizationId: 'org-1',
  status: 'prepared',
};

const RENDER_STATE = {
  ...READ_STATE,
  cadence: 'daily',
};

/** A state that names its own organization, recipients and message. */
const OTHER_STATE = {
  cadence: 'daily',
  channels: { email: true, inApp: true, telegram: true },
  emailAddress: 'someone@example.org',
  markerKey: 'other-window',
  organizationId: 'org-2',
  ownerUserId: 'user-2',
  status: 'rendered',
  summaryHtml: '<p>other message</p>',
  summaryMessage: 'other message',
  telegramChatId: 'chat-2',
};

const clip = (topic: string, viralScore = 90) => ({
  platform: 'tiktok',
  topic,
  type: 'video',
  viralScore,
});

/** What the three read nodes hand to the render node. */
const renderInput = (
  trends: DigestItem[],
  videos: Record<string, unknown> = { brandLabel: 'Genfeed' },
) => ({
  hashtags: { trends: [] },
  sounds: { trends: [] },
  state: RENDER_STATE,
  videos: { ...videos, trends },
});

describe('TrendNotificationWorkflowService atomic actions', () => {
  function buildService() {
    const trends = {
      generateDigestAngles: vi.fn().mockResolvedValue(new Map()),
      getBrandDigestSources: vi.fn().mockResolvedValue({
        brand: { description: 'AI video for ads', label: 'Genfeed' },
        topics: [],
        videos: [{ platform: 'tiktok', title: 'Signal', viralScore: 90 }],
      }),
    };
    const stored = new Map<string, unknown>();
    const cache = {
      acquireLock: vi.fn().mockResolvedValue(true),
      generateKey: vi.fn((...parts: string[]) => parts.join(':')),
      get: vi.fn((key: string) => Promise.resolve(stored.get(key) ?? null)),
      set: vi.fn((key: string, value: unknown) => {
        stored.set(key, value);
        return Promise.resolve(true);
      }),
    };
    const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
    const prisma = {
      member: { findFirst: vi.fn().mockResolvedValue({ id: 'member-1' }) },
      organization: {
        findFirst: vi.fn().mockResolvedValue({ userId: 'owner-1' }),
      },
      organizationSetting: { findUnique: vi.fn().mockResolvedValue(null) },
      setting: {
        findFirst: vi.fn().mockResolvedValue({
          isTrendNotificationsEmail: true,
          isTrendNotificationsInApp: true,
          isTrendNotificationsTelegram: true,
          trendNotificationsEmailAddress: 'owner@example.com',
          trendNotificationsMinViralScore: 80,
          trendNotificationsTelegramChatId: 'chat-1',
        }),
      },
    };
    /** Everything that left the service, in the order it left. */
    const sent: Array<Record<string, unknown>> = [];
    const activityRecorder = {
      dispatch: vi.fn((event: Record<string, unknown>) => {
        sent.push(event);
        return Promise.resolve();
      }),
      record: vi.fn((event: Record<string, unknown>) => {
        sent.push(event);
        return Promise.resolve();
      }),
    };
    return {
      cache,
      logger,
      prisma,
      sent,
      service: new TrendNotificationWorkflowService(
        prisma as never,
        trends as never,
        cache as never,
        activityRecorder as never,
        logger as never,
        { get: vi.fn().mockReturnValue('https://app.genfeed.ai') } as never,
      ),
      trends,
    };
  }

  it("reads the videos and topics of the organization's brand niche", async () => {
    const { service, trends } = buildService();
    trends.getBrandDigestSources.mockResolvedValue({
      brand: { description: 'AI video for ads', label: 'Genfeed' },
      topics: [
        { platform: 'twitter', topic: 'AI ad tools', viralityScore: 95 },
        { platform: 'twitter', topic: 'Weak topic', viralityScore: 40 },
      ],
      videos: [{ platform: 'tiktok', title: 'Signal', viralScore: 90 }],
    });

    const result = await service.readTrendSummaryVideos('org-1', {
      state: READ_STATE,
    });

    expect(trends.getBrandDigestSources).toHaveBeenCalledWith('org-1', {
      minViralScore: 80,
    });
    expect(result).toMatchObject({
      brandDescription: 'AI video for ads',
      brandLabel: 'Genfeed',
    });
    expect(readTrends(result).map((item) => item.topic)).toEqual([
      'AI ad tools',
      'Signal',
    ]);
  });

  it('reads nothing when the summary was skipped earlier', async () => {
    const { service, trends } = buildService();

    const result = await service.readTrendSummaryVideos('org-1', {
      state: { ...READ_STATE, status: 'skipped' },
    });

    expect(result).toEqual({ trends: [] });
    expect(trends.getBrandDigestSources).not.toHaveBeenCalled();
  });

  it('sends nothing for a brand without a niche and keeps its delivery window', async () => {
    const { cache, service, trends } = buildService();
    trends.getBrandDigestSources.mockResolvedValue(null);

    const videos = await service.readTrendSummaryVideos('org-1', {
      state: READ_STATE,
    });
    const result = await service.renderTrendSummaryNotifications(RUN, {
      hashtags: service.readNothingToPostAbout(),
      sounds: service.readNothingToPostAbout(),
      state: RENDER_STATE,
      videos,
    });

    expect(result).toMatchObject({
      reason: 'brand_niche_missing',
      status: 'skipped',
    });
    expect(result.summaryMessage).toBeUndefined();
    expect(cache.acquireLock).not.toHaveBeenCalled();
  });

  it('acquires the delivery-window marker only after source results exist', async () => {
    const { cache, service } = buildService();

    const empty = await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([]),
    );
    expect(empty).toMatchObject({ reason: 'no_trends', status: 'skipped' });
    expect(cache.acquireLock).not.toHaveBeenCalled();

    const result = await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')]),
    );
    expect(cache.acquireLock).toHaveBeenCalledWith(
      expect.stringContaining(OWNER_WINDOW),
      93_600,
    );
    expect(result.status).toBe('rendered');
  });

  it('writes an angle and a post idea for the brand into the message and the email', async () => {
    const { service, trends } = buildService();
    trends.generateDigestAngles.mockResolvedValue(
      new Map([
        [
          0,
          {
            angle: 'Your buyers compare AI and studio output.',
            caption: 'Left: two days. Right: four minutes.',
            format: 'Video',
            hook: 'We made the same ad twice.',
          },
        ],
      ]),
    );

    const result = await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')], {
        brandDescription: 'AI video for ads',
        brandLabel: 'Genfeed',
      }),
    );

    expect(trends.generateDigestAngles).toHaveBeenCalledWith([clip('Signal')], {
      description: 'AI video for ads',
      label: 'Genfeed',
    });
    for (const body of [result.summaryMessage, result.summaryHtml]) {
      expect(body).toContain('moving in the Genfeed niche');
      expect(body).toContain('Your buyers compare AI and studio output.');
      expect(body).toContain('We made the same ad twice.');
    }
  });

  it('still sends the topics when no angle could be written', async () => {
    const { service } = buildService();

    const result = await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')]),
    );

    expect(result.status).toBe('rendered');
    expect(result.summaryMessage).toContain('Signal');
  });

  it('pays for angles only when the summary goes out', async () => {
    const { cache, service, trends } = buildService();
    cache.acquireLock.mockResolvedValue(false);

    const result = await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')]),
    );

    expect(result).toMatchObject({
      reason: 'notification_window_already_sent',
      status: 'skipped',
    });
    expect(trends.generateDigestAngles).not.toHaveBeenCalled();
  });

  it('sends a trend once, not again on the days between two refreshes', async () => {
    const { cache, service } = buildService();
    const input = renderInput([clip('Signal')]);

    const first = await service.renderTrendSummaryNotifications(RUN, input);
    expect(first.status).toBe('rendered');

    const second = await service.renderTrendSummaryNotifications(RUN, input);
    expect(second).toMatchObject({
      reason: 'no_new_trends',
      status: 'skipped',
    });
    expect(cache.acquireLock).toHaveBeenCalledTimes(1);
  });

  it('sends the items a refresh added and leaves out the ones already sent', async () => {
    const { service, trends } = buildService();
    await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')]),
    );

    const next = await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal'), clip('Fresh clip', 95)]),
    );

    expect(next.status).toBe('rendered');
    expect(readTrends(next).map((item) => item.topic)).toEqual(['Fresh clip']);
    expect(trends.generateDigestAngles).toHaveBeenLastCalledWith(
      [clip('Fresh clip', 95)],
      expect.anything(),
    );
  });

  it('lists ten topics at most and keeps the rest for the next summary', async () => {
    const { service } = buildService();
    const input = renderInput(
      Array.from({ length: 12 }, (_, index) => clip(`Clip ${index}`)),
    );

    const first = await service.renderTrendSummaryNotifications(RUN, input);
    const second = await service.renderTrendSummaryNotifications(RUN, input);

    expect(readTrends(first)).toHaveLength(10);
    expect(readTrends(second).map((item) => item.topic)).toEqual([
      'Clip 10',
      'Clip 11',
    ]);
  });

  /**
   * The ingest stores `viewCount` / `videoUrl`; the digest used to read
   * `views` / `url` and rendered nameless, countless, linkless rows. The
   * mapping lives in `assembleTrendDigest`: assert it still reaches the digest
   * through the read action.
   */
  it('maps the field names the trend ingest actually stores', async () => {
    const { service, trends } = buildService();
    trends.getBrandDigestSources.mockResolvedValue({
      brand: { label: 'Genfeed' },
      topics: [],
      videos: [
        {
          platform: 'tiktok',
          title: 'Fast video',
          videoUrl: 'https://example.com/video',
          viewCount: 1000000,
          viralScore: 91,
        },
        // Unnamed: dropped rather than shipped as a placeholder.
        { platform: 'tiktok', viewCount: 1000000, viralScore: 91 },
      ],
    });

    const result = await service.readTrendSummaryVideos('org-1', {
      state: READ_STATE,
    });

    expect(readTrends(result)).toHaveLength(1);
    expect(readTrends(result)[0]).toMatchObject({
      topic: 'Fast video',
      url: 'https://example.com/video',
      usageCount: 1000000,
    });
  });

  it('reads the niche of the organization of the run', async () => {
    const { service, trends } = buildService();
    trends.getBrandDigestSources.mockImplementation((organizationId: string) =>
      Promise.resolve({
        brand: { label: `brand of ${organizationId}` },
        topics: [],
        videos: [],
      }),
    );

    const result = await service.readTrendSummaryVideos('org-1', {
      state: { ...READ_STATE, organizationId: 'org-2' },
    });

    expect(result.brandLabel).toBe('brand of org-1');
  });

  it("delivers what the run rendered, to the owner's own recipients", async () => {
    const { sent, service } = buildService();
    const rendered = await service.renderTrendSummaryNotifications(RUN, {
      ...renderInput([clip('Signal')]),
      state: { ...OTHER_STATE, status: 'prepared' },
    });

    for (const channel of ['telegram', 'email', 'inApp'] as const) {
      await service.deliverTrendSummaryChannel(channel, RUN, {
        state: OTHER_STATE,
      });
    }

    expect(rendered).toMatchObject({
      emailAddress: 'owner@example.com',
      organizationId: 'org-1',
      ownerUserId: 'owner-1',
      telegramChatId: 'chat-1',
    });
    expect(sent).toMatchObject([
      {
        messages: [
          {
            destination: 'chat-1',
            message: { payload: { message: rendered.summaryMessage } },
          },
        ],
        organizationId: 'org-1',
      },
      {
        messages: [
          {
            destination: 'owner@example.com',
            message: { payload: { html: rendered.summaryHtml } },
          },
        ],
        organizationId: 'org-1',
      },
      { organizationId: 'org-1', userId: 'owner-1' },
    ]);
    expect(sent.map((event) => JSON.stringify(event)).join()).not.toMatch(
      /other|org-2|user-2|chat-2|example\.org/,
    );
  });

  it('sends only the bell when the organization has email and Telegram off', async () => {
    const { prisma, sent, service } = buildService();
    prisma.organizationSetting.findUnique.mockResolvedValue({
      isNotificationsEmailEnabled: false,
      isNotificationsTelegramEnabled: false,
    });
    const state = await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')]),
    );

    const outcomes = [];
    for (const channel of ['email', 'telegram', 'inApp'] as const)
      outcomes.push(
        await service.deliverTrendSummaryChannel(channel, RUN, { state }),
      );

    expect(outcomes.map(({ sent: count }) => count)).toEqual([0, 0, 1]);
    expect(sent).toHaveLength(1);
  });

  it('writes no summary when the only channels the owner chose are off for the organization', async () => {
    const { prisma, service, trends } = buildService();
    prisma.setting.findFirst.mockResolvedValue({
      isTrendNotificationsInApp: false,
      isTrendNotificationsTelegram: true,
      trendNotificationsTelegramChatId: 'chat-1',
    });
    prisma.organizationSetting.findUnique.mockResolvedValue({
      isNotificationsEmailEnabled: true,
      isNotificationsTelegramEnabled: false,
    });

    const result = await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')]),
    );

    expect(result).toMatchObject({ reason: 'recipients_missing' });
    expect(trends.generateDigestAngles).not.toHaveBeenCalled();
  });

  it('delivers nothing that the run did not render', async () => {
    const { sent, service } = buildService();

    const result = await service.deliverTrendSummaryChannel('email', RUN, {
      state: OTHER_STATE,
    });

    expect(result).toEqual({ channel: 'email', sent: 0, skipped: true });
    expect(sent).toEqual([]);
  });

  it('still delivers when the delivery step runs again', async () => {
    const { sent, service } = buildService();
    await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')]),
    );

    await service.deliverTrendSummaryChannel('email', RUN, {
      state: OTHER_STATE,
    });
    await service.deliverTrendSummaryChannel('email', RUN, {
      state: OTHER_STATE,
    });

    expect(sent).toHaveLength(2);
    expect(sent[1].deduplicationKey).toBe(sent[0].deduplicationKey);
  });

  it('takes the delivery window of the organization of the run', async () => {
    const { cache, service } = buildService();

    await service.renderTrendSummaryNotifications(RUN, {
      ...renderInput([clip('Signal')]),
      state: { ...OTHER_STATE, status: 'prepared' },
    });

    expect(cache.acquireLock.mock.calls).toEqual([
      [expect.stringContaining(OWNER_WINDOW), 93_600],
    ]);
  });

  it('sends nothing of one run from another run', async () => {
    const { sent, service } = buildService();
    await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')]),
    );

    await service.deliverTrendSummaryChannel(
      'email',
      { ...RUN, executionId: 'run-2' },
      { state: OTHER_STATE },
    );

    expect(sent).toEqual([]);
  });

  it('sends nothing to an owner who is no longer a member', async () => {
    const { prisma, sent, service } = buildService();
    await service.renderTrendSummaryNotifications(
      RUN,
      renderInput([clip('Signal')]),
    );
    prisma.member.findFirst.mockResolvedValue(null);

    for (const channel of ['telegram', 'email', 'inApp'] as const) {
      await service.deliverTrendSummaryChannel(channel, RUN, {
        state: OTHER_STATE,
      });
    }

    expect(sent).toEqual([]);
  });

  it('logs a dead trend source and sends nothing', async () => {
    const { logger, service, trends } = buildService();
    trends.getBrandDigestSources.mockRejectedValue(
      new Error('trends unavailable'),
    );

    const result = await service.readTrendSummaryVideos('org-1', {
      state: READ_STATE,
    });

    expect(result).toEqual({ trends: [] });
    expect(logger.error).toHaveBeenCalled();
  });
});
