import { ReviewDecision } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';
import { resolveTurboRunItems, toTurboRunWithConfig } from './turbo-run.types';
import { turboRunItemRows } from './turbo-run-item-rows.testing';

describe('resolveTurboRunItems', () => {
  it('normalizes stored decisions, missing values, events, and unknown values', () => {
    const items = resolveTurboRunItems({
      turboRunItems: turboRunItemRows([
        {
          id: 'approved',
          reviewDecision: 'APPROVED',
          reviewEvents: [{ decision: 'REQUEST_CHANGES' }],
        },
        { id: 'missing' },
        { id: 'unknown', reviewDecision: 'surprise' },
      ]),
    });

    expect(items).toEqual([
      expect.objectContaining({
        id: 'approved',
        reviewDecision: ReviewDecision.APPROVED,
        reviewEvents: [
          expect.objectContaining({
            decision: ReviewDecision.REQUEST_CHANGES,
          }),
        ],
      }),
      expect.objectContaining({
        id: 'missing',
        reviewDecision: ReviewDecision.UNSET,
        reviewEvents: [],
      }),
      expect.objectContaining({
        id: 'unknown',
        reviewDecision: ReviewDecision.UNSET,
        reviewEvents: [],
      }),
    ]);
  });

  it('leaves deleted rows out', () => {
    const items = resolveTurboRunItems({
      turboRunItems: [
        { data: { id: 'live' }, isDeleted: false },
        { data: { id: 'deleted' }, isDeleted: true },
      ],
    });

    expect(items.map((item) => item.id)).toEqual(['live']);
  });

  it('prefers the typed assigneeId column over JSON identity', () => {
    const items = resolveTurboRunItems({
      turboRunItems: [
        {
          assigneeId: 'user-typed',
          data: {
            assignee: {
              displayName: 'Should not leak',
              email: 'secret@example.com',
              id: 'user-json',
            },
            assigneeId: 'user-json',
            id: 'from-row',
            reviewDecision: 'UNSET',
          },
          isDeleted: false,
        },
      ],
    });

    expect(items).toEqual([
      expect.objectContaining({
        assigneeId: 'user-typed',
        id: 'from-row',
      }),
    ]);
    expect(items[0]).not.toHaveProperty('assignee.email');
  });
});

describe('toTurboRunWithConfig persisted config validation', () => {
  it('drops malformed nested fields while preserving valid siblings', () => {
    const turboRun = toTurboRunWithConfig({
      turboRunItems: [],
      config: {
        contentMix: {
          carouselPercent: 20,
          imagePercent: 20,
          reelPercent: 20,
          storyPercent: '20',
          videoPercent: 20,
        },
        credits: { chargedCredits: '10' },
        platforms: ['instagram', 42],
        pricing: { includeMedia: 'yes' },
        source: 'calendar',
        topics: ['launch'],
      },
    } as never);

    expect(turboRun.config).toEqual({
      source: 'calendar',
      topics: ['launch'],
    });
  });

  it('preserves valid nested config values', () => {
    const turboRun = toTurboRunWithConfig({
      turboRunItems: [],
      config: {
        contentMix: {
          carouselPercent: 20,
          imagePercent: 20,
          reelPercent: 20,
          storyPercent: 20,
          videoPercent: 20,
        },
        credits: {
          chargedCredits: 8,
          refundedCredits: 2,
          reservationId: 'reservation',
          reservationSettledAt: '2026-09-04T10:00:00.000Z',
          settledAt: '2026-09-04T10:01:00.000Z',
          settlementSeq: 3,
        },
        platforms: ['instagram', 'tiktok'],
        pricing: {
          chatModelRoundCredits: null,
          includeMedia: true,
          qualityTier: 'balanced',
        },
        resumeCount: 1,
      },
    } as never);

    expect(turboRun.config).toMatchObject({
      contentMix: { storyPercent: 20 },
      credits: { chargedCredits: 8, settlementSeq: 3 },
      platforms: ['instagram', 'tiktok'],
      pricing: {
        chatModelRoundCredits: null,
        includeMedia: true,
        qualityTier: 'balanced',
      },
      resumeCount: 1,
    });
  });
});
