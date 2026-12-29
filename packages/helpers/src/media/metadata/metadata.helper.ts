const WEBSITE_URL = 'https://genfeed.ai';

/**
 * Social apps cache a preview by its image URL. Change this value when the
 * website card artwork changes, so every card gets a new address.
 */
export const SOCIAL_CARD_VERSION = 'giants-1';

/** A card the website composes at `/og` (the default) or `/og/<id>`. */
export function getSocialCardUrl(id?: string): string {
  return `${WEBSITE_URL}/og${id ? `/${id}` : ''}?v=${SOCIAL_CARD_VERSION}`;
}

export const metadata = {
  cards: {
    // The website composes the headline over versioned CDN artwork.
    // Keep this absolute: consumers may have a different metadataBase.
    default: getSocialCardUrl(),
  },
  // Shared product description for marketing metadata, copy and agent discovery.
  description:
    'Genfeed is the content studio you run from your own agent. Video, images, posts, articles, newsletters and voice, made on your brand, published and tracked.',
  keywords: [
    'genfeed',
    'genfeed.ai',
    'AI content studio',
    'AI content generation',
    'AI content agent',
    'content marketing platform',
    'AI video generator',
  ],
  name: 'Genfeed.ai',
  url: WEBSITE_URL,
};
