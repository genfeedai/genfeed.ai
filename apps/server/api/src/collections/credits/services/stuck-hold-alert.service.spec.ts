import {
  buildStuckHoldEmail,
  StuckHoldAlertService,
} from '@api/collections/credits/services/stuck-hold-alert.service';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';

const NOW = new Date('2026-12-09T20:00:00.000Z');

function hold(overrides: Record<string, unknown> = {}) {
  return {
    amount: 450,
    createdAt: new Date('2026-12-09T12:34:54.733Z'),
    expiresAt: new Date('2026-12-09T14:34:54.703Z'),
    id: 'hold-1',
    organizationId: 'org-1',
    ...overrides,
  };
}

function createHarness(
  options: {
    admins?: Array<{ email: string | null }>;
    holds?: Array<ReturnType<typeof hold>>;
  } = {},
) {
  const findHolds = vi.fn().mockResolvedValue(options.holds ?? [hold()]);
  const findAdmins = vi
    .fn()
    .mockResolvedValue(options.admins ?? [{ email: 'ops@example.com' }]);
  const findOrganizations = vi
    .fn()
    .mockResolvedValue([{ id: 'org-1', label: 'Acme <Studio>', slug: 'acme' }]);
  const dispatch = vi.fn().mockResolvedValue(undefined);
  const logger = {
    error: vi.fn(),
    warn: vi.fn(),
  } as unknown as LoggerService;
  const service = new StuckHoldAlertService(
    {
      creditReservation: { findMany: findHolds },
      organization: { findMany: findOrganizations },
      user: { findMany: findAdmins },
    } as unknown as PrismaService,
    { dispatch } as unknown as ActivityRecorderService,
    logger,
    {
      get: (key: string) =>
        key === 'GENFEEDAI_APP_URL' ? 'https://app.example.test/' : undefined,
    } as unknown as ConfigService,
  );
  return { dispatch, findAdmins, findHolds, logger, service };
}

describe('StuckHoldAlertService', () => {
  it('emails every super admin once per stuck hold, keyed by the hold', async () => {
    const { dispatch, service } = createHarness({
      admins: [
        { email: 'ops@example.com' },
        { email: ' ops@example.com ' },
        { email: 'second@example.com' },
        { email: null },
      ],
    });

    await expect(service.alertOperators(NOW)).resolves.toBe(1);

    expect(dispatch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        deduplicationKey: 'credit-hold-stuck/hold-1',
        organizationId: null,
        topic: 'operator.alerts',
      }),
    );
    const { messages } = dispatch.mock.calls[0][0];
    expect(
      messages.map((entry: { destination: string }) => entry.destination),
    ).toEqual(['ops@example.com', 'second@example.com']);
    expect(messages[0].message).toMatchObject({
      action: 'send_email',
      type: 'email',
    });
    expect(messages[0].message.payload.subject).toContain('450');
    expect(messages[0].message.payload.html).toContain(
      'href="https://app.example.test/admin/customers/subscriptions?creditHolds=org-1&amp;q=Acme+%3CStudio%3E"',
    );
  });

  it('only looks at reserved media holds that outlived their lease by an hour', async () => {
    const { findHolds, service } = createHarness({ holds: [] });

    await service.alertOperators(NOW);

    expect(findHolds).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          expiresAt: { lte: new Date('2026-12-09T19:00:00.000Z') },
          isDeleted: false,
          status: 'RESERVED',
        }),
      }),
    );
  });

  it('sends nothing and looks up no admin when no hold is stuck', async () => {
    const { dispatch, findAdmins, service } = createHarness({ holds: [] });

    await expect(service.alertOperators(NOW)).resolves.toBe(0);

    expect(dispatch).not.toHaveBeenCalled();
    expect(findAdmins).not.toHaveBeenCalled();
  });

  it('warns and sends nothing when no super admin has an email', async () => {
    const { dispatch, logger, service } = createHarness({
      admins: [{ email: null }],
    });

    await expect(service.alertOperators(NOW)).resolves.toBe(0);

    expect(dispatch).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalled();
  });

  it('keeps alerting the other holds when one alert fails', async () => {
    const { dispatch, logger, service } = createHarness({
      holds: [hold({ id: 'hold-1' }), hold({ id: 'hold-2' })],
    });
    dispatch.mockRejectedValueOnce(new Error('queue down'));

    await expect(service.alertOperators(NOW)).resolves.toBe(1);

    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalled();
  });
});

describe('buildStuckHoldEmail', () => {
  it('names the organization, credits and hold, and escapes the label', () => {
    const email = buildStuckHoldEmail({
      amount: 450,
      createdAt: new Date('2026-12-09T12:34:54.733Z'),
      expiresAt: new Date('2026-12-09T14:34:54.703Z'),
      organizationId: 'org-1',
      organizationLabel: 'Acme <Studio>',
      reservationId: 'hold-1',
    });

    expect(email.subject).toBe('Credits locked: 450 for Acme <Studio>');
    expect(email.html).toContain('hold-1');
    expect(email.html).not.toContain('/v1/admin/');
    expect(email.html).toContain('Review credit hold');
    expect(email.html).toContain(
      'href="https://app.genfeed.ai/admin/customers/subscriptions?creditHolds=org-1&amp;q=Acme+%3CStudio%3E"',
    );
    expect(email.html).toContain('Acme &lt;Studio&gt;');
    expect(email.html).not.toContain('<Studio>');
  });
});
