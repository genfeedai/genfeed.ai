'use client';

import type { YouTubeUploadDeclarationProps } from '@genfeedai/props/publisher/youtube-upload-declaration.props';
import { Label } from '@ui/primitives/label';
import { RadioGroup, RadioGroupItem } from '@ui/primitives/radio-group';
import { useTranslations } from 'next-intl';
import { type ReactElement, useId } from 'react';

const YOUTUBE_TERMS_URL = 'https://www.youtube.com/t/terms';

/**
 * Goes on every screen that uploads to YouTube (API Services Terms 9.1): the
 * audience choice and the certification that uploading agrees to. Neither
 * answer is selected until the person picks one.
 */
export default function YouTubeUploadDeclaration({
  isDisabled = false,
  madeForKids,
  onMadeForKidsChange,
}: YouTubeUploadDeclarationProps): ReactElement {
  const translate = useTranslations('ui.youtubeUploadDeclaration');
  const id = useId();
  const options = [
    { label: translate('yes'), value: 'yes' },
    { label: translate('no'), value: 'no' },
  ];

  return (
    <div className="w-full space-y-2">
      {onMadeForKidsChange ? (
        <div className="space-y-2">
          <p className="text-sm font-medium">{translate('madeForKids')}</p>
          <RadioGroup
            aria-label={translate('madeForKids')}
            disabled={isDisabled}
            value={
              madeForKids === undefined ? null : madeForKids ? 'yes' : 'no'
            }
            onValueChange={(value) => onMadeForKidsChange(value === 'yes')}
          >
            {options.map((option) => (
              <div key={option.value} className="flex items-center gap-2">
                <RadioGroupItem
                  id={`${id}-${option.value}`}
                  aria-label={option.label}
                  value={option.value}
                />
                <Label htmlFor={`${id}-${option.value}`}>{option.label}</Label>
              </div>
            ))}
          </RadioGroup>
        </div>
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
