import type { CreateAgentStrategyInput } from '@services/automation/agent-strategies.service';

/** What a settings group on the agent page needs to save one change. */
export interface UseSaveAgentSettingsOptions<T> {
  agentId: string;
  errorMessage: string;
  onSaved: () => Promise<void>;
  savedMessage: string;
  toInput: (update: T) => Partial<CreateAgentStrategyInput>;
}

export interface UseSaveAgentSettingsResult<T> {
  isSaving: boolean;
  /** The change being saved, shown until the server answers. */
  pending: T | null;
  /** True when the server kept the change. */
  save: (update: T) => Promise<boolean>;
}
