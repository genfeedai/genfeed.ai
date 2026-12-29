import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { XMentionAlertService } from '@api/services/reply-bot/x-mention-alert.service';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const USAGE = {
  deliveredMentions: 10_000,
  estimatedSpendUsd: 50,
  isAtLimit: true,
  monthStart: new Date('2026-12-01T00:00:00.000Z'),
};

function createHarness(admins: Array<{ email: string | null }>) {
  const dispatch = vi.fn().mockResolvedValue(undefined);
  const findAdmins = vi.fn().mockResolvedValue(admins);
  const logger = createMockLogger();
  const service = new XMentionAlertService(
    asPrismaService({ user: { findMany: findAdmins } }),
    { dispatch } as unknown as ActivityRecorderService,
    logger,
    asConfigService({
      get: (key: string) =>
        key === 'GENFEEDAI_APP_URL' ? 'https://app.example.test/' : undefined,
    }),
  );
  return { dispatch, findAdmins, logger, service };
}

describe('XMentionAlertService', () => {
  it('tells each operator once that the month reached its limit', async () => {
    const { dispatch, findAdmins, service } = createHarness([
      { email: 'ops@example.com' },
      { email: ' ops@example.com ' },
      { email: null },
    ]);
    await service.limitReached(USAGE);

    expect(findAdmins).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { isDeleted: false, platformRole: 'SUPERADMIN' },
      }),
    );
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        deduplicationKey: 'x-mention-limit/2026-12',
        organizationId: null,
        topic: 'operator.alerts',
      }),
    );
    const { messages } = dispatch.mock.calls[0][0];
    expect(messages).toHaveLength(1);
    expect(messages[0].destination).toBe('ops@example.com');
    const { html } = messages[0].message.payload;
    expect(html).toContain('$50.00');
    expect(html).toContain('10000');
    expect(html).toContain('https://app.example.test/admin');
  });

  it('repeats a failed unsubscribe alert once per day', async () => {
    const { dispatch, service } = createHarness([{ email: 'ops@example.com' }]);
    await service.unsubscribeFailed(USAGE, new Date('2026-12-20T09:00:00Z'));
    await service.unsubscribeFailed(USAGE, new Date('2026-12-20T09:15:00Z'));
    await service.unsubscribeFailed(USAGE, new Date('2026-12-21T09:00:00Z'));

    expect(
      dispatch.mock.calls.map(([input]) => input.deduplicationKey),
    ).toEqual([
      'x-mention-unsubscribe-failed/2026-12-20',
      'x-mention-unsubscribe-failed/2026-12-20',
      'x-mention-unsubscribe-failed/2026-12-21',
    ]);
  });

  it('logs the alert when there is no operator to email', async () => {
    const { dispatch, logger, service } = createHarness([]);
    await service.limitReached(USAGE);
    expect(dispatch).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
