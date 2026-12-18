import { resolveEffectiveSeatsLimit } from '@api/collections/organization-settings/utils/seat-policy.util';
import { MemberRole } from '@genfeedai/contracts';

interface SeatMember {
  id: string;
  role: { key: string };
  createdAt: Date;
}

function rank(member: SeatMember) {
  switch (member.role.key) {
    case MemberRole.OWNER:
      return 0;
    case MemberRole.ADMIN:
      return 1;
    default:
      return 2;
  }
}

function byPriority(a: SeatMember, b: SeatMember) {
  return (
    rank(a) - rank(b) ||
    a.createdAt.getTime() - b.createdAt.getTime() ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  );
}

// Only the effective tier transition may suspend seats. A future selection is
// tied to the scheduled instant so an abandoned choice cannot apply early.
export function excessSeats<T extends SeatMember>(
  active: readonly T[],
  currentTier: string | null,
  nextTier: string,
  grant: number,
  effectiveAt: Date,
  selection?: { effectiveAt: Date; memberIds: readonly string[] } | null,
): T[] {
  const capacity = resolveEffectiveSeatsLimit(nextTier, grant);
  const previous = resolveEffectiveSeatsLimit(currentTier, grant);
  if (
    capacity === null ||
    (previous !== null && previous <= capacity) ||
    active.length <= capacity
  )
    return [];
  const sorted = [...active].sort(byPriority);
  const selected = new Set(
    selection?.effectiveAt.getTime() === effectiveAt.getTime()
      ? selection.memberIds
      : [],
  );
  const preferred = sorted.filter((member) => selected.has(member.id));
  const owner = sorted.find((member) => rank(member) === 0);
  // A selected owner can replace the default owner. Never leave a workspace
  // without an active owner if a selected member has since left or changed role.
  const retained = new Set<string>();
  if (owner)
    retained.add((preferred.find((member) => rank(member) === 0) ?? owner).id);
  for (const member of [...preferred, ...sorted]) {
    if (retained.size >= capacity) break;
    retained.add(member.id);
  }
  return sorted.filter((member) => !retained.has(member.id));
}
