import { AGENT_CLIENT_CHANNEL_SLUGS } from '@data/agent-client-channels.data';
import { AGENT_CLIENT_SLUGS, getAgentClient } from '@data/agent-clients.data';
import { appProducts } from '@data/app-products.data';
import { competitors } from '@data/competitors.data';
import { EDITORIAL_OG_ARTWORKS } from '@data/editorial-og.data';
import { getIntegrationBySlug } from '@data/integrations.data';

import { metadata } from '@helpers/media/metadata/metadata.helper';

const TRAILING_SLASH_PATTERN = /\/$/;

export const MARKETING_OG_SIZE = { height: 630, width: 1200 };

export interface MarketingOgDefinition {
  artwork: (typeof EDITORIAL_OG_ARTWORKS)[keyof typeof EDITORIAL_OG_ARTWORKS]['artwork'];
  headline: readonly string[];
}
function card(
  artwork: MarketingOgDefinition['artwork'],
  ...headline: string[]
): MarketingOgDefinition {
  return { artwork, headline };
}
const SOCIAL_OG_CARDS = {
  x: card('mic', 'Grow on', 'X'),
  linkedin: card('pencil', 'Grow on', 'LinkedIn'),
  instagram: card('camera', 'Grow on', 'Instagram'),
  tiktok: card('clock', 'Grow on', 'TikTok'),
  youtube: card('camera', 'Grow on', 'YouTube'),
  threads: card('phone', 'Grow on', 'Threads'),
  facebook: card('water', 'Grow on', 'Facebook'),
  pinterest: card('lamp', 'Grow on', 'Pinterest'),
};

export const MARKETING_OG_CARDS: Record<string, MarketingOgDefinition> = {
  ...SOCIAL_OG_CARDS,
  ...EDITORIAL_OG_ARTWORKS,
  'ai-model-selector': card('binoculars', 'Choose your', 'AI model'),
  'grow-your-audience': card('water', 'Grow your', 'audience'),
  'show-up-every-day': card('clock', 'Show up', 'every day'),
  launch: card('cake', 'You shipped it', 'Now show it'),
};

export const MARKETING_OG_PATHS: Record<string, string> = Object.fromEntries(
  Object.entries(EDITORIAL_OG_ARTWORKS)
    .filter(([id]) => id !== 'default')
    .map(([id, card]) => [card.route, id]),
);

MARKETING_OG_PATHS['/tools/ai-model-selector'] = 'ai-model-selector';
MARKETING_OG_PATHS['/launch'] = 'launch';
MARKETING_OG_PATHS['/grow-your-audience'] = 'grow-your-audience';
MARKETING_OG_PATHS['/show-up-every-day'] = 'show-up-every-day';

for (const id of Object.keys(SOCIAL_OG_CARDS)) {
  MARKETING_OG_PATHS[`/${id}`] = id;
  MARKETING_OG_PATHS[`/integrations/${id === 'x' ? 'x-twitter' : id}`] = id;
}

for (const slug of AGENT_CLIENT_SLUGS) {
  const client = getAgentClient(slug);
  for (const channel of AGENT_CLIENT_CHANNEL_SLUGS) {
    const integration = getIntegrationBySlug(channel);
    if (!integration) continue;
    const id = `${slug}--${channel}`;
    const headline = [
      client.name === 'Meta Muse' ? 'Muse' : client.name,
      `on ${integration.name}`,
    ];
    MARKETING_OG_CARDS[id] = card(
      MARKETING_OG_CARDS[slug].artwork,
      ...headline,
    );
    MARKETING_OG_PATHS[`/${slug}/${channel}`] = id;
  }
}

for (const competitor of competitors) {
  const id = `vs--${competitor.slug}`;
  MARKETING_OG_CARDS[id] = card('binoculars', 'Genfeed vs', competitor.name);
  MARKETING_OG_PATHS[`/vs/${competitor.slug}`] = id;
}

const APP_PRODUCT_CARDS: Record<string, MarketingOgDefinition> = {
  agent: card('lamp', 'Ask for it', 'Agent does it'),
  clipper: card('camera', 'Long video', 'Short clips'),
  discovery: card('binoculars', 'Find what', 'is trending'),
  editor: card('pencil', 'Finish', 'on a timeline'),
  messages: card('phone', 'One inbox', 'Every reply'),
  motion: card('camera', 'Animate', 'any idea'),
  storyboard: card('books', 'Plan', 'every scene'),
  turbo: card('cake', 'One brief', 'Bulk content'),
};
MARKETING_OG_CARDS.products = card('books', 'Every', 'Genfeed app');
MARKETING_OG_PATHS['/products'] = 'products';

for (const product of appProducts) {
  const route = `/products/${product.slug}`;
  if (MARKETING_OG_PATHS[route]) continue;
  const productCard = APP_PRODUCT_CARDS[product.slug];
  if (!productCard) continue;
  const id = `product--${product.slug}`;
  MARKETING_OG_CARDS[id] = productCard;
  MARKETING_OG_PATHS[route] = id;
}

export type MarketingOgCard = keyof typeof MARKETING_OG_CARDS;

export function isMarketingOgCard(value: string): value is MarketingOgCard {
  return Object.hasOwn(MARKETING_OG_CARDS, value);
}

export function getMarketingOgImage(path: string, alt: string) {
  const normalized =
    path.length > 1 ? path.replace(TRAILING_SLASH_PATTERN, '') : path;
  const id = MARKETING_OG_PATHS[normalized] ?? 'default';
  return {
    alt,
    ...MARKETING_OG_SIZE,
    type: 'image/png',
    url: id === 'default' ? metadata.cards.default : `${metadata.url}/og/${id}`,
  };
}
