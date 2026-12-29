import type { ReactNode } from 'react';

export interface OAuthConsentLayoutProps {
  children: ReactNode;
  description: string;
  /** Muted note under the content, such as where access can be revoked. */
  footer?: ReactNode;
  /** Widen the card for two-column content such as the MCP consent request. */
  isWide?: boolean;
  title: string;
}

export interface OAuthClientCardProps {
  /** Where the result goes, such as `Returns to claude.ai`. */
  detail: string;
  /** Shown when the client has no vendor mark. */
  icon: ReactNode;
  label: string;
  /** Vendor mark for a client that earned one. */
  logoSrc?: string | null;
  name: string;
}

export interface OAuthConsentStepProps {
  description: string;
  icon?: ReactNode;
  title: string;
}
