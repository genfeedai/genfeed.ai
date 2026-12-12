import type { FolderDocument } from '@api/collections/folders/schemas/folder.schema';

/**
 * Prisma `OR` branches for the folders a member sees: the organization's
 * shared folders, plus the current brand's private folders when a brand is set.
 *
 * Built with scalar foreign keys (`brandId`, `organizationId`), not relation
 * accessors: `{ brand: null }` is an invalid relation filter and crashed list
 * queries in production (#565).
 */
export function buildFolderScope(
  organizationId: string,
  brandId?: string,
): Array<Record<string, unknown>> {
  const scope: Array<Record<string, unknown>> = [
    { brandId: null, organizationId },
  ];
  if (brandId) {
    scope.push({ brandId, organizationId });
  }
  return scope;
}

/**
 * Whether a member of `organizationId` working in `brandId` may see and edit
 * `folder`: a live folder of that organization that is shared or belongs to
 * that brand. The REST folder routes and the agent Library tools share it.
 */
export function isFolderInScope(
  folder: Pick<FolderDocument, 'brandId' | 'isDeleted' | 'organizationId'>,
  organizationId: string,
  brandId?: string,
): boolean {
  const folderBrandId = folder.brandId?.toString();

  return (
    folder.isDeleted !== true &&
    Boolean(organizationId) &&
    folder.organizationId === organizationId &&
    (!folderBrandId || folderBrandId === brandId)
  );
}
