import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import type { UnitEconomicsService } from '@api/endpoints/admin/unit-economics/unit-economics.service';
import { AdminRecapService } from '@api/services/admin-recap/admin-recap.service';
import { completedUtcWeek } from '@api/services/admin-recap/admin-recap-week.util';
import type { NotificationsService } from '@api/services/notifications/notifications.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';

const mockSelfHosted = vi.hoisted(() => vi.fn(() => false));
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isSelfHostedDeployment: mockSelfHosted,
}));

const metrics = (revenueUsd: number, grossMarginPercent: number | null) => ({
  agentChatCredits: 0,
  agentTurns: 0,
  generationCredits: 0,
  grossMarginPercent,
  grossMarginUsd: revenueUsd / 2,
  llmProviderCostUsd: 1,
  mediaProviderCostUsd: 2,
  revenueUsd,
});

function buildService() {
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([]),
  };
  const unitEconomics = {
    getReport: vi
      .fn()
      .mockResolvedValueOnce({ totals: metrics(200, 50) })
      .mockResolvedValueOnce({ totals: metrics(100, 40) }),
  };
  const notifications = { deliverEmail: vi.fn().mockResolvedValue('id') };
  const config = { get: vi.fn().mockReturnValue('https://app.example.test') };
  const logger = { warn: vi.fn() };
  const platformSettings = {
    getFeatureSettings: vi
      .fn()
      .mockResolvedValue({ adminRecapRecipientEmail: 'ops@example.test' }),
  };
  const service = new AdminRecapService(
    prisma as unknown as PrismaService,
    unitEconomics as unknown as UnitEconomicsService,
    notifications as unknown as NotificationsService,
    config as unknown as ConfigService,
    logger as unknown as LoggerService,
    platformSettings as unknown as PlatformSettingsService,
  );
  return {
    logger,
    notifications,
    platformSettings,
    prisma,
    service,
    unitEconomics,
  };
}

describe('AdminRecapService', () => {
  beforeEach(() => {
    mockSelfHosted.mockReturnValue(false);
  });

  it('mails the last complete week to the recipient set in platform settings', async () => {
    const { notifications, service } = buildService();

    const sent = await service.sendWeeklyRecap(
      new Date('2026-11-30T06:00:00.000Z'),
    );

    expect(sent).toBe(1);
    expect(notifications.deliverEmail).toHaveBeenCalledTimes(1);
    expect(notifications.deliverEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'admin-weekly-recap/2026-11-23T00:00:00.000Z',
        subject: 'Genfeed weekly recap: Nov 23 - Nov 29',
        to: 'ops@example.test',
      }),
    );
  });

  it('sends nothing while no recipient is set', async () => {
    const { logger, notifications, platformSettings, service } = buildService();
    platformSettings.getFeatureSettings.mockResolvedValue({
      adminRecapRecipientEmail: null,
    });

    expect(await service.sendWeeklyRecap()).toBe(0);
    expect(notifications.deliverEmail).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('sends nothing on a self-hosted install', async () => {
    const { notifications, platformSettings, service } = buildService();
    mockSelfHosted.mockReturnValue(true);

    expect(await service.sendWeeklyRecap()).toBe(0);
    expect(platformSettings.getFeatureSettings).not.toHaveBeenCalled();
    expect(notifications.deliverEmail).not.toHaveBeenCalled();
  });

  it('builds revenue from unit economics and states the margin as a fraction', async () => {
    const { service, unitEconomics } = buildService();

    const report = await service.buildReport(
      completedUtcWeek(new Date('2026-11-30T06:00:00.000Z')),
    );

    expect(unitEconomics.getReport).toHaveBeenNthCalledWith(1, {
      from: '2026-11-23T00:00:00.000Z',
      limit: 1,
      to: '2026-11-29T23:59:59.999Z',
    });
    expect(report.revenue.revenueUsd).toEqual({ current: 200, previous: 100 });
    expect(report.revenue.providerCostUsd).toEqual({ current: 3, previous: 3 });
    expect(report.revenue.grossMarginPercent).toBe(0.5);
    expect(report.weekStart).toBe('2026-11-23T00:00:00.000Z');
    expect(report.signups.users).toEqual({ current: 0, previous: 0 });
  });
});
