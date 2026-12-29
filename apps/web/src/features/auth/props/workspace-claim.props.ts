import type { ReactNode } from 'react';

export type WorkspaceClaimProps = {
  sessionId: string;
};

/** What the API says about the workspace a checkout session paid for. */
export type WorkspaceClaimDetails = {
  /** Masked; null when the payment carried no address. */
  email: string | null;
  scopes: string[];
  status: 'claimed' | 'processing' | 'ready';
  workspace_name: string | null;
};

export type ClaimedWorkspace = {
  has_login_bonus: boolean;
  workspace_path: string;
};

export type WorkspaceClaimStepProps = {
  children?: ReactNode;
  description: string;
  icon?: ReactNode;
  title: string;
};

export type AgentAuthClaimFrameProps = {
  children?: ReactNode;
  /** Which heading and footer the frame shows. */
  variant?: 'claim' | 'workspaceClaim';
};
