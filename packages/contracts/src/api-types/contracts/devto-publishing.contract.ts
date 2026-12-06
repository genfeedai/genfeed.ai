/**
 * Dev.to target settings that change what the publisher sends to the Forem
 * API. The catalog ({@link ./channel-capabilities.contract}) lists them and
 * the publisher reads them through the same keys.
 */

import type { ChannelSettingDefinition } from './channel-setting-validation.contract';

export const DEVTO_TAGS_SETTING_KEY = 'tags';
export const DEVTO_CANONICAL_URL_SETTING_KEY = 'canonicalUrl';
export const DEVTO_SERIES_SETTING_KEY = 'series';
export const DEVTO_SAVE_AS_DRAFT_SETTING_KEY = 'saveAsDraft';
export const DEVTO_ORGANIZATION_ID_SETTING_KEY = 'organizationId';
export const DEVTO_COVER_IMAGE_URL_SETTING_KEY = 'coverImageUrl';
export const DEVTO_AI_DISCLOSURE_SETTING_KEY = 'aiDisclosureLevel';

/** Values the Dev.to article API accepts for `ai_disclosure_level`. */
export const DEVTO_AI_DISCLOSURE_LEVELS = [
  'no_ai',
  'some_ai',
  'fully_autonomous',
] as const;

/**
 * Tags, canonical URL, series, organization, cover image, AI disclosure and draft delivery. Without a canonical URL Dev.to is the
 * original, so set it when the article was first published elsewhere.
 */
export const DEVTO_PUBLISHING_SETTINGS: ChannelSettingDefinition[] = [
  {
    description: 'Up to 4 comma-separated tags. Later tags are dropped.',
    key: DEVTO_TAGS_SETTING_KEY,
    label: 'Tags',
    type: 'string',
  },
  {
    description:
      'https URL of the original article when it was first published elsewhere, so search credit stays there. Leave empty when Dev.to is the original.',
    key: DEVTO_CANONICAL_URL_SETTING_KEY,
    label: 'Canonical URL',
    type: 'string',
  },
  {
    description:
      'Series name. Dev.to creates the series on first use and groups later posts with the same name.',
    key: DEVTO_SERIES_SETTING_KEY,
    label: 'Series',
    type: 'string',
  },
  {
    description:
      'Numeric id of a Dev.to organization the API key owner belongs to. The article is published under that organization instead of the personal profile. Leave empty to publish as the author.',
    key: DEVTO_ORGANIZATION_ID_SETTING_KEY,
    label: 'Organization id',
    type: 'number',
  },
  {
    description:
      'https URL of the cover image. Dev.to fetches it and shows it as the cover; Genfeed does not upload attached media. Leave empty for no cover.',
    key: DEVTO_COVER_IMAGE_URL_SETTING_KEY,
    label: 'Cover image URL',
    type: 'url',
  },
  {
    description:
      'How much AI helped write the article, shown on Dev.to. Leave empty to send nothing and set it in the Dev.to editor.',
    key: DEVTO_AI_DISCLOSURE_SETTING_KEY,
    label: 'AI disclosure',
    options: [
      { label: 'No AI', value: 'no_ai' },
      { label: 'Some AI (AI-assisted)', value: 'some_ai' },
      { label: 'Fully autonomous', value: 'fully_autonomous' },
    ],
    type: 'select',
  },
  {
    defaultValue: false,
    description:
      'Create the article as a private Dev.to draft (published: false) instead of publishing it. Open it in the Dev.to editor to review and publish.',
    key: DEVTO_SAVE_AS_DRAFT_SETTING_KEY,
    label: 'Save as Dev.to draft',
    type: 'boolean',
  },
];
