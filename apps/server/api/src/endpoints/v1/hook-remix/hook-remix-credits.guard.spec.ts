import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import {
  HOOK_REMIX_CREDITS_PER_VIDEO,
  HookRemixCreditsGuard,
} from '@api/endpoints/v1/hook-remix/hook-remix-credits.guard';
import {
  CreditsGuard,
  type CreditsGuardRequest,
} from '@api/helpers/guards/credits/credits.guard';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { ByokService } from '@api/services/byok/byok.service';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import { ActivitySource, CreditReservationStatus } from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

function buildGuard(hasCredits = true) {
  const credits = {
    checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(hasCredits),
    getOrganizationCreditsBalance: vi.fn().mockResolvedValue(0),
    reserveCredits: vi
      .fn()
      .mockImplementation(async ({ amount }: { amount: number }) => ({
        amount,
        id: 'hook-remix-reservation',
        status: CreditReservationStatus.RESERVED,
      })),
  };
  const models = { findOne: vi.fn() };
  const creditsGuard = new CreditsGuard(
    runtimeSettingsMock({ get: vi.fn() } as unknown as ConfigService),
    new Reflector(),
    credits as unknown as CreditsUtilsService,
    models as unknown as ModelsService,
    {
      isByokActiveForProvider: vi.fn().mockResolvedValue(false),
    } as unknown as ByokService,
    {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    } as unknown as LoggerService,
    testModelCreditQuote(models as never),
  );
  return { credits, guard: new HookRemixCreditsGuard(creditsGuard) };
}

function contextFor(body: unknown): {
  context: ExecutionContext;
  request: CreditsGuardRequest;
} {
  const request = {
    body,
    user: { id: 'user-1', organizationId: 'org-1', userId: 'user-1' },
  } as unknown as CreditsGuardRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { context, request };
}

describe('HookRemixCreditsGuard', () => {
  it('holds one credit for a single source video', async () => {
    const { credits, guard } = buildGuard();
    const { context, request } = contextFor({
      youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(credits.reserveCredits).toHaveBeenCalledWith(
      expect.objectContaining({ amount: HOOK_REMIX_CREDITS_PER_VIDEO }),
    );
    expect(request.creditsConfig).toMatchObject({
      amount: HOOK_REMIX_CREDITS_PER_VIDEO,
      reservationId: 'hook-remix-reservation',
      source: ActivitySource.VIDEO_PROCESSING,
    });
  });

  it('holds credits for every distinct batch URL and ignores a client-supplied outputs value', async () => {
    const { credits, guard } = buildGuard();
    const { context, request } = contextFor({
      outputs: 1,
      youtubeUrls: [
        'https://youtu.be/aaaaaaaaaaa',
        'https://youtu.be/bbbbbbbbbbb',
        'https://youtu.be/aaaaaaaaaaa',
      ],
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(credits.checkOrganizationCreditsAvailable).toHaveBeenCalledWith(
      'org-1',
      2 * HOOK_REMIX_CREDITS_PER_VIDEO,
    );
    expect(request.creditsConfig?.amount).toBe(
      2 * HOOK_REMIX_CREDITS_PER_VIDEO,
    );
    expect(request.creditsConfig?.reservationId).toBe('hook-remix-reservation');
  });

  it('refuses a request the organization cannot pay for, before any hold', async () => {
    const { credits, guard } = buildGuard(false);
    const { context } = contextFor({
      youtubeUrls: ['https://youtu.be/aaaaaaaaaaa'],
    });

    await expect(guard.canActivate(context)).rejects.toThrow();
    expect(credits.reserveCredits).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ youtubeUrls: [] }],
    [{ youtubeUrls: [1] }],
    [{ youtubeUrl: { $ne: null } }],
    [
      {
        youtubeUrls: Array.from(
          { length: 51 },
          (_, index) => `https://youtu.be/${index}`,
        ),
      },
    ],
  ])('rejects a malformed body before pricing it (%#)', async (body) => {
    const { credits, guard } = buildGuard();
    const { context } = contextFor(body);

    await expect(guard.canActivate(context)).rejects.toThrow(
      'A source video URL is required',
    );
    expect(credits.checkOrganizationCreditsAvailable).not.toHaveBeenCalled();
    expect(credits.reserveCredits).not.toHaveBeenCalled();
  });
});
