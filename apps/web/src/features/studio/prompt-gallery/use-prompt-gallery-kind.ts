import type { PromptCatalogMediaType } from '@genfeedai/contracts/constants/prompt-catalog.constant';
import { useTranslations } from 'next-intl';
import { promptGalleryMediaKey } from './prompt-gallery.util';

/** "Video prompt", "Image edit prompt"; a prompt with no media type is just "Prompt". */
export function usePromptGalleryKind(): (
  mediaType: PromptCatalogMediaType | undefined,
) => string {
  const translate = useTranslations('pages.studioPlayground.promptGallery');
  return (mediaType) =>
    translate(
      `kind.${mediaType ? promptGalleryMediaKey(mediaType) : 'prompt'}`,
    );
}
