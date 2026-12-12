'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Check, CircleAlert, LoaderCircle } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { StoryboardSaveIndicatorProps } from '@/features/studio/props/storyboard.props';

export default function StoryboardSaveIndicator({
  status,
  error,
  onRetry,
}: StoryboardSaveIndicatorProps) {
  const translate = useTranslations('pages.studioStoryboard.save');
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <InlineMessage
        as="span"
        className="flex items-center gap-1.5"
        size="xs"
        tone="muted"
      >
        {status === 'saved' ? (
          <Check className="size-3.5" />
        ) : status === 'failed' ? (
          <CircleAlert className="size-3.5" />
        ) : status === 'saving' ? (
          <LoaderCircle className="size-3.5" />
        ) : null}
        {translate(status)}
      </InlineMessage>
      {status === 'failed' ? (
        <>
          <InlineMessage
            as="span"
            className="break-words"
            size="xs"
            tone="error"
          >
            {error || translate('keptLocally')}
          </InlineMessage>
          <Button
            label={translate('retry')}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            onClick={onRetry}
          />
        </>
      ) : null}
    </div>
  );
}
