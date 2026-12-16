'use client';
import type { ContentLanguage } from '@genfeedai/contracts/api-types/contracts/content-language.contract';
import type { IIngredient, IVideo } from '@genfeedai/contracts/interfaces';
import ContentLanguagePicker from '@ui/content/language-picker/ContentLanguagePicker';
import VideoTransformPopover from '@ui/masonry/shared/VideoTransformPopover';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export interface VideoTranslatePopoverProps {
  ingredient: IIngredient;
  /** Clears the ingredient itself once a language starts, so a refusal keeps the picks. */
  execute: (languages: ContentLanguage[]) => Promise<void>;
  clear: () => void;
}

/** Picks the languages a video is dubbed into, next to its tile when there is one. */
export default function VideoTranslatePopover({
  ingredient,
  execute,
  clear,
}: VideoTranslatePopoverProps) {
  const translate = useTranslations('common.videoCreativeActions.translate');
  const [languages, setLanguages] = useState<ContentLanguage[]>([]);

  return (
    <VideoTransformPopover
      anchorIngredientId={ingredient.id}
      confirmLabel={translate('confirmAction', { count: languages.length })}
      dialogLabel={translate('dialogLabel')}
      isConfirmDisabled={languages.length === 0}
      onClose={clear}
      onConfirm={() => execute(languages)}
    >
      <p className="text-xs text-muted-foreground">
        {translate('description')}
      </p>
      <ContentLanguagePicker
        ariaLabel={translate('languages')}
        excludedLanguage={(ingredient as IVideo).language}
        languages={languages}
        onChange={setLanguages}
      />
    </VideoTransformPopover>
  );
}
