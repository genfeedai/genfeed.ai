import { notFound } from 'next/navigation';
import AdsScope from '@/features/ads/AdsScope';
import type { OrgRootAppEntryPageProps } from '@/props/layout/org-root-app-page.props';

const PAGES = new Set([
  'accounts',
  'campaigns',
  'create',
  'creatives',
  'overview',
  'recommendations',
]);

export default async function AdsOrganizationPage({
  params,
}: OrgRootAppEntryPageProps) {
  const { segments = [] } = await params;
  const isPage = segments.length === 1 && PAGES.has(segments[0]);
  if (segments.length > 0 && !isPage) notFound();
  // Never mount brand-owned reads in the organization scope.
  return <AdsScope>{null}</AdsScope>;
}
