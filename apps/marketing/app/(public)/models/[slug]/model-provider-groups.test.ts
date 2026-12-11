import type { PublicModelProviderOffer } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import { groupRowsByProvider } from './model-provider-groups';

function row(id: string, provider: string) {
  return { offer: { id, provider } as PublicModelProviderOffer };
}

describe('groupRowsByProvider', () => {
  it('groups endpoints under one provider and keeps first-seen order', () => {
    const groups = groupRowsByProvider([
      row('a', 'fal'),
      row('b', 'replicate'),
      row('c', 'fal'),
      row('d', 'fal'),
    ]);

    expect(groups.map((group) => group.provider)).toEqual(['fal', 'replicate']);
    expect(groups[0]?.rows.map((item) => item.offer.id)).toEqual([
      'a',
      'c',
      'd',
    ]);
    expect(groups[1]?.rows).toHaveLength(1);
  });
});
