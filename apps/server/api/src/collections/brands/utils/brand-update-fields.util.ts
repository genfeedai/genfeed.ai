import type { UpdateBrandDto } from '@api/collections/brands/dto/update-brand.dto';

/**
 * Drop the CRUD session aliases (`brand`, `organization`, `user`): Prisma
 * reads them as nested relation inputs, and authorization already used them.
 */
export function toBrandUpdateFields(
  updateDto: Partial<UpdateBrandDto>,
): UpdateBrandDto {
  const {
    brand: _brand,
    brandId: _brandId,
    organization: _organization,
    user: _owner,
    userId: _ownerId,
    ...brandFields
  } = updateDto as Partial<UpdateBrandDto> & {
    brand?: unknown;
    brandId?: unknown;
    organization?: unknown;
    user?: unknown;
    userId?: unknown;
  };

  // Drop declared-but-absent DTO fields so Prisma never sees `undefined`
  // values (class-field semantics materialize them on the instance).
  return Object.fromEntries(
    Object.entries(brandFields).filter(([, value]) => value !== undefined),
  ) as UpdateBrandDto;
}
