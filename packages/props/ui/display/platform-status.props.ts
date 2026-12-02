import type { PlatformStatusState } from '@genfeedai/contracts';
import type { ReactNode } from 'react';

export interface PlatformStatusProps {
  /** Platform value, OAuth path or name; empty renders a dash. */
  platform?: string | null;
  /** Where the platform stands. The tone and the label follow from it. */
  state: PlatformStatusState;
  className?: string;
}

export interface PlatformStatusListProps {
  children: ReactNode;
  /** Accessible name of the list, translated by the caller. */
  ariaLabel: string;
  className?: string;
}
