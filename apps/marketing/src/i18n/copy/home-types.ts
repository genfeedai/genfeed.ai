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

export interface HomeScreenCopy {
  alt: string;
  caption: string;
}

export interface HomeAskCopy {
  ask: string;
  hrefLabel: string;
  result: string;
}

/**
 * Every word of the home page in one language, apart from what the pricing
 * package and the model catalog supply. The builders are plain data and a few
 * functions that take those numbers, so a repriced plan or a new model changes
 * every language at once.
 */
export interface HomeCopy {
  agentFamilies: Readonly<Record<string, string>>;
  agents: { title: string; body: string };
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
    body: string;
    connectAgent: string;
    eyebrow: string;
    signUp: string;
    title: string;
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
    steps: readonly [HomeStepCopy, HomeStepCopy, HomeStepCopy, HomeStepCopy];
    title: string;
  };
  market: {
    body: string;
    /** Takes the free scan limit, written in this language. */
    everyAccountBody: (freeScans: string) => string;
    everyAccountTitle: string;
    eyebrow: string;
    /** Takes the Pro and the Scale scan limits. */
    planBody: (proScans: string, scaleScans: string) => string;
    planTitle: string;
    seePlans: string;
    title: string;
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
    /** Takes the Pro price and the smallest credit pack, already formatted. */
    text: (planPrice: string, packPrice: string) => string;
  };
  pricing: {
    /** The small line over each of the four columns of the strip. */
    subtitles: {
      enterprise: string;
      payg: string;
      pro: string;
      scale: string;
    };
    title: string;
    viewAll: string;
  };
  product: {
    ads: HomeBoardPieceCopy;
    articles: HomeBoardPieceCopy & { headline: string };
    badge: string;
    body: string;
    eyebrow: string;
    images: HomeBoardPieceCopy;
    newsletters: HomeBoardPieceCopy & { subject: string; subjectLabel: string };
    posts: HomeBoardPieceCopy & { text: string };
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
  screens: {
    ads: HomeScreenCopy;
    postDraft: HomeScreenCopy;
    postScheduled: HomeScreenCopy;
    trends: HomeScreenCopy;
  };
}
