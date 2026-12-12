import type {
  AccountHealthSummary,
  CreatePostFollowUpInput,
  IChannelTarget,
  IPostFollowUp,
  UpdatePostFollowUpInput,
} from '@genfeedai/contracts/interfaces';

export interface ReleasePostFollowUpsProps {
  accountHealth: AccountHealthSummary[];
  brandId: string;
  target: IChannelTarget;
}

export interface UsePostFollowUpsOptions {
  brandId?: string;
  sourcePostId?: string;
}

export interface UsePostFollowUpsResult {
  approve: (id: string, reviewFingerprint: string) => Promise<IPostFollowUp>;
  cancel: (id: string) => Promise<IPostFollowUp>;
  create: (input: CreatePostFollowUpInput) => Promise<IPostFollowUp>;
  error: Error | null;
  followUps: IPostFollowUp[];
  isLoading: boolean;
  resolveManual: (
    id: string,
    outcome: 'posted' | 'skipped',
  ) => Promise<IPostFollowUp>;
  update: (
    id: string,
    input: UpdatePostFollowUpInput,
  ) => Promise<IPostFollowUp>;
}
