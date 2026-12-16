import { STARTER_PRICE } from '@data/app-links';
export interface Competitor {
  slug: string;
  name: string;
  tagline: string;
  logo?: string;
  pricing: string;
  strengths: string[];
  genfeedAdvantages: string[];
  comparisonTable: {
    feature: string;
    competitor: string | boolean;
    genfeed: string | boolean;
  }[];
  whenToUseCompetitor: string;
  whenToUseGenFeed: string;
  targetAudience: string;
}

/** For tools whose current price and limits we have not checked ourselves. */
const PRICING_ON_THEIR_SITE = 'See their pricing page';

export const competitors: Competitor[] = [
  {
    comparisonTable: [
      {
        competitor: 'AI video generation and editing',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      { competitor: true, feature: 'AI Video Generation', genfeed: true },
      { competitor: true, feature: 'AI Image Generation', genfeed: true },
      { competitor: true, feature: 'Team collaboration', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'All content types (video, image, voice, articles)',
      'Built-in publishing to your connected channels',
      'Post results linked to the workflow that made them',
      'One credit balance across video, images, voice, and text',
      'Team collaboration & workflows',
    ],
    name: 'Runway',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'runway',
    strengths: [
      'High-quality video generation',
      'Professional video editing tools',
      'Advanced AI models',
    ],
    tagline: 'AI-powered video editing and generation',
    targetAudience: 'Video editors, filmmakers, creative professionals',
    whenToUseCompetitor:
      'You only need video generation and advanced editing features',
    whenToUseGenFeed:
      'You need full content creation (video + image + voice + articles), publishing, and post analytics',
  },
  {
    comparisonTable: [
      { competitor: 'Limited', feature: 'AI Video Generation', genfeed: true },
      { competitor: 'Basic', feature: 'AI Image Generation', genfeed: true },
      { competitor: false, feature: 'AI Voice & Avatars', genfeed: true },
      { competitor: 'Basic', feature: 'Article writing', genfeed: true },
      {
        competitor: 'Limited',
        feature: 'Multi-Platform Publishing',
        genfeed: true,
      },
      {
        competitor: false,
        feature: 'Results linked to the workflow behind each post',
        genfeed: true,
      },
      { competitor: true, feature: 'Team collaboration', genfeed: true },
      { competitor: false, feature: 'Automation workflows', genfeed: true },
      {
        competitor: '$120/year',
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'Advanced AI generation (video, voice, avatars)',
      'Built-in publishing & scheduling',
      'Post results linked to the workflow that made them',
      'Automation workflows',
      'Built for content creators, not designers',
    ],
    name: 'Canva',
    pricing: '$120/year (limited AI features)',
    slug: 'canva',
    strengths: [
      'Easy-to-use design tools',
      'Huge template library',
      'Affordable for basic use',
    ],
    tagline: 'Design platform for graphics and videos',
    targetAudience: 'Designers, marketers, small businesses',
    whenToUseCompetitor: 'You need design templates and manual editing tools',
    whenToUseGenFeed:
      'You need AI-powered content generation, publishing, and performance tracking',
  },
  {
    comparisonTable: [
      { competitor: true, feature: 'Clip extraction', genfeed: true },
      { competitor: false, feature: 'AI Video Generation', genfeed: true },
      { competitor: false, feature: 'AI Image Generation', genfeed: true },
      { competitor: false, feature: 'AI Voice & Avatars', genfeed: true },
      {
        competitor: 'Clips',
        feature: 'Multi-Platform Publishing',
        genfeed: true,
      },
      {
        competitor: false,
        feature: 'Results linked to the workflow behind each post',
        genfeed: true,
      },
      { competitor: 'Pro plan', feature: 'Team collaboration', genfeed: true },
      { competitor: false, feature: 'Automation workflows', genfeed: true },
      {
        competitor: 'From $15/month',
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'Clip extraction PLUS video generation',
      'All content types (video, image, voice, articles)',
      'Built-in publishing & scheduling',
      'Post results linked to the workflow that made them',
      'Team collaboration & automation',
    ],
    name: 'Opus Clip',
    pricing: 'From $15/month',
    slug: 'opus-clip',
    strengths: [
      'Great at extracting viral clips',
      'Auto-captions and subtitles',
      'Viral score prediction',
    ],
    tagline: 'AI-powered clip extraction from long videos',
    targetAudience: 'Podcasters, YouTube creators, video editors',
    whenToUseCompetitor:
      'You only need clip extraction from existing long-form content',
    whenToUseGenFeed:
      'You need clip extraction PLUS content generation, publishing, and analytics',
  },
  {
    comparisonTable: [
      {
        competitor: 'AI writing for marketing',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      { competitor: true, feature: 'AI Article Writing', genfeed: true },
      { competitor: true, feature: 'Team collaboration', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'Articles PLUS video, image, voice, clips',
      'Built-in publishing & scheduling',
      'Post results linked to the workflow that made them',
      'All content types in one platform',
    ],
    name: 'Jasper',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'jasper',
    strengths: [
      'Strong AI writing quality',
      'Marketing-focused templates',
      'SEO optimization',
    ],
    tagline: 'AI writing assistant for marketing',
    targetAudience: 'Content marketers, copywriters, bloggers',
    whenToUseCompetitor:
      'You only need AI writing for blogs and marketing copy',
    whenToUseGenFeed:
      'You need articles PLUS video, images, and full publishing workflow',
  },
  {
    comparisonTable: [
      { competitor: true, feature: 'Social media scheduling', genfeed: true },
      {
        competitor: 'Post text',
        feature: 'AI Content Generation',
        genfeed: true,
      },
      { competitor: false, feature: 'AI Video Generation', genfeed: true },
      { competitor: false, feature: 'AI Image Generation', genfeed: true },
      {
        competitor: 'Basic',
        feature: 'Results linked to the workflow behind each post',
        genfeed: true,
      },
      { competitor: true, feature: 'Team collaboration', genfeed: true },
      { competitor: false, feature: 'Automation workflows', genfeed: true },
      {
        competitor: 'Free, then from $5 per channel/month',
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'AI content generation built-in',
      'Publishing PLUS creation in one platform',
      'Post results linked to the workflow that made them',
      'Automation workflows',
      'All content types (not just scheduling)',
    ],
    name: 'Buffer',
    pricing: 'Free for 3 channels, then from $5 per channel/month',
    slug: 'buffer',
    strengths: [
      'Great scheduling tool',
      'Multi-platform posting',
      'Basic analytics',
    ],
    tagline: 'Social media scheduling and analytics',
    targetAudience: 'Social media managers, agencies, brands',
    whenToUseCompetitor:
      'You already have content and just need a scheduling tool',
    whenToUseGenFeed:
      'You need AI content generation + publishing + analytics in one platform',
  },
  {
    comparisonTable: [
      {
        competitor: 'Transcript-based video and podcast editing',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      { competitor: true, feature: 'Video editing', genfeed: 'Basic' },
      { competitor: true, feature: 'Team collaboration', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'Generation + editing in one platform',
      'All content types (video, image, voice, articles)',
      'Built-in publishing & scheduling',
      'Post results linked to the workflow that made them',
      'Automation workflows',
    ],
    name: 'Descript',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'descript',
    strengths: [
      'Transcript-based video editing',
      'Good for podcasts',
      'AI voice cloning',
    ],
    tagline: 'AI-powered video and podcast editing',
    targetAudience: 'Podcasters, video editors, content creators',
    whenToUseCompetitor: 'You need advanced transcript-based video editing',
    whenToUseGenFeed:
      'You need AI content generation, publishing, and performance tracking',
  },
  {
    comparisonTable: [
      {
        competitor: 'AI avatar videos for training and corporate teams',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      { competitor: true, feature: 'AI Avatar Videos', genfeed: true },
      { competitor: true, feature: 'Team collaboration', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'AI avatar videos PLUS all other content types',
      'Built-in publishing to your connected channels',
      'Post results linked to the workflow that made them',
      'Automation workflows',
    ],
    name: 'Synthesia',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'synthesia',
    strengths: ['High-quality AI avatar videos', 'Multi-language support'],
    tagline: 'AI avatar video generation for enterprise',
    targetAudience:
      'Enterprise L&D teams, corporate communications, training departments',
    whenToUseCompetitor:
      'You need corporate training videos with AI avatars and multi-language support',
    whenToUseGenFeed:
      'You need diverse content creation (video + image + articles), publishing, and performance analytics',
  },
  {
    comparisonTable: [
      {
        competitor: 'AI avatar videos and video translation',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      { competitor: true, feature: 'AI Avatar Videos', genfeed: true },
      { competitor: true, feature: 'Team collaboration', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'All content types beyond avatar videos',
      'Built-in publishing & scheduling',
      'Post results linked to the workflow that made them',
      'Automation workflows',
      'Full content creation pipeline',
    ],
    name: 'HeyGen',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'heygen',
    strengths: [
      'Realistic AI avatars and lip-sync',
      'Video translation with voice cloning',
      'Quick avatar video creation',
    ],
    tagline: 'AI video generation with realistic avatars',
    targetAudience:
      'Marketers, sales teams, e-learning creators, global businesses',
    whenToUseCompetitor:
      'You need realistic avatar videos and video translation with lip-sync',
    whenToUseGenFeed:
      'You need full content creation (video + image + articles), publishing, and post analytics',
  },
  {
    comparisonTable: [
      {
        competitor: 'Videos from scripts and articles',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      {
        competitor: true,
        feature: 'Script-to-Video',
        genfeed: true,
      },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'AI-generated video from a prompt, an image or a script',
      'All content types (video, image, voice, articles)',
      'Built-in publishing & scheduling',
      'Post results linked to the workflow that made them',
      'Automation workflows',
    ],
    name: 'Pictory',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'pictory',
    strengths: [
      'Easy script-to-video conversion',
      'Blog-to-video repurposing',
      'Auto-captioning and summarization',
    ],
    tagline: 'AI video creation from scripts and articles',
    targetAudience: 'Bloggers, content marketers, small businesses',
    whenToUseCompetitor:
      'You need quick videos from existing blog posts or scripts',
    whenToUseGenFeed:
      'You need AI-generated content across all formats with publishing and analytics',
  },
  {
    comparisonTable: [
      {
        competitor: 'Template and prompt-based video',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      { competitor: true, feature: 'Video editing', genfeed: 'Basic' },
      { competitor: true, feature: 'Team collaboration', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'AI content generation from your brand and a brief',
      'All content types (video, image, voice, articles)',
      'Built-in publishing & scheduling',
      'Post results linked to the workflow that made them',
      'Automation workflows',
    ],
    name: 'InVideo',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'invideo',
    strengths: [
      'Large template library',
      'Easy drag-and-drop editor',
      'Text-to-video with AI',
    ],
    tagline: 'AI-powered video editing and creation platform',
    targetAudience:
      'Small businesses, social media managers, beginner video creators',
    whenToUseCompetitor:
      'You need template-based video editing with a drag-and-drop interface',
    whenToUseGenFeed:
      'You need AI-powered content generation, multi-platform publishing, and analytics',
  },
  {
    comparisonTable: [
      {
        competitor: 'Videos from blog posts',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      {
        competitor: true,
        feature: 'Blog-to-Video',
        genfeed: true,
      },
      { competitor: true, feature: 'Team collaboration', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'AI-generated content from your brand and a brief',
      'All content types (video, image, voice, articles)',
      'Built-in publishing & scheduling',
      'Post results linked to the workflow that made them',
      'Automation workflows for scale',
    ],
    name: 'Lumen5',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'lumen5',
    strengths: [
      'Strong blog-to-video conversion',
      'Brand kit management',
      'Marketing-focused templates',
    ],
    tagline: 'AI video creation platform for marketers',
    targetAudience:
      'Marketing teams, enterprise content teams, social media managers',
    whenToUseCompetitor:
      'You need blog-to-video conversion with brand management for marketing teams',
    whenToUseGenFeed:
      'You need AI content generation across all formats with publishing and performance tracking',
  },
  {
    comparisonTable: [
      { competitor: true, feature: 'Video editing', genfeed: 'Basic' },
      { competitor: 'Basic', feature: 'AI Video Generation', genfeed: true },
      { competitor: 'Basic', feature: 'AI Image Generation', genfeed: true },
      { competitor: false, feature: 'AI Voice & Avatars', genfeed: true },
      {
        competitor: false,
        feature: 'Multi-Platform Publishing',
        genfeed: true,
      },
      {
        competitor: false,
        feature: 'Results linked to the workflow behind each post',
        genfeed: true,
      },
      { competitor: 'Team plan', feature: 'Team collaboration', genfeed: true },
      { competitor: false, feature: 'Automation workflows', genfeed: true },
      {
        competitor: 'Free plan, then paid plans',
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'AI content generation, not just editing',
      'All content types (video, image, voice, articles)',
      'Built-in publishing & scheduling',
      'Post results linked to the workflow that made them',
      'Automation workflows for scale',
    ],
    name: 'CapCut',
    pricing: 'Free plan, then paid plans that vary by region',
    slug: 'capcut',
    strengths: [
      'Free and powerful video editor',
      'Excellent effects and transitions',
      'TikTok-optimized templates',
    ],
    tagline: 'Free video editing app by ByteDance',
    targetAudience:
      'TikTok creators, beginner video editors, social media enthusiasts',
    whenToUseCompetitor:
      'You need a free, powerful video editor for TikTok and social media clips',
    whenToUseGenFeed:
      'You need AI content generation, multi-platform publishing, analytics, and automation',
  },
  {
    comparisonTable: [
      { competitor: true, feature: 'Social media scheduling', genfeed: true },
      {
        competitor: 'Monthly allowance',
        feature: 'AI Content Generation',
        genfeed: true,
      },
      {
        competitor: 'Monthly allowance',
        feature: 'AI Video Generation',
        genfeed: true,
      },
      {
        competitor: 'Higher plans',
        feature: 'AI Image Generation',
        genfeed: true,
      },
      { competitor: false, feature: 'AI Voice & Avatars', genfeed: true },
      { competitor: false, feature: 'Article writing', genfeed: true },
      {
        competitor: true,
        feature: 'Multi-Platform Publishing',
        genfeed: true,
      },
      {
        competitor: 'Channel analytics',
        feature: 'Results linked to the workflow behind each post',
        genfeed: true,
      },
      {
        competitor: 'Team plan and above',
        feature: 'Team collaboration',
        genfeed: true,
      },
      { competitor: true, feature: 'Automation workflows', genfeed: true },
      { competitor: true, feature: 'Open source and self-host', genfeed: true },
      {
        competitor: '$29-99/month or self-host',
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'Generation is the product, not a monthly media allowance',
      'Video, image, voice, and articles in one workspace',
      'Review before anything publishes',
      'Open source and self-hostable, same as Postiz',
      'Connected-channel analytics after publish',
    ],
    name: 'Postiz',
    pricing: '$29-99/month, or self-host',
    slug: 'postiz',
    strengths: [
      'Open-source scheduler under AGPL-3.0',
      'Posts to 30+ networks, including Bluesky and Mastodon',
      'MCP, CLI, and API on every hosted plan',
    ],
    tagline: 'Open-source social scheduling with an agent copilot',
    targetAudience:
      'Creators, agencies, and teams who already have content to schedule',
    whenToUseCompetitor:
      'You already produce the content and want an open-source scheduler that agents can post through',
    whenToUseGenFeed:
      'You want the draft, the media, a human review, and publishing in one workspace',
  },
  {
    comparisonTable: [
      {
        competitor: 'Image and video generation for clips and ads',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      { competitor: true, feature: 'AI Video Generation', genfeed: true },
      { competitor: true, feature: 'AI Image Generation', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'Video and image generation plus voice, articles, and publishing',
      'A review step before a post goes live',
      'Scheduling to connected channels',
      'Workflows that repeat a campaign, not a single clip',
    ],
    name: 'Higgsfield',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'higgsfield',
    strengths: [
      'Image and video generation across many models',
      'Social and ad creative, including a UGC builder',
      'Public API for generation jobs',
    ],
    tagline: 'AI image and video studio for social clips and ads',
    targetAudience: 'Creators and advertisers producing short AI video',
    whenToUseCompetitor:
      'You want a credit studio for cinematic clips, images, and ad variants',
    whenToUseGenFeed:
      'You want those assets produced, reviewed, and published from the same workspace',
  },
  {
    comparisonTable: [
      {
        competitor: 'Presenter and product videos',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      { competitor: true, feature: 'AI Avatar Videos', genfeed: true },
      { competitor: true, feature: 'AI Video Generation', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'Avatar video plus image, voice, and articles',
      'Publishing to connected channels after review',
      'Campaign workflows, not only presenter clips',
      'Pay per output, with no monthly plan required',
    ],
    name: 'Argil',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'argil',
    strengths: [
      'Presenter videos from a photo and a short voice sample',
      'Stock avatars plus custom avatar styles',
      'Product and story clips, with an API on paid plans',
    ],
    tagline: 'AI presenter and product videos from credits',
    targetAudience: 'Creators and brands who want a cloned presenter on camera',
    whenToUseCompetitor:
      'You need a cloned presenter or product video and will publish it yourself',
    whenToUseGenFeed:
      'You need the presenter clip plus the other formats, a review, and publishing',
  },
  {
    comparisonTable: [
      {
        competitor: 'Actor-led ad videos',
        feature: 'Main focus',
        genfeed: 'Brand content, from the draft to the published post',
      },
      { competitor: true, feature: 'AI UGC Ad Videos', genfeed: true },
      { competitor: true, feature: 'AI Video Generation', genfeed: true },
      {
        competitor: PRICING_ON_THEIR_SITE,
        feature: 'Entry price',
        genfeed: `${STARTER_PRICE}, then pay as you go or a monthly plan`,
      },
    ],
    genfeedAdvantages: [
      'Ad variants plus image, voice, articles, and other video',
      'Review before a creative is scheduled',
      'Publishing to connected channels from the same workspace',
      'A public price: free brand setup, then pay per output or by the month',
    ],
    name: 'Arcads',
    pricing: PRICING_ON_THEIR_SITE,
    slug: 'arcads',
    strengths: [
      'AI actors for paid-social UGC ads',
      'Script-to-video with talking actors',
      'Access to several video models inside one ad workflow',
    ],
    tagline: 'AI actors for UGC ad creatives',
    targetAudience: 'Performance marketers producing actor-led ads',
    whenToUseCompetitor:
      'You need a batch of actor-led ad videos and already have somewhere to run them',
    whenToUseGenFeed:
      'You need the ad creative, the other content formats, and a reviewed publish step',
  },
];

export function getCompetitorBySlug(slug: string): Competitor | undefined {
  return competitors.find((c) => c.slug === slug);
}

export function getAllCompetitorSlugs(): string[] {
  return competitors.map((c) => c.slug);
}
