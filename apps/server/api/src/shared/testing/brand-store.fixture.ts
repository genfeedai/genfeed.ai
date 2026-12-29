import {
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';

/** The first of `brands` that a Prisma `where` finds, filters combined with AND or OR included. */
export async function findStoredBrand<Brand extends object>(
  brands: readonly Brand[],
  where: object,
): Promise<Brand | null> {
  const tables = createInMemoryTables();
  brands.forEach((brand, position) => {
    tables.insert('brand', { ...brand, position });
  });
  const found = (await tables.model('brand').findFirst({
    where: where as Row,
  })) as { position: number } | null;
  return found ? brands[found.position] : null;
}
