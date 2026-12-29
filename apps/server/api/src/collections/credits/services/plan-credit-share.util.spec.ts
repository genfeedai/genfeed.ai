import {
  type CreditReset,
  computePlanShares,
  isShareActive,
  planEndMetadata,
  planSharesMetadata,
} from '@api/collections/credits/services/plan-credit-share.util';
import { describe, expect, it } from 'vitest';

const reset = (fields: Partial<CreditReset> = {}): CreditReset => ({
  amount: 1000,
  createdAt: new Date('2026-08-10T00:00:00.000Z'),
  id: 'reset-own',
  metadata: planEndMetadata(new Date('2026-09-10T00:00:00.000Z')),
  organizationId: 'org-own',
  source: 'monthly',
  ...fields,
});

const otherShare = {
  amount: 400,
  endsAt: '2026-08-20T00:00:00.000Z',
  granted: 2000,
  organizationId: 'org-other',
};

describe('computePlanShares', () => {
  it('has no shares before the first reset', () => {
    expect(computePlanShares([], 500)).toEqual([]);
  });

  it('takes what was spent from the share that ends soonest', () => {
    const resets = [reset({ metadata: planSharesMetadata([otherShare]) })];

    expect(computePlanShares(resets, 1100)).toMatchObject([
      { amount: 1000, organizationId: 'org-own' },
      { amount: 100, granted: 2000, organizationId: 'org-other' },
    ]);
  });

  it('keeps a listed share that is fully spent, so it is not taken for a new one', () => {
    const resets = [
      reset({ metadata: planSharesMetadata([otherShare]) }),
      reset({ amount: 2000, organizationId: 'org-other' }),
    ];

    expect(computePlanShares(resets, 1000)).toMatchObject([
      { amount: 1000, organizationId: 'org-own' },
      { amount: 0, organizationId: 'org-other' },
    ]);
  });

  it('gives an unlisted organization only what the listed ones cannot explain', () => {
    const resets = [
      reset(),
      reset({ amount: 2000, organizationId: 'org-other' }),
    ];

    expect(computePlanShares(resets, 1000)).toHaveLength(1);
    expect(computePlanShares(resets, 1300)).toMatchObject([
      { amount: 1000, organizationId: 'org-own' },
      { amount: 300, granted: 300, organizationId: 'org-other' },
    ]);
  });

  it('never splits more than was granted or less than nothing', () => {
    expect(computePlanShares([reset()], 9999)).toMatchObject([
      { amount: 1000 },
    ]);
    expect(computePlanShares([reset()], -50)).toMatchObject([{ amount: 0 }]);
  });

  it.each([
    ['monthly', '2026-09-10T00:00:00.000Z'],
    ['change_to_monthly', '2026-09-10T00:00:00.000Z'],
    ['yearly', '2027-08-10T00:00:00.000Z'],
    ['change_to_yearly', '2027-08-10T00:00:00.000Z'],
    [null, '2027-08-10T00:00:00.000Z'],
  ])(
    'ends a %s reset without a recorded end by its plan length',
    (source, endsAt) => {
      expect(
        computePlanShares([reset({ metadata: null, source })], 1000),
      ).toMatchObject([{ endsAt }]);
    },
  );

  it('ignores malformed shares', () => {
    const metadata = {
      planShares: [null, 'x', { ...otherShare, endsAt: 'soon' }],
    };

    expect(computePlanShares([reset({ metadata })], 1500)).toHaveLength(1);
  });
});

describe('isShareActive', () => {
  it('ends exactly at the end date', () => {
    const end = new Date(otherShare.endsAt);

    expect(isShareActive(otherShare, new Date(end.getTime() - 1))).toBe(true);
    expect(isShareActive(otherShare, end)).toBe(false);
  });
});
