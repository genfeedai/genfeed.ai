import type {
  PromptCatalogMediaType,
  PromptCatalogPrompt,
} from '@genfeedai/contracts/constants/prompt-catalog.constant';

const VALUE_PATTERN = /\{\{(\w+)\}\}/g;
const TRAILING_PROMPT = / prompt$/i;

export type LibraryPromptMakes = 'all' | PromptCatalogMediaType;

export const LIBRARY_PROMPT_MAKES: readonly LibraryPromptMakes[] = [
  'all',
  'image',
  'image-edit',
  'video',
];

/** The translation key a media type is filed under (`makes.imageEdit`). */
export function libraryPromptMediaKey(
  mediaType: PromptCatalogMediaType,
): 'image' | 'imageEdit' | 'video' {
  return mediaType === 'image-edit' ? 'imageEdit' : mediaType;
}

/** The tile title: the catalog label without its trailing "prompt". */
export function libraryPromptTitle(prompt: PromptCatalogPrompt): string {
  return prompt.label.replace(TRAILING_PROMPT, '');
}

/** The `{{names}}` a person fills in, in the order they first appear. */
export function libraryPromptValueNames(text: string): string[] {
  return [...new Set([...text.matchAll(VALUE_PATTERN)].map((m) => m[1]))];
}

/** `aspectRatio` becomes "Aspect ratio". */
export function libraryPromptValueLabel(name: string): string {
  const words = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Puts the filled values in; a value left empty stays as its `{{name}}`. */
export function fillLibraryPrompt(
  text: string,
  values: Readonly<Record<string, string>>,
): string {
  return text.replace(VALUE_PATTERN, (marker, name: string) =>
    values[name]?.trim() ? values[name].trim() : marker,
  );
}

export function filterLibraryPrompts(
  prompts: readonly PromptCatalogPrompt[],
  { makes, query }: { makes: LibraryPromptMakes; query: string },
): PromptCatalogPrompt[] {
  const term = query.trim().toLowerCase();
  return prompts.filter(
    (prompt) =>
      (makes === 'all' || prompt.mediaType === makes) &&
      (!term ||
        `${prompt.label} ${prompt.description}`.toLowerCase().includes(term)),
  );
}
