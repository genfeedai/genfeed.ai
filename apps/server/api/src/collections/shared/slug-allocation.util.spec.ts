import {
  isPrismaUniqueConstraintError,
  isSlugUniqueConstraintError,
  nextSlugCandidate,
  slugAllocationBase,
} from '@api/collections/shared/slug-allocation.util';
import { uniqueViolation } from '@api/shared/testing/unique-violation.fixture';

describe('slug-allocation.util', () => {
  describe('isPrismaUniqueConstraintError', () => {
    it('detects P2002', () => {
      expect(isPrismaUniqueConstraintError({ code: 'P2002' })).toBe(true);
      expect(isPrismaUniqueConstraintError({ code: 'P2025' })).toBe(false);
      expect(isPrismaUniqueConstraintError(null)).toBe(false);
    });
  });

  describe('isSlugUniqueConstraintError', () => {
    it.each([['brands_slug_key'], ['organizations_slug_key']])(
      'accepts the index %s',
      (index) => {
        expect(isSlugUniqueConstraintError(uniqueViolation(index))).toBe(true);
      },
    );

    it('still retries when the error names no index', () => {
      expect(isSlugUniqueConstraintError(uniqueViolation())).toBe(true);
    });

    it.each([
      [uniqueViolation('organizations_pkey')],
      [uniqueViolation('brands_pkey')],
      [new Error('boom')],
      [null],
    ])('rejects %s', (error) => {
      expect(isSlugUniqueConstraintError(error)).toBe(false);
    });
  });

  describe('nextSlugCandidate', () => {
    it('returns the preferred slug then successive allocator suffixes', () => {
      expect(nextSlugCandidate('acme', 0)).toBe('acme');
      expect(nextSlugCandidate('acme', 1)).toBe('acme-2');
      expect(nextSlugCandidate('acme', 2)).toBe('acme-3');
    });

    it('continues from a preallocated suffix after a race', () => {
      expect(nextSlugCandidate('acme-17', 1)).toBe('acme-18');
      expect(nextSlugCandidate('acme-17', 2)).toBe('acme-19');
    });
  });

  describe('slugAllocationBase', () => {
    it('peels trailing allocator suffixes', () => {
      expect(slugAllocationBase('acme')).toBe('acme');
      expect(slugAllocationBase('acme-2')).toBe('acme');
      expect(slugAllocationBase('acme-studio')).toBe('acme-studio');
    });
  });
});
