import {
  captureTrendRefreshEvidence,
  classifyTrendProviderError,
  isSuccessfulTrendRefresh,
  recordTrendProviderOutcome,
  withTrendRefreshAttempt,
} from '@api/collections/trends/utils/trend-refresh-evidence.util';
import { ApifyActorUnavailableException } from '@api/services/integrations/apify/utils/apify-actor-availability.util';

describe('trend refresh evidence', () => {
  it('keeps concurrent provider attempts isolated and never records secrets from thrown errors', async () => {
    const first = captureTrendRefreshEvidence(() =>
      withTrendRefreshAttempt('youtube', 'trends', 'scoped', async () => {
        await Promise.resolve();
        recordTrendProviderOutcome('native_empty');
        return [];
      }),
    );
    const second = captureTrendRefreshEvidence(() =>
      withTrendRefreshAttempt('tiktok', 'sounds', 'global', async () => {
        recordTrendProviderOutcome('fallback_failed', 'provider_failed');
        return 0;
      }),
    );
    const [empty, failed] = await Promise.all([first, second]);
    expect(empty.evidence).toEqual([
      expect.objectContaining({
        platform: 'youtube',
        outcome: 'native_empty',
        lastSuccessfulRefreshAt: expect.any(String),
      }),
    ]);
    expect(failed.evidence).toEqual([
      expect.objectContaining({
        platform: 'tiktok',
        outcome: 'fallback_failed',
        lastSuccessfulRefreshAt: null,
      }),
    ]);
  });

  it('persists unsuccessful evidence when refresh persistence throws after a provider response', async () => {
    const persist = vi.fn().mockResolvedValue(undefined);
    await expect(
      captureTrendRefreshEvidence(async () => {
        await withTrendRefreshAttempt(
          'youtube',
          'trends',
          'global',
          async () => {
            recordTrendProviderOutcome('native_available');
          },
        );
        throw new Error('database secret');
      }, persist),
    ).rejects.toThrow('database secret');
    expect(persist).toHaveBeenCalledWith([
      expect.objectContaining({
        outcome: 'native_failed',
        reason: 'persistence_failed',
        lastSuccessfulRefreshAt: null,
      }),
    ]);
    expect(JSON.stringify(persist.mock.calls)).not.toContain('database secret');
  });

  it('classifies an actor Apify answered 404 for, but not one held off for being slow', () => {
    expect(
      classifyTrendProviderError(new ApifyActorUnavailableException('x', 0)),
    ).toBe('actor_unavailable');
    expect(
      classifyTrendProviderError(
        new ApifyActorUnavailableException('x', 0, false),
      ),
    ).toBe('provider_failed');
  });

  describe('an empty fallback after a provider failure', () => {
    it.each([
      'authentication_required',
      'access_required',
      'provider_failed',
      'rate_limited',
      'native_failed',
      'budget_exhausted',
    ] as const)(
      'does not advance the last successful refresh when the reason is %s',
      async (reason) => {
        const { evidence } = await captureTrendRefreshEvidence(() =>
          withTrendRefreshAttempt('reddit', 'trends', 'global', async () => {
            recordTrendProviderOutcome('fallback_empty', reason);
            return [];
          }),
        );
        expect(evidence).toEqual([
          expect.objectContaining({
            outcome: 'fallback_empty',
            reason,
            lastSuccessfulRefreshAt: null,
          }),
        ]);
      },
    );

    it.each([null, 'native_empty', 'native_unavailable'] as const)(
      'still counts a genuinely empty fallback (reason %s) as a successful refresh',
      async (reason) => {
        const { evidence } = await captureTrendRefreshEvidence(() =>
          withTrendRefreshAttempt('twitter', 'trends', 'global', async () => {
            recordTrendProviderOutcome('fallback_empty', reason);
            return [];
          }),
        );
        expect(evidence[0]?.lastSuccessfulRefreshAt).toEqual(
          expect.any(String),
        );
      },
    );

    it('classifies every outcome and reason the same way the success query does', () => {
      expect(
        isSuccessfulTrendRefresh(
          'fallback_available',
          'authentication_required',
        ),
      ).toBe(true);
      expect(isSuccessfulTrendRefresh('fallback_failed', null)).toBe(false);
      expect(
        isSuccessfulTrendRefresh('native_empty', 'native_unavailable'),
      ).toBe(false);
      expect(isSuccessfulTrendRefresh('native_empty', 'native_empty')).toBe(
        true,
      );
    });
  });
});
