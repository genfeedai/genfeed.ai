import { notFound } from 'next/navigation';
import AdsScope from '@/features/ads/AdsScope';
import type { OrgRootAppEntryPageProps } from '@/props/layout/org-root-app-page.props';

export default async function AdsOrganizationPage({
  params,
}: OrgRootAppEntryPageProps) {
  const { segments = [] } = await params;
  const isCampaigns = segments.length === 1 && segments[0] === 'campaigns';
  if (segments.length > 0 && !isCampaigns) notFound();
  // Never mount brand-owned reads in the organization scope.
  return <AdsScope>{null}</AdsScope>;
}
