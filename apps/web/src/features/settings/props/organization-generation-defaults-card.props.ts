export const TEXT_DEFAULT_FIELDS = [
  'defaultCopywritingModel',
  'defaultRewritingModel',
  'defaultModel',
  'defaultModelReview',
  'defaultModelUpdate',
] as const;

export type TextDefaultField = (typeof TEXT_DEFAULT_FIELDS)[number];

export type ExtendedOrganizationSettings = {
  defaultCopywritingModel?: string | null;
  defaultRewritingModel?: string | null;
  defaultModel?: string;
  defaultModelReview?: string;
  defaultModelUpdate?: string;
  defaultImageModel?: string;
  defaultImageToVideoModel?: string;
  defaultMusicModel?: string;
  defaultVideoModel?: string;
  enabledModelIds?: string[];
};

export type GenerationDefaultsState = {
  defaultCopywritingModel: string;
  defaultRewritingModel: string;
  defaultModel: string;
  defaultModelReview: string;
  defaultModelUpdate: string;
  defaultImageModel: string;
  defaultImageToVideoModel: string;
  defaultMusicModel: string;
  defaultVideoModel: string;
};
