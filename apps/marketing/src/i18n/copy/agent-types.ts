/** A short label with its value, as the poster at the top of the page lists them. */
export interface AgentPosterItemCopy {
  label: string;
  value: string;
}

export interface AgentTitleDescriptionCopy {
  description: string;
  title: string;
}

export interface AgentCliStepCopy {
  label: string;
  sublabel: string;
}

/**
 * Every word of the agent page in one language. The six briefs come from the
 * home page copy, so the two pages cannot say different things.
 */
export interface AgentCopy {
  capabilities: {
    heading: string;
    items: readonly [string, string, string, string, string, string];
    note: string;
  };
  cli: {
    heading: string;
    steps: readonly [AgentCliStepCopy, AgentCliStepCopy, AgentCliStepCopy];
    subheading: string;
  };
  connect: {
    /** The sentence around the developer hub and docs links, in the order they appear. */
    after: string;
    before: string;
    between: string;
    docs: string;
    developerHub: string;
    heading: string;
  };
  cta: { body: string; browseSkills: string; heading: string };
  hero: {
    description: string;
    poster: {
      detail: string;
      eyebrow: string;
      footer: string;
      items: readonly [
        AgentPosterItemCopy,
        AgentPosterItemCopy,
        AgentPosterItemCopy,
        AgentPosterItemCopy,
      ];
      subtitle: string;
      title: string;
    };
    title: string;
  };
  meta: { description: string; title: string };
  prompts: { heading: string; subheading: string };
  skills: { after: string; before: string; heading: string };
  surfaces: readonly [
    AgentTitleDescriptionCopy,
    AgentTitleDescriptionCopy,
    AgentTitleDescriptionCopy,
  ];
}
