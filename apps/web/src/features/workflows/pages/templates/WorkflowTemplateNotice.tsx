import { ButtonSize } from '@genfeedai/contracts';
import BuyerOnly from '@ui/billing/buyer-only/BuyerOnly';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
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
      <Alert>
        <AlertDescription>{translate('subscriptionRequired')}</AlertDescription>
        <AlertActions>
          {previewAction}
          <BuyerOnly>
            <Button size={ButtonSize.SM} asChild withWrapper={false}>
              <Link href={subscriptionHref}>
                {translate('actions.manageSubscription')}
              </Link>
            </Button>
          </BuyerOnly>
        </AlertActions>
      </Alert>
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
