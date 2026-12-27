import { findRecordOutsideBrands } from '@api/collections/api-keys/utils/find-record-outside-brands.util';
import {
  getBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const OTHER_BRAND = 'brand-other';

/** One row of another brand, hidden from a limited caller as the database does. */
const holding = (id: string) => ({
  findFirst: async ({ where }: { where: { id: { in: string[] } } }) =>
    where.id.in.includes(id) && (getBrandLimit()?.includes(OTHER_BRAND) ?? true)
      ? { id }
      : null,
});

const prisma = asPrismaService({
  brand: holding(OTHER_BRAND),
  credential: holding('account-other'),
  ingredient: holding('ingredient-other'),
  post: holding('post-other'),
});

describe('findRecordOutsideBrands', () => {
  it.each([
    ['Brand', OTHER_BRAND],
    ['Credential', 'account-other'],
    ['Ingredient', 'ingredient-other'],
    ['Post', 'post-other'],
  ])(
    'finds a %s of another brand inside the caller limit',
    async (kind, id) => {
      const find = (ids: string[]) =>
        runWithBrandLimit(['brand-own'], () =>
          findRecordOutsideBrands(prisma, 'org-1', ['brand-own'], ids),
        );

      expect(await find(['unknown', id])).toBe(kind);
      expect(await find(['unknown'])).toBeNull();
    },
  );
});
