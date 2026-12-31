import StudioTurboProjectRoute from '@app/(protected)/[orgSlug]/[brandSlug]/turbo/[projectId]/StudioTurboProjectRoute';
import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import Loading from '@ui/loading/default/Loading';
import { Suspense } from 'react';
import type { StudioProjectPageProps } from '@/props/pages/page.props';

export const generateMetadata = createPageMetadata('Turbo project');

export default function StudioTurboProjectPage({
  params,
}: StudioProjectPageProps) {
  return (
    <Suspense fallback={<Loading />}>
      <StudioTurboProjectRoute params={params} />
    </Suspense>
  );
}
