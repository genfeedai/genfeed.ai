import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
export interface ReleaseRailAccountsProps {
  brandId?: string | null;
  onToggle: (credentialId: string) => void;
  selectedCredentialIds: string[];
}

export interface ReleaseRailActionsProps {
  release: IReleaseGroup;
}

export interface ReleaseRailOutcomeSummary {
  failed: number;
  pending: number;
  published: number;
}
