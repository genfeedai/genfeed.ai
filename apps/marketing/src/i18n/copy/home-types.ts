/** A heading with the sentence under it. */
export interface HomeTitleBody {
  body: string;
  title: string;
}

/** A title and a description, as a step of a list. */
export interface HomeStepCopy {
  description: string;
  title: string;
}

/** One piece of the campaign board: its name and where it goes. */
export interface HomeBoardPieceCopy {
  destination: string;
  label: string;
}

/** The six formats of the output rail, in the rail's order. */
export interface HomeOutputCopy {
  alt: string;
  /** The small line over the title. */
  label: string;
  title: string;
}

/** The scheduling scene: one post, from draft to live on every channel. */
export interface HomePublishSceneCopy {
  /** The button that starts the scene over once the post is live. */
  again: string;
  /** The window's caption at each stage. */
  captions: { draft: string; published: string; scheduled: string };
  channels: string;
  later: string;
  now: string;
  schedule: string;
  /** The time picked, written out. */
  scheduledFor: string;
  states: {
    draft: string;
    published: string;
    ready: string;
    scheduled: string;
  };
  when: string;
}

/** One ad the trend-to-ad scene makes: its line and the trend it came from. */
export interface HomeTrendAdCopy {
  cta: string;
  headline: string;
}

export interface HomeAskCopy {
  ask: string;
  hrefLabel: string;
  result: string;
}

export interface HomeOpeningNewsletterCopy {
  body: string;
  cta: string;
  preview: string;
  subject: string;
}

/** The finished campaign the homepage board opens on. */
export interface HomeOpeningCopy {
  adHeadline: string;
  alts: { image: string; presenter: string; video: string };
  articles: { dek: string; headline: string; readTime: string };
  newsletters: HomeOpeningNewsletterCopy;
  posts: { professionalText: string; text: string };
  request: string;
}

/**
 * Every word of the home page in one language, apart from what the pricing
 * package and the model catalog supply. The builders are plain data and a few
 * functions that take those numbers, so a repriced plan or a new model changes
 * every language at once.
 */
export interface HomeCopy {
  agentFamilies: Readonly<Record<string, string>>;
  agents: { title: string; body: string; youtubeNote: string };
  asks: {
    body: string;
    cta: string;
    prompts: readonly [
      HomeAskCopy,
      HomeAskCopy,
      HomeAskCopy,
      HomeAskCopy,
      HomeAskCopy,
      HomeAskCopy,
    ];
    title: string;
  };
  cta: { title: string };
  faq: { readAll: string; title: string };
  hero: {
    /** Label over the row of agent logos under the call to action. */
    agentsLabel: string;
    body: string;
    /** The agent and sign-up labels the other pages' two-action rows borrow. */
    connectAgent: string;
    signUp: string;
    /** The quieter hero button that copies the connect prompt for an agent. */
    copyPrompt: {
      copied: string;
      errorMessage: string;
      label: string;
      successMessage: string;
    };
    /** The homepage's main call to action; takes the first payment, already formatted. */
    start: (price: string) => string;
    title: string;
    /** `title` without its last word, which the headline swaps for an agent's name. */
    titleLead: string;
    videoAlt: string;
  };
  how: {
    askMock: {
      answer: string;
      badges: readonly [string, string, string];
      prompt: string;
    };
    body: string;
    connectMock: { connect: string; connected: string };
    eyebrow: string;
    reviewRows: readonly [
      { label: string; state: string },
      { label: string; state: string },
      { label: string; state: string },
      { label: string; state: string },
    ];
    steps: readonly [HomeStepCopy, HomeStepCopy, HomeStepCopy];
    title: string;
  };
  loop: {
    body: string;
    eyebrow: string;
    scene: HomePublishSceneCopy;
    steps: readonly [HomeStepCopy, HomeStepCopy, HomeStepCopy, HomeStepCopy];
    title: string;
  };
  market: {
    /** The Ads window of the trend-to-ad scene: what the brand's own ads are called. */
    adsCaption: string;
    /** The three ads the scene makes from the three trends it picks, in order. */
    ads: readonly [HomeTrendAdCopy, HomeTrendAdCopy, HomeTrendAdCopy];
    body: string;
    /** Takes the free scan limit, written in this language. */
    everyAccountBody: (freeScans: string) => string;
    everyAccountTitle: string;
    eyebrow: string;
    /** Takes the Pro and the Scale scan limits. */
    planBody: (proScans: string, scaleScans: string) => string;
    planTitle: string;
    /** The small chip on an ad made from a trend. */
    remixedChip: string;
    /** Over the trend an ad was made from. */
    remixedFrom: string;
    /** The ads page's button back to the wall for the next trend. */
    remixAnother: string;
    /** The button that turns the picked trend into an ad. */
    sendRemix: string;
    seePlans: string;
    title: string;
    /** The caption of the Trends window. */
    trendsCaption: string;
    /** The label over the wall of trending videos. */
    trendsLabel: string;
  };
  meta: {
    description: string;
    title: string;
  };
  outputs: readonly [
    HomeOutputCopy,
    HomeOutputCopy,
    HomeOutputCopy,
    HomeOutputCopy,
    HomeOutputCopy,
    HomeOutputCopy,
  ];
  priceLine: {
    link: string;
    /** Takes the first payment and the credits it buys, already formatted. */
    text: (startPrice: string, startCredits: string) => string;
  };
  pricing: {
    /** The small line over each of the five columns of the strip. */
    subtitles: {
      creator: string;
      enterprise: string;
      payg: string;
      pro: string;
      scale: string;
    };
    title: string;
    viewAll: string;
  };
  product: {
    ads: HomeBoardPieceCopy & { cta: string; headline: string };
    articles: HomeBoardPieceCopy & {
      dek: string;
      headline: string;
      readTime: string;
    };
    badge: string;
    body: string;
    eyebrow: string;
    images: HomeBoardPieceCopy;
    /** The campaign the board opens on, before the request below is sent. */
    opening: HomeOpeningCopy;
    newsletters: HomeBoardPieceCopy & {
      body: string;
      cta: string;
      preview: string;
      subject: string;
      subjectLabel: string;
    };
    posts: HomeBoardPieceCopy & {
      /** The brand the drafts are written for, and its handle. */
      handle: string;
      name: string;
      /** The second draft, written for LinkedIn. */
      professionalText: string;
      text: string;
    };
    presenter: HomeBoardPieceCopy;
    request: string;
    title: string;
    video: HomeBoardPieceCopy;
    voice: HomeBoardPieceCopy;
    youAsked: string;
  };
  providers: {
    /** Takes how many models and how many providers the catalog lists. */
    body: (modelCount: number, providerCount: number) => string;
    cta: string;
    title: string;
  };
}
