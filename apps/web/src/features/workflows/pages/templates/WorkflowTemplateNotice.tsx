import { ButtonSize } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { WorkflowTemplateNoticeProps } from '@/features/workflows/props/workflow-templates-page.props';

/** Why templates cannot be used, or why the last attempt to use one failed. */
export default function WorkflowTemplateNotice({
  actionError,
  errorAction,
  isPreviewOnly,
  previewAction,
  subscriptionHref,
}: WorkflowTemplateNoticeProps) {
  const translate = useTranslations('pages.workflows.templates');

  if (isPreviewOnly) {
    return (
      <div className="flex flex-col gap-3 rounded-lg border border-border p-3 sm:flex-row sm:flex-wrap sm:items-center">
        <InlineMessage className="sm:min-w-56 sm:flex-1" tone="muted">
          {translate('subscriptionRequired')}
        </InlineMessage>
        {previewAction}
        <Button size={ButtonSize.SM} asChild withWrapper={false}>
          <Link href={subscriptionHref}>
            {translate('actions.manageSubscription')}
          </Link>
        </Button>
      </div>
    );
  }

  if (!actionError || actionError.subscriptionScope) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <InlineMessage tone="error">
        {actionError.detail ?? translate(`errors.${actionError.key}`)}
      </InlineMessage>
      {errorAction}
    </div>
  );
}
