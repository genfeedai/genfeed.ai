export const VIDEO_PROVIDER_POLL_MAX_ATTEMPTS = 62;

export type PolledVideoProvider =
  | 'fal'
  | 'heygen'
  | 'fliq'
  | 'beatapi'
  | 'klingai';

export interface VideoProviderPollJobData {
  attempt: number;
  provider: PolledVideoProvider;
  externalId: string;
  ingredientId: string;
  organizationId: string;
  isByok: boolean;
}

export type VideoProviderRequestState =
  | { state: 'pending' }
  | { state: 'failed'; reason: string }
  | {
      state: 'completed';
      videoUrl: string;
      quantities?: { width: number; height: number; duration: number };
    };
