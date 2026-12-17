import type { OutlierNiche } from '@genfeedai/contracts/interfaces';

export interface BuiltInNewsFeed {
  label: string;
  url: string;
}

/**
 * Publisher feeds News reads for a brand whose own feeds have no story, so the
 * page is never empty. Add a feed as a reviewed commit: each one here answered
 * our own fetch on 2026-12-17 with stories from the previous week.
 */
export const NICHE_NEWS_FEEDS: Readonly<
  Record<OutlierNiche, readonly BuiltInNewsFeed[]>
> = {
  ai: [
    {
      label: 'The Verge',
      url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    },
    {
      label: 'MIT Technology Review',
      url: 'https://www.technologyreview.com/feed/',
    },
    { label: 'MarkTechPost', url: 'https://www.marktechpost.com/feed/' },
  ],
  beauty: [
    { label: 'Allure', url: 'https://www.allure.com/feed/rss' },
    { label: 'Glossy', url: 'https://www.glossy.co/feed/' },
  ],
  business: [
    { label: 'Inc.', url: 'https://www.inc.com/rss/' },
    { label: 'Entrepreneur', url: 'https://www.entrepreneur.com/latest.rss' },
    { label: 'Fast Company', url: 'https://www.fastcompany.com/latest/rss' },
    {
      label: 'Marketing Dive',
      url: 'https://www.marketingdive.com/feeds/news/',
    },
  ],
  education: [
    { label: 'K-12 Dive', url: 'https://www.k12dive.com/feeds/news/' },
    {
      label: 'Inside Higher Ed',
      url: 'https://www.insidehighered.com/rss.xml',
    },
    { label: 'EdSurge', url: 'https://www.edsurge.com/articles_rss' },
    { label: 'ScienceDaily', url: 'https://www.sciencedaily.com/rss/top.xml' },
  ],
  entertainment: [
    { label: 'Variety', url: 'https://variety.com/feed/' },
    {
      label: 'The Hollywood Reporter',
      url: 'https://www.hollywoodreporter.com/feed/',
    },
    { label: 'Deadline', url: 'https://deadline.com/feed/' },
    { label: 'Billboard', url: 'https://www.billboard.com/feed/' },
  ],
  fashion: [
    { label: 'WWD', url: 'https://wwd.com/feed/' },
    { label: 'Vogue', url: 'https://www.vogue.com/feed/rss' },
    { label: 'Fashionista', url: 'https://fashionista.com/.rss/excerpt/' },
    { label: 'Hypebeast', url: 'https://hypebeast.com/feed' },
  ],
  finance: [
    {
      label: 'MarketWatch',
      url: 'https://feeds.content.dowjones.io/public/rss/mw_topstories',
    },
    {
      label: 'CNBC',
      url: 'https://www.cnbc.com/id/10000664/device/rss/rss.html',
    },
    {
      label: 'BBC Business',
      url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
    },
  ],
  fitness: [
    {
      label: "Runner's World",
      url: 'https://www.runnersworld.com/rss/all.xml/',
    },
    {
      label: "Men's Health",
      url: 'https://www.menshealth.com/rss/all.xml/',
    },
    {
      label: "Women's Health",
      url: 'https://www.womenshealthmag.com/rss/all.xml/',
    },
  ],
  food: [
    { label: 'Eater', url: 'https://www.eater.com/rss/index.xml' },
    { label: 'Bon Appétit', url: 'https://www.bonappetit.com/feed/rss' },
    {
      label: 'FoodNavigator',
      url: 'https://www.foodnavigator.com/arc/outboundfeeds/rss/',
    },
  ],
  gaming: [
    { label: 'Eurogamer', url: 'https://www.eurogamer.net/feed' },
    { label: 'PC Gamer', url: 'https://www.pcgamer.com/rss/' },
  ],
  health: [
    { label: 'STAT', url: 'https://www.statnews.com/feed/' },
    { label: 'KFF Health News', url: 'https://kffhealthnews.org/feed/' },
    {
      label: 'BBC Health',
      url: 'https://feeds.bbci.co.uk/news/health/rss.xml',
    },
  ],
  home: [
    {
      label: 'Apartment Therapy',
      url: 'https://www.apartmenttherapy.com/main.rss',
    },
    {
      label: 'Architectural Digest',
      url: 'https://www.architecturaldigest.com/feed/rss',
    },
    { label: 'Dezeen', url: 'https://www.dezeen.com/feed/' },
    { label: 'HousingWire', url: 'https://www.housingwire.com/feed/' },
  ],
  lifestyle: [
    { label: 'GQ', url: 'https://www.gq.com/feed/rss' },
    { label: 'Lifehacker', url: 'https://lifehacker.com/feed/rss' },
    { label: 'Vogue', url: 'https://www.vogue.com/feed/rss' },
  ],
  parenting: [
    { label: 'Motherly', url: 'https://www.mother.ly/feed/' },
    { label: 'K-12 Dive', url: 'https://www.k12dive.com/feeds/news/' },
  ],
  pets: [
    {
      label: 'Pet Food Processing',
      url: 'https://www.petfoodprocessing.net/rss/articles',
    },
    {
      label: 'Pet Business World',
      url: 'https://www.petbusinessworld.co.uk/feed',
    },
    {
      label: 'Good News Network',
      url: 'https://www.goodnewsnetwork.org/category/news/animals/feed/',
    },
  ],
  travel: [
    { label: 'Skift', url: 'https://skift.com/feed/' },
    { label: 'The Points Guy', url: 'https://thepointsguy.com/feed/' },
    {
      label: 'Condé Nast Traveler',
      url: 'https://www.cntraveler.com/feed/rss',
    },
  ],
};

/** Crypto sits inside the finance niche, but stock market news does not fit it. */
export const CRYPTO_NEWS_FEEDS: readonly BuiltInNewsFeed[] = [
  {
    label: 'CoinDesk',
    url: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
  },
  { label: 'Cointelegraph', url: 'https://cointelegraph.com/rss' },
  { label: 'Decrypt', url: 'https://decrypt.co/feed' },
  { label: 'The Block', url: 'https://www.theblock.co/rss.xml' },
];

/** For a brand with no niche we know, or whose niche feeds have no story. */
export const GENERAL_NEWS_FEEDS: readonly BuiltInNewsFeed[] = [
  { label: 'BBC News', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { label: 'Fast Company', url: 'https://www.fastcompany.com/latest/rss' },
  {
    label: 'Social Media Today',
    url: 'https://www.socialmediatoday.com/feeds/news/',
  },
];
