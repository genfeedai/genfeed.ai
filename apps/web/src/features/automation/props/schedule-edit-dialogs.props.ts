import type { ScheduledConversation } from '@genfeedai/services/automation/scheduled-conversations.service';

/** Agents edit their schedule on their own page, not in a dialog. */
export interface ScheduleEditTarget {
  id: string;
  kind: 'conversation' | 'workflow';
}

export interface ScheduleEditDialogsProps {
  brandId?: string;
  conversations: readonly ScheduledConversation[];
  editing: ScheduleEditTarget | null;
  onClose: () => void;
  onSaved: () => void;
}
