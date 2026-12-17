export enum Platform {
  YOUTUBE = 'youtube',
  INSTAGRAM = 'instagram',
  TIKTOK = 'tiktok',
  TIKTOK_ADS = 'tiktok_ads',
  FACEBOOK = 'facebook',
  GOOGLE_ADS = 'google_ads',
  GOOGLE_SEARCH_CONSOLE = 'google_search_console',
  /** A Google Business Profile location: local posts on Search and Maps. */
  GOOGLE_BUSINESS = 'google_business',
  TWITTER = 'twitter',
  X_ADS = 'x_ads',
  LINKEDIN_ADS = 'linkedin_ads',
  LINKEDIN = 'linkedin',
  PINTEREST = 'pinterest',
  REDDIT = 'reddit',
  DISCORD = 'discord',
  TELEGRAM = 'telegram',
  TWITCH = 'twitch',
  MEDIUM = 'medium',
  THREADS = 'threads',
  FANVUE = 'fanvue',
  SLACK = 'slack',
  WORDPRESS = 'wordpress',
  SNAPCHAT = 'snapchat',
  WHATSAPP = 'whatsapp',
  MASTODON = 'mastodon',
  GHOST = 'ghost',
  SHOPIFY = 'shopify',
  BEEHIIV = 'beehiiv',
  BLUESKY = 'bluesky',
  UNIPILE = 'unipile',
  DEV_TO = 'devto',
  PRODUCT_HUNT = 'product_hunt',
  HACKER_NEWS = 'hacker_news',
  /** Multistream + unified chat (OAuth / credentials), not a social post target. */
  RESTREAM = 'restream',
  /**
   * The creator's own profile at genfeed.ai/@handle. A built-in channel: it
   * needs no OAuth, and a post published here gets its own page there.
   */
  GENFEED = 'genfeed',
}
