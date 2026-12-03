import {
  BaseExecutor,
  type ExecutorInput,
  type ExecutorOutput,
} from '../base-executor';

/**
 * Structural shape of a ranked trend item. Kept local (not imported from
 * `@genfeedai/helpers`) so the engine package retains its minimal dependency
 * surface; it is structurally compatible with `TrendDigestItem` from helpers.
 */
export interface TrendDigestEntry {
  platform: string;
  topic: string;
  viralScore: number;
  type: 'video' | 'hashtag' | 'sound' | 'topic';
  url?: string;
  usageCount?: number;
  angle?: string;
  matchedTerms?: string[];
  postIdea?: { caption: string; format: string; hook: string };
  thumbnailUrl?: string;
  posts?: Array<{
    authorHandle?: string;
    likes?: number;
    platform: string;
    text?: string;
    url: string;
    views?: number;
  }>;
}

export interface RenderedDigest {
  subject: string;
  html: string;
}

/** Resolves the org owner the digest is addressed to. */
export type DigestOwnerResolver = (
  organizationId: string,
) => Promise<{ userId: string | null; email: string | null } | null>;

/**
 * Ranked digest rows plus how many named source topics existed before the
 * viral-score and platform gates. `sourceTopicCount === 0` is an empty corpus.
 */
export interface DigestTrendsLookup {
  /**
   * Rows that cleared the filters but were left out because an earlier digest
   * already showed them. With no rows left, the digest is skipped, not resent.
   */
  alreadySentCount?: number;
  /** Brand the topics were chosen for. */
  brandLabel?: string;
  sourceTopicCount: number;
  trends: TrendDigestEntry[];
}

/** Fetches the deterministically-ranked top-N trends for an org. */
export type DigestTrendsProvider = (params: {
  organizationId: string;
  platforms: string[];
  topN: number;
  minViralScore: number;
}) => Promise<DigestTrendsLookup>;

/**
 * Durable "ran today" marker. Returns true if THIS caller acquired the marker
 * (i.e. is the first across all replicas today). Implemented with Redis
 * `SET key val NX EX ttl` — the marker is NOT released, so it survives the run.
 */
export type DigestIdempotencyGuard = (
  key: string,
  ttlSeconds: number,
) => Promise<boolean>;

/** Credit availability pre-check (no deduction here — that happens post-send). */
export type DigestCreditsChecker = (
  organizationId: string,
  cost: number,
) => Promise<boolean>;

/** Renders the branded subject + HTML for the digest. */
export type DigestRenderer = (
  trends: TrendDigestEntry[],
  options: {
    minViralScore: number;
    appUrl?: string;
    brandLabel?: string;
    headerTitle?: string;
  },
) => RenderedDigest;

export type TrendDigestSkipReason =
  | 'no-owner-email'
  | 'already-ran-today'
  | 'insufficient-credits'
  | 'no-trends'
  | 'nothing-new'
  | `no-matching-trends: ${string}`;

export interface TrendDigestSkippedOutput {
  skipped: true;
  reason: TrendDigestSkipReason;
  /** Present when topics existed but none cleared the configured filter. */
  sourceTopicCount?: number;
  minViralScore?: number;
  platforms?: string[];
}

export interface TrendDigestReadyOutput {
  skipped: false;
  to: string;
  subject: string;
  html: string;
  orgId: string;
  ownerUserId: string | null;
  creditCost: number;
}

export type TrendDigestOutput =
  | TrendDigestSkippedOutput
  | TrendDigestReadyOutput;

const DEFAULT_PLATFORMS = ['tiktok', 'instagram', 'youtube', 'twitter'];
const DEFAULT_TOP_N = 8;
const DEFAULT_MIN_VIRAL_SCORE = 70;
const DEFAULT_CREDIT_COST = 5;
const IDEMPOTENCY_TTL_SECONDS = 93_600; // ~26h — spans a daily run + clock skew

function utcDateKey(): string {
  // Executors run in normal Node runtime (unlike the sandboxed workflow script
  // layer), so Date is available here. UTC day boundary, documented.
  return new Date().toISOString().slice(0, 10);
}

/**
 * Trend Digest Executor
 *
 * Action node that assembles a curated daily trends digest from the already
 * collected global corpus (deterministic ranking — no LLM, no scrape). It
 * resolves the org-owner recipient, enforces a durable per-day idempotency
 * marker (multi-replica safe), pre-checks credits, and renders the branded
 * email. It does NOT send or deduct — it emits a serializable payload that the
 * downstream `sendEmail` node sends and the adapter's post-run hook charges.
 *
 * Node Type: trendDigest
 */
export class TrendDigestExecutor extends BaseExecutor {
  readonly nodeType = 'trendDigest';
  private ownerResolver: DigestOwnerResolver | null = null;
  private trendsProvider: DigestTrendsProvider | null = null;
  private idempotencyGuard: DigestIdempotencyGuard | null = null;
  private creditsChecker: DigestCreditsChecker | null = null;
  private renderer: DigestRenderer | null = null;

