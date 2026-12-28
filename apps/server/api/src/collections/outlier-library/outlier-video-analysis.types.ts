import type {
  OutlierLibraryPlatform,
  OutlierLibraryPostInput,
  OutlierVideoBreakdown,
  OutlierVideoFormat,
} from '@genfeedai/contracts/interfaces';

/** A post read today that may hold a video worth watching. */
export interface OutlierAnalysisCandidate {
  platform: OutlierLibraryPlatform;
  post: Pick<OutlierLibraryPostInput, 'externalId' | 'format' | 'videoUrl'>;
}

export interface OutlierAnalysisVideo {
  creatorId: string;
  externalId: string;
  platform: string;
}

export type OutlierAnalysisClaim =
  | { id: string; status: 'claimed' }
  /** `taken`: another run has the video. The rest stop the run. */
  | { status: 'taken' | 'week_full' | 'cost_stop' | 'cost_overrun' };

export type OutlierAnalysisOutcome =
  | {
      format: OutlierVideoFormat;
      guess: string;
      seen: NonNullable<OutlierVideoBreakdown['seen']>;
      status: 'analysed';
    }
  | { reason: string; status: 'not_analysed' };

export interface OutlierAnalysisTotals {
  analysed: number;
  notAnalysed: number;
}
