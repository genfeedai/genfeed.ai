'use client';

import type { YouTubeUploadDeclarationProps } from '@genfeedai/props/publisher/youtube-upload-declaration.props';
import { Checkbox } from '@ui/primitives/checkbox';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

const YOUTUBE_TERMS_URL = 'https://www.youtube.com/t/terms';

/**
 * Goes on every screen that uploads to YouTube (API Services Terms 9.1): the
 * audience choice and the certification that uploading agrees to.
 */
export default function YouTubeUploadDeclaration({
  isDisabled = false,
  madeForKids = false,
  onMadeForKidsChange,
}: YouTubeUploadDeclarationProps): ReactElement {
  const translate = useTranslations('ui.youtubeUploadDeclaration');

  return (
    <div className="w-full space-y-2">
      {onMadeForKidsChange ? (
        <Checkbox
          label={translate('madeForKids')}
          isChecked={madeForKids}
          isDisabled={isDisabled}
          onChange={(event) => onMadeForKidsChange(event.target.checked)}
        />
      ) : null}
      <p className="text-xs text-muted-foreground">
        {translate('certify')}{' '}
        <a
          className="underline"
          href={YOUTUBE_TERMS_URL}
          rel="noreferrer"
          target="_blank"
        >
          {YOUTUBE_TERMS_URL}
        </a>
        . {translate('rights')}
      </p>
    </div>
  );
}
