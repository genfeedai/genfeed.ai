import type { MembersService } from '@api/collections/members/services/members.service';

type Membership = Awaited<ReturnType<MembersService['findOne']>>;

/**
 * Membership rows a guard already read for one request, so a later guard on the
 * same request does not read the same row again. Keyed by the request object:
 * nothing outlives the request or is shared between two, so a role change or
 * revocation applies to the next request as before.
 */
const requestMemberships = new WeakMap<object, Map<string, Membership>>();

export function recordRequestMembership(
  request: object,
  organizationId: string,
  userId: string,
  member: Membership,
): void {
  const memberships =
    requestMemberships.get(request) ?? new Map<string, Membership>();
  memberships.set(`${organizationId}:${userId}`, member);
  requestMemberships.set(request, memberships);
}

/** `undefined` when nothing was read; `null` when the read found no member. */
export function readRequestMembership(
  request: object,
  organizationId: string,
  userId: string,
): Membership | undefined {
  return requestMemberships.get(request)?.get(`${organizationId}:${userId}`);
}
