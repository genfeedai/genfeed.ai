/** How often a library may be scanned: `null` is unlimited. */
export type ScanLimitToken = {
  max: number;
  /** `hours` is the window length in hours when `per` is `hours`. */
  hours: number;
  per: 'day' | 'hours' | 'week';
} | null;

/**
 * The numbers and names the pricing copy reads from `@genfeedai/pricing`, so a
 * price or a limit changed there changes every language with it.
 */
export interface PricingTokens {
  /** Number formatted for the page language. */
  fmt: (value: number) => string;
  /** Dollar amount formatted for the page language. */
  usd: (value: number) => string;
  apiRateCreator: number;
  apiRateFree: number;
  creatorCredits: number;
  creatorName: string;
  creatorPrice: number;
  doneWithYouMonthlyPrice: number;
  /** The Pro launch promotion, or null once it is retired. */
  launch: {
    launchPrice: number;
    months: number;
    price: number;
  } | null;
  paygMinPurchase: number;
  paygPostsPerDay: number;
  postsMax: number;
  postsMin: number;
  proCredits: number;
  proName: string;
  proPrice: number;
  retentionPaygDays: number;
  retentionSubscriptionDays: number;
  scaleCredits: number;
  scaleName: string;
  scalePrice: number;
  scans: {
    creator: ScanLimitToken;
    free: ScanLimitToken;
    pro: ScanLimitToken;
    scale: ScanLimitToken;
    team: ScanLimitToken;
  };
  /** What the first payment costs and the credits it buys, in dollars. */
  starterPayUsd: number;
  starterValueUsd: number;
  teamCredits: number;
  teamName: string;
  teamPrice: number;
  teamSeats: number;
  teamWorkspaces: number;
}

export type PricingPlanTier = 'payg' | 'creator' | 'pro' | 'team' | 'scale';

export interface PricingCompareLabels {
  adScans: string;
  agentModel: string;
  api: string;
  brands: string;
  byok: string;
  credits: string;
  inbox: string;
  playTrends: string;
  postsPerDay: string;
  quality: string;
  rescan: string;
  saveRemix: string;
  seats: string;
  storage: string;
  training: string;
  trendScans: string;
  trendsFeed: string;
  workspaces: string;
}

export interface PricingCompareWords {
  afterTopUp: string;
  apiPerMinute: (rate: string) => string;
  custom: string;
  days: (count: number) => string;
  default: string;
  /** A count with the page language's digit grouping. */
  number: (value: number) => string;
  postsAfterTopUp: (count: number) => string;
  postsRange: (min: number, max: number) => string;
  scans: (limit: ScanLimitToken) => string;
  unlimited: string;
  yourChoice: string;
}

export interface PricingFaqEntry {
  answer: string;
  question: string;
}

export interface PricingRelatedLink {
  description: string;
  href: string;
  label: string;
}

/** Every word of /pricing that is not a number, in one language. */
export interface PricingPageCopy {
  compare: {
    featureHeader: string;
    included: string;
    labels: PricingCompareLabels;
    title: string;
    words: PricingCompareWords;
  };
  cta: {
    connectAgent: string;
    related: readonly PricingRelatedLink[] | null;
    relatedTitle: string;
    signUp: string;
    title: string;
  };
  doneWithYou: {
    cta: string;
    /** What the retainer gives, its minimum term and what is billed on top. */
    facts: readonly [string, string, string];
    name: string;
  };
  faq: { items: readonly PricingFaqEntry[]; title: string };
  trialOffer: string;
  jsonLd: {
    description: string;
    name: string;
    offers: Record<PricingPlanTier | 'enterprise', string>;
    productDescription: string;
  };
  meta: { description: string; title: string };
  outputs: {
    creditsRange: (credits: number, maxCredits?: number) => string;
    labels: readonly [string, string, string, string, string, string];
    /** Takes the percent added to the provider's price, if it is known. */
    note: (markupPercent: number | null) => string;
    /** Stands in for a price the API did not give. */
    priceInStudio: string;
    pricedByLength: string;
    title: string;
  };
  /** `null` keeps the features the pricing package words. */
  planFeatures: Record<
    Exclude<PricingPlanTier, 'team' | 'scale'>,
    readonly string[]
  > | null;
  planCtas: Record<PricingPlanTier, string> | null;
  plans: {
    creditsIncluded: (credits: number) => string;
    customCreditTerms: string;
    from: string;
    getStarted: string;
    launchBadge: string;
    launchTerm: string | null;
    monthlySubscription: string;
    noMonthlyFee: string;
    paygName: string;
    perMonth: string;
    topUpFrom: string;
    /** Seat count of a plan; `null` is unlimited. */
    seats: (count: number | null) => string;
  };
  title: string;
}

export type PricingCopyBuilder = (tokens: PricingTokens) => PricingPageCopy;
