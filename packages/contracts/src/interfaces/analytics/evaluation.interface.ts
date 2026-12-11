import type {
  EvaluationSeverity,
  EvaluationType,
  ExternalPlatform,
  IngredientCategory,
  Status,
} from '../..';
import type { VisionRubric } from '../../api-types/contracts/content-quality-scoring.contract';

export interface IEvaluation {
  id: string;
  organizationId: string;
  userId: string;
  contentType: IngredientCategory | 'article' | 'post' | null;
  contentId: string | null;
  data: IEvaluationData;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface IEvaluationData {
  brandId?: string;
  evaluationType?: EvaluationType;
  status?: Status;
  overallScore?: number;
  scores?: IEvaluationScores;
  analysis?: IEvaluationAnalysis;
  flags?: IEvaluationFlags;
  /** Bounded vision rubric the flags were derived from (#4881). */
  visionRubric?: VisionRubric;
  externalContent?: IExternalContentData;
  actualPerformance?: IActualPerformance;
  review?: IEvaluationReview;
  reviewerComments?: IEvaluationReviewerComment[];
}

export type EvaluationReviewDecision =
  | 'approved'
  | 'needs_changes'
  | 'neutral'
  | 'rejected';

export interface IEvaluationReview {
  reviewerId: string;
  reviewerScore?: number;
  comment?: string;
  decision?: EvaluationReviewDecision;
  tags?: string[];
  reviewedAt: string;
}

export interface IEvaluationReviewerComment {
  reviewerId: string;
  comment: string;
  decision?: EvaluationReviewDecision;
  createdAt: string;
}

export interface IEvaluationScores {
  technical: ITechnicalScores;
  brand: IBrandScores;
  engagement: IEngagementScores;
  /**
   * Four-layer persuasion rubric contributed by the `viral-psychology` harness
   * pack. Optional: evaluations stored before the rubric existed omit it.
   */
  persuasion?: IPersuasionScores;
}

export interface ITechnicalScores {
  overall: number;
  resolution?: number;
  frameRate?: number;
  audioQuality?: number;
  audioSync?: number;
  formatting?: number;
  readability?: number;
  seoScore?: number;
}

export interface IBrandScores {
  overall: number;
  styleAlignment: number;
  messageAlignment: number;
  toneAlignment: number;
  visualConsistency?: number;
}

export interface IEngagementScores {
  overall: number;
  viralityPotential: number;
  emotionalAppeal: number;
  shareability: number;
  platformFit: number;
}

/**
 * Demand -> choice -> consumption -> conversion, scored 0-100 each.
 * Keys match `PERSUASION_SCORE_KEYS` in `@genfeedai/harness`.
 */
export interface IPersuasionScores {
  overall: number;
  demandFit: number;
  hookStrength: number;
  openLoopIntegrity: number;
  ctaNaturalness: number;
}

export interface IEvaluationAnalysis {
  strengths: string[];
  weaknesses: string[];
  suggestions: string[];
  aiModel: string;
}

export interface IEvaluationFlags {
  isFlagged: boolean;
  severity: EvaluationSeverity;
  reasons: string[];
}

export interface IExternalContentData {
  sourceUrl: string;
  platform: ExternalPlatform;
  downloadedUrl?: string;
  replicationInsights: string[];
}

export interface IActualPerformance {
  views: number | null;
  engagement: number | null;
  engagementRate: number | null;
  /** No calibrated mapping exists between an editorial score and audience metrics. */
  accuracyScore: null;
  syncedAt: string;
}

export interface IEvaluationComparisonScoreBreakdown {
  brandScore?: number;
  engagementScore?: number;
  modelScore?: number;
  reviewerScore?: number;
  technicalScore?: number;
}

export interface IEvaluationComparisonRanking {
  rank: number;
  evaluationId: string;
  contentId: string | null;
  contentType: string | null;
  evaluationType?: EvaluationType | string;
  status?: Status | string;
  compositeScore: number;
  scoreBreakdown: IEvaluationComparisonScoreBreakdown;
  strengths: string[];
  weaknesses: string[];
  reviewerComment?: string;
  reviewedAt?: string;
  updatedAt: Date | string;
}

export interface IEvaluationComparisonResult {
  comparedAt: string;
  evaluationIds: string[];
  winnerEvaluationId?: string;
  rankings: IEvaluationComparisonRanking[];
}

export interface IEvaluationTrend {
  date: string;
  avgBrandScore: number;
  avgEngagementScore: number;
  avgScore: number;
  avgTechnicalScore: number;
  count: number;
}
