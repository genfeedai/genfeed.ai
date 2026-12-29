import { ScheduledConversationDialog } from '@/features/automation/components/ScheduledConversationDialog';
import type { ScheduleEditDialogsProps } from '@/features/automation/props/schedule-edit-dialogs.props';
import { WorkflowScheduleDialog } from '@/features/workflows/components/schedule/WorkflowScheduleDialog';

/** The edit dialog of one schedule, for the calendar and the schedules list. */
export function ScheduleEditDialogs({
  brandId,
  conversations,
  editing,
  onClose,
  onSaved,
}: ScheduleEditDialogsProps) {
  const handleOpenChange = (isOpen: boolean) => {
    if (!isOpen) onClose();
  };

  if (editing?.kind === 'workflow') {
    return (
      <WorkflowScheduleDialog
        isOpen
        onOpenChange={handleOpenChange}
        onSaved={onSaved}
        workflowId={editing.id}
      />
    );
  }

  const conversation = conversations.find(({ id }) => id === editing?.id);
  return conversation ? (
    <ScheduledConversationDialog
      brandId={brandId}
      conversation={conversation}
      key={conversation.id}
      onOpenChange={handleOpenChange}
      onSaved={onSaved}
    />
  ) : null;
}
