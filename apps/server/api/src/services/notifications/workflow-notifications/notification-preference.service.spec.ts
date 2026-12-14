import { NotificationPreferenceService } from './notification-preference.service';

describe('NotificationPreferenceService', () => {
  it('defaults missing workflow email preferences to disabled', async () => {
    const prisma = {
      notificationPreference: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const service = new NotificationPreferenceService(prisma as never);

    await expect(service.findForUser('user-1')).resolves.toMatchObject({
      channel: 'email',
      isEnabled: false,
      topic: 'workflow.status',
      userId: 'user-1',
    });
  });

  it('upserts the account-level toggle', async () => {
    const prisma = {
      notificationPreference: {
        upsert: vi.fn().mockResolvedValue({
          channel: 'email',
          createdAt: new Date('2026-08-22T00:00:00.000Z'),
          id: 'preference-1',
          isDeleted: false,
          isEnabled: true,
          topic: 'workflow.status',
          updatedAt: new Date('2026-08-22T00:00:00.000Z'),
          userId: 'user-1',
        }),
      },
    };
    const service = new NotificationPreferenceService(prisma as never);

    await service.setForUser('user-1', true);

    expect(prisma.notificationPreference.upsert).toHaveBeenCalledWith({
      create: {
        channel: 'email',
        isEnabled: true,
        topic: 'workflow.status',
        userId: 'user-1',
      },
      update: { isDeleted: false, isEnabled: true },
      where: {
        userId_topic_channel: {
          channel: 'email',
          topic: 'workflow.status',
          userId: 'user-1',
        },
      },
    });
  });
});

describe('agent email preferences', () => {
  it('defaults independently to opt-out and writes only the chosen topic', async () => {
    const row = {
      id: 'pref',
      userId: 'user-1',
      channel: 'email',
      topic: 'agent.status',
      isEnabled: true,
      isDeleted: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const prisma = {
      notificationPreference: {
        findFirst: vi.fn().mockResolvedValue(null),
        upsert: vi.fn().mockResolvedValue(row),
      },
    };
    const service = new NotificationPreferenceService(prisma as never);
    await expect(
      service.findForUser('user-1', 'agent.status'),
    ).resolves.toMatchObject({ isEnabled: false, topic: 'agent.status' });
    await service.setForUser('user-1', true, 'agent.status');
    expect(prisma.notificationPreference.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId_topic_channel: {
            channel: 'email',
            topic: 'agent.status',
            userId: 'user-1',
          },
        },
      }),
    );
  });
});

describe('per-topic channel preferences', () => {
  it('returns channel-aware defaults for growth desk topics and overlays saved rows', async () => {
    const now = new Date('2026-12-14T10:00:00.000Z');
    const prisma = {
      notificationPreference: {
        findFirst: vi.fn().mockResolvedValue(null),
        findMany: vi.fn().mockResolvedValue([
          {
            channel: 'desktop',
            createdAt: now,
            id: 'pref-drafts-desktop',
            isDeleted: false,
            isEnabled: false,
            topic: 'publishing.drafts_ready',
            updatedAt: now,
            userId: 'user-1',
          },
          {
            channel: 'email',
            createdAt: now,
            id: 'pref-drafts-email',
            isDeleted: false,
            isEnabled: true,
            topic: 'publishing.drafts_ready',
            updatedAt: now,
            userId: 'user-1',
          },
        ]),
      },
    };
    const service = new NotificationPreferenceService(prisma as never);

    await expect(
      service.findForUser('user-1', 'publishing.drafts_ready', 'push'),
    ).resolves.toMatchObject({
      channel: 'push',
      isEnabled: true,
      topic: 'publishing.drafts_ready',
    });

    const matrix = await service.findTopicChannelMatrixForUser('user-1');
    expect(matrix).toHaveLength(12);
    expect(
      matrix.find(
        (entry) =>
          entry.topic === 'publishing.drafts_ready' &&
          entry.channel === 'desktop',
      ),
    ).toMatchObject({ id: 'pref-drafts-desktop', isEnabled: false });
    expect(
      matrix.find(
        (entry) =>
          entry.topic === 'publishing.drafts_ready' &&
          entry.channel === 'email',
      ),
    ).toMatchObject({ id: 'pref-drafts-email', isEnabled: true });
    expect(
      matrix.find(
        (entry) =>
          entry.topic === 'analytics.daily_brief' && entry.channel === 'email',
      ),
    ).toMatchObject({ isEnabled: true });
    expect(
      matrix.find(
        (entry) =>
          entry.topic === 'discovery.news' && entry.channel === 'email',
      ),
    ).toMatchObject({ isEnabled: false });
  });
});
