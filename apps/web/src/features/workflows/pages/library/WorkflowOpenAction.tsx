'use client';
import { getSystemWorkflowMetadata } from '@genfeedai/contracts/interfaces';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import WorkflowTemplateCardPreview from '../templates/WorkflowTemplateCardPreview';
import { templateIllustration } from '../templates/workflow-template-preview';
import WorkflowCardPreview from './WorkflowCardPreview';
import type { WorkflowLibraryItemProps } from './workflow-library.types';

/** The cover is the link. Selection and scheduling are independent controls. */
export default function WorkflowOpenAction({
  openHref,
  workflow,
}: Pick<WorkflowLibraryItemProps, 'openHref' | 'workflow'>) {
  const translate = useTranslations('common.automation.workflows.library');
  const source =
    workflow.metadata?.sourceTemplateId ??
    getSystemWorkflowMetadata(workflow.metadata)?.canonicalId;
  // Drafts created directly in the editor can predate source metadata.
  const key =
    typeof source === 'string'
      ? source
      : workflow.label.toLowerCase().trim().replaceAll(' ', '-');
  const previewId = `template-${key}`;
  const thumbnail =
    workflow.thumbnail || templateIllustration(previewId)?.posterUrl;
  return (
    <Link
      aria-label={translate('openWorkflow', { name: workflow.label })}
      href={openHref}
      className="block overflow-hidden rounded-xl"
    >
      {thumbnail ? (
        <WorkflowCardPreview
          name={workflow.label}
          thumbnail={thumbnail}
          nodes={workflow.nodes}
          edges={workflow.edges}
        />
      ) : (
        <WorkflowTemplateCardPreview
          name={workflow.label}
          nodes={workflow.nodes}
          edges={workflow.edges}
          previewId={previewId}
        />
      )}
    </Link>
  );
}
