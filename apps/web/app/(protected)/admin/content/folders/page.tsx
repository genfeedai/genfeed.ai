import { PageScope } from '@genfeedai/contracts';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import FoldersList from './folders-list';

export const generateMetadata = createAdminPageMetadata('folders');

export default function FoldersPage() {
  return <FoldersList scope={PageScope.SUPERADMIN} />;
}
