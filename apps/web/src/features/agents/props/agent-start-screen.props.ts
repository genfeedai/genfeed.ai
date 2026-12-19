import type { WorkflowTemplate } from '@/features/workflows/services/workflow-api';

export interface AgentStartScreenProps {
  /** Sends a prompt to the agent as the first message. */
  onSend: (prompt: string) => void;
}

/** A workflow template that has a picture of what it makes. */
export interface AgentStartTechnique {
  pictureUrl: string;
  template: WorkflowTemplate;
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
