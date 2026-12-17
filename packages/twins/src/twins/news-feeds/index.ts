import { defineTwin, type Twin } from '../../twin.js';

/** The publisher feeds in the API's `built-in-news-feeds.ts`. */
export const NEWS_FEED_URLS = [
  'https://cointelegraph.com/rss',
  'https://deadline.com/feed/',
  'https://decrypt.co/feed',
  'https://fashionista.com/.rss/excerpt/',
  'https://feeds.bbci.co.uk/news/business/rss.xml',
  'https://feeds.bbci.co.uk/news/health/rss.xml',
  'https://feeds.bbci.co.uk/news/world/rss.xml',
  'https://feeds.content.dowjones.io/public/rss/mw_topstories',
  'https://hypebeast.com/feed',
  'https://kffhealthnews.org/feed/',
  'https://lifehacker.com/feed/rss',
  'https://skift.com/feed/',
  'https://thepointsguy.com/feed/',
  'https://variety.com/feed/',
  'https://wwd.com/feed/',
  'https://www.allure.com/feed/rss',
  'https://www.apartmenttherapy.com/main.rss',
  'https://www.architecturaldigest.com/feed/rss',
  'https://www.billboard.com/feed/',
  'https://www.bonappetit.com/feed/rss',
  'https://www.cnbc.com/id/10000664/device/rss/rss.html',
  'https://www.cntraveler.com/feed/rss',
  'https://www.coindesk.com/arc/outboundfeeds/rss/',
  'https://www.dezeen.com/feed/',
  'https://www.eater.com/rss/index.xml',
  'https://www.edsurge.com/articles_rss',
  'https://www.entrepreneur.com/latest.rss',
  'https://www.eurogamer.net/feed',
  'https://www.fastcompany.com/latest/rss',
  'https://www.foodnavigator.com/arc/outboundfeeds/rss/',
  'https://www.glossy.co/feed/',
  'https://www.goodnewsnetwork.org/category/news/animals/feed/',
  'https://www.gq.com/feed/rss',
  'https://www.hollywoodreporter.com/feed/',
  'https://www.housingwire.com/feed/',
  'https://www.inc.com/rss/',
  'https://www.insidehighered.com/rss.xml',
  'https://www.k12dive.com/feeds/news/',
  'https://www.marketingdive.com/feeds/news/',
  'https://www.marktechpost.com/feed/',
  'https://www.menshealth.com/rss/all.xml/',
  'https://www.mother.ly/feed/',
  'https://www.pcgamer.com/rss/',
  'https://www.petbusinessworld.co.uk/feed',
  'https://www.petfoodprocessing.net/rss/articles',
  'https://www.runnersworld.com/rss/all.xml/',
  'https://www.sciencedaily.com/rss/top.xml',
  'https://www.socialmediatoday.com/feeds/news/',
  'https://www.statnews.com/feed/',
  'https://www.technologyreview.com/feed/',
  'https://www.theblock.co/rss.xml',
  'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
  'https://www.vogue.com/feed/rss',
  'https://www.womenshealthmag.com/rss/all.xml/',
] as const;

const FEEDS = new Set<string>(NEWS_FEED_URLS);
const HOUR_MS = 60 * 60 * 1000;
/** One story for each window News offers: the last day, week and month. */
const STORY_AGES_HOURS = [1, 72, 480] as const;

function feedXml(host: string, now: number): string {
  const items = STORY_AGES_HOURS.map((hours) => {
    const link = `https://${host}/twin-story-${hours}h`;
    return `<item><title>Twin story from ${host}, ${hours} hours old</title><link>${link}</link><guid>${link}</guid><pubDate>${new Date(now - hours * HOUR_MS).toUTCString()}</pubDate><description>Seeded story.</description></item>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${host}</title><link>https://${host}/</link><description>Twin feed</description>${items}</channel></rss>`;
}

/**
 * A twin of the publisher feeds Discovery News reads. Each known feed answers
 * RSS 2.0 with stories dated from now; any other path on these hosts is unrouted.
 */
export function createNewsFeedsTwin(): Twin {
  return defineTwin<{ reads: number }>({
    hosts: [...new Set(NEWS_FEED_URLS.map((url) => new URL(url).hostname))],
    name: 'news-feeds',
    routes({ app, state }) {
      app.get('*', (c) => {
        const host = c.req.header('x-forwarded-host') ?? '';
        if (!FEEDS.has(`https://${host}${c.req.path}`)) {
          return c.notFound();
        }
        state.reads += 1;
        return c.body(feedXml(host, Date.now()), 200, {
          'content-type': 'application/rss+xml; charset=utf-8',
        });
      });
    },
    state: () => ({ reads: 0 }),
  });
}
