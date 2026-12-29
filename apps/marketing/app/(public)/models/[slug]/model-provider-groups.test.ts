import type { PublicModelProviderOffer } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import { groupOffersByProvider } from './model-provider-groups';

function offer(id: string, provider: string): PublicModelProviderOffer {
  return { endpoint: id, id, isActive: true, isPrimary: false, provider };
}

describe('groupOffersByProvider', () => {
  it('groups endpoints under one provider and keeps first-seen order', () => {
    const groups = groupOffersByProvider([
      offer('a', 'fal'),
      offer('b', 'replicate'),
      offer('c', 'fal'),
      offer('d', 'fal'),
    ]);

    expect(groups.map((group) => group.provider)).toEqual(['fal', 'replicate']);
    expect(groups[0]?.offers.map((item) => item.id)).toEqual(['a', 'c', 'd']);
    expect(groups[1]?.offers).toHaveLength(1);
  });
});
