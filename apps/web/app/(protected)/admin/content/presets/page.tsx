import { PageScope } from '@genfeedai/contracts';
import { createAdminPageMetadata } from '@/server/admin-page-metadata.server';
import PresetsList from './presets-list';

export const generateMetadata = createAdminPageMetadata('presets');

export default function PresetsPage() {
  return <PresetsList scope={PageScope.SUPERADMIN} />;
}
