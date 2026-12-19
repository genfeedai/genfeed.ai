import { Suspense } from 'react';
import WorkspacePagePending from '@/components/shell/workspace-frame-skeleton/WorkspacePagePending';
import BrandIndexRedirect from './BrandIndexRedirect';

export default function BrandIndexPage() {
  return (
    <Suspense fallback={<WorkspacePagePending />}>
      <BrandIndexRedirect />
    </Suspense>
  );
}
