import type { IUser } from '@genfeedai/contracts/interfaces';

export type UserStanding = 'active' | 'banned' | 'churned';

/** A ban holds until its expiry; a ban without an expiry is permanent. */
export function isUserBanned(
  user: Pick<IUser, 'banExpires' | 'banned'>,
  now: number = Date.now(),
): boolean {
  if (!user.banned) {
    return false;
  }
  if (!user.banExpires) {
    return true;
  }
  const expiresAt = new Date(user.banExpires).getTime();
  return Number.isNaN(expiresAt) || expiresAt > now;
}

/**
 * Where an account stands for the operator: banned wins, then churned (the
 * user unsubscribed from lifecycle email), otherwise active.
 */
export function getUserStanding(
  user: Pick<IUser, 'banExpires' | 'banned' | 'lifecycleEmailPreference'>,
  now: number = Date.now(),
): UserStanding {
  if (isUserBanned(user, now)) {
    return 'banned';
  }
  return user.lifecycleEmailPreference?.marketingUnsubscribedAt
    ? 'churned'
    : 'active';
}
