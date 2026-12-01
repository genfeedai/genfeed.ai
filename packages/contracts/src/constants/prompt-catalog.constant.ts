import type { PresetExample } from '../interfaces/elements/preset-example.interface';
import {
  PRESET_EXAMPLE_HOST,
  presetExampleProblems,
} from './preset-example.constant';

/** What a catalog prompt makes. The shop names it on the card; an app install maps it to a prompt category. */
export type PromptCatalogMediaType = 'image' | 'image-edit' | 'video';

export const PROMPT_CATALOG_MEDIA_TYPES: readonly PromptCatalogMediaType[] = [
  'video',
  'image',
  'image-edit',
];

/** One prompt of the public catalog (`prompts/<key>/prompt.json` in genfeedai/catalog). */
export interface PromptCatalogPrompt {
  /** The picture on the shop card: an unsigned image on the public CDN. */
  cover?: string;
  description: string;
  /** Up to three real runs of the prompt, shown on its shop page. */
  examples?: PresetExample[];
  key: string;
  label: string;
  mediaType?: PromptCatalogMediaType;
  /** The prompt itself; `{{name}}` marks a value the person fills in. */
  text: string;
}

const PROMPT_FIELDS = new Set([
  'cover',
  'description',
  'examples',
  'key',
  'label',
  'mediaType',
  'text',
]);
const COVER_PATTERN = /\.(webp|png|jpe?g)$/;

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function coverProblem(cover: unknown): string | undefined {
  if (typeof cover !== 'string') return 'cover must be a URL';
  let url: URL;
  try {
    url = new URL(cover);
  } catch {
    return 'cover must be a URL';
  }
  return url.protocol === 'https:' &&
    url.hostname === PRESET_EXAMPLE_HOST &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    COVER_PATTERN.test(url.pathname)
    ? undefined
    : `cover must be an unsigned https://${PRESET_EXAMPLE_HOST}/ image address (.webp, .png or .jpg)`;
}

/**
 * What is wrong with one catalog prompt, in plain words; empty when it is fine.
 * A prompt that fails refuses the whole sync, so the previous pin stays.
 */
export function promptCatalogProblems(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return ['a prompt must be an object'];
  const prompt = value as Record<string, unknown>;
  const problems: string[] = [];
  for (const field of Object.keys(prompt))
    if (!PROMPT_FIELDS.has(field))
      problems.push(`${field} is not a known field`);
  for (const field of ['key', 'label', 'description', 'text'])
    if (!isText(prompt[field]))
      problems.push(`${field} must be a non-empty string`);
  if (prompt.cover !== undefined) {
    const problem = coverProblem(prompt.cover);
    if (problem) problems.push(problem);
  }
  const mediaType = prompt.mediaType;
  if (
    mediaType !== undefined &&
    !PROMPT_CATALOG_MEDIA_TYPES.includes(mediaType as PromptCatalogMediaType)
  )
    problems.push(
      `mediaType must be one of ${PROMPT_CATALOG_MEDIA_TYPES.join(', ')}`,
    );
  if (prompt.examples !== undefined) {
    if (
      !PROMPT_CATALOG_MEDIA_TYPES.includes(mediaType as PromptCatalogMediaType)
    )
      problems.push('examples need a mediaType on the prompt');
    else
      problems.push(
        ...presetExampleProblems(
          mediaType as PromptCatalogMediaType,
          prompt.examples,
        ),
      );
  }
  return problems;
}
