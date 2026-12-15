import type { LocalizedMarketingLocale } from '../locale-codes';

export interface FaqEntryCopy {
  answer: string;
  question: string;
}

/** The five categories of /faq, in page order. */
export interface FaqCategoriesCopy {
  contentCreation: {
    name: string;
    questions: [FaqEntryCopy, FaqEntryCopy, FaqEntryCopy, FaqEntryCopy];
  };
  features: {
    name: string;
    questions: [FaqEntryCopy, FaqEntryCopy, FaqEntryCopy, FaqEntryCopy];
  };
  general: {
    name: string;
    questions: [
      FaqEntryCopy,
      FaqEntryCopy,
      FaqEntryCopy,
      FaqEntryCopy,
      FaqEntryCopy,
      FaqEntryCopy,
    ];
  };
  pricing: {
    name: string;
    questions: [
      FaqEntryCopy,
      FaqEntryCopy,
      FaqEntryCopy,
      FaqEntryCopy,
      FaqEntryCopy,
      FaqEntryCopy,
      FaqEntryCopy,
    ];
  };
  technical: {
    name: string;
    questions: [FaqEntryCopy, FaqEntryCopy, FaqEntryCopy, FaqEntryCopy];
  };
}

export interface FaqPageCopy {
  bookCall: string;
  contactUs: string;
  description: string;
  getStarted: string;
  heading: string;
  jumpTo: string;
  keepExploring: string;
  metaDescription: string;
  metaTitle: string;
  related: ReadonlyArray<{ description: string; href: string; label: string }>;
  signUpDesktop: string;
  signUpMobile: string;
  stillHaveQuestions: string;
  subheading: string;
  title: string;
}

/**
 * Numbers and names the answers quote. They come from the pricing package, so
 * a repriced plan changes every language at once; each language only chooses
 * how to write them.
 */
export interface FaqTokens {
  agentNames: string;
  apiRateLimit: string;
  creator: string;
  creatorCredits: string;
  creatorPrice: string;
  creditAdvantage: string;
  enterprise: string;
  generationMarkup: string;
  imageMaxCredits: string;
  imageMinCredits: string;
  payg: string;
  paygMinPurchase: string;
  pro: string;
  proCredits: string;
  proPrice: string;
  scale: string;
  scaleCredits: string;
  scalePrice: string;
  starterPrice: string;
  team: string;
  teamCredits: string;
  teamPrice: string;
  teamSeats: string;
}

export type FaqCategoriesBuilder = (tokens: FaqTokens) => FaqCategoriesCopy;

export type LocalizedFaqLocale = LocalizedMarketingLocale;
