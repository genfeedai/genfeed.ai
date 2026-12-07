import type {
  PromptCatalogMediaType,
  PromptCatalogPrompt,
} from '@genfeedai/contracts/constants/prompt-catalog.constant';

const BLANK_LINES = /\n{2,}/;
const VALUE_PATTERN = /\{\{(\w+)\}\}/g;
const TRAILING_PROMPT = / prompt$/i;
const REFERENCE_ROLES_BLOCK = '{{referenceRoles}}';

/** What the prompt bar has no control for: a fixed, sensible default. */
const FIXED_VALUES: Readonly<Record<string, string>> = {
  lensMm: '35',
  qualityLook: 'cinematic',
};

export type PromptGalleryMakes = 'all' | PromptCatalogMediaType;

export const PROMPT_GALLERY_MAKES: readonly PromptGalleryMakes[] = [
  'all',
  'image',
  'image-edit',
  'video',
];

/** The translation key a media type is filed under (`makes.imageEdit`). */
export function promptGalleryMediaKey(
  mediaType: PromptCatalogMediaType,
): 'image' | 'imageEdit' | 'video' {
  return mediaType === 'image-edit' ? 'imageEdit' : mediaType;
}

/** The tile title: the catalog label without its trailing "prompt". */
export function promptGalleryTitle(prompt: PromptCatalogPrompt): string {
  return prompt.label.replace(TRAILING_PROMPT, '');
}

export function filterPromptGallery(
  prompts: readonly PromptCatalogPrompt[],
  { makes, query }: { makes: PromptGalleryMakes; query: string },
): PromptCatalogPrompt[] {
  const term = query.trim().toLowerCase();
  return prompts.filter(
    (prompt) =>
      (makes === 'all' || prompt.mediaType === makes) &&
      (!term ||
        `${prompt.label} ${prompt.description}`.toLowerCase().includes(term)),
  );
}

export interface PromptBarSettings {
  aspectRatio?: string;
  duration?: number;
}

/**
 * A catalog prompt as the prompt bar should hold it, with no form in between.
 * The bar's own controls own the aspect ratio and the duration, so the prompt
 * reads them from there; lens and quality get a default; the reference-roles
 * block goes because nothing is attached yet. A value with no answer stays as
 * its `{{name}}` (the dialogue), a slot to type over.
 */
export function promptTextForBar(
  text: string,
  settings: PromptBarSettings,
): string {
  const values: Record<string, string | undefined> = {
    ...FIXED_VALUES,
    aspectRatio: settings.aspectRatio,
    duration: settings.duration ? String(settings.duration) : undefined,
  };
  return text
    .split(BLANK_LINES)
    .filter((block) => block.trim() !== REFERENCE_ROLES_BLOCK)
    .join('\n\n')
    .replace(VALUE_PATTERN, (marker, name: string) => values[name] ?? marker);
}
