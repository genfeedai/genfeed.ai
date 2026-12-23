import { describe, expect, test } from 'vitest';
import { CredentialPlatform, SocialWarmupSignalStatus } from '../../src';
import {
  TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
  YOUTUBE_SOCIAL_WARMUP_BLUEPRINT,
} from '../../src/api-types/contracts/social-warmup-blueprint.contract';
import {
  evaluateSocialWarmupJourney,
  getSocialWarmupElapsedDays,
  listBlockingSocialWarmupChecks,
  listSocialWarmupJourneyChecks,
  SOCIAL_WARMUP_TELEMETRY_EVENT,
  sanitizeSocialWarmupTelemetry,
} from '../../src/api-types/contracts/social-warmup-journey.contract';

const NOW = new Date('2026-08-14T12:00:00.000Z');

function enrollment(
  overrides: Partial<
    Parameters<typeof evaluateSocialWarmupJourney>[0]['enrollment']
  > = {},
) {
  return {
    completedItemIds: [],
    hasPartialScopes: false,
    isCredentialConnected: true,
    signals: [],
    startedAt: '2026-08-08T10:00:00.000Z',
    state: 'IN_PROGRESS',
    ...overrides,
  };
}

describe('social warm-up journey contract', () => {
  test('lists TikTok steps plus graduation rules', () => {
    const checks = listSocialWarmupJourneyChecks(
      TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
    );
    expect(checks.some((check) => check.id === 'use-native-app-manually')).toBe(
      true,
    );
    expect(
      checks.some((check) => check.id === 'manual-foundation-complete'),
    ).toBe(true);
    expect(checks.some((check) => check.kind === 'graduation')).toBe(true);
  });

  test('lists required native-app checks as incomplete and blocks graduation', () => {
    const blocking = listBlockingSocialWarmupChecks(
      TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
      enrollment(),
    );
    expect(
      blocking.some((check) => check.id === 'use-native-app-manually'),
    ).toBe(true);

    const evaluation = evaluateSocialWarmupJourney({
      blueprint: TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
      enrollment: enrollment(),
      now: NOW,
      platform: CredentialPlatform.TIKTOK,
    });
    expect(evaluation.isGraduated).toBe(false);
    expect(evaluation.blockingChecks.map((check) => check.title)).toContain(
      'Use TikTok manually',
    );
  });

  test('does not block required_when_available checks that are permission-limited', () => {
    const blocking = listBlockingSocialWarmupChecks(
      TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
      enrollment({
        hasPartialScopes: true,
        reconnect: { reason: 'partial_scopes' },
        signals: [
          {
            key: 'profile-completeness-signal',
            status: SocialWarmupSignalStatus.PERMISSION_LIMITED,
          },
        ],
      }),
    );

    expect(
      blocking.some((check) => check.id === 'verify-profile-completeness'),
    ).toBe(false);
    expect(
      blocking.some((check) => check.provenance === 'user_confirmed'),
    ).toBe(true);
  });

  test.each([
    [SocialWarmupSignalStatus.UNAVAILABLE, false],
    [SocialWarmupSignalStatus.STALE, false],
    [SocialWarmupSignalStatus.EMPTY, true],
    [SocialWarmupSignalStatus.MISSING, true],
  ])(
    'a required_when_available check whose signal is %s blocks: %s',
    (status, isBlocking) => {
      const blocking = listBlockingSocialWarmupChecks(
        TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
        enrollment({
          signals: [{ key: 'profile-completeness-signal', status }],
        }),
      );

      expect(
        blocking.some((check) => check.id === 'verify-profile-completeness'),
      ).toBe(isBlocking);
    },
  );

  test('graduates only after required checks, minimum elapsed days, and a live connection', () => {
    const checks = listSocialWarmupJourneyChecks(
      TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
    );
    const complete = enrollment({
      completedItemIds: checks.map((check) => check.id),
      startedAt: '2026-08-08T10:00:00.000Z',
    });

    const ready = evaluateSocialWarmupJourney({
      blueprint: TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
      enrollment: complete,
      now: NOW,
      platform: CredentialPlatform.TIKTOK,
    });
    expect(ready.elapsedDays).toBeGreaterThanOrEqual(5);
    expect(ready.blockingChecks).toEqual([]);
    expect(ready.isReadyToGraduate).toBe(true);
    expect(ready.isGraduated).toBe(true);

    const tooSoon = evaluateSocialWarmupJourney({
      blueprint: TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
      enrollment: {
        ...complete,
        startedAt: '2026-08-13T10:00:00.000Z',
      },
      now: NOW,
    });
    expect(tooSoon.isReadyToGraduate).toBe(false);

    const disconnected = evaluateSocialWarmupJourney({
      blueprint: TIKTOK_SOCIAL_WARMUP_BLUEPRINT,
      enrollment: {
        ...complete,
        isCredentialConnected: false,
        state: 'DISCONNECTED',
      },
      now: NOW,
    });
    expect(disconnected.isGraduated).toBe(false);
  });

  test('completes the YouTube channel steps from detected signals, leaving only what YouTube cannot share', () => {
    const detected = [
      'channel-setup-platform-signal',
      'subscriptions-platform-signal',
      'likes-platform-signal',
      'genfeed-publish-outcomes-observed',
      'first-upload-platform-signal',
    ].map((key) => ({ key, status: SocialWarmupSignalStatus.AVAILABLE }));

    const blocking = listBlockingSocialWarmupChecks(
      YOUTUBE_SOCIAL_WARMUP_BLUEPRINT,
      enrollment({ signals: detected }),
    ).map((check) => check.id);

    expect(blocking).toEqual(
      expect.arrayContaining([
        'search-niche-keywords',
        'watch-niche-videos',
        'check-homepage-relevance',
      ]),
    );
    for (const automatic of [
      'complete-channel-setup',
      'subscribe-and-watch-subscriptions',
      'first-shorts-upload',
    ]) {
      expect(blocking).not.toContain(automatic);
    }
  });

  test('keeps an incomplete YouTube channel setup open until the signal turns available', () => {
    const blocking = listBlockingSocialWarmupChecks(
      YOUTUBE_SOCIAL_WARMUP_BLUEPRINT,
      enrollment({
        signals: [
          {
            key: 'channel-setup-platform-signal',
            status: SocialWarmupSignalStatus.EMPTY,
          },
        ],
      }),
    ).map((check) => check.id);

    expect(blocking).toContain('complete-channel-setup');
  });

  test('counts elapsed days from the enrollment start without using credential createdAt', () => {
    expect(getSocialWarmupElapsedDays('2026-08-08T10:00:00.000Z', NOW)).toBe(7);
    expect(getSocialWarmupElapsedDays('not-a-date', NOW)).toBe(1);
  });

  test('strips tokens and secrets from telemetry payloads', () => {
    expect(SOCIAL_WARMUP_TELEMETRY_EVENT.enrolled).toBe(
      'social_warmup.enrolled',
    );
    expect(
      sanitizeSocialWarmupTelemetry({
        accessToken: 'secret-token',
        enrollmentId: 'enrollment-1',
        nested: { refreshToken: 'abc', status: 'AVAILABLE' },
        organizationId: 'org-1',
      }),
    ).toEqual({
      enrollmentId: 'enrollment-1',
      nested: { status: 'AVAILABLE' },
      organizationId: 'org-1',
    });
  });
});
