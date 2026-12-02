/** One of the four things Genfeed does, with the page it leads to. */
export interface FeatureItemCopy {
  description: string;
  title: string;
}

/** Every word of the features page in one language. */
export interface FeaturesCopy {
  cta: { body: string; plans: string; title: string };
  hero: { alt: string; description: string; title: string };
  items: readonly [
    FeatureItemCopy,
    FeatureItemCopy,
    FeatureItemCopy,
    FeatureItemCopy,
  ];
  learnMore: string;
  meta: { description: string; title: string };
  showcase: {
    body: string;
    eyebrow: string;
    title: string;
    viewModels: string;
  };
}
