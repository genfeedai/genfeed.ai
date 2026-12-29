'use client';

import {
  createLibraryFolderQuery,
  getLibraryFolderOwnerId,
  getLibraryFolderScope,
} from '@app/(protected)/[orgSlug]/[brandSlug]/library/library-folder-scope';
import type { PageScope } from '@genfeedai/contracts';
import type { IFolder, IQueryParams } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { FoldersService } from '@services/content/folders.service';
import { useQuery } from '@tanstack/react-query';
import { useCanReadBrandData } from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';

/** Read again by anything that creates or removes Library folders. */
export const LIBRARY_FOLDERS_QUERY_KEY = 'library-sidebar-folders';

/**
 * The folders of the Library the member is looking at: the brand's own plus
 * organization-wide ones, or the organization's on the all-brands view. The
 * sidebar and the bulk Move action read the same cached list.
 */
export function useLibraryFolders({
  isEnabled = true,
}: {
  isEnabled?: boolean;
} = {}) {
  const { brandId, organizationId } = useCollectionScope();
  const canReadBrandData = useCanReadBrandData();
  const folderScope: PageScope = getLibraryFolderScope(brandId);
  const folderOwnerId = getLibraryFolderOwnerId(
    folderScope,
    brandId,
    organizationId,
  );
  const getFoldersService = useAuthedService((token: string) =>
    FoldersService.getInstance(token),
  );

  const { data: folders = [], ...query } = useQuery<IFolder[]>({
    enabled: canReadBrandData && isEnabled && Boolean(folderOwnerId),
    queryFn: async () => {
      const service = await getFoldersService();
      const params: IQueryParams = createLibraryFolderQuery(
        folderScope,
        brandId,
        organizationId,
      );

      return service.findAll(params);
    },
    queryKey: [LIBRARY_FOLDERS_QUERY_KEY, folderScope, folderOwnerId],
  });

  return { ...query, brandId, folderScope, folders };
}
