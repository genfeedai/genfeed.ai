export const TEXT_DEFAULT_FIELDS = [
  'defaultCopywritingModel',
  'defaultRewritingModel',
  'defaultModel',
  'defaultModelReview',
  'defaultModelUpdate',
] as const;

export const MEDIA_DEFAULT_FIELDS = [
  'defaultImageModel',
  'defaultImageEditModel',
  'defaultVideoModel',
  'defaultImageToVideoModel',
  'defaultVoiceModel',
  'defaultMusicModel',
] as const;

export type TextDefaultField = (typeof TEXT_DEFAULT_FIELDS)[number];
export type MediaDefaultField = (typeof MEDIA_DEFAULT_FIELDS)[number];
type GenerationDefaultField = TextDefaultField | MediaDefaultField;

export type ExtendedOrganizationSettings = Partial<
  Record<GenerationDefaultField, string | null>
> & { enabledModelIds?: string[] };

export type GenerationDefaultsState = Record<GenerationDefaultField, string>;
