import { PLAN_COPY } from '@genfeedai/pricing';
import type { HomeCopy } from './home-types';

export const HOME_COPY_EN: HomeCopy = {
  agentFamilies: {
    Claude: 'Chat, Cowork or Code',
    'Gemini CLI': 'Install the CLI extension',
    Grok: 'Chat or Grok Bot',
    Hermes: 'Desktop or terminal',
    'Meta Muse': 'Connect from a chat',
    OpenAI: 'ChatGPT or Codex',
    OpenClaw: 'Playbook and MCP setup',
    Cursor: 'Connect in your editor',
  },
  agents: {
    body: 'Add Genfeed over MCP and work where you already work. The dashboard is where you review drafts, publish and see what worked.',
    title: 'Start in your agent',
    appOnlyNote:
      'Connected YouTube channels work only in the Genfeed app. Their data and actions are excluded from our MCP server, external API and AI agent connectors.',
  },
  asks: {
    body: 'Start with a brief or a reference. Genfeed creates drafts using your brand context. Review them, then publish to your connected channels.',
    cta: 'See what the agent does',
    prompts: [
      {
        ask: 'Make me a TikTok slideshow about this product',
        hrefLabel: 'For creators',
        result: 'Six slide drafts, a hook, caption and CTA, ready for review.',
      },
      {
        ask: 'Twenty ad variants for this client, 9:16 and 1:1',
        hrefLabel: 'For agencies',
        result:
          'A batch in every ratio, on their brand, waiting in review before anything ships.',
      },
      {
        ask: 'Turn this video into an article and post it',
        hrefLabel: 'For founders',
        result:
          'An article draft in your voice and a generated cover, ready for review.',
      },
      {
        ask: 'Run this persona for a month',
        hrefLabel: 'For AI influencers',
        result:
          'A month of posts in one face and one voice, ready for review and scheduling.',
      },
      {
        ask: 'Create five angles for this campaign',
        hrefLabel: 'For marketers',
        result:
          'Five angles ready for review, with available performance data after publishing.',
      },
      {
        ask: 'Shoot this product for every channel',
        hrefLabel: 'For e-commerce',
        result:
          'Stills, video, and copy per platform, from the product you already sell.',
      },
    ],
    title: 'Ask for the job, not the file',
  },
  cta: { title: 'Start with one brief' },
  faq: { readAll: 'Read every answer', title: 'Questions' },
  hero: {
    agentsLabel: 'Works with your agent',
    body: 'Agents research trends, create video, images, posts and articles on your brand, publish to your channels and track what works.',
    connectAgent: 'Connect Agent',
    copyPrompt: {
      copied: 'Copied',
      errorMessage: 'Copy failed. Try again.',
      label: 'Copy Prompt',
      successMessage: 'Prompt copied. Paste it into your agent.',
    },
    start: (price) => `Start for ${price}`,
    signUp: 'Start creating',
    title: 'Your content studio, run by agents',
    titleLead: 'Your content studio, run by',
    videoAlt: 'Generated creator footage playing behind the Genfeed headline',
  },
  how: {
    askMock: {
      answer: 'Done. One article and five posts are waiting in your dashboard.',
      badges: ['1 article', '5 posts', '1 cover image'],
      prompt: 'Turn this video into an article and a week of posts.',
    },
    body: 'Your agent does the work. Brand memory, drafts and results live in one dashboard.',
    connectMock: { connect: 'Connect', connected: 'Connected' },
    eyebrow: 'How it works',
    reviewRows: [
      { label: 'Article', state: 'Needs review' },
      { label: 'Newsletter', state: 'Needs review' },
      { label: 'LinkedIn post', state: 'Scheduled' },
      { label: 'Reel', state: 'Published' },
    ],
    steps: [
      {
        description:
          'Add Genfeed to Claude, ChatGPT, Codex, Cursor or any MCP client. One sign-in.',
        title: 'Connect',
      },
      {
        description:
          'Brief your agent in your own words, or drop in a reference. It works from your brand context.',
        title: 'Ask',
      },
      {
        description:
          'Open the dashboard to approve drafts, publish to your channels and see what worked.',
        title: 'Review',
      },
    ],
    title: 'Connect, ask, review',
  },
  loop: {
    body: 'A generator hands you a file. Genfeed runs the whole loop for all your content, so the next brief starts from what worked.',
    eyebrow: 'What it manages',
    scene: {
      again: 'Write another',
      captions: {
        draft: 'A draft, written on your brand',
        published: 'Live on every channel',
        scheduled: 'The same post, scheduled to publish',
      },
      channels: 'Channels',
      later: 'Schedule',
      now: 'Now',
      schedule: 'Schedule',
      scheduledFor: 'Fri, Dec 12 · 9:00 AM',
      states: {
        draft: 'Draft',
        published: 'Published',
        ready: 'Ready',
        scheduled: 'Scheduled',
      },
      when: 'When',
    },
    steps: [
      {
        description:
          'Start from what is working in your market, not a blank page.',
        title: 'Trends',
      },
      {
        description: 'Remix it into every format you publish, on your brand.',
        title: 'Create',
      },
      {
        description: 'Review, schedule and publish to your connected channels.',
        title: 'Publish',
      },
      {
        description:
          'See which posts worked, and promote the best ones into brand memory.',
        title: 'Analytics',
      },
    ],
    title: 'It does not stop at the file',
  },
  market: {
    adsCaption: 'Ads: the same trends, on your brand',
    ads: [
      { cta: 'Shop now', headline: 'Glass skin starts with water' },
      { cta: 'Shop the set', headline: 'Skin cycling, made simple' },
      { cta: 'Learn more', headline: 'Barrier care for tonight' },
    ],
    body: 'See what is trending in your market and which ads your competitors keep running. Pick one, and Genfeed remixes it on your brand.',
    everyAccountBody: (freeScans) =>
      `The shared market trends feed, a trend scan and a competitor ad scan of your own (${freeScans} each), and saving and remixing what they find.`,
    everyAccountTitle: 'Every account',
    eyebrow: 'Before the brief',
    planBody: (proScans, scaleScans) =>
      `More scans: ${proScans} on Pro, ${scaleScans} on Scale. Watched competitors rescanned for you, and trend videos that play inside Genfeed.`,
    planTitle: 'On a plan',
    remixedChip: 'On your brand',
    remixedFrom: 'Remixed from',
    remixAnother: 'Remix another',
    seePlans: 'See plans',
    sendRemix: 'Send remix',
    title: 'Start from what is already working',
    trendsCaption: 'Trends: what is working in your niche',
    trendsLabel: 'Trending in skincare',
  },
  meta: {
    description:
      'Genfeed is the content studio you run from your own agent. Video, images, posts, articles, newsletters and voice, made on your brand, published and tracked.',
    title: 'Genfeed.ai | Your content studio, run by agents',
  },
  outputs: [
    {
      alt: 'Generated product photography for a launch campaign',
      label: 'Images',
      title: 'Product and campaign shots',
    },
    {
      alt: 'Generated short-form video staged for a reels campaign',
      label: 'Short-form video',
      title: 'Reels, TikToks and Shorts',
    },
    {
      alt: 'Generated ad creative for a paid campaign',
      label: 'Ads',
      title: 'Creative in every ratio',
    },
    {
      alt: 'Generated editorial layout for a long-form article',
      label: 'Articles & newsletters',
      title: 'Long-form, written and laid out',
    },
    {
      alt: 'Generated presenter clip for a spoken campaign asset',
      label: 'Presenter video',
      title: 'One face, one voice',
    },
    {
      alt: 'Generated voice production for a podcast campaign',
      label: 'Voice & audio',
      title: 'Voice-overs and podcasts',
    },
  ],
  priceLine: {
    link: 'See pricing',
    text: (startPrice, startCredits) =>
      `Pay ${startPrice}, get ${startCredits} worth of credits.`,
  },
  pricing: {
    subtitles: {
      creator: 'Solo creators',
      enterprise: 'Retainer',
      payg: 'Credits only',
      pro: 'Brands',
      scale: 'Agencies',
    },
    title: 'What it costs',
    viewAll: 'View all plans',
  },
  product: {
    ads: {
      cta: 'Shop now',
      destination: 'Every ratio, ready for the ad account',
      headline: 'Eight hours of hydration. One step.',
      label: 'Ads',
    },
    articles: {
      destination: 'Your blog',
      dek: 'Dry skin is rarely a moisturizer problem. It starts one step earlier.',
      headline: 'Why hydration starts before moisturizer',
      label: 'Articles',
      readTime: '5 min read',
    },
    badge: '8 drafts ready for review',
    body: 'Ask once and the whole campaign comes back: video, images, ads, posts, articles, newsletters and voice. On your brand, sized for each channel, ready for review.',
    eyebrow: 'Not just video',
    images: {
      destination: 'Instagram, Pinterest, your store',
      label: 'Images',
    },
    opening: {
      adHeadline: 'Sun care. One swipe.',
      alts: {
        image: 'A sun stick lying on warm sand',
        presenter: 'A presenter drinking coffee in a bright café',
        video: 'A hand holding a sun stick in a car at sunset',
      },
      articles: {
        dek: 'Most people put it on once. The afternoon is what they miss.',
        headline: 'The sunscreen step everyone forgets',
        readTime: '4 min read',
      },
      newsletters: {
        body: 'Hi Anna, the Dune Sun Stick ships Monday. It fits in your pocket.',
        cta: 'Shop the stick',
        preview: 'One swipe, no mess.',
        subject: 'Sun care for your pocket',
      },
      posts: {
        professionalText:
          'The Dune Sun Stick is out Monday. Sun care that fits in a pocket.',
        text: 'One swipe and out the door. The sun stick lands Monday.',
      },
      request: 'Launch the sun stick for summer.',
    },
    newsletters: {
      body: 'Hi Anna, the Dune Hydra Serum ships Friday. Here is what is inside.',
      cta: 'Shop the serum',
      destination: 'Your list',
      label: 'Newsletters',
      preview: 'Eight hours of hydration, in one step.',
      subject: 'The serum lands Friday',
      subjectLabel: 'Subject',
    },
    posts: {
      destination: 'X, LinkedIn, Threads',
      handle: '@maisondune',
      label: 'Posts',
      name: 'Maison Dune',
      professionalText:
        'The Dune Hydra Serum is out Friday. Eight hours of hydration, one step.',
      text: 'Your skin drinks first. Eight hours of hydration in one step. Out Friday.',
    },
    presenter: {
      destination: 'One face, one voice',
      label: 'Presenter video',
    },
    request: 'Launch the hydration serum this week.',
    title: 'One agent for all your content',
    video: {
      destination: 'Reels, TikTok, Shorts',
      label: 'Short-form video',
    },
    voice: {
      destination: 'Voice-overs and podcasts',
      label: 'Voice',
    },
    youAsked: 'You asked',
  },
  providers: {
    body: (modelCount, providerCount) =>
      `${modelCount} models from ${providerCount} providers are listed here. Auto picks one that fits each brief, or you choose. From ${PLAN_COPY.pro.name}, you can bring your own provider keys.`,
    cta: 'See all models',
    title: 'Every model, automatic or your pick',
  },
};

export const HOME_CAMPAIGN_EN = {
  lead: 'One brief.',
  outcome: 'A week of content.',
  body: 'Tell Genfeed what you’re launching. Get product shots, short videos and captions you can edit and schedule.',
  prompts: {
    video: 'Cut a vertical reel from my product shots.',
    posts: 'Write a launch post for X and LinkedIn.',
    images: 'Frame the serum in warm light for Instagram.',
    presenter: 'Have a presenter introduce the serum.',
    articles: 'Explain why serum goes on before moisturizer.',
    newsletters: 'Email my list about Friday’s launch.',
    ads: 'Adapt the launch ad to three sizes.',
    voice: 'Read the launch script in a calm voice.',
  },
  openingPrompts: {
    video: 'Cut a reel of the sun stick on a drive at sunset.',
    posts: 'Write a Monday launch post for X and LinkedIn.',
    images: 'Frame the sun stick on warm sand for Instagram.',
    presenter: 'Have a presenter introduce it from a café.',
    articles: 'Explain why sunscreen needs a second round.',
    newsletters: 'Email my list about Monday’s launch.',
    ads: 'Adapt the sun stick ad to three sizes.',
    voice: 'Read the summer script in a bright voice.',
  },
};
