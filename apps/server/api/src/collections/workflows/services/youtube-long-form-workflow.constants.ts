export const YOUTUBE_LONG_FORM_WORKFLOW_ID = 'youtube-to-long-form-text';

export const PUBLIC_LONG_FORM_ORGANIZATION_ID = 'genfeed-public-tools';
export const PUBLIC_LONG_FORM_USER_ID = 'genfeed-public-tools';

export const YOUTUBE_LONG_FORM_ACTION_IDS = {
  EXTRACT_AUDIO: 'uploaded-video.extract-audio',
  PERSIST_OUTPUT: 'long-form.persist-output',
  RESOLVE_SOURCE: 'uploaded-video.resolve-source',
  TRANSCRIBE_AUDIO: 'uploaded-video.transcribe-audio',
  TRANSFORM_TEXT: 'long-form.transform-text',
} as const;

export const YOUTUBE_LONG_FORM_OUTPUT_TYPES = [
  'article',
  'linkedin-article',
  'x-article',
  'newsletter',
] as const;

export type YoutubeLongFormOutputType =
  (typeof YOUTUBE_LONG_FORM_OUTPUT_TYPES)[number];
