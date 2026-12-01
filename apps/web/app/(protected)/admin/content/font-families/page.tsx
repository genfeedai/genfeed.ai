import { PageScope } from '@genfeedai/contracts';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import FontFamiliesList from './font-families-list';

export const generateMetadata = createAdminPageMetadata('fontFamilies');

export default function FontFamiliesPage() {
  return <FontFamiliesList scope={PageScope.SUPERADMIN} />;
}
