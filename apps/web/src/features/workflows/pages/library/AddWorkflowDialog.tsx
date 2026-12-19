'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { Button } from '@ui/primitives/button';
import { MessageSquarePlus, Plus } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import CreationDialog from '@/components/creation-dialog/CreationDialog';
import type { AddWorkflowDialogProps } from '@/features/workflows/props/add-workflow-dialog.props';
import { useOpenAgentConversation } from '@/hooks/agent/use-open-agent-conversation/use-open-agent-conversation';
import WorkflowMarketplace from './WorkflowMarketplace';

function buildWorkflowSetupPrompt(brandId?: string): string {
  const brand = brandId ? ` Brand id: ${brandId}.` : '';
  return `Help me create a workflow. Ask what it should make, from which inputs, and whether it runs on a schedule. Then save it with create_workflow.${brand}`;
}

/**
 * Adds a workflow from the template catalog in one click. Anything custom
 * starts in the blank editor or in the agent conversation.
 */
export default function AddWorkflowDialog({
  isOpen,
  onOpenChange,
}: AddWorkflowDialogProps) {
  const translate = useTranslations('common.automation.workflows.creation');
  const { href } = useOrgUrl();
  const { brandId } = useCollectionScope();
  const openAgentConversation = useOpenAgentConversation();

  const handleDescribeInChat = () => {
    onOpenChange(false);
    openAgentConversation(buildWorkflowSetupPrompt(brandId));
  };

  return (
    <CreationDialog
      description={translate('description')}
      footerActions={
        <div className="flex flex-wrap items-center gap-2 sm:shrink-0 sm:flex-nowrap">
          <Button asChild variant={ButtonVariant.SECONDARY} withWrapper={false}>
            <Link href={href(APP_ROUTES.AUTOMATION.WORKFLOWS_NEW)}>
              <Plus className="size-4" />
              {translate('startFromScratch')}
            </Link>
          </Button>
          <Button
            icon={<MessageSquarePlus className="size-4" />}
            label={translate('describeInChat')}
            onClick={handleDescribeInChat}
            variant={ButtonVariant.SECONDARY}
          />
        </div>
      }
      footerDescription={translate('customDescription')}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={translate('title')}
    >
      <Suspense fallback={null}>
        <WorkflowMarketplace />
      </Suspense>
    </CreationDialog>
  );
}
