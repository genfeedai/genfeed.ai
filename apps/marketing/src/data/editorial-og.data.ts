import { cdnAsset } from '@helpers/media/cdn/cdn.helper';
import { SOCIAL_CARD_VERSION } from '@helpers/media/metadata/metadata.helper';

// Each scene is text-free. The renderer sets the headline and brand mark.
export const EDITORIAL_OG_ARTWORKS = {
  claude: {
    artwork: 'lamp',
    headline: ['Claude', 'publishes'],
    route: '/claude',
  },
  'claude-code': {
    artwork: 'croissant',
    headline: ['Code to', 'content'],
    route: '/claude-code',
  },
  'claude-cowork': {
    artwork: 'pencil',
    headline: ['Work with', 'Claude'],
    route: '/claude-cowork',
  },
  chatgpt: {
    artwork: 'phone',
    headline: ['ChatGPT', 'publishes'],
    route: '/chatgpt',
  },
  codex: {
    artwork: 'pencil',
    headline: ['Codex', 'publishes'],
    route: '/codex',
  },
  cursor: {
    artwork: 'pencil',
    headline: ['Ship code', 'and content'],
    route: '/cursor',
  },
  gemini: {
    artwork: 'lamp',
    headline: ['Gemini CLI', 'publishes'],
    route: '/gemini',
  },
  hermes: {
    artwork: 'plug',
    headline: ['Hermes', 'creates'],
    route: '/hermes',
  },
  openclaw: {
    artwork: 'tomato',
    headline: ['OpenClaw', 'publishes'],
    route: '/openclaw',
  },
  grok: {
    artwork: 'binoculars',
    headline: ['Grok', 'publishes'],
    route: '/grok',
  },
  'grok-bot': {
    artwork: 'clock',
    headline: ['Always-on', 'content'],
    route: '/grok-bot',
  },
  muse: {
    artwork: 'camera',
    headline: ['Meta Muse', 'publishes'],
    route: '/muse',
  },
  home: {
    artwork: 'tomato',
    headline: ['Create', 'Publish', 'Grow'],
    route: '/',
  },
  default: {
    artwork: 'tomato',
    headline: ['Create', 'Publish', 'Grow'],
    route: '/default',
  },
  developers: {
    artwork: 'pencil',
    headline: ['Build with', 'Genfeed'],
    route: '/developers',
  },
  'done-with-you': {
    artwork: 'croissant',
    headline: ['We run', 'your content'],
    route: '/done-with-you',
  },
  'custom-models': {
    artwork: 'cake',
    headline: ['Your own', 'custom models'],
    route: '/custom-models',
  },
  'founder-content': {
    artwork: 'tomato',
    headline: ['Your voice', 'More reach'],
    route: '/founder-content',
  },
  'podcast-to-content': {
    artwork: 'mic',
    headline: ['One episode', 'Many posts'],
    route: '/podcast-to-content',
  },
  about: {
    artwork: 'tomato',
    headline: ['Built by', 'a founder'],
    route: '/about',
  },
  agent: {
    artwork: 'lamp',
    headline: ['Ideas to', 'actions'],
    route: '/agent',
  },
  analytics: {
    artwork: 'binoculars',
    headline: ['Learn', 'what works'],
    route: '/products/analytics',
  },
  'brand-os': {
    artwork: 'stamp',
    headline: ['Your brand', 'Everywhere'],
    route: '/brand-os',
  },
  calendar: {
    artwork: 'clock',
    headline: ['Plan', 'Publish'],
    route: '/calendar',
  },
  cloud: {
    artwork: 'plug',
    headline: ['Your content', 'On autopilot'],
    route: '/cloud',
  },
  download: {
    artwork: 'plug',
    headline: ['Genfeed', 'On your desk'],
    route: '/desktop',
  },
  experts: {
    artwork: 'lamp',
    headline: ['Learn from', 'the builders'],
    route: '/experts',
  },
  features: {
    artwork: 'books',
    headline: ['One OS', 'Every format'],
    route: '/features',
  },
  'hire-agents': {
    artwork: 'water',
    headline: ['Delegate', 'Create', 'Grow'],
    route: '/hire-agents',
  },
  pricing: {
    artwork: 'cake',
    headline: ['Pay when', 'you publish'],
    route: '/pricing',
  },
  publishing: {
    artwork: 'clock',
    headline: ['Publish', 'everywhere'],
    route: '/products/publishing',
  },
  research: {
    artwork: 'binoculars',
    headline: ['Find your', 'next idea'],
    route: '/research',
  },
  'self-hosted': {
    artwork: 'croissant',
    headline: ['Your stack', 'Your content'],
    route: '/self-hosted',
  },
  skills: {
    artwork: 'lamp',
    headline: ['Give agents', 'better skills'],
    route: '/skills',
  },
  studio: {
    artwork: 'camera',
    headline: ['Create', 'anything'],
    route: '/products/playground',
  },
  workflows: {
    artwork: 'croissant',
    headline: ['One brief', 'Many formats'],
    route: '/products/automation',
  },
  mcp: {
    artwork: 'plug',
    headline: ['Your agent', 'Real actions'],
    route: '/mcp',
  },
  mobile: {
    artwork: 'tomato',
    headline: ['Approve', 'on the go'],
    route: '/mobile',
  },
  docs: {
    artwork: 'books',
    headline: ['Build with', 'confidence'],
    route: '/docs',
  },
  extension: {
    artwork: 'plug',
    headline: ['Genfeed', 'in your browser'],
    route: '/extension',
  },
  articles: {
    artwork: 'books',
    headline: ['Ideas worth', 'shipping'],
    route: '/community/articles',
  },
  changelog: {
    artwork: 'books',
    headline: ['Always', 'shipping'],
    route: '/changelog',
  },
  integrations: {
    artwork: 'plug',
    headline: ['Your tools', 'Connected'],
    route: '/integrations',
  },
  library: {
    artwork: 'books',
    headline: ['Save once', 'Create more'],
    route: '/products/library',
  },
  models: {
    artwork: 'cake',
    headline: ['The right', 'model'],
    route: '/models',
  },
  posts: {
    artwork: 'books',
    headline: ['Content', 'in motion'],
    route: '/posts',
  },
  tools: {
    artwork: 'lamp',
    headline: ['Make', 'more content'],
    route: '/tools',
  },
  'use-cases': {
    artwork: 'books',
    headline: ['Made for', 'your work'],
    route: '/use-cases',
  },
  vs: {
    artwork: 'binoculars',
    headline: ['Choose your', 'content OS'],
    route: '/vs',
  },
  'youtube-clipper': {
    artwork: 'camera',
    headline: ['Long video', 'Great clips'],
    route: '/tools/youtube-clipper',
  },
  'youtube-outliers': {
    artwork: 'binoculars',
    headline: ['Find the', 'breakout videos'],
    route: '/tools/youtube-outliers',
  },
  'youtube-long-form': {
    artwork: 'camera',
    headline: ['Video to', 'written content'],
    route: '/tools/youtube-long-form',
  },
  'audience-ai-influencers': {
    artwork: 'camera',
    headline: ['Build a', 'character brand'],
    route: '/use-cases/ai-influencers',
  },
  'audience-creators': {
    artwork: 'mic',
    headline: ['Create more', 'Stay you'],
    route: '/use-cases/creators',
  },
  'audience-agencies': {
    artwork: 'croissant',
    headline: ['Many brands', 'One process'],
    route: '/use-cases/agencies',
  },
  'audience-ecommerce': {
    artwork: 'cake',
    headline: ['Products to', 'purchases'],
    route: '/use-cases/ecommerce',
  },
  'audience-marketers': {
    artwork: 'binoculars',
    headline: ['Test', 'Learn', 'Scale'],
    route: '/use-cases/marketers',
  },
  'audience-founders': {
    artwork: 'mic',
    headline: ['You build', 'We distribute'],
    route: '/use-cases/founders',
  },
  'integration-reddit': {
    artwork: 'stamp',
    headline: ['Create for', 'Reddit'],
    route: '/integrations/reddit',
  },
  'integration-discord': {
    artwork: 'phone',
    headline: ['Create for', 'Discord'],
    route: '/integrations/discord',
  },
  'integration-twitch': {
    artwork: 'camera',
    headline: ['Create for', 'Twitch'],
    route: '/integrations/twitch',
  },
  'integration-wordpress': {
    artwork: 'pencil',
    headline: ['Create for', 'WordPress'],
    route: '/integrations/wordpress',
  },
  'integration-snapchat': {
    artwork: 'phone',
    headline: ['Create for', 'Snapchat'],
    route: '/integrations/snapchat',
  },
  'integration-whatsapp': {
    artwork: 'phone',
    headline: ['Create for', 'WhatsApp'],
    route: '/integrations/whatsapp',
  },
  'integration-mastodon': {
    artwork: 'stamp',
    headline: ['Create for', 'Mastodon'],
    route: '/integrations/mastodon',
  },
  'integration-ghost': {
    artwork: 'pencil',
    headline: ['Create for', 'Ghost'],
    route: '/integrations/ghost',
  },
  'integration-shopify': {
    artwork: 'cake',
    headline: ['Create for', 'Shopify'],
    route: '/integrations/shopify',
  },
  'integration-beehiiv': {
    artwork: 'water',
    headline: ['Create for', 'Beehiiv'],
    route: '/integrations/beehiiv',
  },
  'integration-medium': {
    artwork: 'books',
    headline: ['Create for', 'Medium'],
    route: '/integrations/medium',
  },
  'integration-telegram': {
    artwork: 'phone',
    headline: ['Create for', 'Telegram'],
    route: '/integrations/telegram',
  },
  'integration-slack': {
    artwork: 'phone',
    headline: ['Create for', 'Slack'],
    route: '/integrations/slack',
  },
  'integration-fanvue': {
    artwork: 'water',
    headline: ['Create for', 'Fanvue'],
    route: '/integrations/fanvue',
  },
  'card-0023': {
    artwork: 'pencil',
    headline: ['Clarity', 'gets results'],
    route: '/@genfeedai/articles/how-to-prompt-ai-content-clear-framework',
  },
  'card-0024': {
    artwork: 'mic',
    headline: ['Direct', 'every format'],
    route: '/@genfeedai/articles/how-to-prompt-ai-images-videos-and-audio',
  },
  'card-0003': {
    artwork: 'pencil',
    headline: ['Brief once', 'Create better'],
    route: '/@genfeedai/articles/ai-image-prompt-templates',
  },
  'card-0019': {
    artwork: 'camera',
    headline: ['Earn', 'the scroll'],
    route:
      '/@genfeedai/articles/how-to-grow-on-instagram-with-ai-generated-content',
  },
  'card-0021': {
    artwork: 'clock',
    headline: ['Hold', 'their attention'],
    route:
      '/@genfeedai/articles/how-to-grow-on-tiktok-with-ai-generated-content',
  },
  'card-0020': {
    artwork: 'pencil',
    headline: ['Make them', 'stop and read'],
    route:
      '/@genfeedai/articles/how-to-grow-on-linkedin-with-ai-generated-content',
  },
  'card-0022': {
    artwork: 'binoculars',
    headline: ['Clicks meet', 'watch time'],
    route:
      '/@genfeedai/articles/how-to-grow-on-youtube-with-ai-generated-content',
  },
  'card-0038': {
    artwork: 'cake',
    headline: ['Launch', 'with proof'],
    route:
      '/@genfeedai/articles/how-to-launch-an-open-source-product-on-show-hn-and-product-hunt',
  },
  'card-0005': {
    artwork: 'binoculars',
    headline: ['Choose the', 'whole workflow'],
    route: '/@genfeedai/articles/best-ai-content-creation-tools-social-media',
  },
  'card-0012': {
    artwork: 'clock',
    headline: ['Automate', 'the right jobs'],
    route:
      '/@genfeedai/articles/best-social-media-automation-tools-creators-agencies',
  },
  'card-0006': {
    artwork: 'cake',
    headline: ['One source', 'Many formats'],
    route: '/@genfeedai/articles/best-ai-content-repurposing-tools',
  },
  'card-0010': {
    artwork: 'tomato',
    headline: ['Own your', 'content stack'],
    route:
      '/@genfeedai/articles/best-open-source-social-media-management-tools',
  },
  'card-0034': {
    artwork: 'plug',
    headline: ['Your content', 'Connected'],
    route: '/@genfeedai/articles/what-is-a-content-operating-system',
  },
  'card-0018': {
    artwork: 'croissant',
    headline: ['Build a', 'repeatable', 'workflow'],
    route: '/@genfeedai/articles/how-to-build-an-ai-content-workflow',
  },
  'card-0032': {
    artwork: 'mic',
    headline: ['One episode', 'Many posts'],
    route: '/@genfeedai/articles/turn-podcast-into-social-media-posts-with-ai',
  },
  'card-0004': {
    artwork: 'clock',
    headline: ['One calendar', 'Every channel'],
    route: '/@genfeedai/articles/automate-cross-platform-content-calendar',
  },
  'card-0026': {
    artwork: 'stamp',
    headline: ['Your brand', 'Every time'],
    route:
      '/@genfeedai/articles/keep-ai-generated-content-consistent-with-brand',
  },
  'card-0002': {
    artwork: 'stamp',
    headline: ['Approve', 'then publish'],
    route:
      '/@genfeedai/articles/ai-content-approval-workflows-marketing-agencies',
  },
  'card-0035': {
    artwork: 'lamp',
    headline: ['Agents need', 'real controls'],
    route: '/@genfeedai/articles/what-is-an-ai-content-agent',
  },
  'card-0025': {
    artwork: 'croissant',
    headline: ['Run your', 'own stack'],
    route: '/@genfeedai/articles/how-to-self-host-ai-content-creation-platform',
  },
  'card-0014': {
    artwork: 'plug',
    headline: ['Connect agents', 'to actions'],
    route:
      '/@genfeedai/articles/connect-chatgpt-claude-cursor-content-stack-mcp',
  },
  'card-0037': {
    artwork: 'binoculars',
    headline: ['Find signals', 'worth using'],
    route: '/@genfeedai/articles/what-is-social-listening-find-content-ideas',
  },
  'card-0011': {
    artwork: 'mic',
    headline: ['Listen', 'then create'],
    route: '/@genfeedai/articles/best-social-listening-tools-content-creators',
  },
  'card-0033': {
    artwork: 'clock',
    headline: ['Catch trends', 'Ship fast'],
    route: '/@genfeedai/articles/turn-social-trends-into-content-workflow',
  },
  'card-0036': {
    artwork: 'pencil',
    headline: ['Build a', 'character system'],
    route: '/@genfeedai/articles/what-is-an-ai-influencer',
  },
  'card-0017': {
    artwork: 'stamp',
    headline: ['One identity', 'Every scene'],
    route: '/@genfeedai/articles/create-manage-ai-influencer-content-pipeline',
  },
  'card-0008': {
    artwork: 'lamp',
    headline: ['Test the', 'whole character'],
    route: '/@genfeedai/articles/best-ai-influencer-generators-brands',
  },
  'card-0001': {
    artwork: 'books',
    headline: ['Many brands', 'One process'],
    route:
      '/@genfeedai/articles/agencies-manage-multiple-brands-ai-content-workflows',
  },
  'card-0028': {
    artwork: 'binoculars',
    headline: ['Measure', 'what matters'],
    route:
      '/@genfeedai/articles/measure-ai-content-performance-across-social-platforms',
  },
  'card-0029': {
    artwork: 'books',
    headline: ['One article', 'Many stories'],
    route:
      '/@genfeedai/articles/repurpose-blog-post-into-video-images-social-posts',
  },
  'card-0007': {
    artwork: 'camera',
    headline: ['Choose your', 'image engine'],
    route: '/@genfeedai/articles/best-ai-image-generators-marketing-teams',
  },
  'card-0009': {
    artwork: 'camera',
    headline: ['Better shots', 'Better video'],
    route: '/@genfeedai/articles/best-ai-video-generators-short-form-content',
  },
  'card-0013': {
    artwork: 'binoculars',
    headline: ['The right model', 'for the job'],
    route: '/@genfeedai/articles/choose-ai-model-copy-images-video-voice',
  },
  'card-0030': {
    artwork: 'camera',
    headline: ['Export', 'with confidence'],
    route:
      '/@genfeedai/articles/short-form-video-specs-tiktok-reels-shorts-linkedin',
  },
  'card-0031': {
    artwork: 'lamp',
    headline: ['Keep it', 'in frame'],
    route: '/@genfeedai/articles/social-media-image-sizes-safe-zones',
  },
  'card-0016': {
    artwork: 'water',
    headline: ['Better hooks', 'Better ads'],
    route: '/@genfeedai/articles/create-ai-video-ads-tiktok-reels-shorts',
  },
  'card-0027': {
    artwork: 'camera',
    headline: ['Keep the', 'visual DNA'],
    route: '/@genfeedai/articles/make-consistent-ai-images-across-campaign',
  },
  'card-0015': {
    artwork: 'pencil',
    headline: ['One brief', 'Ten directions'],
    route:
      '/@genfeedai/articles/create-10-ad-variations-from-one-creative-brief',
  },
  'card-0040': {
    artwork: 'plug',
    headline: ['Connect', 'then publish'],
    route:
      '/@genfeedai/articles/meta-muse-connectors-schedule-social-media-posts',
  },
  'card-0039': {
    artwork: 'clock',
    headline: ['Automate', 'with control'],
    route: '/@genfeedai/articles/grok-bot-social-media-automation',
  },
  'card-0041': {
    artwork: 'pencil',
    headline: ['From terminal', 'to timeline'],
    route: '/@genfeedai/articles/schedule-social-media-posts-claude-code-mcp',
  },
  'card-0042': {
    artwork: 'tomato',
    headline: ['Your first', 'post'],
    route: '/@genfeedai/articles/getting-started-with-genfeed-cloud',
  },
  'card-0043': {
    artwork: 'cake',
    headline: ['Know your', 'credits'],
    route: '/@genfeedai/articles/how-credits-and-billing-work',
  },
  'card-0044': {
    artwork: 'books',
    headline: ['One home', 'Every brand'],
    route: '/@genfeedai/articles/organizations-in-genfeed-cloud',
  },
  'card-0045': {
    artwork: 'croissant',
    headline: ['Build your', 'team'],
    route: '/@genfeedai/articles/invite-your-team-roles-and-members',
  },
  'card-0046': {
    artwork: 'lamp',
    headline: ['Make it', 'yours'],
    route: '/@genfeedai/articles/account-and-workspace-settings',
  },
  'card-0047': {
    artwork: 'mic',
    headline: ['Your brand', 'Your voice'],
    route: '/@genfeedai/articles/brand-setup-and-brand-memory',
  },
  'card-0048': {
    artwork: 'plug',
    headline: ['Link your', 'channels'],
    route: '/@genfeedai/articles/connect-your-social-accounts',
  },
  'card-0049': {
    artwork: 'stamp',
    headline: ['Review then', 'publish'],
    route: '/@genfeedai/articles/approval-queue-review-before-publishing',
  },
  'card-0050': {
    artwork: 'camera',
    headline: ['Create your', 'next visual'],
    route: '/@genfeedai/articles/using-studio-for-images-and-video',
  },
  'card-0051': {
    artwork: 'pencil',
    headline: ['Your editor', 'publishes'],
    route:
      '/@genfeedai/articles/connect-claude-code-or-cursor-to-genfeed-cloud-mcp',
  },
  'card-0052': {
    artwork: 'plug',
    headline: ['Choose', 'your setup'],
    route: '/@genfeedai/articles/genfeed-cloud-vs-self-hosted',
  },
  'card-0053': {
    artwork: 'water',
    headline: ['Start', 'small'],
    route: '/@genfeedai/articles/how-to-start-b2b-content-playbook',
  },
  'card-0054': {
    artwork: 'mic',
    headline: ['Founder', 'voice'],
    route: '/@genfeedai/articles/founder-led-linkedin-b2b-playbook',
  },
  'card-0055': {
    artwork: 'phone',
    headline: ['Calls to', 'content'],
    route: '/@genfeedai/articles/turn-customer-calls-into-b2b-content-playbook',
  },
  'card-0056': {
    artwork: 'cake',
    headline: ['One becomes', 'twenty'],
    route: '/@genfeedai/articles/turn-one-case-study-into-20-b2b-assets',
  },
  'card-0057': {
    artwork: 'binoculars',
    headline: ['Pipeline', 'proof'],
    route: '/@genfeedai/articles/measure-b2b-content-against-pipeline-playbook',
  },
} as const;

