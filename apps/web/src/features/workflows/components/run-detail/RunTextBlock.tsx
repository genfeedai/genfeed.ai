'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { CopyButton } from '@ui/buttons/CopyButton';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { RunTextBlockProps } from '@/features/workflows/props/run-detail.props';

const PREVIEW_CHARS = 400;
const PREVIEW_LINES = 6;

/** Text a run was given or wrote: readable in place, with a copy action. */
export default function RunTextBlock({ label, text }: RunTextBlockProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const [isExpanded, setIsExpanded] = useState(false);
  const isLong =
    text.length > PREVIEW_CHARS || text.split('\n').length > PREVIEW_LINES;
  const copyLabel = translate('copyText', { label });

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <h3 className="truncate text-sm font-medium text-foreground">
          {label}
        </h3>
        <CopyButton
          className="size-8"
          copiedLabel={copyLabel}
          label={copyLabel}
          value={text}
          withWrapper={false}
        />
      </div>
      <p
        className={cn(
          'max-w-prose select-text whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground',
          isLong && !isExpanded && 'line-clamp-6',
        )}
      >
        {text}
      </p>
      {isLong ? (
        <Button
          aria-expanded={isExpanded}
          className="w-fit"
          label={translate(isExpanded ? 'showLess' : 'showAll')}
          onClick={() => setIsExpanded((current) => !current)}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
      ) : null}
    </div>
  );
}
