import OrgRootAppEntry from '@app/(protected)/[orgSlug]/~/[orgRootApp]/[[...segments]]/org-root-app-entry';
import type { OrgRootAppEntryPageProps } from '@/props/layout/org-root-app-page.props';
import OrgCampaignSurface from './org-campaign-surface';

export default function OrgCampaignPage(props: OrgRootAppEntryPageProps) {
  return (
    <OrgRootAppEntry>
      <OrgCampaignSurface {...props} />
    </OrgRootAppEntry>
  );
}
