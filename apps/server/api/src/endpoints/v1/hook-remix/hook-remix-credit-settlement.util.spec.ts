import { settleHookRemixCredits } from '@api/endpoints/v1/hook-remix/hook-remix-credit-settlement.util';
import { HOOK_REMIX_CREDITS_PER_VIDEO } from '@api/endpoints/v1/hook-remix/hook-remix-credits.guard';
import type { CreditsGuardRequest } from '@api/helpers/guards/credits/credits.guard';
import { describe, expect, it, vi } from 'vitest';

function requestHolding(videos: number): CreditsGuardRequest {
  return {
    creditsConfig: {
      amount: videos * HOOK_REMIX_CREDITS_PER_VIDEO,
      description: 'Hook remix',
      reservationId: 'hold-1',
    },
  } as unknown as CreditsGuardRequest;
}

describe('settleHookRemixCredits', () => {
  it('keeps the whole hold when every job queued', async () => {
    const releaseReservation = vi.fn();
    const request = requestHolding(3);

    await settleHookRemixCredits({
      creditsUtilsService: { releaseReservation },
      organizationId: 'org-1',
      queued: 3,
      request,
    });

    expect(releaseReservation).not.toHaveBeenCalled();
    expect(request.creditsConfig).toMatchObject({
      amount: 3 * HOOK_REMIX_CREDITS_PER_VIDEO,
      reservationId: 'hold-1',
    });
  });

  it('gives the hold back and charges only the queued jobs on a partial batch', async () => {
    const releaseReservation = vi.fn().mockResolvedValue(undefined);
    const request = requestHolding(3);

    await settleHookRemixCredits({
      creditsUtilsService: { releaseReservation },
      organizationId: 'org-1',
      queued: 1,
      request,
    });

    expect(releaseReservation).toHaveBeenCalledWith({
      organizationId: 'org-1',
      reservationId: 'hold-1',
    });
    expect(request.creditsConfig?.amount).toBe(
      1 * HOOK_REMIX_CREDITS_PER_VIDEO,
    );
    expect(request.creditsConfig?.reservationId).toBeUndefined();
  });

  it('leaves the hold for the interceptor to release when no job queued', async () => {
    const releaseReservation = vi.fn();
    const request = requestHolding(2);

    await settleHookRemixCredits({
      creditsUtilsService: { releaseReservation },
      organizationId: 'org-1',
      queued: 0,
      request,
    });

    expect(releaseReservation).not.toHaveBeenCalled();
    expect(request.creditsConfig).toMatchObject({
      amount: 0,
      reservationId: 'hold-1',
    });
  });

  it('does nothing for a request that took no hold', async () => {
    const releaseReservation = vi.fn();
    const request = {} as CreditsGuardRequest;

    await settleHookRemixCredits({
      creditsUtilsService: { releaseReservation },
      organizationId: 'org-1',
      queued: 0,
      request,
    });

    expect(releaseReservation).not.toHaveBeenCalled();
    expect(request.creditsConfig).toBeUndefined();
  });
});