export const ARTICLE_OG_CARDS = {
  'how-to-prompt-ai-content-clear-framework': 'card-0023',
  'how-to-prompt-ai-images-videos-and-audio': 'card-0024',
  'ai-image-prompt-templates': 'card-0003',
  'how-to-grow-on-instagram-with-ai-generated-content': 'card-0019',
  'how-to-grow-on-tiktok-with-ai-generated-content': 'card-0021',
  'how-to-grow-on-linkedin-with-ai-generated-content': 'card-0020',
  'how-to-grow-on-youtube-with-ai-generated-content': 'card-0022',
  'how-to-launch-an-open-source-product-on-show-hn-and-product-hunt':
    'card-0038',
  'best-ai-content-creation-tools-social-media': 'card-0005',
  'best-social-media-automation-tools-creators-agencies': 'card-0012',
  'best-ai-content-repurposing-tools': 'card-0006',
  'best-open-source-social-media-management-tools': 'card-0010',
  'what-is-a-content-operating-system': 'card-0034',
  'how-to-build-an-ai-content-workflow': 'card-0018',
  'turn-podcast-into-social-media-posts-with-ai': 'card-0032',
  'automate-cross-platform-content-calendar': 'card-0004',
  'keep-ai-generated-content-consistent-with-brand': 'card-0026',
  'ai-content-approval-workflows-marketing-agencies': 'card-0002',
  'what-is-an-ai-content-agent': 'card-0035',
  'how-to-self-host-ai-content-creation-platform': 'card-0025',
  'connect-chatgpt-claude-cursor-content-stack-mcp': 'card-0014',
  'what-is-social-listening-find-content-ideas': 'card-0037',
  'best-social-listening-tools-content-creators': 'card-0011',
  'turn-social-trends-into-content-workflow': 'card-0033',
  'what-is-an-ai-influencer': 'card-0036',
  'create-manage-ai-influencer-content-pipeline': 'card-0017',
  'best-ai-influencer-generators-brands': 'card-0008',
  'agencies-manage-multiple-brands-ai-content-workflows': 'card-0001',
  'measure-ai-content-performance-across-social-platforms': 'card-0028',
  'repurpose-blog-post-into-video-images-social-posts': 'card-0029',
  'best-ai-image-generators-marketing-teams': 'card-0007',
  'best-ai-video-generators-short-form-content': 'card-0009',
  'choose-ai-model-copy-images-video-voice': 'card-0013',
  'short-form-video-specs-tiktok-reels-shorts-linkedin': 'card-0030',
  'social-media-image-sizes-safe-zones': 'card-0031',
  'create-ai-video-ads-tiktok-reels-shorts': 'card-0016',
  'make-consistent-ai-images-across-campaign': 'card-0027',
  'create-10-ad-variations-from-one-creative-brief': 'card-0015',
  'meta-muse-connectors-schedule-social-media-posts': 'card-0040',
  'grok-bot-social-media-automation': 'card-0039',
  'schedule-social-media-posts-claude-code-mcp': 'card-0041',
  'getting-started-with-genfeed-cloud': 'card-0042',
  'how-credits-and-billing-work': 'card-0043',
  'organizations-in-genfeed-cloud': 'card-0044',
  'invite-your-team-roles-and-members': 'card-0045',
  'account-and-workspace-settings': 'card-0046',
  'brand-setup-and-brand-memory': 'card-0047',
  'connect-your-social-accounts': 'card-0048',
  'approval-queue-review-before-publishing': 'card-0049',
  'using-studio-for-images-and-video': 'card-0050',
  'connect-claude-code-or-cursor-to-genfeed-cloud-mcp': 'card-0051',
  'genfeed-cloud-vs-self-hosted': 'card-0052',
  'how-to-start-b2b-content-playbook': 'card-0053',
  'founder-led-linkedin-b2b-playbook': 'card-0054',
  'turn-customer-calls-into-b2b-content-playbook': 'card-0055',
  'turn-one-case-study-into-20-b2b-assets': 'card-0056',
  'measure-b2b-content-against-pipeline-playbook': 'card-0057',
} as const;

