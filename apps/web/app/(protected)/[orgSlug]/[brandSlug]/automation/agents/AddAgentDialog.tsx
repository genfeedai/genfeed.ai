import { ButtonVariant } from '@genfeedai/contracts';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { Button } from '@ui/primitives/button';
import { MessageSquarePlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import CreationDialog from '@/components/creation-dialog/CreationDialog';
import type { AddAgentDialogProps } from '@/features/automation/props/add-agent-dialog.props';
import { useOpenAgentConversation } from '@/hooks/agent/use-open-agent-conversation/use-open-agent-conversation';
import ContentTeamHirePage from '../hire/ContentTeamHirePage';
import { buildContentAgentSetupPrompt } from './content-agent-prompts';

/**
 * Hires an agent: a marketplace agent activates in one click, and anything
 * custom is described in the agent conversation, which saves it.
 */
export default function AddAgentDialog({
  isOpen,
  onCreated,
  onOpenChange,
}: AddAgentDialogProps) {
  const translate = useTranslations('common.automation.agentCreation');
  const { brandId } = useCollectionScope();
  const openAgentConversation = useOpenAgentConversation();

  const handleCreated = async () => {
    onOpenChange(false);
    await onCreated();
  };

  const handleHireFromChat = () => {
    if (!brandId) {
      return;
    }
    onOpenChange(false);
    openAgentConversation(buildContentAgentSetupPrompt(brandId));
  };

  return (
    <CreationDialog
      description={translate('description')}
      footerActions={
        <Button
          icon={<MessageSquarePlus className="size-4" />}
          isDisabled={!brandId}
          label={translate('hireFromChat')}
          onClick={handleHireFromChat}
          variant={ButtonVariant.SECONDARY}
        />
      }
      footerDescription={translate('hireFromChatDescription')}
      isOpen={isOpen}
      onOpenChange={onOpenChange}
      title={translate('title')}
    >
      <ContentTeamHirePage isEmbedded onCreated={handleCreated} />
    </CreationDialog>
  );
}
