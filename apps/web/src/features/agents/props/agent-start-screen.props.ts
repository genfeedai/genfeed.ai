import type { PromptBarSuggestionItem } from '@genfeedai/props/prompt-bars/prompt-bar-suggestion-item.props';
import type { WorkflowTemplate } from '@/features/workflows/services/workflow-api';

export interface AgentStartScreenProps {
  /** Sends a prompt to the agent as the first message. */
  onSend: (prompt: string) => void;
}

export interface AgentStartScreenViewProps extends AgentStartScreenProps {
  /** The brand's outputs and trends, shown before the samples. */
  brandSuggestions?: readonly PromptBarSuggestionItem[];
  isLoading?: boolean;
  quickCreateHref: string;
  techniques: readonly AgentStartTechnique[];
}

/** A workflow template that has a picture of what it makes. */
export interface AgentStartTechnique {
  pictureUrl: string;
  template: Pick<WorkflowTemplate, 'description' | 'id' | 'name'>;
}

/** Something the brand already made, with the prompt that made it. */
export interface AgentStartOutput {
  id: string;
  pictureUrl: string;
  prompt: string;
}

/** A current trend with its own preview. */
export interface AgentStartTrend {
  id: string;
  pictureUrl: string;
  topic: string;
}
