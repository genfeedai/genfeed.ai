'use client';
import { ButtonVariant } from '@genfeedai/contracts';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Copy, Plus, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { EmptyWorkflowStateProps } from '@/features/workflows/props/add-workflow-dialog.props';
import { workflowTemplatesTabPath } from '../workflow-library-tabs';

export default function EmptyWorkflowState({
  onCreate,
}: EmptyWorkflowStateProps) {
  const { href } = useOrgUrl();
  const translate = useTranslations('common.automation.workflows.library');

  return (
    <EmptyState
      surface="card"
      icon={Sparkles}
      title={translate('emptyTitle')}
      actions={
        <div className="flex flex-wrap items-center justify-center gap-3">
          <Link href={href(workflowTemplatesTabPath())}>
            <Button
              label={translate('emptyActionTemplates')}
              variant={ButtonVariant.SECONDARY}
              icon={<Copy className="size-4" />}
            />
          </Link>
          <Button
            label={translate('emptyActionCreate')}
            onClick={onCreate}
            variant={ButtonVariant.DEFAULT}
            icon={<Plus className="size-4" />}
          />
        </div>
      }
    />
  );
}
