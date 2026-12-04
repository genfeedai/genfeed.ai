import { notFound } from 'next/navigation';
import type { WorkflowDetailPageProps } from '@/features/automation/props/workflow-detail-page.props';
import WorkflowDetailPageClient from './WorkflowDetailPageClient';

const RESERVED_WORKFLOW_PATHS = new Set(['executions', 'templates']);

export default async function WorkflowDetailContent({
  params,
  searchParams,
}: WorkflowDetailPageProps) {
  const [{ id }, { execution }] = await Promise.all([params, searchParams]);

  if (RESERVED_WORKFLOW_PATHS.has(id)) {
    notFound();
  }

  return (
    <WorkflowDetailPageClient initialExecutionId={execution} workflowId={id} />
  );
}
