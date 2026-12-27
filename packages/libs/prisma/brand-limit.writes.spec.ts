import { describe, expect, it } from 'vitest';
import { BrandWriteLimit } from './brand-limit.writes';

describe('BrandWriteLimit on a list of brands', () => {
  const update = (brands: unknown) =>
    new BrandWriteLimit(['a', 'b']).data('Member', { brands }, 'update').data;

  it("replaces only the caller's part of the list", () => {
    expect(update({ set: [{ id: 'a' }] })).toEqual({
      brands: { connect: [{ id: 'a' }], disconnect: [{ id: 'b' }] },
    });
  });

  it("empties only the caller's part of the list", () => {
    expect(update({ set: [] })).toEqual({
      brands: { connect: [], disconnect: [{ id: 'a' }, { id: 'b' }] },
    });
  });

  it('refuses a brand the caller does not have', () => {
    expect(() => update({ set: [{ id: 'c' }] })).toThrow();
  });
});
