import { CreatorEarningsController } from '@api/collections/creator-payments/controllers/creator-earnings.controller';
import { CreatorSubscriptionsController } from '@api/collections/creator-payments/controllers/creator-subscriptions.controller';
import { ROLES_KEY } from '@api/helpers/decorators/roles/roles.decorator';
import { ASSIGNED_BRANDS_ONLY_KEY } from '@api/helpers/decorators/scopes/assigned-brands-only.decorator';
import { MemberRole } from '@genfeedai/contracts';
import { describe, expect, it } from 'vitest';

const rolesOf = (handler: unknown): unknown =>
  Reflect.getMetadata(ROLES_KEY, handler as object);

describe('creator subscription routes (#9793)', () => {
  it.each([['listOutgoing'], ['setOutgoingCancelAtPeriodEnd']] as const)(
    '%s is limited to workspace owners and admins',
    (route) => {
      expect(rolesOf(CreatorSubscriptionsController.prototype[route])).toEqual([
        MemberRole.OWNER,
        MemberRole.ADMIN,
      ]);
    },
  );

  it('keeps the reader-side cancel open to any signed-in member', () => {
    expect(
      rolesOf(CreatorSubscriptionsController.prototype.setCancelAtPeriodEnd),
    ).toBeUndefined();
  });

  it('holds a member to their brands on earnings and prices, not on what they read', () => {
    const isHeld = (target: unknown) =>
      Reflect.getMetadata(ASSIGNED_BRANDS_ONLY_KEY, target as object) ===
      'analytics';
    const { listMine, listPlans, subscribe } =
      CreatorSubscriptionsController.prototype;

    expect(isHeld(CreatorEarningsController)).toBe(true);
    expect(isHeld(listPlans)).toBe(true);
    // These name other organizations' brands, which no assignment covers.
    expect(isHeld(CreatorSubscriptionsController)).toBe(false);
    expect(isHeld(listMine)).toBe(false);
    expect(isHeld(subscribe)).toBe(false);
  });
});
