export type TopbarItemKey =
  | 'agent'
  | 'agencies'
  | 'agentSkills'
  | 'aiInfluencers'
  | 'allAgents'
  | 'analytics'
  | 'automation'
  | 'chatgpt'
  | 'claude'
  | 'clipper'
  | 'codex'
  | 'creators'
  | 'cursor'
  | 'desktop'
  | 'developers'
  | 'discovery'
  | 'doneWithYou'
  | 'ecommerce'
  | 'editor'
  | 'features'
  | 'founders'
  | 'hireAgents'
  | 'library'
  | 'marketers'
  | 'mcpServer'
  | 'messages'
  | 'models'
  | 'motion'
  | 'playground'
  | 'presets'
  | 'publishing'
  | 'storyboard'
  | 'teams'
  | 'turbo';

export type TopbarGroupKey =
  | 'automated'
  | 'buildOnIt'
  | 'commerce'
  | 'connectAnAgent'
  | 'create'
  | 'managed'
  | 'operate'
  | 'publishMeasure'
  | 'selfServe'
  | 'solo'
  | 'teams';

export type TopbarMenuKey = 'agents' | 'product' | 'solutions' | 'useCases';

export interface TopbarItemCopy {
  description: string;
  label: string;
}

export interface TopbarCopy {
  app: string;
  closeMenu: string;
  footers: Record<TopbarMenuKey, TopbarItemCopy>;
  groups: Record<TopbarGroupKey, string>;
  items: Record<TopbarItemKey, TopbarItemCopy>;
  logIn: string;
  mainNavigation: string;
  menus: Record<TopbarMenuKey, string>;
  nav: { pricing: string };
  openGenfeed: string;
  openMenu: string;
  /** The link under each column of the phone menu to the group's full page. */
  seeAll: string;
  /** The bar's one call to action; takes the first payment, already formatted. */
  /** Carries a `{price}` token, filled in by the top bar; copy that crosses to the client cannot hold functions. */
  start: string;
}

export type FooterLinkKey =
  | 'about'
  | 'affiliates'
  | 'agent'
  | 'blog'
  | 'claude'
  | 'cloud'
  | 'contact'
  | 'developerHub'
  | 'docs'
  | 'doneWithYou'
  | 'hireAgents'
  | 'integrations'
  | 'mcp'
  | 'models'
  | 'presets'
  | 'pricing'
  | 'products'
  | 'publishing'
  | 'selfHost'
  | 'skills'
  | 'tools'
  | 'useCases';

export interface FooterCopy {
  copyright: string;
  emailAddress: string;
  emailPlaceholder: string;
  links: Record<FooterLinkKey, string>;
  newsletter: string;
  newsletterDescription: string;
  pastIssues: string;
  privacy: string;
  privacyChoices: string;
  sections: {
    company: string;
    developers: string;
    product: string;
    solutions: string;
  };
  sitemap: string;
  subscribe: string;
  subscribeByEmail: string;
  subscribeError: string;
  subscribeSent: string;
  tagline: string;
  terms: string;
}

export interface ConsentCopy {
  acceptLabel: string;
  declineLabel: string;
  description: string;
  privacyLabel: string;
  title: string;
}

export interface ChromeCopy {
  footer: FooterCopy;
  topbar: TopbarCopy;
}
