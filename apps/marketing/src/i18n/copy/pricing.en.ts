import { getPlanLabel } from '@genfeedai/pricing';
import { serviceOffering } from '@web-components/landing/service-offering.data';
import type {
  PricingCopyBuilder,
  PricingTokens,
  ScanLimitToken,
} from './pricing-types';

function scanLimit(limit: ScanLimitToken): string {
  if (limit === null) return 'Unlimited';
  if (limit.per === 'week') return `${limit.max} a week`;
  if (limit.per === 'day') return `${limit.max} a day`;
  return `${limit.max} per ${limit.hours} hours`;
}

function launchTerm(t: PricingTokens): string | null {
  return t.launch === null
    ? null
    : `${t.launch.months} months at ${t.usd(t.launch.launchPrice)}, then ${t.usd(t.launch.price)}`;
}

export const buildPricingCopyEn: PricingCopyBuilder = (t) => {
  const trialOffer = `There are no free credits. Start with ${t.usd(t.starterPayUsd)}: it buys ${t.usd(t.starterValueUsd)} of credits, and Genfeed writes your first X, Instagram and LinkedIn posts with them while it reads your brand.`;
  const term = launchTerm(t);
  const proWithPrice = `${t.proName} (${t.usd(t.proPrice)}/month)`;
  const teamWithPrice = `${t.teamName} (${t.usd(t.teamPrice)}/month)`;
  const scaleWithPrice = `${t.scaleName} (${t.usd(t.scalePrice)}/month)`;

  return {
    compare: {
      featureHeader: 'Feature',
      included: 'Included',
      labels: {
        adScans: 'Competitor ad scans',
        agentModel: 'Agent model',
        api: 'API requests',
        brands: 'Brands and channels',
        byok: 'Bring your own key',
        credits: 'Included credits / month',
        inbox: 'Inbox and workflows',
        playTrends: 'Play trend videos in Genfeed',
        postsPerDay: 'Posts a day, per account',
        quality: 'Every quality level, Ultra included',
        rescan: 'Watched competitors rescanned for you',
        saveRemix: 'Save and remix what a scan finds',
        seats: 'Seats',
        storage: 'Unposted video storage',
        training: 'Brand model training',
        trendScans: 'Trend scans in your niche',
        trendsFeed: 'Market trends feed',
        workspaces: 'Client workspaces',
      },
      title: 'Compare plans',
      words: {
        afterTopUp: 'After a top-up',
        apiPerMinute: (rate) => `${rate}/min`,
        custom: 'Custom',
        days: (count) => `${count} days`,
        default: 'Default',
        number: t.fmt,
        postsAfterTopUp: (count) => `${count} after a top-up`,
        postsRange: (min, max) => `${min} to ${max}`,
        scans: scanLimit,
        unlimited: 'Unlimited',
        yourChoice: 'Your choice',
      },
    },
    cta: {
      connectAgent: 'Connect Agent',
      related: null,
      relatedTitle: 'Keep exploring',
      signUp: 'Start creating',
      title: `Set up your brand free, then start with ${t.usd(t.starterPayUsd)}.`,
    },
    doneWithYou: {
      cta: serviceOffering.cta,
      facts: [
        'Content every day',
        '3-month minimum',
        'Usage and ads billed on top',
      ],
      name: serviceOffering.name,
    },
    faq: {
      items: [
        { answer: trialOffer, question: 'How do I start?' },
        {
          answer: `More scans of your niche and of competitor ads: ${scanLimit(t.scans.creator)} on Creator, ${scanLimit(t.scans.pro)} on Pro, ${scanLimit(t.scans.team)} on Team and ${scanLimit(t.scans.scale)} on Scale, against ${scanLimit(t.scans.free)} on Pay As You Go. A plan also rescans the competitors you watch, plays trend videos inside Genfeed, and adds the inbox, workflows, more posts a day and your choice of agent model. Saving and remixing what a scan finds is open to every account.`,
          question: 'What does a plan unlock?',
        },
        {
          answer:
            'You see the price of every job in credits before it runs. Credits come with your plan or from a pay-as-you-go top-up.',
          question: 'How do credits work?',
        },
        ...(term === null
          ? []
          : [
              {
                answer: `${term}.`,
                question: `How long does the ${t.proName} launch price last?`,
              },
            ]),
        {
          answer: `Videos you have not posted are kept for ${t.retentionPaygDays} days on pay-as-you-go and ${t.retentionSubscriptionDays} days on a subscription. A video attached to a scheduled, paused, publishing, published, or failed post is kept. A video attached only to a draft, cancelled, or skipped post is not kept. Images are not affected. Download a video before it expires to keep it.`,
          question: 'How long are my videos stored?',
        },
        {
          answer:
            'Yes for images, video and voice, or leave it to automatic routing. On a plan you also choose the model your agent thinks with.',
          question: 'Do I choose the AI model?',
        },
        {
          answer:
            'Yes. Connect Claude, ChatGPT, Codex, Cursor or any MCP client. Your agent drafts and schedules with your brand context, and you review and publish in the dashboard. Your agent can also generate images, video and audio.',
          question: 'Can I use my own agent?',
        },
        {
          answer: `Yes, on every plan. ${t.creatorName}, ${t.proName}, ${t.teamName} and ${t.scaleName} have higher limits.`,
          question: 'Is there an API?',
        },
      ],
      title: 'Questions',
    },
    trialOffer,
    jsonLd: {
      description: `Set up your brand free, then start with ${t.usd(t.starterPayUsd)}. ${proWithPrice} adds every app and monthly credits. ${scaleWithPrice} adds unlimited seats and client workspaces for agencies. ${serviceOffering.name} is from ${t.usd(t.doneWithYouMonthlyPrice)}/month with a 3-month minimum, and we run your content with you.`,
      name: 'Genfeed Pricing',
      offers: {
        enterprise:
          'Enterprise plan with custom output terms, custom API limits, and dedicated support.',
        payg: 'Pay-per-output credits with no monthly fee. Buy credit packs for images, video, voice, and articles.',
        creator: `For solo creators: the paid apps, ${t.fmt(t.creatorCredits)} credits a month, clean exports, and any agent model.`,
        pro: `For creators and single brands: every app, a pool of ${t.fmt(t.proCredits)} credits, clean exports, and any agent model.`,
        team: `For small teams and agencies: ${t.fmt(t.teamSeats)} seats, ${t.fmt(t.teamWorkspaces)} client workspaces, a shared pool of ${t.fmt(t.teamCredits)} credits, and higher API limits.`,
        scale: `For agencies: unlimited seats and client workspaces, a shared pool of ${t.fmt(t.scaleCredits)} credits, clean exports, brand model training, and higher API limits.`,
      },
      productDescription:
        'The content studio you run from your own agent: create, review, publish, and track videos, images, voice, and marketing content.',
    },
    meta: {
      description: `${proWithPrice} for creators, ${teamWithPrice} for small teams, ${scaleWithPrice} for agencies, ${serviceOffering.name} from ${t.usd(t.doneWithYouMonthlyPrice)}/month, booked on a call.`,
      title: 'Pricing: Creator, Pro, Team, Scale and PAYG',
    },
    outputs: {
      creditsRange: (credits, maxCredits) =>
        maxCredits === undefined
          ? `${t.fmt(credits)} credits`
          : `${t.fmt(credits)}–${t.fmt(maxCredits)} credits`,
      labels: [
        'Image (1K–2K)',
        'Image (4K)',
        'Short video (8s)',
        'Avatar clip (4s)',
        'Voiceover (1,000 characters)',
        'Article / SEO post',
      ],
      note: (markupPercent) =>
        `Image prices are for FLUX.3 and video prices for MiniMax H3 at 768P and 2K, without a reference video. Other models are priced per model at the provider's price plus ${markupPercent === null ? 'a fixed margin' : `${markupPercent}%`}, and Studio shows the exact credits before you run.`,
      priceInStudio: 'In Studio',
      pricedByLength: 'Quoted by length',
      title: 'What output costs',
    },
    planCtas: null,
    planFeatures: null,
    plans: {
      creditsIncluded: (credits) => `${t.fmt(credits)} credits included`,
      customCreditTerms: 'Custom credit terms',
      from: 'From',
      getStarted: 'Get Started',
      launchBadge: 'Launch price',
      launchTerm: term,
      monthlySubscription: 'Monthly subscription',
      noMonthlyFee: 'No monthly fee',
      paygName: getPlanLabel('payg'),
      perMonth: '/mo',
      topUpFrom: `Top up from ${t.usd(t.paygMinPurchase)}`,
      seats: (count) =>
        count === null ? 'Unlimited seats' : `${t.fmt(count)} seats`,
    },
    title: 'Pricing',
  };
};
