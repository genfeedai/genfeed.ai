import type { AiActionType } from '../..';

export interface IAiActionRequest {
  action: AiActionType;
  content: string;
  context?: Record<string, string>;
}

export interface IAiActionResponse {
  /** Set when the brand's rules could not be read and the default packs wrote it. */
  notice?: string;
  result: string;
  tokensUsed: number;
}

export interface IAiActionConfig {
  action: AiActionType;
  label: string;
  description: string;
}
