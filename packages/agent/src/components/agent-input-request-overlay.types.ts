import type { AgentInputRequest } from '@genfeedai/agent/models/agent-chat.model';
import type { PendingInputDraftAnswer } from '@genfeedai/agent/utils/pending-input-request.util';

export interface AgentInputRequestOverlayProps {
  /** Controlled draft answers keyed by question id (used when hosted by the composer). */
  answers?: Readonly<Record<string, PendingInputDraftAnswer>>;
  /** When true, the composer toolbar owns multi-select/multi-question submission. */
  hasExternalSubmit?: boolean;
  hiddenOptionIds?: readonly string[];
  isSubmitting?: boolean;
  /** Controlled advance callback for multi-question prompts. */
  onAdvance?: () => void;
  /** Optional dismiss handler when the prompt is dismissible. */
  onDismiss?: (inputRequestId: string) => void;
  onSubmit: (answer: string, optionIds?: string[]) => void | Promise<void>;
  /** Controlled option toggle callback; returns false if selection was rejected. */
  onToggleOption?: (questionId: string, optionId: string) => boolean;
  /** Controlled question index for multi-question prompts. */
  questionIndex?: number;
  request: AgentInputRequest;
  /** External submission error message when hosted by the composer controller. */
  submissionError?: string | null;
  variant?: 'composer' | 'inline';
}

export interface PendingInputComposerAction {
  canAdvance: boolean;
  isLastQuestion: boolean;
  isMultiQuestion: boolean;
  isSubmitting: boolean;
  onPrevious: () => void;
  onSubmit: () => void;
  questionIndex: number;
  totalQuestions: number;
}
