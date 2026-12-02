import type { PromptCatalogMediaType } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { useTranslations } from 'next-intl';
import { libraryPromptMediaKey } from './library-prompt.util';

/** "Video prompt", "Image edit prompt"; a prompt with no media type is just "Prompt". */
export function useLibraryPromptKind(): (
  mediaType: PromptCatalogMediaType | undefined,
) => string {
  const translate = useTranslations('pages.library.prompts');
  return (mediaType) =>
    translate(
      `kind.${mediaType ? libraryPromptMediaKey(mediaType) : 'prompt'}`,
    );
}
