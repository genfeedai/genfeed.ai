import type { ButtonSize, ButtonVariant } from '@genfeedai/contracts';

export interface ConnectAgentButtonProps {
  /** The host owns marketing copy or translates the label for product UI. */
  label: string;
  className?: string;
  /** Shows the agent logos inside the button, for the primary placements. */
  hasAgentLogos?: boolean;
  /** Classes for the logo stack, e.g. to hide it where the button is narrow. */
  logosClassName?: string;
  size?: ButtonSize;
  trackingName: string;
  trackingAction?: string;
  variant?: ButtonVariant;
}

export interface AgentLogoStackProps {
  className?: string;
}
