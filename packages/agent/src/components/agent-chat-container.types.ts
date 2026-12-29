import type { AgentChatMessage as AgentChatMessageType } from '@genfeedai/agent/models/agent-chat.model';
import type { SuggestedAction } from '@genfeedai/agent/models/agent-suggested-action.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import type { KnowledgeSelection } from '@genfeedai/contracts/interfaces';
import type { ReactNode } from 'react';

export interface AgentChatContainerProps {
  apiService: AgentApiService;
  /** Knowledge selection sent with every turn from the composer. */
  knowledgeSelection?: KnowledgeSelection;
  /** Host-provided Knowledge picker rendered inside the composer. */
  knowledgeSection?: ReactNode;
  /** Host-provided control beside the runtime picker of the composer. */
  composerAction?: ReactNode;
  /**
   * When set (archived thread), the prompt bar is replaced by an alert +
   * Unarchive control. Cleared after a successful unarchive.
   */
  /** Why nobody can write here now; with `isReadOnly` it replaces the prompt bar. */
  readOnlyNotice?: string | null;
  isLoadingThread?: boolean;
  isReadOnly?: boolean;
  placeholder?: string;
  emptyStateTitle?: string;
  emptyStateDescription?: string;
  suggestedActions?: SuggestedAction[];
  /**
   * A host's start screen for an empty conversation: it sits under the
   * centred prompt and sends a first message through `send`.
   */
  renderStartScreen?: (actions: {
    send: (prompt: string) => void;
  }) => ReactNode;
  showSuggestedActionsWhenNotEmpty?: boolean;
  onCopy?: (content: string) => void | Promise<void>;
  onRegenerate?: (message: AgentChatMessageType) => void | Promise<void>;
  onOAuthConnect?: (platform: string) => void;
  onBrandCreate?: (payload: {
    name: string;
    description: string;
  }) => void | Promise<void>;
  /** #4670 Open in Studio: navigates to the ready-to-use Studio generate URL. */
  onOpenInStudio?: (studioUrl: string) => void;
  onCreateFollowUpTasks?: (taskId: string) => Promise<{ createdCount: number }>;
  onSelectIngredient?: (ingredient: { id: string; title?: string }) => void;
  /** Restore an archived thread so the prompt bar returns. */
  onUnarchive?: () => void | Promise<void>;
  isStreaming?: boolean;
  promptBarLayoutMode?: 'fixed' | 'surface-fixed';
  isWideLayout?: boolean;
  workspacePlanningTaskId?: string | null;
}
