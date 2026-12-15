import type { ReactNode } from 'react';

export interface AuthBackLinkProps {
  href: string;
  label?: string;
}

export interface AuthFormActionsProps {
  backHref: string;
  children: ReactNode;
}

export type AuthCheckEmailProps =
  | {
      backHref: string;
      backLabel?: string;
      onBack?: undefined;
    }
  | {
      backHref?: undefined;
      backLabel?: string;
      onBack: () => void;
    };
