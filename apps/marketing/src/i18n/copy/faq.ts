import { agentClients } from '@data/agent-clients.data';
import { buildFaqCategories } from '@data/faq.data';
import {
  formatCreditSpan,
  type ModelPrices,
  NO_MODEL_PRICES,
} from '@data/model-prices';
import {
  FREE_API_RATE_LIMIT,
  formatPlanCreditRateAdvantage,
  getPlanByTier,
  ONBOARDING_STARTER_PACK,
  PAYG_CREDITS_PER_USD,
  PAYG_MIN_PURCHASE_USD,
  PLAN_COPY,
  TEAM_SEAT_LIMIT,
} from '@genfeedai/pricing';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '../locale-codes';
import { buildFaqCategoriesDe, FAQ_PAGE_COPY_DE } from './faq.de';
import { buildFaqCategoriesEs, FAQ_PAGE_COPY_ES } from './faq.es';
import { buildFaqCategoriesFr, FAQ_PAGE_COPY_FR } from './faq.fr';
import type {
  FaqCategoriesBuilder,
  FaqCategoriesCopy,
  FaqEntryCopy,
  FaqPageCopy,
  FaqTokens,
} from './faq-types';

export type FaqCategorySlug =
  | 'content-creation'
  | 'features-&-access'
  | 'general'
  | 'pricing'
  | 'technical';

/** One category of the page, in any language. */
export interface FaqCategoryView {
  name: string;
  questions: readonly FaqEntryCopy[];
  slug: FaqCategorySlug;
}

const WHITESPACE_RUNS_PATTERN = /\s+/g;

const ENGLISH_PAGE_COPY: FaqPageCopy = {
  contactUs: 'Contact us',
  description: 'Pricing, features, and how to get access to Genfeed',
  getStarted: 'Get Started',
  heading: 'Frequently asked questions',
  jumpTo: 'Jump to',
  keepExploring: 'Keep exploring',
  metaDescription:
    'Find answers about Genfeed pricing, features, AI content generation, platform access, and technical specifications. Everything you need to know.',
  metaTitle: 'FAQ: Pricing, Features and Access',
  related: [],
  signUpDesktop: 'Sign up and we’ll answer everything during onboarding.',
  signUpMobile: 'Sign up and we’ll answer during onboarding.',
  stillHaveQuestions: 'Still have questions?',
  subheading: 'Everything you need to know about Genfeed',
  title: 'FAQ',
};

const PAGE_COPY: Readonly<Record<MarketingLocale, FaqPageCopy>> = {
  de: FAQ_PAGE_COPY_DE,
  en: ENGLISH_PAGE_COPY,
  es: FAQ_PAGE_COPY_ES,
  fr: FAQ_PAGE_COPY_FR,
};

export function getFaqPageCopy(locale: MarketingLocale): FaqPageCopy {
  return PAGE_COPY[locale];
}

const PAYG_NAMES = {
  de: 'Nutzungsbasiert',
  es: 'Pago por uso',
  fr: 'Paiement à l’usage',
} as const;

const CREDIT_WORDS = {
  de: 'Credits',
  es: 'créditos',
  fr: 'crédits',
} as const;

const RANGE_WORDS = { de: 'bis', es: 'a', fr: 'à' } as const;

type TranslatedLocale = keyof typeof PAYG_NAMES;

function buildTokens(
  locale: TranslatedLocale,
  { image1kTo2k, markupPercent }: ModelPrices,
): FaqTokens {
  const number = new Intl.NumberFormat(locale, { useGrouping: 'always' });
  const credits = (count: number | null | undefined) =>
    `${number.format(count ?? 0)} ${CREDIT_WORDS[locale]}`;
  const dollars = (amount: number | null | undefined) =>
    `$${number.format(amount ?? 0)}`;

  return {
    agentNames: agentClients.map((client) => client.name).join(', '),
    apiRateLimit: number.format(FREE_API_RATE_LIMIT),
    creator: PLAN_COPY.creator.name,
    creatorCredits: credits(getPlanByTier('creator').includedCredits),
    creatorPrice: dollars(getPlanByTier('creator').price),
    creditAdvantage: formatPlanCreditRateAdvantage('scale'),
    enterprise: PLAN_COPY.enterprise.name,
    generationMarkup:
      markupPercent === null ? null : number.format(markupPercent),
    imageCredits: image1kTo2k && {
      isRange: image1kTo2k.minCredits !== image1kTo2k.maxCredits,
      text: formatCreditSpan(image1kTo2k, RANGE_WORDS[locale], number.format),
    },
    payg: PAYG_NAMES[locale],
    paygMinPurchase: dollars(PAYG_MIN_PURCHASE_USD),
    pro: PLAN_COPY.pro.name,
    proCredits: credits(getPlanByTier('pro').includedCredits),
    proPrice: dollars(getPlanByTier('pro').price),
    scale: PLAN_COPY.scale.name,
    scaleCredits: credits(getPlanByTier('scale').includedCredits),
    scalePrice: dollars(getPlanByTier('scale').price),
    starterPrice: dollars(
      ONBOARDING_STARTER_PACK.credits / PAYG_CREDITS_PER_USD,
    ),
    team: PLAN_COPY.team.name,
    teamCredits: credits(getPlanByTier('team').includedCredits),
    teamPrice: dollars(getPlanByTier('team').price),
    teamSeats: number.format(TEAM_SEAT_LIMIT),
  };
}

const BUILDERS: Readonly<Record<TranslatedLocale, FaqCategoriesBuilder>> = {
  de: buildFaqCategoriesDe,
  es: buildFaqCategoriesEs,
  fr: buildFaqCategoriesFr,
};

function toViews(copy: FaqCategoriesCopy): FaqCategoryView[] {
  return [
    { ...copy.general, slug: 'general' },
    { ...copy.pricing, slug: 'pricing' },
    { ...copy.contentCreation, slug: 'content-creation' },
    { ...copy.features, slug: 'features-&-access' },
    { ...copy.technical, slug: 'technical' },
  ];
}

/** The English anchors, as the page has always had them. */
function englishSlug(name: string): FaqCategorySlug {
  return name
    .toLowerCase()
    .replace(WHITESPACE_RUNS_PATTERN, '-') as FaqCategorySlug;
}

/**
 * The categories of /faq, in page order, for one language. Without `prices`
 * the answers quote no model price.
 */
export function getFaqCategories(
  locale: MarketingLocale,
  prices: ModelPrices = NO_MODEL_PRICES,
): FaqCategoryView[] {
  if (locale === DEFAULT_MARKETING_LOCALE) {
    return buildFaqCategories(prices).map((category) => ({
      name: category.category,
      questions: category.questions,
      slug: englishSlug(category.category),
    }));
  }

  return toViews(BUILDERS[locale](buildTokens(locale, prices)));
}