function parseEditorialArticleCard(slug: string, source?: string) {
  if (!source || !Object.hasOwn(ARTICLE_OG_CARDS, slug)) return null;
  const url = URL.parse(source);
  if (!url) return null;
  const id = ARTICLE_OG_CARDS[slug as keyof typeof ARTICLE_OG_CARDS];
  return url.origin === 'https://cdn.genfeed.ai' &&
    (url.pathname === `/assets/cards/articles/${id}.webp` ||
      url.pathname === `/assets/cards/articles/${slug}.jpg`)
    ? { id, url }
    : null;
}

export function getEditorialArticleCard(slug: string, source?: string) {
  return parseEditorialArticleCard(slug, source)?.id ?? null;
}

export function getEditorialArticleCoverUrl(slug: string, source?: string) {
  const card = parseEditorialArticleCard(slug, source);
  if (!card) return source;
  const cover = new URL(`https://genfeed.ai/og/${card.id}`);
  cover.search = card.url.search;
  cover.searchParams.set('v', SOCIAL_CARD_VERSION);
  return cover.toString();
}

export function editorialSceneUrl(
  scene: (typeof EDITORIAL_OG_ARTWORKS)[keyof typeof EDITORIAL_OG_ARTWORKS]['artwork'],
) {
  return cdnAsset(`/assets/og/giants/${scene}.jpg`);
}
