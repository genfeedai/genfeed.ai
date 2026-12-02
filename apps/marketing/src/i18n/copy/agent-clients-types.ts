import type { AgentClientSlug } from './agent-client-slugs';

export interface AgentClientQuestion {
  answer: string;
  question: string;
}

/** What a page says about one agent. The name is a product name and never translated. */
export interface AgentClientTexts {
  about: string;
  description: string;
  extraFaq: readonly AgentClientQuestion[];
}

export interface AgentInstallTexts {
  destinationLabel?: string;
  instruction: string;
  label: string;
  method: string;
}

/** The words of the agent connect pages (/claude, /chatgpt, /cursor ...) in one language. */
export interface AgentClientsCopy {
  clients: Readonly<Record<AgentClientSlug, AgentClientTexts>>;
  commands: {
    authorizeHermes: string;
    configuration: string;
    connectUrl: string;
    copy: string;
    copyLabel: (label: string) => string;
    environment: string;
    installCommand: string;
    verify: string;
  };
  content: {
    breadcrumb: string;
    ctaDescription: string;
    ctaTitle: (name: string) => string;
    faqTitle: (name: string) => string;
    howTo: (name: string) => string;
    lead: (name: string) => string;
    metaTitle: (title: string) => string;
    othersDescription: string;
    othersTitle: string;
    platformsDescription: (name: string) => string;
    platformsTitle: (name: string) => string;
    signUp: string;
    title: (name: string) => string;
    viewPricing: string;
    workspaceTitle: (name: string) => string;
    heroDetails: (method: string) => string;
  };
  examples: {
    eyebrow: string;
    figures: readonly {
      alt: string;
      asset: 'campaign' | 'creator';
      prompt: string;
      title: string;
    }[];
    illustrative: string;
    intro: string;
    titleAfter: string;
    titleBefore: (name: string) => string;
  };
  installations: Readonly<Record<AgentClientSlug, AgentInstallTexts>>;
  setup: {
    cliSetup: string;
    connectorUrl: string;
    headingAfter: string;
    headingBefore: string;
    hermesAuthorization: string;
    manualConfiguration: string;
    manualKeyHeading: string;
    manualKeyInstruction: string;
    pasteInto: (name: string) => string;
    setupPromptIntro: (name: string) => string;
    setupPromptLabel: string;
    signInNote: (name: string) => string;
    skillsOnlyCopy: string;
    skillsOnlyLabel: string;
  };
  shared: {
    capabilities: readonly string[];
    examplePrompts: readonly string[];
    faq: {
      apiKey: (name: string) => string;
      apiKeyAnswerDefault: string;
      apiKeyAnswerOauth: string;
      connect: (name: string) => string;
      paid: string;
      paidAnswer: string;
      publish: (name: string) => string;
      publishAnswer: (name: string) => string;
      source: string;
      sourceAnswer: (repository: string, docs: string) => string;
      url: string;
      urlAnswer: (url: string) => string;
      what: (name: string) => string;
    };
  };
  visual: {
    alt: string;
    brandContext: string;
    creativeTools: string;
    preview: string;
    workspace: string;
  };
}
