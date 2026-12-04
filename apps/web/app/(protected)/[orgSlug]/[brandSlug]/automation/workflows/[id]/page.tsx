import { createPageMetadata } from '@helpers/media/metadata/page-metadata.helper';
import { Suspense } from 'react';
import type { WorkflowDetailPageProps } from '@/features/automation/props/workflow-detail-page.props';
import WorkflowDetailContent from './workflow-detail-content';

export const generateMetadata = createPageMetadata('Agent Workflow Editor');

export default function WorkflowDetailPage({
  params,
  searchParams,
}: WorkflowDetailPageProps) {
  return (
    <Suspense fallback={null}>
      <WorkflowDetailContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}
