'use client';

import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

interface UnreachablePostBadgeProps {
  className?: string;
  /** Resolves true once the answer is stored. Left out, the badge is plain. */
  onAnswer?: (isLive: boolean) => Promise<boolean>;
  platform?: string | null;
  /** Where the owner can look for the post. */
  url?: string | null;
}

/**
 * Marks a post Genfeed could not read for days without its network saying it is
 * gone. On the post's own page it opens the question only its owner can answer.
 */
export default function UnreachablePostBadge({
  className,
  onAnswer,
  platform,
  url,
}: UnreachablePostBadgeProps) {
  const translate = useTranslations('ui.postDetailInspector.unreachable');
  const [isOpen, setIsOpen] = useState(false);
  const [pendingAnswer, setPendingAnswer] = useState<boolean | null>(null);
  const badge = (
    <Badge shape="text" variant="warning">
      {translate('label')}
    </Badge>
  );

  if (!onAnswer) {
    return <span className={cn('inline-flex', className)}>{badge}</span>;
  }

  const answer = async (isLive: boolean) => {
    setPendingAnswer(isLive);
    const isStored = await onAnswer(isLive);
    setPendingAnswer(null);
    if (isStored) {
      setIsOpen(false);
    }
  };
  const platformLabel =
    formatPlatformLabel(platform) ?? translate('unknownPlatform');

  return (
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverTrigger asChild>
        <Button
          className={cn('inline-flex w-fit', className)}
          textTransform="none"
          type="button"
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        >
          {badge}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={translate('label')}
        className="space-y-3 p-3 text-xs leading-relaxed"
        collisionPadding={8}
      >
        <p>{translate('description', { platform: platformLabel })}</p>
        {url ? (
          <a
            className="inline-block underline underline-offset-2"
            href={url}
            rel="noopener noreferrer"
            target="_blank"
          >
            {translate('open', { platform: platformLabel })}
          </a>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {[false, true].map((isLive) => (
            <Button
              isDisabled={pendingAnswer !== null}
              isLoading={pendingAnswer === isLive}
              key={String(isLive)}
              onClick={() => void answer(isLive)}
              size={ButtonSize.SM}
              type="button"
              variant={ButtonVariant.SECONDARY}
              withWrapper={false}
            >
              {translate(isLive ? 'live' : 'deleted')}
            </Button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
