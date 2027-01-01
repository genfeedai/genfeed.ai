import ClipperWorkspace from '@app/(protected)/[orgSlug]/[brandSlug]/clipper/ClipperWorkspace';
import type { StudioProjectPageProps } from '@/props/pages/page.props';

/** Resolve the real request-time id instead of a cached client placeholder. */
export default async function StudioClipperProjectRoute({
  params,
}: StudioProjectPageProps) {
  const { projectId } = await params;
  return <ClipperWorkspace projectId={projectId} />;
}