  setOwnerResolver(resolver: DigestOwnerResolver): void {
    this.ownerResolver = resolver;
  }

  setTrendsProvider(provider: DigestTrendsProvider): void {
    this.trendsProvider = provider;
  }

  setIdempotencyGuard(guard: DigestIdempotencyGuard): void {
    this.idempotencyGuard = guard;
  }

  setCreditsChecker(checker: DigestCreditsChecker): void {
    this.creditsChecker = checker;
  }

  setRenderer(renderer: DigestRenderer): void {
    this.renderer = renderer;
  }

  async execute(input: ExecutorInput): Promise<ExecutorOutput> {
    const { node, context } = input;

    if (
      !this.ownerResolver ||
      !this.trendsProvider ||
      !this.idempotencyGuard ||
      !this.creditsChecker ||
      !this.renderer
    ) {
      throw new Error('Trend digest dependencies not configured');
    }

    const orgId = context.organizationId;
    const platforms = this.getOptionalConfig<string[]>(
      node.config,
      'platforms',
      DEFAULT_PLATFORMS,
    );
    const topN = this.getOptionalConfig<number>(
      node.config,
      'topN',
      DEFAULT_TOP_N,
    );
    const minViralScore = this.getOptionalConfig<number>(
      node.config,
      'minViralScore',
      DEFAULT_MIN_VIRAL_SCORE,
    );
    const creditCost = this.getOptionalConfig<number>(
      node.config,
      'creditCost',
      DEFAULT_CREDIT_COST,
    );
    const appUrl = this.getOptionalConfig<string | undefined>(
      node.config,
      'appUrl',
      undefined,
    );
    const headerTitle = this.getOptionalConfig<string | undefined>(
      node.config,
      'headerTitle',
      undefined,
    );

    const owner = await this.ownerResolver(orgId);
    if (!owner?.email) {
      return this.skip('no-owner-email');
    }

    const acquired = await this.idempotencyGuard(
      `workflow-digest:${context.workflowId}:${utcDateKey()}`,
      IDEMPOTENCY_TTL_SECONDS,
    );
    if (!acquired) {
      return this.skip('already-ran-today');
    }

    const hasCredits = await this.creditsChecker(orgId, creditCost);
    if (!hasCredits) {
      return this.skip('insufficient-credits');
    }

    const lookup = await this.trendsProvider({
      minViralScore,
      organizationId: orgId,
      platforms,
      topN,
    });
    const trends = lookup.trends;
    const sourceTopicCount = Number.isFinite(lookup.sourceTopicCount)
      ? lookup.sourceTopicCount
      : 0;

    if (trends.length === 0) {
      if ((lookup.alreadySentCount ?? 0) > 0) {
        return this.skip('nothing-new');
      }
      if (sourceTopicCount <= 0) {
        return this.skip('no-trends');
      }
      return this.skipFiltered({
        minViralScore,
        platforms,
        sourceTopicCount,
      });
    }

    const { subject, html } = this.renderer(trends, {
      appUrl,
      brandLabel: lookup.brandLabel,
      headerTitle,
      minViralScore,
    });

    const output: TrendDigestReadyOutput = {
      creditCost,
      html,
      orgId,
      ownerUserId: owner.userId,
      skipped: false,
      subject,
      to: owner.email,
    };

    return {
      data: output,
      metadata: { skipped: false, trendCount: trends.length },
    };
  }

  estimateCost(): number {
    // Charge is applied explicitly by the adapter post-run hook after a
    // confirmed send, not via the engine credit accumulator.
    return 0;
  }

  private skip(reason: TrendDigestSkippedOutput['reason']): ExecutorOutput {
    const output: TrendDigestSkippedOutput = { reason, skipped: true };
    return { data: output, metadata: { reason, skipped: true } };
  }

  private skipFiltered(params: {
    minViralScore: number;
    platforms: string[];
    sourceTopicCount: number;
  }): ExecutorOutput {
    const reason = formatNoMatchingTrends(params);
    const output: TrendDigestSkippedOutput = {
      minViralScore: params.minViralScore,
      platforms: params.platforms,
      reason,
      skipped: true,
      sourceTopicCount: params.sourceTopicCount,
    };
    return { data: output, metadata: { ...output } };
  }
}

function formatNoMatchingTrends(params: {
  minViralScore: number;
  platforms: string[];
  sourceTopicCount: number;
}): `no-matching-trends: ${string}` {
  const topicLabel =
    params.sourceTopicCount === 1 ? 'source topic' : 'source topics';
  const platformClause =
    params.platforms.length > 0
      ? ` on platforms ${params.platforms.join(', ')}`
      : '';
  return `no-matching-trends: ${params.sourceTopicCount} ${topicLabel}, none met minViralScore ${params.minViralScore}${platformClause}`;
}
