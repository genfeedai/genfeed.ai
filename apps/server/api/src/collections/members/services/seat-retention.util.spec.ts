import { describe, expect, it } from 'vitest';
import { excessSeats } from './seat-retention.util';

const at = new Date(5000);
const member = (id: string, key: string, joined: number) => ({
  id,
  role: { key },
  createdAt: new Date(joined),
});
const active = [
  member('c', 'creator', 1),
  member('b', 'owner', 3),
  member('a', 'owner', 3),
  member('d', 'admin', 2),
  member('e', 'owner', 4),
  member('f', 'user', 0),
];
const excess = (grant: number, memberIds: string[] = [], effectiveAt = at) =>
  excessSeats(active, 'team', 'free', grant, at, {
    memberIds,
    effectiveAt,
  }).map((m) => m.id);
describe('Cloud seat retention', () => {
  it('orders owners, admins, members by join time then ID, respecting stored grants', () => {
    expect(excess(1)).toEqual(['b', 'e', 'd', 'f', 'c']);
    expect(excess(4)).toEqual(['f', 'c']);
    expect(excess(6)).toEqual([]);
  });
  it('honors a selected owner and teammate, replacing departed selections deterministically', () => {
    expect(excess(2, ['b', 'c'])).toEqual(['a', 'e', 'd', 'f']);
    expect(excess(2, ['departed', 'c'])).toEqual(['b', 'e', 'd', 'f']);
  });
  it('does not apply future selections to an immediate downgrade', () => {
    expect(excess(1, ['b'], new Date(6000))).toEqual(excess(1));
  });
  it('leaves renewals and upgrades alone', () => {
    for (const tier of ['team', 'scale'])
      expect(excessSeats(active, 'team', tier, 1, at)).toEqual([]);
  });
});
