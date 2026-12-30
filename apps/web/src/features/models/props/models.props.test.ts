import { describe, expect, it } from 'vitest';
import { resolveAdminModelFilters } from './models.props';

describe('admin catalog filters', () => {
  it('keeps categories, providers and status independent and rejects unknown values', () => {
    expect(
      resolveAdminModelFilters(
        new URLSearchParams(
          'category=image&category=video&category=invalid&provider=replicate&provider=fal&provider=invalid&status=inactive',
        ),
      ),
    ).toEqual({
      categories: ['image', 'video'],
      lifecycles: ['RECOMMENDED', 'AVAILABLE'],
      providers: ['replicate', 'fal'],
      statuses: ['inactive'],
      systemUse: [],
    });
  });
  it('shows active models until the operator clears the status', () => {
    expect(resolveAdminModelFilters(new URLSearchParams()).statuses).toEqual([
      'active',
    ]);
    expect(
      resolveAdminModelFilters(new URLSearchParams('status=all')).statuses,
    ).toEqual([]);
  });
});

describe('admin lifecycle and system use filters', () => {
  it('hides legacy and retired models until the operator asks for them', () => {
    expect(resolveAdminModelFilters(new URLSearchParams()).lifecycles).toEqual([
      'RECOMMENDED',
      'AVAILABLE',
    ]);
    expect(
      resolveAdminModelFilters(
        new URLSearchParams('lifecycle=LEGACY&lifecycle=invalid'),
      ).lifecycles,
    ).toEqual(['LEGACY']);
  });
  it('lets lifecycle=all clear the default', () => {
    expect(
      resolveAdminModelFilters(new URLSearchParams('lifecycle=all')).lifecycles,
    ).toEqual([]);
  });
  it('keeps the known system use values and drops the rest', () => {
    expect(
      resolveAdminModelFilters(
        new URLSearchParams('system=upgrade&system=none&system=bogus'),
      ).systemUse,
    ).toEqual(['upgrade', 'none']);
  });
});
